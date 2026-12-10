import { DEFAULT_CRITERIA } from '@/config/grading-config';
import type { EvaluationModule as EvaluationModuleType, ModuleType } from '@/types';
import { BACKUP_FORMAT_VERSION, saveSafetySnapshot } from '@/lib/backup-service';
import { migrateStudentResults } from '@/lib/student-grades';

export const LOCALSTORAGE_MODULES_KEY = 'gradeAssist_modules';
export const LOCALSTORAGE_ACTIVE_MODULE_ID_KEY = 'gradeAssist_activeModuleId';
export const LOCALSTORAGE_VERSION_KEY = 'gradeAssist_version';
/** Marque la migration des notes par étudiant : elle ne s'exécute qu'une fois. */
export const LOCALSTORAGE_RESULTS_MIGRATION_KEY =
  'gradeAssist_studentResultsFormat';

/** Noms de modules par défaut des anciennes versions, à remplacer à la migration. */
export const OLD_DEFAULT_MODULE_NAMES = [
  'Atelier Projet de Ville 1',
  'Projet de Ville 1',
  'Atelier Projet de Ville 2',
  'Projet de Ville 2',
  'Urbanisme',
  'Cours',
  'Cours et TD',
  'Atelier',
];

export interface StoredState {
  modules: EvaluationModuleType[];
  activeModuleId: string | null;
}

