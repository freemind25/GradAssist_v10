import { describe, expect, it } from 'vitest';

import { deepEqual, mergeModuleDocument } from '@/lib/sync/merge';

function moduleWith(evaluationData: Record<string, unknown>, name = 'Module') {
  return {
    id: 'module_1',
    name,
    type: 'atelier' as const,
    evaluationData,
  };
}

describe('merge — règles de base', () => {
  it('conserve des modifications non concurrentes sur des champs différents', () => {
    const base = moduleWith({
      attendance: { '2024-05-21': { Alice: 'present' } },
      selectedGrades: { oral: '3' },
    });
    const local = moduleWith({
      attendance: { '2024-05-21': { Alice: 'present' } },
      selectedGrades: { oral: '4' },
    });
    const server = moduleWith({
      attendance: { '2024-05-21': { Alice: 'absent' } },
      selectedGrades: { oral: '3' },
    });

    const { document, conflicts } = mergeModuleDocument({
      base,
      local,
      server,
      preferLocal: true,
    });

    expect(conflicts).toEqual([]);
    expect(document.evaluationData.selectedGrades).toEqual({ oral: '4' });
    expect(document.evaluationData.attendance).toEqual({
      '2024-05-21': { Alice: 'absent' },
    });
  });

  it('prend la version serveur quand seul le serveur a changé', () => {
    const base = moduleWith({ projectName: 'A' });
    const local = moduleWith({ projectName: 'A' });
    const server = moduleWith({ projectName: 'B' });

    const { document, conflicts } = mergeModuleDocument({
      base,
      local,
      server,
      preferLocal: true,
    });

    expect(document.evaluationData.projectName).toBe('B');
    expect(conflicts).toEqual([]);
  });

  it('fusionne les présences non chevauchantes par couple (date, étudiant)', () => {
    const base = moduleWith({ attendance: {} });
    const local = moduleWith({ attendance: { '2024-05-12': { Alice: 'present' } } });
    const server = moduleWith({ attendance: { '2024-05-13': { Bob: 'late' } } });

    const { document, conflicts } = mergeModuleDocument({
      base,
      local,
      server,
      preferLocal: true,
    });

    expect(conflicts).toEqual([]);
    expect(document.evaluationData.attendance).toEqual({
      '2024-05-12': { Alice: 'present' },
      '2024-05-13': { Bob: 'late' },
    });
  });

  it('arbitre une même case de présence modifiée des deux côtés et signale le conflit', () => {
    const base = moduleWith({ attendance: { '2024-05-21': { Alice: 'present' } } });
    const local = moduleWith({ attendance: { '2024-05-21': { Alice: 'absent' } } });
    const server = moduleWith({ attendance: { '2024-05-21': { Alice: 'late' } } });

    const localWins = mergeModuleDocument({ base, local, server, preferLocal: true });
    expect(localWins.document.evaluationData.attendance).toEqual({
      '2024-05-21': { Alice: 'absent' },
    });
    expect(localWins.conflicts.length).toBe(1);
    expect(localWins.conflicts[0]).toContain('attendance');

    const serverWins = mergeModuleDocument({ base, local, server, preferLocal: false });
    expect(serverWins.document.evaluationData.attendance).toEqual({
      '2024-05-21': { Alice: 'late' },
    });
    expect(serverWins.conflicts.length).toBe(1);
  });

  it('fait l’union des tableaux par `id` et arbitre un même id modifié', () => {
    const base = moduleWith({ thesisStudents: [{ id: 's1', title: 'Sujet A' }] });
    const local = moduleWith({
      thesisStudents: [
        { id: 's1', title: 'Sujet A' },
        { id: 's2', title: 'Sujet local' },
      ],
    });
    const server = moduleWith({
      thesisStudents: [
        { id: 's1', title: 'Sujet A' },
        { id: 's3', title: 'Sujet serveur' },
      ],
    });

    const { document, conflicts } = mergeModuleDocument({
      base,
      local,
      server,
      preferLocal: true,
    });

    const students = document.evaluationData.thesisStudents as { id: string }[];
    expect(students.map((student) => student.id)).toEqual(['s1', 's2', 's3']);
    expect(conflicts).toEqual([]);
  });

  it('fait l’union ordonnée des noms sans doublon', () => {
    const base = moduleWith({ studentNames: ['Alice'] });
    const local = moduleWith({ studentNames: ['Alice', 'Bob'] });
    const server = moduleWith({ studentNames: ['Alice', 'Chloé'] });

    const { document } = mergeModuleDocument({ base, local, server, preferLocal: true });

    expect(document.evaluationData.studentNames).toEqual(['Alice', 'Bob', 'Chloé']);
  });

  it('applique la version serveur quand la base est inconnue', () => {
    const local = moduleWith({ projectName: 'local' });
    const server = moduleWith({ projectName: 'serveur' });

    const { document, conflicts } = mergeModuleDocument({
      base: null,
      local,
      server,
      preferLocal: true,
    });

    // Sans base, aucun champ n'est « inchangé » : chaque écart devient un
    // conflit arbitré, mais le document reste exploitable.
    expect(document.evaluationData.projectName).toBe('local');
    expect(conflicts.length).toBeGreaterThan(0);
  });

  it('compare structurellement les objets JSON sans dépendre de l’ordre des clés', () => {
    expect(deepEqual({ a: 1, b: [2, 3] }, { b: [2, 3], a: 1 })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 2 })).toBe(false);
  });
});
