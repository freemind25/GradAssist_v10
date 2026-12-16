import { describe, expect, it } from 'vitest';

import {
  buildSubgroupStudentResults,
  computeSubgroupPoints,
  mergeSubgroupStudentResults,
  pruneCriterionFromWorkGroups,
  removeStudentFromWorkGroups,
} from '@/lib/subgroup-grades';
import { removeStudentResult, renameStudentResult } from '@/lib/student-grades';
import { renameWorkGroupStudent } from '@/lib/student-rename';
import type { Criterion, EvaluationData, StudentResult, WorkGroup } from '@/types';

const NOW = '2026-12-16T10:00:00.000Z';

const criteria: Criterion[] = [
  { id: 'oral', name: 'Présentation orale', coefficient: 4 },
  { id: 'poster', name: 'Présentation affichée', coefficient: 4 },
];

type FlowState = Pick<EvaluationData, 'studentNames' | 'studentResults'>;

function state(overrides: Partial<FlowState> = {}): FlowState {
  return {
    studentNames: ['Alice', 'Bob', 'Chloe'],
    studentResults: [],
    ...overrides,
  };
}

function group(overrides: Partial<WorkGroup> = {}): WorkGroup {
  return {
    id: 'wg_1',
    name: 'Groupe 1',
    color: '#3b82f6',
    studentNames: ['Alice', 'Bob'],
    selectedGrades: { oral: '3.5', poster: '3.0' },
    memberPoints: { Bob: 5 },
    ...overrides,
  };
}

function result(studentName: string, totalPoints: number): StudentResult {
  return {
    id: `res_${studentName}`,
    studentName,
    moduleType: 'atelier',
    totalPoints,
    maxPoints: 20,
    savedAt: NOW,
  };
}

describe('parcours d’enregistrement des résultats de sous-groupes', () => {
  it('ne perd pas un résultat récent quand l’écran a un état périmé', () => {
    // L'écran a été rendu avec une liste vide, mais un résultat a été
    // enregistré entre-temps dans l'état courant.
    const current = state({ studentResults: [result('Chloe', 12)] });
    const groupResults = buildSubgroupStudentResults({
      group: group(),
      criteria,
      maxPoints: 20,
      now: NOW,
    });

    const merged = mergeSubgroupStudentResults(current, groupResults);

    expect(merged.map((r) => r.studentName).sort()).toEqual(['Alice', 'Bob', 'Chloe']);
    expect(merged.find((r) => r.studentName === 'Chloe')?.totalPoints).toBe(12);
    expect(merged.find((r) => r.studentName === 'Alice')?.totalPoints).toBe(6.5);
    expect(merged.find((r) => r.studentName === 'Bob')?.totalPoints).toBe(5);
  });

  it('suit le renommage d’un étudiant sans créer de doublon', () => {
    let groups = [group()];
    let current = state({
      studentNames: ['Alice Dupont', 'Bob', 'Chloe'],
      studentResults: [result('Alice', 6.5)],
    });

    groups = renameWorkGroupStudent(groups, 'Alice', 'Alice Dupont');
    current = {
      ...current,
      studentResults: renameStudentResult(current.studentResults ?? [], 'Alice', 'Alice Dupont'),
    };

    const merged = mergeSubgroupStudentResults(
      current,
      buildSubgroupStudentResults({ group: groups[0], criteria, maxPoints: 20, now: NOW })
    );

    expect(merged.filter((r) => r.studentName === 'Alice')).toHaveLength(0);
    expect(merged.filter((r) => r.studentName === 'Alice Dupont')).toHaveLength(1);
    expect(groups[0].studentNames).toEqual(['Alice Dupont', 'Bob']);
    expect(groups[0].memberPoints).toEqual({ Bob: 5 });
  });

  it('retire un étudiant supprimé du sous-groupe et ignore son résultat périmé', () => {
    const groups = removeStudentFromWorkGroups([group()], 'Bob');
    expect(groups[0].studentNames).toEqual(['Alice']);
    expect(groups[0].memberPoints).toEqual({});

    // Un résultat construit avant la suppression contient encore Bob : la
    // fusion dans l'état courant l'ignore.
    const staleResults = buildSubgroupStudentResults({
      group: group(),
      criteria,
      maxPoints: 20,
      now: NOW,
    });
    const deletedState = state({
      studentNames: ['Alice', 'Chloe'],
      studentResults: [result('Bob', 5)],
    });
    const cleanedResults = removeStudentResult(deletedState.studentResults ?? [], 'Bob');
    const merged = mergeSubgroupStudentResults(
      { ...deletedState, studentResults: cleanedResults },
      staleResults
    );

    expect(merged.map((r) => r.studentName)).toEqual(['Alice']);
  });

  it('retire un critère supprimé des grilles et recalcule la note du sous-groupe', () => {
    const remaining = criteria.filter((c) => c.id !== 'poster');
    const groups = pruneCriterionFromWorkGroups([group()], 'poster');

    expect(groups[0].selectedGrades).toEqual({ oral: '3.5' });
    expect(computeSubgroupPoints(groups[0].selectedGrades, remaining)).toBe(3.5);

    const merged = mergeSubgroupStudentResults(
      state({ studentNames: ['Alice', 'Chloe'] }),
      buildSubgroupStudentResults({
        group: groups[0],
        criteria: remaining,
        maxPoints: 20,
        now: NOW,
      })
    );

    expect(merged.find((r) => r.studentName === 'Alice')?.totalPoints).toBe(3.5);
  });
});
