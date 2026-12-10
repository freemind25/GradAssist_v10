import { describe, expect, it } from 'vitest';

import {
  buildStandardStudentResult,
  clampGrade,
  computeStandardFinalGrade,
  findStudentResult,
  migrateStudentResults,
  normalizeStudentResults,
  renameStudentResult,
  resultGradeOutOf20,
  upsertStudentResult,
} from '@/lib/student-grades';
import type { StudentResult } from '@/types';

const NOW = '2026-12-10T10:00:00.000Z';

function legacyStandardResult(overrides: Partial<StudentResult> = {}): StudentResult {
  return {
    id: 'res_1',
    studentName: 'Alice',
    moduleType: 'standard',
    totalPoints: 11.6,
    maxPoints: 20,
    continuousAssessment: 14,
    exam: 10,
    continuousAssessmentWeight: 40,
    savedAt: NOW,
    ...overrides,
  };
}

describe('calcul des notes', () => {
  it('applique la pondération CC / examen', () => {
    expect(computeStandardFinalGrade(14, 10, 40)).toBe(11.6);
    expect(computeStandardFinalGrade(20, 20, 30)).toBe(20);
  });

  it('ramène les notes hors barème dans 0..20', () => {
    expect(clampGrade(25)).toBe(20);
    expect(clampGrade(-3)).toBe(0);
    expect(clampGrade(Number.NaN)).toBe(0);
    expect(computeStandardFinalGrade(25, -3, 50)).toBe(10);
  });

  it("ramène la note d'un résultat sur 20", () => {
    expect(resultGradeOutOf20(legacyStandardResult())).toBe(11.6);
    // Barème d'atelier différent : 30 points sur 40 valent 15 sur 20.
    expect(
      resultGradeOutOf20(
        legacyStandardResult({ moduleType: 'atelier', totalPoints: 30, maxPoints: 40 })
      )
    ).toBe(15);
  });

  it("ne renvoie aucune note si le résultat n'en porte pas", () => {
    expect(
      resultGradeOutOf20(
        legacyStandardResult({ totalPoints: Number.NaN })
      )
    ).toBeNull();
  });
});

describe('résultats par étudiant', () => {
  it('remplace le résultat du même étudiant au lieu de le dupliquer', () => {
    const first = buildStandardStudentResult({
      studentName: 'Alice',
      continuousAssessment: 10,
      exam: 10,
      now: NOW,
      id: 'res_a',
    });
    const second = buildStandardStudentResult({
      studentName: 'Alice',
      continuousAssessment: 16,
      exam: 12,
      now: NOW,
      id: 'res_b',
    });

    const results = upsertStudentResult(upsertStudentResult([], first), second);

    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('res_b');
    expect(findStudentResult(results, '  Alice  ')?.id).toBe('res_b');
  });

  it('complète un ancien résultat sans moduleType ni totalPoints', () => {
    const [result] = normalizeStudentResults(
      [
        {
          id: 'ancien',
          studentName: 'Bob',
          continuousAssessment: 12,
          exam: 8,
          continuousAssessmentWeight: 50,
        },
      ],
      'standard',
      NOW
    );

    expect(result.moduleType).toBe('standard');
    expect(result.maxPoints).toBe(20);
    expect(result.totalPoints).toBe(10);
    expect(result.savedAt).toBe(NOW);
  });

  it("garde le dernier résultat quand deux entrées portent le même nom", () => {
    const results = normalizeStudentResults(
      [
        { studentName: 'Alice', totalPoints: 8 },
        { studentName: 'Alice', totalPoints: 15 },
      ],
      'atelier',
      NOW
    );

    expect(results).toHaveLength(1);
    expect(results[0].totalPoints).toBe(15);
  });
});

