import { describe, expect, it } from 'vitest';

import { normalizeStudentName, splitStudentName } from '@/lib/student-name';
import { findStudentResult } from '@/lib/student-grades';
import {
  buildStudentResultFromWorkGroups,
  buildWorkGroupResults,
  collectEvaluationStudentNames,
  mergeRosterWithWorkGroups,
  resolveStudentResultForDisplay,
} from '@/lib/subgroup-grades';
import { buildSynthesisRows } from '@/lib/synthesis-rows';
import { TARGET_SUM_COEFFICIENTS } from '@/config/grading-config';
import type { Criterion, EvaluationData, StudentResult, WorkGroup } from '@/types';

const NOW = '2026-12-16T10:00:00.000Z';

const criteria: Criterion[] = [
  { id: 'oral', name: 'Présentation orale', coefficient: 4 },
  { id: 'poster', name: 'Présentation affichée', coefficient: 4 },
  { id: 'synthesis', name: 'Esprit de synthèse', coefficient: 3 },
  { id: 'innovation', name: 'Innovation', coefficient: 3 },
  { id: 'peerEval', name: 'Évaluation par les pairs', coefficient: 2 },
  { id: 'objectives', name: 'Objectifs', coefficient: 2 },
  { id: 'fieldTrips', name: 'Sorties', coefficient: 1 },
  { id: 'attendance', name: 'Assiduité', coefficient: 1 },
];

