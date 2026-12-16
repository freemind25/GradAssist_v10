/**
 * Notes par étudiant : modèle partagé par le PV, les exports « Matière
 * classique » et la détection des étudiants à risque.
 *
 * Un `StudentResult` est le résultat validé d'un étudiant, conservé avec le
 * module. Ce fichier contient les seuls calculs de note et la migration des
 * sauvegardes antérieures, sans dépendre de React.
 */

import type {
  Criterion,
  ModuleType,
  StudentResult,
  StudentResultCriterion,
} from '@/types';
import { normalizeStudentName } from '@/lib/student-name';

/** Barème de référence des notes affichées. */
export const GRADE_MAX = 20;

/** Poids par défaut du contrôle continu, en pourcentage. */
export const DEFAULT_CA_WEIGHT = 40;

/**
 * Date des résultats migrés dont la date d'origine est inconnue. Constante,
 * pour que la migration produise toujours la même sortie.
 */
export const UNKNOWN_SAVED_AT = new Date(0).toISOString();

const MODULE_TYPES: ModuleType[] = ['atelier', 'standard', 'mooc'];

function roundTo2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Ramène une note dans l'intervalle 0..max. `NaN` devient 0. */
export function clampGrade(value: number, max = GRADE_MAX): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(value, 0), max);
}

/** Note finale d'une matière classique : CC × poids + examen × (1 − poids). */
export function computeStandardFinalGrade(
  continuousAssessment: number,
  exam: number,
  weight = DEFAULT_CA_WEIGHT
): number {
  const safeWeight = Number.isFinite(weight)
    ? Math.min(Math.max(weight, 0), 100)
    : DEFAULT_CA_WEIGHT;
  const cc = clampGrade(continuousAssessment);
  const examGrade = clampGrade(exam);
  return roundTo2(
    (cc * safeWeight) / 100 + (examGrade * (100 - safeWeight)) / 100
  );
}

/**
 * Note ramenée sur 20, ou `null` si le résultat n'a pas de note exploitable.
 * Le barème d'atelier peut différer : on normalise toujours sur 20.
 */
export function resultGradeOutOf20(result: StudentResult): number | null {
  if (typeof result.totalPoints !== 'number' || !Number.isFinite(result.totalPoints)) {
    return null;
  }
  const max = result.maxPoints > 0 ? result.maxPoints : GRADE_MAX;
  return roundTo2(clampGrade((result.totalPoints / max) * GRADE_MAX));
}

function normalizeCriteria(raw: unknown): StudentResultCriterion[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const criteria: StudentResultCriterion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<StudentResultCriterion>;
    if (typeof candidate.criterionId !== 'string' || typeof candidate.name !== 'string') {
      continue;
    }
    criteria.push({
      criterionId: candidate.criterionId,
      name: candidate.name,
      coefficient:
        typeof candidate.coefficient === 'number' && Number.isFinite(candidate.coefficient)
          ? candidate.coefficient
          : 0,
      grade: typeof candidate.grade === 'string' ? candidate.grade : '',
      points:
        typeof candidate.points === 'number' && Number.isFinite(candidate.points)
          ? candidate.points
          : 0,
    });
  }
  return criteria.length > 0 ? criteria : undefined;
}

/**
 * Complète un résultat lu d'une sauvegarde ou du stockage local.
 * Utilisé par la migration de format : les champs absents reçoivent une
 * valeur sûre, et la note d'une matière classique est recalculée si besoin.
 */