describe('migration du format de sauvegarde', () => {
  it('reconstruit le résultat d’un atelier validé avant les notes par étudiant', () => {
    const results = migrateStudentResults(
      {
        studentNames: ['Alice', 'Bob'],
        totalPoints: 15,
        selectedGrades: { oral: '4', poster: '3' },
        criteria: [
          { id: 'oral', name: 'Présentation orale', coefficient: 4 },
          { id: 'poster', name: 'Présentation Affichée', coefficient: 4 },
        ],
      },
      'atelier',
      NOW
    );

    expect(results).toHaveLength(1);
    expect(results[0].studentName).toBe('Alice & Bob');
    expect(results[0].totalPoints).toBe(15);
    expect(results[0].criteria?.map((c) => c.points)).toEqual([4, 3]);
  });

  it('ne crée aucun résultat si l’atelier n’a pas de note', () => {
    expect(
      migrateStudentResults(
        { studentNames: ['Alice'], totalPoints: 0, selectedGrades: {} },
        'atelier',
        NOW
      )
    ).toEqual([]);
  });

  it('reconstruit la note d’une matière classique à un seul étudiant', () => {
    const results = migrateStudentResults(
      {
        studentNames: ['Alice'],
        continuousAssessmentGrade: 14,
        examGrade: 10,
        continuousAssessmentWeight: 40,
      },
      'standard',
      NOW
    );

    expect(results).toHaveLength(1);
    expect(results[0].totalPoints).toBe(11.6);
  });

  it('ne recopie pas une note de classe sur chaque étudiant', () => {
    expect(
      migrateStudentResults(
        {
          studentNames: ['Alice', 'Bob'],
          continuousAssessmentGrade: 14,
          examGrade: 10,
        },
        'standard',
        NOW
      )
    ).toEqual([]);
  });

  it('produit la même sortie à chaque passage', () => {
    const data = {
      studentNames: ['Alice', 'Bob'],
      totalPoints: 15,
      selectedGrades: { oral: '4' },
      criteria: [{ id: 'oral', name: 'Présentation orale', coefficient: 4 }],
    };

    expect(migrateStudentResults(data, 'atelier')).toEqual(
      migrateStudentResults(data, 'atelier')
    );
  });

  it('renomme un étudiant sans perdre sa note', () => {
    const result = legacyStandardResult({ id: 'res_1', studentName: 'Alice' });
    const bob = legacyStandardResult({ id: 'res_2', studentName: 'Bob', totalPoints: 15 });

    const renamed = renameStudentResult([result, bob], 'Alice', 'Alice Dupont');

    expect(renamed).toHaveLength(2);
    expect(findStudentResult(renamed, 'Alice Dupont')?.totalPoints).toBe(11.6);
    expect(findStudentResult(renamed, 'Alice')).toBeUndefined();
    expect(findStudentResult(renamed, 'Bob')?.totalPoints).toBe(15);
  });

  it('ignore un renommage vide ou identique', () => {
    const results = [legacyStandardResult()];

    expect(renameStudentResult(results, 'Alice', '  ')).toBe(results);
    expect(renameStudentResult(results, 'Alice', ' Alice ')).toBe(results);
    expect(renameStudentResult(results, 'Inconnue', 'Alice Dupont')).toBe(results);
  });

  it('remplace un résultat portant déjà le nouveau nom', () => {
    const alice = legacyStandardResult({ id: 'res_1', studentName: 'Alice', totalPoints: 8 });
    const target = legacyStandardResult({ id: 'res_2', studentName: 'Alice Dupont', totalPoints: 16 });

    const renamed = renameStudentResult([alice, target], 'Alice', 'Alice Dupont');

    expect(renamed).toHaveLength(1);
    expect(renamed[0].id).toBe('res_1');
    expect(renamed[0].totalPoints).toBe(8);
  });

  it('conserve les résultats déjà enregistrés', () => {
    const existing = legacyStandardResult({ id: 'res_existant', totalPoints: 17 });

    const results = migrateStudentResults(
      {
        studentNames: ['Alice'],
        continuousAssessmentGrade: 4,
        examGrade: 4,
        studentResults: [existing],
      },
      'standard',
      NOW
    );

    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('res_existant');
    expect(results[0].totalPoints).toBe(17);
  });
});
