import type {
  Criterion,
  EvaluationData,
  SelectedGrades,
  StudentResult,
  StudentResultCriterion,
  WorkGroup,
} from '@/types';
import { findStudentResult, upsertStudentResult } from '@/lib/student-grades';
import { normalizeStudentName } from '@/lib/student-name';

/**
 * Évaluation des sous-groupes (atelier).
 *
 * Chaque sous-groupe possède sa propre grille de notes (points par critère).
 * Chaque membre reçoit par défaut la note du sous-groupe ; un point individuel
 * peut remplacer cette note pour un membre précis.
 */

const NON_NOTE_VALUE = '__NONE__';

function selectedPoints(raw: string | undefined): number | null {
  if (!raw || raw === NON_NOTE_VALUE) return null;
  const points = Number.parseFloat(raw);
  return Number.isFinite(points) ? points : null;
}

/** Somme des points du sous-groupe pour ses critères notés. */
export function computeSubgroupPoints(
  selectedGrades: SelectedGrades | undefined,
  criteria: Criterion[]
): number {
  if (!selectedGrades) return 0;
  return criteria.reduce((sum, criterion) => {
    const points = selectedPoints(selectedGrades[criterion.id]);
    return points === null ? sum : sum + points;
  }, 0);
}

/** Détail par critère d'un sous-groupe, au format des résultats validés. */
export function buildSubgroupResultCriteria(
  criteria: Criterion[],
  selectedGrades: SelectedGrades | undefined
): StudentResultCriterion[] {
  return criteria.map((criterion) => {
    const raw = selectedGrades?.[criterion.id];
    const points = selectedPoints(raw);
    return {
      criterionId: criterion.id,
      name: criterion.name,
      coefficient: criterion.coefficient,
      grade: points === null ? '' : String(raw),
      points: points ?? 0,
    };
  });
}

/**
 * Points d'un membre : la note individuelle si elle existe, sinon la note du
 * sous-groupe.
 */
export function resolveMemberPoints(
  group: WorkGroup,
  memberName: string,
  groupPoints: number
): number {
  const individual = group.memberPoints?.[memberName];
  return typeof individual === 'number' && Number.isFinite(individual)
    ? individual
    : groupPoints;
}

export interface BuildSubgroupResultsInput {
  group: WorkGroup;
  criteria: Criterion[];
  maxPoints: number;
  now?: string;
  idPrefix?: string;
}

/** Construit un résultat validé par membre du sous-groupe. */
export function buildSubgroupStudentResults({
  group,
  criteria,
  maxPoints,
  now = new Date().toISOString(),
  idPrefix = 'res_sg',
}: BuildSubgroupResultsInput): StudentResult[] {
  const groupPoints = computeSubgroupPoints(group.selectedGrades, criteria);
  const details = buildSubgroupResultCriteria(criteria, group.selectedGrades);
  const members = group.studentNames.map((name) => name.trim()).filter(Boolean);

  return members.map((studentName, index) => ({
    id: `${idPrefix}_${group.id}_${index + 1}`,
    studentName,
    moduleType: 'atelier' as const,
    totalPoints: resolveMemberPoints(group, studentName, groupPoints),
    maxPoints,
    criteria: details,
    savedAt: now,
  }));
}

/**
 * Fusionne les résultats d'un sous-groupe dans l'état courant du module.
 * Un résultat dont l'étudiant n'existe plus est ignoré ; celui d'un étudiant
 * déjà évalué est remplacé, jamais dupliqué.
 */
export function mergeSubgroupStudentResults(
  data: Pick<EvaluationData, 'studentNames' | 'studentResults'>,
  results: StudentResult[]
): StudentResult[] {
  const validNames = new Set(
    (data.studentNames ?? []).map((name) => name.trim()).filter(Boolean)
  );
  let merged = data.studentResults ?? [];
  for (const result of results) {
    const studentName = result.studentName.trim();
    if (!validNames.has(studentName)) continue;
    merged = upsertStudentResult(merged, { ...result, studentName });
  }
  return merged;
}

