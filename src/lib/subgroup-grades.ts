import type {
  Criterion,
  SelectedGrades,
  StudentResult,
  StudentResultCriterion,
  WorkGroup,
} from '@/types';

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

/** Vrai si la grille du sous-groupe contient au moins une note. */
export function hasSubgroupGrade(group: WorkGroup): boolean {
  if (!group.selectedGrades) return false;
  return Object.values(group.selectedGrades).some(
    (raw) => selectedPoints(raw) !== null
  );
}