export function normalizeStudentResult(
  raw: unknown,
  fallbackType: ModuleType,
  now: string,
  idFallback = 'res_migre'
): StudentResult | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as Partial<StudentResult>;
  const studentName =
    typeof candidate.studentName === 'string' ? candidate.studentName.trim() : '';
  if (!studentName) return null;

  const moduleType = MODULE_TYPES.includes(candidate.moduleType as ModuleType)
    ? (candidate.moduleType as ModuleType)
    : fallbackType;

  const continuousAssessment =
    typeof candidate.continuousAssessment === 'number' &&
    Number.isFinite(candidate.continuousAssessment)
      ? clampGrade(candidate.continuousAssessment)
      : undefined;
  const exam =
    typeof candidate.exam === 'number' && Number.isFinite(candidate.exam)
      ? clampGrade(candidate.exam)
      : undefined;
  const continuousAssessmentWeight =
    typeof candidate.continuousAssessmentWeight === 'number' &&
    Number.isFinite(candidate.continuousAssessmentWeight)
      ? Math.min(Math.max(candidate.continuousAssessmentWeight, 0), 100)
      : moduleType === 'atelier'
        ? undefined
        : DEFAULT_CA_WEIGHT;

  const maxPoints =
    typeof candidate.maxPoints === 'number' &&
    Number.isFinite(candidate.maxPoints) &&
    candidate.maxPoints > 0
      ? candidate.maxPoints
      : GRADE_MAX;

  let totalPoints =
    typeof candidate.totalPoints === 'number' && Number.isFinite(candidate.totalPoints)
      ? candidate.totalPoints
      : undefined;
  if (totalPoints === undefined) {
    totalPoints =
      moduleType !== 'atelier' && continuousAssessment !== undefined && exam !== undefined
        ? computeStandardFinalGrade(
            continuousAssessment,
            exam,
            continuousAssessmentWeight ?? DEFAULT_CA_WEIGHT
          )
        : 0;
  }

  return {
    id:
      typeof candidate.id === 'string' && candidate.id.length > 0
        ? candidate.id
        : idFallback,
    studentName,
    moduleType,
    totalPoints,
    maxPoints,
    criteria: normalizeCriteria(candidate.criteria),
    continuousAssessment,
    exam,
    continuousAssessmentWeight,
    savedAt:
      typeof candidate.savedAt === 'string' && candidate.savedAt.length > 0
        ? candidate.savedAt
        : now,
  };
}

/** Complète une liste de résultats et supprime les doublons de nom. */
export function normalizeStudentResults(
  raw: unknown,
  fallbackType: ModuleType,
  now: string
): StudentResult[] {
  if (!Array.isArray(raw)) return [];
  const byName = new Map<string, StudentResult>();
  raw.forEach((item, index) => {
    const result = normalizeStudentResult(item, fallbackType, now, `res_migre_${index + 1}`);
    // Le dernier résultat d'un même étudiant fait foi.
    if (result) byName.set(result.studentName, result);
  });
  return Array.from(byName.values());
}

/**
 * Résultat d'un étudiant, par nom exact (espaces de bord retirés).
 * Si aucun nom exact ne correspond, la comparaison ignore la casse et les
 * espaces multiples : une note enregistrée n'est plus perdue pour « telli »
 * face à « Telli ».
 */
export function findStudentResult(
  results: StudentResult[],
  studentName: string
): StudentResult | undefined {
  const target = studentName.trim();
  const exact = results.find((result) => result.studentName.trim() === target);
  if (exact) return exact;
  const key = normalizeStudentName(studentName);
  if (!key) return undefined;
  return results.find((result) => normalizeStudentName(result.studentName) === key);
}

/**
 * Renomme le résultat d'un étudiant pour conserver sa note. Le nom est
 * comparé sans les espaces de bord. Si un résultat porte déjà le nouveau nom,
 * il est remplacé par le résultat renommé : le renommage fait foi.
 */
export function renameStudentResult(
  results: StudentResult[],
  previousName: string,
  nextName: string
): StudentResult[] {
  const from = previousName.trim();
  const to = nextName.trim();
  if (!from || !to || from === to) return results;

  const matches = results.filter((result) => result.studentName.trim() === from);
  // Aucun résultat ou plusieurs candidats : on ne devine pas.
  if (matches.length !== 1) return results;

  const kept = results.filter((result) => {
    const name = result.studentName.trim();
    return name !== from && name !== to;
  });
  return [...kept, { ...matches[0], studentName: to }];
}

/** Ajoute un résultat, ou remplace celui du même étudiant. */
export function upsertStudentResult(
  results: StudentResult[],
  result: StudentResult
): StudentResult[] {
  const target = result.studentName.trim();
  const others = results.filter((item) => item.studentName.trim() !== target);
  return [...others, result];
}

/** Retire le résultat d'un étudiant supprimé. Renvoie le tableau d'origine si absent. */
export function removeStudentResult(
  results: StudentResult[],
  studentName: string
): StudentResult[] {
  const target = studentName.trim();
  if (!target) return results;
  const next = results.filter((result) => result.studentName.trim() !== target);
  return next.length === results.length ? results : next;
}