function group(overrides: Partial<WorkGroup> = {}): WorkGroup {
  return {
    id: 'wg_1',
    name: 'Groupe 1',
    color: '#3b82f6',
    studentNames: ['MENNAA Oussama', 'telli'],
    selectedGrades: {
      oral: '4',
      poster: '4',
      synthesis: '3',
      innovation: '3',
      peerEval: '2',
      objectives: '2',
      fieldTrips: '1',
      attendance: '1',
    },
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

function evaluation(overrides: Partial<EvaluationData> = {}): EvaluationData {
  return {
    id: 'eval_1',
    studentNames: ['MENNAA Oussama', 'telli', 'chideckh'],
    projectName: 'Analyse Urbaine',
    studyLevel: 'Licence',
    studySubLevel: 'L2',
    session: 'S3',
    academicYear: '2026-2027',
    universityName: 'Université Salah Boubnider',
    establishmentName: 'IGTU',
    departmentName: 'Gestion des Villes et Urbanisation',
    masterSpecialty: 'Métiers de la ville',
    universityLogo: null,
    teacherNames: ['SADI Messaoud'],
    criteria,
    selectedGrades: {},
    totalPoints: 0,
    attendance: {},
    evaluationSheetTitleComplement: '',
    adminEmail: '',
    thesisStudents: [],
    syllabus: { chapters: [], pdfFileName: null, pdfDataUrl: null },
    quickNotes: [],
    workGroups: [],
    atRiskConfig: { attendanceThreshold: 75, gradeThreshold: 10 },
    tutoringSessions: [],
    studentResults: [],
    ...overrides,
  };
}

describe('noms dans le PV', () => {
  it('met en majuscules un nom à un seul mot', () => {
    expect(splitStudentName('telli')).toEqual({ nom: 'TELLI', prenom: '' });
    expect(splitStudentName('  chideckh  ')).toEqual({ nom: 'CHIDECKH', prenom: '' });
  });

  it('sépare le nom et le prénom avec des espaces multiples', () => {
    expect(splitStudentName('SEGHIRI   Aimen Moudjib')).toEqual({
      nom: 'SEGHIRI',
      prenom: 'Aimen Moudjib',
    });
  });

  it('compare les noms sans tenir compte de la casse ni des espaces', () => {
    expect(normalizeStudentName('  Telli  ')).toBe(normalizeStudentName('TELLI'));
    const results = [result('Telli', 14)];
    expect(findStudentResult(results, ' telli ')?.totalPoints).toBe(14);
    expect(findStudentResult(results, 'TELLI')?.totalPoints).toBe(14);
  });
});

describe('note de secours par sous-groupe', () => {
  it('reconstruit la note d’un membre depuis la grille du sous-groupe', () => {
    const derived = buildStudentResultFromWorkGroups(
      [group()],
      criteria,
      'MENNAA Oussama',
      20,
      NOW
    );
    expect(derived?.totalPoints).toBe(20);
    expect(derived?.maxPoints).toBe(20);
    expect(derived?.moduleType).toBe('atelier');
  });

  it('applique la note individuelle du membre', () => {
    const derived = buildStudentResultFromWorkGroups(
      [group({ memberPoints: { telli: 15 } })],
      criteria,
      'TELLI',
      20,
      NOW
    );
    expect(derived?.totalPoints).toBe(15);
  });

  it('ne fabrique aucune note si le sous-groupe n’est pas noté', () => {
    expect(
      buildStudentResultFromWorkGroups(
        [group({ selectedGrades: {}, memberPoints: {} })],
        criteria,
        'MENNAA Oussama'
      )
    ).toBeUndefined();
    expect(buildStudentResultFromWorkGroups([group()], criteria, 'Inconnu')).toBeUndefined();
  });

  it('préfère le résultat enregistré au calcul du sous-groupe', () => {
    const data = evaluation({
      workGroups: [group()],
      studentResults: [result('MENNAA Oussama', 12)],
    });
    expect(resolveStudentResultForDisplay(data, 'MENNAA Oussama')?.totalPoints).toBe(12);
    expect(resolveStudentResultForDisplay(data, 'telli')?.totalPoints).toBe(20);
  });
});

describe('liste des étudiants du module', () => {
  it('reprend les membres des sous-groupes quand la liste principale est vide', () => {
    const data = evaluation({
      studentNames: [''],
      workGroups: [
        group({
          studentNames: ['MESSAOUDENE Amani', 'MESSAI Rouia', 'DJEMMAL Hanine', 'LAKROUM Ikhlasse'],
        }),
      ],
      studentResults: [result('telli', 11)],
    });

    expect(collectEvaluationStudentNames(data)).toEqual([
      'MESSAOUDENE Amani',
      'MESSAI Rouia',
      'DJEMMAL Hanine',
      'LAKROUM Ikhlasse',
      'telli',
    ]);
  });

  it('évite les doublons entre liste principale, sous-groupes et résultats', () => {
    const data = evaluation({
      studentNames: ['MENNAA Oussama', 'telli'],
      workGroups: [group({ studentNames: ['TELLI', 'chideckh'] })],
      studentResults: [result('MENNAA Oussama', 12), result('Ancien & Ancienne', 8)],
    });

    expect(collectEvaluationStudentNames(data)).toEqual([
      'MENNAA Oussama',
      'telli',
      'chideckh',
      'Ancien',
      'Ancienne',
    ]);
  });

  it('complète la liste principale avec les membres des sous-groupes', () => {
    const original = ['MENNAA Oussama'];
    const merged = mergeRosterWithWorkGroups(original, [
      group({ studentNames: ['MENNAA Oussama', 'telli'] }),
    ]);
    expect(merged).toEqual(['MENNAA Oussama', 'telli']);

    const unchanged = mergeRosterWithWorkGroups(original, [
      group({ studentNames: ['mennaa oussama'] }),
    ]);
    expect(unchanged).toBe(original);
  });

  it('remplace une liste principale vide par les membres des sous-groupes', () => {
    expect(mergeRosterWithWorkGroups([''], [group({ studentNames: ['telli'] })])).toEqual([
      'telli',
    ]);
  });

  it('enregistre tous les sous-groupes notés en une fois', () => {
    const results = buildWorkGroupResults(
      [
        group({
          studentNames: ['MENNAA Oussama', 'telli'],
          memberPoints: { telli: 15 },
        }),
        group({ id: 'wg_2', name: 'Groupe 2', studentNames: ['chideckh'], selectedGrades: {} }),
        group({ id: 'wg_3', name: 'Groupe 3', studentNames: [], selectedGrades: { oral: '4' } }),
      ],
      criteria,
      20,
      NOW
    );

    expect(results.map((r) => [r.studentName, r.totalPoints])).toEqual([
      ['MENNAA Oussama', 20],
      ['telli', 15],
    ]);
  });
});

describe('lignes de la synthèse', () => {
  it('affiche une ligne par sous-groupe avec ses étudiants et sa note', () => {
    const data = evaluation({
      workGroups: [
        group({
          studentNames: ['MENNAA Oussama', 'MESSAOUDENE Amani'],
          memberPoints: { 'MESSAOUDENE Amani': 14 },
        }),
        group({ id: 'wg_2', name: 'Groupe 2', studentNames: ['telli'], selectedGrades: { oral: '2' } }),
      ],
      studentResults: [result('chideckh', 11)],
    });

    const rows = buildSynthesisRows({
      allEvaluations: [data],
      maxTotalPoints: TARGET_SUM_COEFFICIENTS,
      moduleName: 'Atelier L2',
      evaluationData: data,
    });

    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ number: 1, group: 'Groupe 1', grade: 20 });
    expect(rows[0].students).toContain('MENNAA Oussama');
    expect(rows[0].students).toContain('MESSAOUDENE Amani (14.00)');
    expect(rows[1]).toMatchObject({ number: 2, group: 'Groupe 2', grade: 2 });
    // L'étudiant sans sous-groupe garde sa note enregistrée.
    expect(rows[2]).toMatchObject({ number: 3, group: 'Hors groupe' });
    expect(rows[2].students).toContain('chideckh (11.00)');
  });

  it('liste les résultats enregistrés quand aucun sous-groupe n’existe', () => {
    const data = evaluation({ studentResults: [result('telli', 14), result('chideckh', 9)] });
    const rows = buildSynthesisRows({
      allEvaluations: [],
      maxTotalPoints: TARGET_SUM_COEFFICIENTS,
      moduleName: 'Atelier L2',
      evaluationData: data,
    });

    expect(rows.map((r) => [r.number, r.students, r.grade])).toEqual([
      [1, 'telli', 14],
      [2, 'chideckh', 9],
    ]);
  });

  it('garde l’ancienne liste quand aucune note par étudiant n’existe', () => {
    const data = evaluation({ totalPoints: 13 });
    const rows = buildSynthesisRows({
      allEvaluations: [data],
      maxTotalPoints: TARGET_SUM_COEFFICIENTS,
      moduleName: 'Atelier L2',
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].grade).toBe(13);
    expect(rows[0].students).toContain('MENNAA Oussama');
  });
});