export const getNewEvaluationModule = (
  type: ModuleType,
  name: string
): EvaluationModuleType => ({
  id: `module_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
  name: name,
  type: type,
  evaluationData: {
    id: `eval_${Date.now()}`,
    studentNames: [],
    teacherNames: [''],
    projectName: '',
    studyLevel: '',
    studySubLevel: '',
    session: '',
    academicYear: '',
    universityName: '',
    establishmentName: '',
    departmentName: '',
    masterSpecialty: '',
    universityLogo: null,
    selectedGrades: {},
    totalPoints: 0,
    evaluationSheetTitleComplement:
      '...............................................................',
    criteria: type === 'atelier' ? DEFAULT_CRITERIA : [],
    attendance: {},
    thesisStudents: [],
    adminEmail: '',
    syllabus: { chapters: [], pdfFileName: null, pdfDataUrl: null },
    quickNotes: [],
    workGroups: [],
    tutoringSessions: [],
    studentResults: [],
    atRiskConfig: { attendanceThreshold: 75, gradeThreshold: 10 },
    continuousAssessmentWeight:
      type === 'standard' || type === 'mooc' ? 40 : undefined,
  },
});

/** Trois modules vierges, un par type d'évaluation. */
export function createDefaultModules(): EvaluationModuleType[] {
  return [
    getNewEvaluationModule('atelier', 'Nouvelle matière'),
    getNewEvaluationModule('standard', 'Nouvelle matière'),
    getNewEvaluationModule('mooc', 'Nouvelle matière'),
  ];
}

/**
 * Un module est « vide » s'il ne porte aucune donnée pédagogique. La migration
 * ne remplace que les modules vides : un module portant un ancien nom par
 * défaut mais rempli par l'enseignant est conservé tel quel.
 */
function isEffectivelyEmptyModule(module: EvaluationModuleType): boolean {
  const data = module.evaluationData;
  if (!data) return true;
  return (
    (data.studentNames?.length ?? 0) === 0 &&
    Object.keys(data.selectedGrades ?? {}).length === 0 &&
    Object.keys(data.attendance ?? {}).length === 0 &&
    (data.thesisStudents?.length ?? 0) === 0 &&
    (data.syllabus?.chapters?.length ?? 0) === 0 &&
    (data.quickNotes?.length ?? 0) === 0 &&
    (data.workGroups?.length ?? 0) === 0 &&
    (data.tutoringSessions?.length ?? 0) === 0 &&
    (data.studentResults?.length ?? 0) === 0 &&
    !data.projectName?.trim()
  );
}

/**
 * Lit l'état persisté et applique la migration de version : les modules
 * portant un ancien nom par défaut ET vides sont remplacés. Un module rempli
 * par l'enseignant est conservé : les données de l'ancienne version restent.
 * Une copie de sécurité est enregistrée avant remplacement.
 *
 * Lève si le JSON stocké est illisible ; l'appelant décide alors de
 * réinitialiser l'état et de prévenir l'utilisateur.
 */
export function loadStoredState(appVersion: string): StoredState {
  const modulesData = localStorage.getItem(LOCALSTORAGE_MODULES_KEY);
  const activeIdData = localStorage.getItem(LOCALSTORAGE_ACTIVE_MODULE_ID_KEY);

  let loadedModules: EvaluationModuleType[] = [];
  if (modulesData) {
    loadedModules = JSON.parse(modulesData);
  }

  // Migration : vérifie la version et remplace les anciens modules par défaut.
  const storedVersion = localStorage.getItem(LOCALSTORAGE_VERSION_KEY);
  if (
    storedVersion !== appVersion &&
    Array.isArray(loadedModules) &&
    loadedModules.length > 0
  ) {
    // La migration remplace des modules : on conserve une copie de l'état
    // d'avant, restaurable depuis le bandeau de sauvegarde.
    const willMigrate = loadedModules.some(
      (m) => OLD_DEFAULT_MODULE_NAMES.includes(m.name) && isEffectivelyEmptyModule(m)
    );
    if (willMigrate) {
      saveSafetySnapshot(loadedModules, 'avant migration de version', appVersion);
    }
    loadedModules = loadedModules.map((m) => {
      // Conserve un ancien module dès qu'il porte des données : la mise à jour
      // ne doit jamais effacer le travail de l'enseignant.
      if (OLD_DEFAULT_MODULE_NAMES.includes(m.name) && isEffectivelyEmptyModule(m)) {
        return getNewEvaluationModule('atelier', 'Nouvelle matière');
      }
      return m;
    });
    localStorage.setItem(LOCALSTORAGE_VERSION_KEY, appVersion);
  }

  if (!Array.isArray(loadedModules) || loadedModules.length === 0) {
    loadedModules = createDefaultModules();
    localStorage.setItem(LOCALSTORAGE_VERSION_KEY, appVersion);
  }

  // Migration des notes par étudiant : une seule fois par format. La marque
  // évite de recalculer les résultats à chaque chargement ; la sortie de
  // migration est déterministe, donc un second passage ne change rien.
  const resultsFormat = localStorage.getItem(LOCALSTORAGE_RESULTS_MIGRATION_KEY);
  if (resultsFormat !== String(BACKUP_FORMAT_VERSION)) {
    const migratedModules = loadedModules.map((module) => ({
      ...module,
      evaluationData: {
        ...module.evaluationData,
        studentResults: migrateStudentResults(
          module.evaluationData ?? {},
          module.type ?? 'atelier'
        ),
      },
    }));
    const changed =
      JSON.stringify(migratedModules) !== JSON.stringify(loadedModules);
    loadedModules = migratedModules;
    // La marque est posée même sans changement : le format est déjà à jour.
    if (!changed || persistModulesQuietly(loadedModules)) {
      localStorage.setItem(
        LOCALSTORAGE_RESULTS_MIGRATION_KEY,
        String(BACKUP_FORMAT_VERSION)
      );
    }
  }

  let activeId: string | null = activeIdData ? JSON.parse(activeIdData) : null;
  if (!activeId || !loadedModules.some((m) => m.id === activeId)) {
    activeId = loadedModules[0]?.id || null;
  }

  return { modules: loadedModules, activeModuleId: activeId };
}

/** Écriture silencieuse des modules, utilisée par la migration. */
function persistModulesQuietly(modules: EvaluationModuleType[]): boolean {
  try {
    localStorage.setItem(LOCALSTORAGE_MODULES_KEY, JSON.stringify(modules));
    return true;
  } catch (error) {
    // Quota dépassé : la migration reste en mémoire, la marque n'est pas posée.
    console.error('Échec de la migration des notes :', error);
    return false;
  }
}

/**
 * Écrit l'état dans localStorage. Renvoie `false` si le quota est dépassé :
 * l'appelant doit alors l'annoncer, plutôt que d'afficher « sauvegardé ».
 */
export function persistState(
  modules: EvaluationModuleType[],
  activeModuleId: string | null
): boolean {
  try {
    localStorage.setItem(LOCALSTORAGE_MODULES_KEY, JSON.stringify(modules));
    localStorage.setItem(
      LOCALSTORAGE_ACTIVE_MODULE_ID_KEY,
      JSON.stringify(activeModuleId)
    );
    return true;
  } catch (error) {
    console.error('Échec de la sauvegarde locale :', error);
    return false;
  }
}
