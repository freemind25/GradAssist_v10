import { describe, expect, it } from 'vitest';

import {
  BACKUP_FORMAT_VERSION,
  buildBackup,
  parseBackup,
} from '@/lib/backup-service';
import type { EvaluationModule } from '@/types';

function standardModule(evaluationData: Record<string, unknown>): EvaluationModule {
  return {
    id: 'm_standard',
    name: 'Statistiques',
    type: 'standard',
    evaluationData: {
      studentNames: [],
      criteria: [],
      selectedGrades: {},
      totalPoints: 0,
      attendance: {},
      thesisStudents: [],
      syllabus: { chapters: [], pdfFileName: null, pdfDataUrl: null },
      quickNotes: [],
      workGroups: [],
      tutoringSessions: [],
      ...evaluationData,
    } as unknown as EvaluationModule['evaluationData'],
  };
}

describe('migration du format de sauvegarde — résultats par étudiant', () => {
  it('écrit la version 2 dans les nouvelles sauvegardes', () => {
    const backup = buildBackup([], '2.9.15');
    expect(backup.formatVersion).toBe(2);
    expect(BACKUP_FORMAT_VERSION).toBe(2);
  });

  it('complète un ancien résultat importé (sauvegarde version 1)', () => {
    const module = standardModule({
      studentNames: ['Alice'],
      studentResults: [
        {
          id: 'ancien',
          studentName: 'Alice',
          continuousAssessment: 15,
          exam: 11,
          continuousAssessmentWeight: 50,
        },
      ],
    });

    const parsed = parseBackup(
      JSON.stringify({
        app: 'gradeassist',
        formatVersion: 1,
        appVersion: '2.9.0',
        modules: [module],
      })
    );

    const [result] = parsed.modules[0].evaluationData.studentResults;
    expect(result.moduleType).toBe('standard');
    expect(result.maxPoints).toBe(20);
    expect(result.totalPoints).toBe(13);
    expect(result.savedAt).toBeTruthy();
  });

  it('reconstruit la note d’un ancien module classique à un seul étudiant', () => {
    const module = standardModule({
      studentNames: ['Alice'],
      continuousAssessmentGrade: 14,
      examGrade: 10,
      continuousAssessmentWeight: 40,
      studentResults: [],
    });

    const parsed = parseBackup(JSON.stringify([module]));

    const [result] = parsed.modules[0].evaluationData.studentResults;
    expect(result.studentName).toBe('Alice');
    expect(result.totalPoints).toBe(11.6);
  });
});
