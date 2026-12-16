import { describe, expect, it } from 'vitest';

import {
  buildSubgroupStudentResults,
  computeSubgroupPoints,
  hasSubgroupGrade,
  resolveMemberPoints,
} from '@/lib/subgroup-grades';
import type { Criterion, WorkGroup } from '@/types';

const NOW = '2026-12-16T10:00:00.000Z';

const criteria: Criterion[] = [
  { id: 'oral', name: 'Présentation orale', coefficient: 4 },
  { id: 'poster', name: 'Présentation affichée', coefficient: 4 },
];

function group(overrides: Partial<WorkGroup> = {}): WorkGroup {
  return {
    id: 'wg_1',
    name: 'Groupe 1',
    color: '#3b82f6',
    studentNames: ['Alice', 'Bob'],
    selectedGrades: { oral: '3.5', poster: '3.0' },
    ...overrides,
  };
}

describe('évaluation des sous-groupes', () => {
  it('calcule la somme des points du sous-groupe', () => {
    expect(computeSubgroupPoints({ oral: '3.5', poster: '3.0' }, criteria)).toBe(6.5);
  });

  it('ignore les critères non notés', () => {
    expect(computeSubgroupPoints({ oral: '4.0', poster: '__NONE__' }, criteria)).toBe(4);
    expect(computeSubgroupPoints(undefined, criteria)).toBe(0);
  });

  it('utilise la note du groupe par défaut pour chaque membre', () => {
    const g = group();
    expect(resolveMemberPoints(g, 'Alice', 6.5)).toBe(6.5);
  });

  it('applique la note individuelle du membre quand elle existe', () => {
    const g = group({ memberPoints: { Bob: 4 } });
    expect(resolveMemberPoints(g, 'Bob', 6.5)).toBe(4);
    expect(resolveMemberPoints(g, 'Alice', 6.5)).toBe(6.5);
  });

  it('construit un résultat validé par membre avec des notes différentes', () => {
    const g = group({ memberPoints: { Bob: 4 } });
    const results = buildSubgroupStudentResults({
      group: g,
      criteria,
      maxPoints: 20,
      now: NOW,
    });

    expect(results).toHaveLength(2);
    expect(results.map((r) => r.studentName)).toEqual(['Alice', 'Bob']);
    expect(results.map((r) => r.totalPoints)).toEqual([6.5, 4]);
    results.forEach((result) => {
      expect(result.moduleType).toBe('atelier');
      expect(result.maxPoints).toBe(20);
      expect(result.savedAt).toBe(NOW);
      expect(result.criteria?.map((c) => c.points)).toEqual([3.5, 3]);
    });
  });

  it('indique si la grille du sous-groupe contient une note', () => {
    expect(hasSubgroupGrade(group())).toBe(true);
    expect(hasSubgroupGrade(group({ selectedGrades: { oral: '__NONE__' } }))).toBe(false);
    expect(hasSubgroupGrade(group({ selectedGrades: undefined }))).toBe(false);
  });
});
