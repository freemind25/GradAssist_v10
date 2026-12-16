import { describe, expect, it } from 'vitest';

import {
  renameAttendanceStudent,
  renameQuickNotesStudent,
  renameWorkGroupStudent,
} from '@/lib/student-rename';
import type { AttendanceData, QuickNote, WorkGroup } from '@/types';

const NOW = '2026-12-10T10:00:00.000Z';

function note(overrides: Partial<QuickNote> = {}): QuickNote {
  return {
    id: 'qn_1',
    studentName: 'Alice',
    text: 'Bonne participation',
    type: 'positive',
    timestamp: NOW,
    ...overrides,
  };
}

function group(overrides: Partial<WorkGroup> = {}): WorkGroup {
  return {
    id: 'wg_1',
    name: 'Groupe 1',
    color: '#3b82f6',
    studentNames: ['Alice', 'Bob'],
    ...overrides,
  };
}

describe('renommage des données liées à un étudiant', () => {
  it('déplace les présences vers le nouveau nom', () => {
    const attendance: AttendanceData = {
      '2026-12-01': { Alice: 'present', Bob: 'absent' },
      '2026-12-02': { Bob: 'late' },
    };

    const renamed = renameAttendanceStudent(attendance, 'Alice', 'Alice Dupont');

    expect(renamed['2026-12-01']).toEqual({ 'Alice Dupont': 'present', Bob: 'absent' });
    expect(renamed['2026-12-02']).toBe(attendance['2026-12-02']);
  });

  it('garde le statut existant quand le nouveau nom est déjà présent', () => {
    const attendance: AttendanceData = {
      '2026-12-01': { Alice: 'present', 'Alice Dupont': 'absent' },
    };

    const renamed = renameAttendanceStudent(attendance, 'Alice', 'Alice Dupont');

    expect(renamed['2026-12-01']).toEqual({ 'Alice Dupont': 'present' });
  });

  it('ne touche pas les présences sans changement', () => {
    const attendance: AttendanceData = { '2026-12-01': { Bob: 'present' } };

    expect(renameAttendanceStudent(attendance, 'Alice', 'Alice Dupont')).toBe(attendance);
    expect(renameAttendanceStudent(attendance, 'Alice', '  ')).toBe(attendance);
  });

  it('rattache les notes rapides au nouveau nom', () => {
    const notes = [note(), note({ id: 'qn_2', studentName: 'Bob' })];

    const renamed = renameQuickNotesStudent(notes, 'Alice', 'Alice Dupont');

    expect(renamed.map((n) => n.studentName)).toEqual(['Alice Dupont', 'Bob']);
    expect(notes[0].studentName).toBe('Alice');
  });

  it('compare les noms sans les espaces de bord', () => {
    const notes = [note({ studentName: ' Alice ' })];

    const renamed = renameQuickNotesStudent(notes, 'Alice', 'Alice Dupont');

    expect(renamed[0].studentName).toBe('Alice Dupont');
  });

  it('remplace le nom dans les groupes de travail sans doublon', () => {
    const groups = [group(), group({ id: 'wg_2', studentNames: ['Bob'] })];

    const renamed = renameWorkGroupStudent(groups, 'Alice', 'Bob');

    expect(renamed[0].studentNames).toEqual(['Bob']);
    expect(renamed[1]).toBe(groups[1]);
  });

  it('déplace aussi la note individuelle du membre dans son groupe', () => {
    const groups = [group({ memberPoints: { Alice: 12, Bob: 8 } })];

    const renamed = renameWorkGroupStudent(groups, 'Alice', 'Alice Dupont');

    expect(renamed[0].memberPoints).toEqual({ 'Alice Dupont': 12, Bob: 8 });
    expect(groups[0].memberPoints).toEqual({ Alice: 12, Bob: 8 });
  });

  it('renvoie les mêmes tableaux quand rien ne change', () => {
    const notes = [note()];
    const groups = [group()];

    expect(renameQuickNotesStudent(notes, 'Inconnue', 'X')).toBe(notes);
    expect(renameWorkGroupStudent(groups, 'Inconnue', 'X')).toBe(groups);
  });
});