export interface StandardStudentResultInput {
  studentName: string;
  continuousAssessment: number;
  exam: number;
  continuousAssessmentWeight?: number;
  moduleType?: ModuleType;
  id?: string;
  now?: string;
}

/** Construit le résultat d'un étudiant pour une matière classique / MOOC. */
export function buildStandardStudentResult({
  studentName,
  continuousAssessment,
  exam,
  continuousAssessmentWeight = DEFAULT_CA_WEIGHT,
  moduleType = 'standard',
  id,
  now = new Date().toISOString(),
}: StandardStudentResultInput): StudentResult {
  const cc = clampGrade(continuousAssessment);
  const examGrade = clampGrade(exam);
  const weight = Math.min(Math.max(continuousAssessmentWeight, 0), 100);
  return {
    id: id ?? `res_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    studentName: studentName.trim(),
    moduleType,
    totalPoints: computeStandardFinalGrade(cc, examGrade, weight),
    maxPoints: GRADE_MAX,
    continuousAssessment: cc,
    exam: examGrade,
    continuousAssessmentWeight: weight,
    savedAt: now,
  };
}

/** Champs d'une ancienne évaluation, avant l'ajout des résultats par étudiant. */
export interface LegacyEvaluationShape {
  studentNames?: string[];
  selectedGrades?: Record<string, string | undefined>;
  totalPoints?: number;
  criteria?: Criterion[];
  continuousAssessmentGrade?: number;
  examGrade?: number;
  continuousAssessmentWeight?: number;
  studentResults?: unknown;
}

/**
 * Migration du format de sauvegarde (version 1 → 2).
 *
 * - Des résultats existent : ils sont complétés, jamais remplacés.
 * - Aucun résultat, mais une ancienne évaluation validée : un résultat est
 *   reconstruit pour les étudiants concernés. La note globale d'une matière
 *   classique ne concerne qu'un seul étudiant ; pour une classe, elle n'est
 *   pas recopiée sur chaque nom.
 */
export function migrateStudentResults(
  data: LegacyEvaluationShape,
  moduleType: ModuleType,
  now = UNKNOWN_SAVED_AT
): StudentResult[] {
  const existing = normalizeStudentResults(data.studentResults, moduleType, now);
  if (existing.length > 0) return existing;

  const names = (data.studentNames ?? [])
    .map((name) => name.trim())
    .filter(Boolean);
  if (names.length === 0) return [];

  if (moduleType === 'atelier') {
    const criteria = data.criteria ?? [];
    const hasGrade = criteria.some((criterion) => {
      const grade = data.selectedGrades?.[criterion.id];
      return typeof grade === 'string' && grade !== '' && grade !== '__NONE__';
    });
    const totalPoints =
      typeof data.totalPoints === 'number' && Number.isFinite(data.totalPoints)
        ? data.totalPoints
        : 0;
    if (!hasGrade && totalPoints <= 0) return [];

    const details: StudentResultCriterion[] = criteria.map((criterion) => {
      const raw = data.selectedGrades?.[criterion.id];
      const hasValue = typeof raw === 'string' && raw !== '' && raw !== '__NONE__';
      const points = hasValue ? Number.parseFloat(raw as string) : 0;
      return {
        criterionId: criterion.id,
        name: criterion.name,
        coefficient: criterion.coefficient,
        grade: hasValue ? (raw as string) : '',
        points: Number.isFinite(points) ? points : 0,
      };
    });

    return [
      {
        id: 'res_legacy_1',
        studentName: names.join(' & '),
        moduleType,
        totalPoints,
        maxPoints: GRADE_MAX,
        criteria: details.length > 0 ? details : undefined,
        savedAt: now,
      },
    ];
  }

  // Matière classique : une seule note globale, donc un seul étudiant.
  if (names.length !== 1) return [];
  if (
    typeof data.continuousAssessmentGrade !== 'number' &&
    typeof data.examGrade !== 'number'
  ) {
    return [];
  }

  return [
    buildStandardStudentResult({
      studentName: names[0],
      continuousAssessment: data.continuousAssessmentGrade ?? 0,
      exam: data.examGrade ?? 0,
      continuousAssessmentWeight: data.continuousAssessmentWeight ?? DEFAULT_CA_WEIGHT,
      moduleType,
      id: 'res_legacy_1',
      now,
    }),
  ];
}