/** Retire un étudiant supprimé des sous-groupes et de leurs notes individuelles. */
export function removeStudentFromWorkGroups(
  groups: WorkGroup[],
  studentName: string
): WorkGroup[] {
  const target = studentName.trim();
  if (!target) return groups;
  let changed = false;
  const next = groups.map((group) => {
    const hasMember = group.studentNames.some((name) => name.trim() === target);
    const pointsKeys = group.memberPoints ? Object.keys(group.memberPoints) : [];
    const hasPoints = pointsKeys.some((name) => name.trim() === target);
    if (!hasMember && !hasPoints) return group;
    changed = true;

    let memberPoints = group.memberPoints;
    if (hasPoints && group.memberPoints) {
      memberPoints = { ...group.memberPoints };
      for (const name of pointsKeys) {
        if (name.trim() === target) delete memberPoints[name];
      }
    }

    return {
      ...group,
      studentNames: hasMember
        ? group.studentNames.filter((name) => name.trim() !== target)
        : group.studentNames,
      memberPoints,
    };
  });
  return changed ? next : groups;
}

/** Retire un critère (supprimé ou dont le coefficient change) des grilles de sous-groupes. */
export function pruneCriterionFromWorkGroups(
  groups: WorkGroup[],
  criterionId: string
): WorkGroup[] {
  let changed = false;
  const next = groups.map((group) => {
    if (!group.selectedGrades || !(criterionId in group.selectedGrades)) return group;
    changed = true;
    const selectedGrades = { ...group.selectedGrades };
    delete selectedGrades[criterionId];
    return { ...group, selectedGrades };
  });
  return changed ? next : groups;
}

/** Vrai si la grille du sous-groupe contient au moins une note. */
export function hasSubgroupGrade(group: WorkGroup): boolean {
  if (!group.selectedGrades) return false;
  return Object.values(group.selectedGrades).some(
    (raw) => selectedPoints(raw) !== null
  );
}

/** Sous-groupe qui contient cet étudiant (comparaison tolérante au nom). */
export function findStudentWorkGroup(
  groups: WorkGroup[],
  studentName: string
): WorkGroup | undefined {
  const key = normalizeStudentName(studentName);
  if (!key) return undefined;
  return groups.find((group) =>
    group.studentNames.some((name) => normalizeStudentName(name) === key)
  );
}

/** Note individuelle d'un membre, même si la clé diffère par la casse. */
function findMemberPoints(group: WorkGroup, studentName: string): number | undefined {
  const entries = Object.entries(group.memberPoints ?? {});
  const key = normalizeStudentName(studentName);
  const match = entries.find(([name]) => normalizeStudentName(name) === key);
  if (!match) return undefined;
  const value = match[1];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Reconstruit le résultat d'un étudiant à partir de son sous-groupe quand aucun
 * résultat validé n'existe. Sert de secours au PV : les grilles de sous-groupes
 * sont enregistrées avec le module, même si le bouton d'enregistrement du
 * sous-groupe n'a pas été utilisé pour ce groupe.
 */
export function buildStudentResultFromWorkGroups(
  groups: WorkGroup[],
  criteria: Criterion[],
  studentName: string,
  maxPoints = 20,
  now = new Date().toISOString()
): StudentResult | undefined {
  const group = findStudentWorkGroup(groups, studentName);
  if (!group) return undefined;
  const individual = findMemberPoints(group, studentName);
  if (!hasSubgroupGrade(group) && individual === undefined) return undefined;
  const groupPoints = computeSubgroupPoints(group.selectedGrades, criteria);
  return {
    id: `res_sg_${group.id}_${normalizeStudentName(studentName)}`,
    studentName: studentName.trim(),
    moduleType: 'atelier',
    totalPoints: individual ?? groupPoints,
    maxPoints: maxPoints > 0 ? maxPoints : 20,
    criteria: buildSubgroupResultCriteria(criteria, group.selectedGrades),
    savedAt: now,
  };
}

/**
 * Résultat affiché au PV : le résultat validé s'il existe, sinon celui du
 * sous-groupe noté.
 */
export function resolveStudentResultForDisplay(
  data: Pick<EvaluationData, 'studentResults' | 'workGroups' | 'criteria'>,
  studentName: string
): StudentResult | undefined {
  const saved = findStudentResult(data.studentResults ?? [], studentName);
  if (saved) return saved;
  return buildStudentResultFromWorkGroups(
    data.workGroups ?? [],
    data.criteria ?? [],
    studentName
  );
}
