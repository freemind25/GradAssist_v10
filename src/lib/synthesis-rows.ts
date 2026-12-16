/**
 * Lignes de la synthèse des évaluations (PDF et CSV).
 *
 * - Atelier avec sous-groupes : une ligne par sous-groupe, avec ses étudiants
 *   et la note du sous-groupe.
 * - Sinon, résultats validés : une ligne par étudiant.
 * - Sinon : ancienne liste des évaluations de la session.
 */

import type { EvaluationData } from '@/types';
import { normalizeStudentName } from '@/lib/student-name';
import { findStudentResult, resultGradeOutOf20 } from '@/lib/student-grades';
import { computeSubgroupPoints, hasSubgroupGrade } from '@/lib/subgroup-grades';

export interface SynthesisRow {
  number: number;
  group: string;
  students: string;
  teachers: string;
  project: string;
  level: string;
  specialty: string;
  session: string;
  year: string;
  /** Note sur le barème de la synthèse, ou null si aucune note. */
  grade: number | null;
}

export interface SynthesisRowsParams {
  allEvaluations: EvaluationData[];
  maxTotalPoints: number;
  moduleName: string;
  evaluationData?: EvaluationData;
}

function roundTo2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function buildSynthesisRows({
  allEvaluations,
  evaluationData,
}: SynthesisRowsParams): SynthesisRow[] {
  const source = evaluationData ?? allEvaluations[0];
  if (!source) return [];

  const base = {
    teachers: source.teacherNames?.filter((n) => n.trim()).join(' & ') || 'N/A',
    project: source.projectName || 'N/A',
    level: source.studyLevel ? `${source.studyLevel} - ${source.studySubLevel}` : 'N/A',
    specialty: source.masterSpecialty || source.departmentName || 'N/A',
    session: source.session || 'N/A',
    year: source.academicYear || 'N/A',
  };

  const groups = source.workGroups ?? [];
  const criteria = source.criteria ?? [];

  if (groups.length > 0) {
    const rows: SynthesisRow[] = [];
    const groupedKeys = new Set<string>();

    groups.forEach((group, index) => {
      const groupPoints = computeSubgroupPoints(group.selectedGrades, criteria);
      const graded = hasSubgroupGrade(group);
      const students = group.studentNames
        .map((name) => {
          groupedKeys.add(normalizeStudentName(name));
          const individual = group.memberPoints?.[name];
          return typeof individual === 'number' && Number.isFinite(individual)
            ? `${name} (${individual.toFixed(2)})`
            : name;
        })
        .join('\n');

      rows.push({
        number: index + 1,
        group: group.name,
        students: students || '—',
        ...base,
        grade: graded ? roundTo2(groupPoints) : null,
      });
    });

    const ungrouped = (source.studentNames ?? [])
      .map((name) => name.trim())
      .filter(Boolean)
      .filter((name) => !groupedKeys.has(normalizeStudentName(name)));

    if (ungrouped.length > 0) {
      const students = ungrouped
        .map((name) => {
          const result = findStudentResult(source.studentResults ?? [], name);
          const grade = result ? resultGradeOutOf20(result) : null;
          return grade === null ? name : `${name} (${grade.toFixed(2)})`;
        })
        .join('\n');
      rows.push({
        number: rows.length + 1,
        group: 'Hors groupe',
        students,
        ...base,
        grade: null,
      });
    }

    return rows;
  }

  const results = source.studentResults ?? [];
  if (results.length > 0) {
    return results.map((result, index) => ({
      number: index + 1,
      group: '',
      students: result.studentName,
      ...base,
      grade: resultGradeOutOf20(result),
    }));
  }

  return allEvaluations.map((evaluation, index) => ({
    number: index + 1,
    group: '',
    students: evaluation.studentNames.filter((n) => n.trim()).join(' & ') || 'N/A',
    teachers: evaluation.teacherNames.filter((n) => n.trim()).join(' & ') || 'N/A',
    project: evaluation.projectName || 'N/A',
    level: evaluation.studyLevel ? `${evaluation.studyLevel} - ${evaluation.studySubLevel}` : 'N/A',
    specialty: evaluation.masterSpecialty || 'N/A',
    session: evaluation.session || 'N/A',
    year: evaluation.academicYear || 'N/A',
    grade:
      typeof evaluation.totalPoints === 'number' && Number.isFinite(evaluation.totalPoints)
        ? roundTo2(evaluation.totalPoints)
        : null,
  }));
}

