
"use client";

import type * as React from 'react';
import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import type { EvaluationModule as EvaluationModuleType, EvaluationData, EvaluationDataUpdate, Criterion, StudentResult, StudentResultCriterion } from '@/types';
import { StudentProjectInfoForm } from '@/components/student-project-info-form';
import { GradeTable } from '@/components/grade-table';
import { StandardModuleForm } from '@/components/standard-module-form';
import { StandardGradesTable } from '@/components/standard-grades-table';
import { ExportButtons } from '@/components/export-buttons';
import { Button } from '@/components/ui/button';
import { gradeLevels, TARGET_SUM_COEFFICIENTS } from '@/config/grading-config';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertCircle, AlertTriangle, BarChart3, BookOpen, FilePlus2, FileText, GraduationCap, MinusCircle, PlusCircle, Route, Settings, UserCheck, UserPlus, Users } from 'lucide-react';
import { AttendanceRegistry } from './attendance-registry';
import { ThesisSupervision } from './thesis-supervision';
import { SyllabusTracker } from './syllabus-tracker';
import { SummaryExportButtons } from './summary-export-buttons';
import { PvExport } from './pv-export';
import { removeStudentResult, renameStudentResult } from '@/lib/student-grades';
import {
    buildWorkGroupResults,
    mergeRosterWithWorkGroups,
    mergeSubgroupStudentResults,
    pruneCriterionFromWorkGroups,
    removeStudentFromWorkGroups,
} from '@/lib/subgroup-grades';
import {
    renameAttendanceStudent,
    renameQuickNotesStudent,
    renameWorkGroupStudent,
} from '@/lib/student-rename';
import { AiAssistant } from './ai-assistant';
import { AnalyticsDashboard } from './analytics-dashboard';
import { AtRiskStudents } from './at-risk-students';
import { QuickNotes } from './quick-notes';
import { WorkGroups } from './work-groups';
import { SubgroupEvaluations } from './subgroup-evaluations';
import { TutoringTracker } from './tutoring-tracker';
import { PedagogicalReports } from './pedagogical-reports';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { Save } from 'lucide-react';

type SidebarTab = 'info' | 'evaluation' | 'attendance' | 'encadrement' | 'canevas' | 'dashboard' | 'alerts' | 'tutoring' | 'reports';

interface EvaluationModuleProps {
    module: EvaluationModuleType;
    onUpdate: (update: EvaluationDataUpdate) => void;
    onSave?: () => void;
    userId?: string | null;
}

export function EvaluationModule({ module, onUpdate, onSave, userId }: EvaluationModuleProps) {
    const { toast } = useToast();
    const [activeTab, setActiveTab] = useState<SidebarTab>('evaluation');
    const [allSavedEvaluations, setAllSavedEvaluations] = useState<EvaluationData[]>([]);
    // Résultat en attente de vérification : rien n'est enregistré tant que
    // l'utilisateur n'a pas validé l'écran de consultation.
    const [pendingReview, setPendingReview] = useState<StudentResult | null>(null);

    // Ensure backwards compatibility for new fields
    const thesisStudents = module.evaluationData.thesisStudents ?? [];
    const quickNotes = module.evaluationData.quickNotes ?? [];
    const workGroups = useMemo(
        () => module.evaluationData.workGroups ?? [],
        [module.evaluationData.workGroups]
    );
    // Liste principale complétée par les membres des sous-groupes : un module
    // dont la liste a été vidée garde ainsi ses étudiants et permet encore de
    // les ajouter à un sous-groupe.
    const syncedStudentNames = useMemo(
        () => mergeRosterWithWorkGroups(module.evaluationData.studentNames ?? [], workGroups),
        [module.evaluationData.studentNames, workGroups]
    );

    useEffect(() => {
        const current = module.evaluationData.studentNames ?? [];
        const merged = mergeRosterWithWorkGroups(current, workGroups);
        if (merged !== current) {
            onUpdate({ studentNames: merged });
        }
    }, [module.evaluationData.studentNames, workGroups, onUpdate]);
    const atRiskConfig = module.evaluationData.atRiskConfig ?? { attendanceThreshold: 75, gradeThreshold: 10 };
    const tutoringSessions = module.evaluationData.tutoringSessions ?? [];

    const updateField = <K extends keyof EvaluationData>(field: K, value: EvaluationData[K]) => {
        onUpdate({ [field]: value });
    };

    // Nom d'origine d'un étudiant dont le champ vient d'être vidé : il permet de
    // rattacher la note quand un nouveau nom est tapé.
    const renameSourceRef = useRef<Record<number, string>>({});

    /**
     * Renomme un étudiant en déplaçant sa note, ses présences, ses notes
     * rapides et ses groupes de travail vers le nouveau nom. Le nom et les
     * données liées partent dans la même mise à jour, pour que la table et le
     * PV retrouvent la note immédiatement.
     */
    const handleStudentNameChange = (index: number, value: string) => {
        const names = module.evaluationData.studentNames;
        const previous = (names[index] ?? '').trim();
        const pending = renameSourceRef.current[index];
        const source = previous || pending;
        const next = value.trim();

        if (next) {
            delete renameSourceRef.current[index];
        } else if (source) {
            renameSourceRef.current[index] = source;
        }

        const newNames = [...names];
        newNames[index] = value;
        const update: Partial<EvaluationData> = { studentNames: newNames };

        if (source && next && source !== next) {
            const d = module.evaluationData;
            const results = d.studentResults ?? [];
            const attendance = d.attendance ?? {};
            const notes = d.quickNotes ?? [];
            const groups = d.workGroups ?? [];

            const renamedResults = renameStudentResult(results, source, next);
            const renamedAttendance = renameAttendanceStudent(attendance, source, next);
            const renamedNotes = renameQuickNotesStudent(notes, source, next);
            const renamedGroups = renameWorkGroupStudent(groups, source, next);

            // Seuls les champs réellement modifiés sont envoyés.
            if (renamedResults !== results) update.studentResults = renamedResults;
            if (renamedAttendance !== attendance) update.attendance = renamedAttendance;
            if (renamedNotes !== notes) update.quickNotes = renamedNotes;
            if (renamedGroups !== groups) update.workGroups = renamedGroups;
        }

        onUpdate(update);
    };

    const handleUpdateCriterion = (id: string, field: keyof Criterion, value: string | number) => {
        onUpdate((previous) => {
            const criteria = previous.criteria.map(c => {
                if (c.id === id) {
                    return { ...c, [field]: value };
                }
                return c;
            });
            const update: Partial<EvaluationData> = { criteria };
            // Un coefficient modifié change le barème : la note du critère
            // dans les sous-groupes est effacée pour être ressaisie.
            if (field === 'coefficient') {
                const groups = previous.workGroups ?? [];
                const nextGroups = pruneCriterionFromWorkGroups(groups, id);
                if (nextGroups !== groups) update.workGroups = nextGroups;
            }
            return update;
        });
    };

    const handleRemoveCriterion = (id: string) => {
        onUpdate((previous) => {
            const criteria = previous.criteria.filter(c => c.id !== id);
            const update: Partial<EvaluationData> = { criteria };
            const groups = previous.workGroups ?? [];
            const nextGroups = pruneCriterionFromWorkGroups(groups, id);
            if (nextGroups !== groups) update.workGroups = nextGroups;
            return update;
        });
    };

    /** Retire un étudiant et ses données liées (sous-groupes, résultat). */
    const handleRemoveStudent = (index: number) => {
        // Les index changent : les noms d'origine mémorisés ne sont plus fiables.
        renameSourceRef.current = {};
        onUpdate((previous) => {
            const removed = (previous.studentNames[index] ?? '').trim();
            const studentNames = previous.studentNames.filter((_, i) => i !== index);
            const update: Partial<EvaluationData> = { studentNames };
            if (removed) {
                const groups = previous.workGroups ?? [];
                const nextGroups = removeStudentFromWorkGroups(groups, removed);
                if (nextGroups !== groups) update.workGroups = nextGroups;
                const results = previous.studentResults ?? [];
                const nextResults = removeStudentResult(results, removed);
                if (nextResults !== results) update.studentResults = nextResults;
            }
            return update;
        });
    };
    
    const handleAddCriterion = () => {
        const newCriterion: Criterion = {
            id: `custom_${Date.now()}`,
            name: 'Nouveau critère',
            details: '',
            coefficient: 1,
        };
        const newCriteria = [...module.evaluationData.criteria, newCriterion];
        updateField('criteria', newCriteria);
    };
    
    const currentCoefficientSum = useMemo(() => {
        if (module.type !== 'atelier') return 0;
        return module.evaluationData.criteria.reduce((sum, criterion) => sum + criterion.coefficient, 0);
    }, [module.type, module.evaluationData.criteria]);

    const studentResults = useMemo(
        () => module.evaluationData.studentResults ?? [],
        [module.evaluationData.studentResults]
    );

    /** Construit le résultat de l'étudiant courant, sans rien enregistrer. */
    const buildStudentResult = useCallback((): StudentResult | null => {
        const d = module.evaluationData;
        const studentName = d.studentNames.map((n) => n.trim()).filter(Boolean).join(" & ");

        if (!studentName) {
            toast({
                variant: "destructive",
                title: "Étudiant manquant",
                description: "Renseignez au moins un nom d'étudiant avant d'enregistrer un résultat.",
            });
            return null;
        }

        if (module.type === 'atelier') {
            const criteria: StudentResultCriterion[] = d.criteria.map((c) => {
                const raw = d.selectedGrades[c.id];
                const hasGrade = Boolean(raw) && raw !== "__NONE__";
                const points = hasGrade ? Number.parseFloat(raw as string) : 0;
                return {
                    criterionId: c.id,
                    name: c.name,
                    coefficient: c.coefficient,
                    grade: hasGrade ? (raw as string) : "",
                    points: Number.isFinite(points) ? points : 0,
                };
            });

            return {
                id: `res_${Date.now()}`,
                studentName,
                moduleType: module.type,
                totalPoints: d.totalPoints,
                maxPoints: TARGET_SUM_COEFFICIENTS,
                criteria,
                savedAt: new Date().toISOString(),
            };
        }

        // Matière classique / MOOC : la saisie se fait uniquement dans la
        // table par étudiant, qui enregistre directement chaque résultat.
        return null;
    }, [module, toast]);

    /**
     * Étape 3 : vide seulement la saisie en cours (grille et total). La liste
     * des étudiants, les critères, les présences et les sous-groupes restent :
     * les réinitialiser effaçait le travail déjà fait après chaque résultat.
     */
    const resetEvaluationForm = useCallback(() => {
        onUpdate({
            selectedGrades: {},
            totalPoints: 0,
        });
    }, [onUpdate]);

    /** Étape 2 : validation depuis l'écran de consultation. */
    const confirmResult = useCallback(() => {
        if (!pendingReview) return;
        const saved = pendingReview;

        // Un même étudiant ne doit avoir qu'un résultat : une nouvelle
        // validation corrige le précédent au lieu de le dupliquer. On repart
        // de l'état le plus récent pour ne pas écraser un autre résultat.
        onUpdate((previous) => {
            const others = (previous.studentResults ?? []).filter(
                (r) => r.studentName.trim() !== saved.studentName.trim()
            );
            return { studentResults: [...others, saved] };
        });

        // La synthèse en mémoire reste alimentée pour les exports existants.
        setAllSavedEvaluations((prev) => [...prev, { ...module.evaluationData }]);

        resetEvaluationForm();
        setPendingReview(null);

        toast({
            title: "Résultat enregistré",
            description: `${saved.studentName} — ${saved.totalPoints.toFixed(2)} / ${saved.maxPoints}.`,
        });
    }, [pendingReview, onUpdate, module.evaluationData, resetEvaluationForm, toast]);

    /** Enregistre les résultats des membres d'un sous-groupe (écrase par nom). */
    const handleSaveSubgroupResults = useCallback((results: StudentResult[]) => {
        if (results.length === 0) return;
        // Mise à jour fonctionnelle : on repart toujours des résultats les plus
        // récents, pour ne pas écraser un résultat enregistré entre-temps.
        onUpdate((previous) => ({
            studentResults: mergeSubgroupStudentResults(previous, results),
        }));
        toast({
            title: "Résultats du sous-groupe enregistrés",
            description: "Les notes des membres du sous-groupe sont enregistrées.",
        });
    }, [onUpdate, toast]);

    /**
     * Étape 1 de l'atelier : enregistre les sous-groupes notés s'il y en a,
     * sinon ouvre l'écran de vérification du résultat de l'étudiant courant.
     */
    const handlePrepareResult = useCallback(() => {
        const subgroupResults = buildWorkGroupResults(
            workGroups,
            module.evaluationData.criteria,
            TARGET_SUM_COEFFICIENTS
        );
        if (subgroupResults.length > 0) {
            handleSaveSubgroupResults(subgroupResults);
            return;
        }
        const result = buildStudentResult();
        if (result) setPendingReview(result);
    }, [workGroups, module.evaluationData.criteria, handleSaveSubgroupResults, buildStudentResult]);

    // La synthèse reprend les sous-groupes et les résultats enregistrés,
    // même sans ancienne évaluation en mémoire.
    const hasSynthesisData =
        allSavedEvaluations.length > 0 ||
        studentResults.length > 0 ||
        workGroups.some((group) => group.studentNames.length > 0);

    const gradePercentage = useMemo(() => {
        if (module.type !== 'atelier') return 0;
        return Math.min((module.evaluationData.totalPoints / TARGET_SUM_COEFFICIENTS) * 100, 100);
    }, [module.type, module.evaluationData.totalPoints]);

    const getGradeColor = (pct: number) => {
        if (pct >= 80) return 'text-emerald-600';
        if (pct >= 60) return 'text-accent';
        if (pct >= 40) return 'text-orange-500';
        return 'text-destructive';
    };

    const getGradeBg = (pct: number) => {
        if (pct >= 80) return 'bg-emerald-50 border-emerald-200';
        if (pct >= 60) return 'bg-amber-50 border-amber-200';
        if (pct >= 40) return 'bg-orange-50 border-orange-200';
        return 'bg-red-50 border-red-200';
    };

    const sidebarItems: { id: SidebarTab; label: string; icon: React.ElementType }[] = [
        { id: 'info', label: 'Informations', icon: Settings },
        { id: 'evaluation', label: 'Évaluation', icon: GraduationCap },
        { id: 'attendance', label: 'Présences', icon: UserCheck },
        { id: 'encadrement', label: 'Encadrement', icon: BookOpen },
        { id: 'canevas', label: 'Canevas', icon: Route },
        { id: 'dashboard', label: 'Dashboard', icon: BarChart3 },
        { id: 'alerts', label: 'Alertes', icon: AlertTriangle },
        { id: 'tutoring', label: 'Tutorat', icon: GraduationCap },
        { id: 'reports', label: 'Rapports', icon: FileText },
    ];

    return (
        <div className="flex flex-col lg:flex-row gap-6">
            {/* ═══ Sidebar Navigation ═══ */}
            <nav className="lg:w-56 shrink-0">
                <div className="bg-card rounded-xl border card-premium overflow-hidden sticky top-20">
                    <div className="p-3 space-y-1">
                        {sidebarItems.map((item) => {
                            const Icon = item.icon;
                            const isActive = activeTab === item.id;
                            return (
                                <button
                                    key={item.id}
                                    onClick={() => setActiveTab(item.id)}
                                    className={cn(
                                        "neon-btn w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-300",
                                        isActive ? "neon-btn-active" : ""
                                    )}
                                >
                                    {/* Glow borders */}
                                    <div className="neon-btn-glow neon-btn-glow-left" />
                                    <div className="neon-btn-glow neon-btn-glow-right" />
                                    <div className="neon-btn-glow neon-btn-glow-top" />
                                    <div className="neon-btn-glow neon-btn-glow-bottom" />
                                    <span className="neon-btn-text">
                                        <Icon className="h-4 w-4 shrink-0" />
                                        {item.label}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                    {/* Save Button */}
                    <div className="p-3 border-t">
                        <button
                            onClick={() => {
                                if (onSave) {
                                    onSave();
                                }
                                toast({ title: "Sauvegardé", description: "Les données ont été sauvegardées avec succès." });
                            }}
                            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
                        >
                            <Save className="h-4 w-4" />
                            Sauvegarder
                        </button>
                    </div>
                </div>
            </nav>                {/* ═══ Content Area ═══ */}
            <div className="flex-1 min-w-0 space-y-6">
                {/* ═══ AI Assistant ═══ */}
                <div className="flex justify-end">
                    <AiAssistant
                        evaluationData={module.evaluationData}
                        moduleName={module.name}
                        moduleType={module.type}
                        userId={userId ?? null}
                        chatId={module.id}
                    />
                </div>

                {/* ── Tab: Informations Générales ── */}
                {activeTab === 'info' && (
                    <StudentProjectInfoForm
                        studentNames={module.evaluationData.studentNames}
                        setStudentNames={(value) => updateField('studentNames', value)}
                        onStudentNameChange={handleStudentNameChange}
                        teacherNames={module.evaluationData.teacherNames}
                        setTeacherNames={(value) => updateField('teacherNames', value)}
                        projectName={module.evaluationData.projectName}
                        setProjectName={(value) => updateField('projectName', value)}
                        studyLevel={module.evaluationData.studyLevel}
                        setStudyLevel={(value) => updateField('studyLevel', value)}
                        studySubLevel={module.evaluationData.studySubLevel}
                        setStudySubLevel={(value) => updateField('studySubLevel', value)}
                        session={module.evaluationData.session}
                        setSession={(value) => updateField('session', value)}
                        academicYear={module.evaluationData.academicYear}
                        setAcademicYear={(value) => updateField('academicYear', value)}
                        universityName={module.evaluationData.universityName}
                        setUniversityName={(value) => updateField('universityName', value)}
                        establishmentName={module.evaluationData.establishmentName}
                        setEstablishmentName={(value) => updateField('establishmentName', value)}
                        departmentName={module.evaluationData.departmentName}
                        setDepartmentName={(value) => updateField('departmentName', value)}
                        masterSpecialty={module.evaluationData.masterSpecialty}
                        setMasterSpecialty={(value) => updateField('masterSpecialty', value)}
                        universityLogo={module.evaluationData.universityLogo}
                        setUniversityLogo={(value) => updateField('universityLogo', value)}
                        adminEmail={module.evaluationData.adminEmail}
                        setAdminEmail={(value) => updateField('adminEmail', value)}
                    />
                )}

                {/* ── Tab: Évaluation ── */}
                {activeTab === 'evaluation' && (
                    <>
                    {/* ═══ Étudiants évalués ═══ */}
                    <Card className="card-premium overflow-hidden">
                        <div className="h-1 bg-gradient-to-r from-primary/60 via-primary to-primary/60" />
                        <CardHeader className="bg-gradient-to-r from-primary/5 to-transparent pb-3">
                            <CardTitle className="text-base flex items-center gap-2">
                                <Users className="h-4 w-4" />
                                Étudiants évalués
                            </CardTitle>
                            <CardDescription>
                                Ajoutez les noms des étudiants à évaluer pour ce module.
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            <div className="grid gap-2">
                                {module.evaluationData.studentNames.map((name, index) => (
                                    <div key={`eval-student-${index}`} className="flex items-center gap-2">
                                        <span className="text-xs text-muted-foreground w-5 text-right font-mono">{index + 1}.</span>
                                        <input
 aria-label={`Nom de l'étudiant ${index + 1}`}
                                            value={name}
                                            onChange={(e) => handleStudentNameChange(index, e.target.value)}
                                            placeholder={`Nom de l'étudiant ${index + 1}`}
                                            className="flex-1 h-9 px-3 rounded-lg border border-border/60 bg-background text-sm focus:border-primary/40 focus:ring-1 focus:ring-primary/20 outline-none transition-all"
                                        />
                                        {module.evaluationData.studentNames.length > 1 && (
                                            <button
                                                onClick={() => handleRemoveStudent(index)}
                                                className="h-8 w-8 flex items-center justify-center rounded-lg text-destructive/50 hover:text-destructive hover:bg-destructive/10 transition-colors"
                                            >
                                                <MinusCircle className="h-4 w-4" />
                                            </button>
                                        )}
                                    </div>
                                ))}
                            </div>
                            <button
                                onClick={() => {
                                    renameSourceRef.current = {};
                                    updateField('studentNames', [...module.evaluationData.studentNames, ""]);
                                }}
                                className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-muted-foreground hover:bg-muted hover:text-foreground transition-colors border border-dashed border-border w-full justify-center"
                            >
                                <UserPlus className="h-4 w-4" />
                                Ajouter un étudiant
                            </button>
                        </CardContent>
                    </Card>
                        {module.type === 'atelier' ? (
                            <>
                            {/* ═══ Grade Summary Banner ═══ */}
                            <div className={`rounded-xl border-2 p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-4 transition-all duration-300 ${getGradeBg(gradePercentage)} card-premium`}>
                                <div className="flex items-center gap-4">
                                    <div className="relative">
                                        <svg className="w-20 h-20 -rotate-90" viewBox="0 0 36 36">
                                            <circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" className="text-border" strokeWidth="3" />
                                            <circle
                                                cx="18" cy="18" r="15" fill="none" stroke="currentColor"
                                                className={getGradeColor(gradePercentage)}
                                                strokeWidth="3"
                                                strokeDasharray="94.25"
                                                strokeDashoffset={94.25 - (94.25 * gradePercentage) / 100}
                                                strokeLinecap="round"
                                                style={{ transition: 'stroke-dashoffset 0.6s ease' }}
                                            />
                                        </svg>
                                        <div className="absolute inset-0 flex items-center justify-center">
                                            <span className={`text-lg font-extrabold ${getGradeColor(gradePercentage)}`}>{Math.round(gradePercentage)}%</span>
                                        </div>
                                    </div>
                                    <div>
                                        <p className="text-sm font-medium text-muted-foreground">Note Finale</p>
                                        <p className="text-3xl font-extrabold text-foreground">
                                            {module.evaluationData.totalPoints.toFixed(2)}
                                            <span className="text-lg font-normal text-muted-foreground"> / {TARGET_SUM_COEFFICIENTS.toFixed(2)}</span>
                                        </p>
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <ExportButtons
                                        criteria={module.evaluationData.criteria}
                                        gradeLevels={gradeLevels}
                                        selectedGrades={module.evaluationData.selectedGrades}
                                        studentNames={module.evaluationData.studentNames}
                                        teacherNames={module.evaluationData.teacherNames}
                                        projectName={module.evaluationData.projectName}
                                        studyLevel={module.evaluationData.studyLevel}
                                        studySubLevel={module.evaluationData.studySubLevel}
                                        session={module.evaluationData.session}
                                        academicYear={module.evaluationData.academicYear}
                                        universityName={module.evaluationData.universityName}
                                        establishmentName={module.evaluationData.establishmentName}
                                        departmentName={module.evaluationData.departmentName}
                                        masterSpecialty={module.evaluationData.masterSpecialty}
                                        universityLogo={module.evaluationData.universityLogo}
                                        totalPoints={module.evaluationData.totalPoints}
                                        maxTotalPoints={TARGET_SUM_COEFFICIENTS}
                                        evaluationSheetTitleComplement={module.evaluationData.evaluationSheetTitleComplement}
                                    />
                                </div>
                            </div>

                            {/* ═══ Grille d'évaluation ═══ */}
                            <Card className="card-premium overflow-hidden">
                                <div className="h-1 bg-gradient-to-r from-primary via-accent to-primary" />
                                <CardHeader className="bg-gradient-to-r from-primary/5 to-transparent">
                                    <CardTitle className="text-lg flex items-center gap-2">
                                        Grille d&apos;Évaluation
                                    </CardTitle>
                                    <CardDescription>
                                        Attribuez une note pour chaque critère. La somme des coefficients devrait être {TARGET_SUM_COEFFICIENTS}.
                                    </CardDescription>
                                    {currentCoefficientSum !== TARGET_SUM_COEFFICIENTS && (
                                        <div className="flex items-center gap-2 text-sm text-destructive bg-destructive/5 border border-destructive/20 rounded-lg px-3 py-2">
                                            <AlertCircle className="h-4 w-4 shrink-0" />
                                            Coefficients : {currentCoefficientSum.toFixed(2)} / {TARGET_SUM_COEFFICIENTS} (objectif)
                                        </div>
                                    )}
                                </CardHeader>
                                <CardContent className='space-y-4 pt-2'>
                                    <GradeTable
                                        criteria={module.evaluationData.criteria}
                                        gradeLevels={gradeLevels}
                                        selectedGrades={module.evaluationData.selectedGrades}
                                        onGradeSelect={(criterionId, gradeValue) => {
                                            const newGrades = { ...module.evaluationData.selectedGrades, [criterionId]: gradeValue };
                                            updateField('selectedGrades', newGrades);
                                        }}
                                        onUpdateCriterion={handleUpdateCriterion}
                                        onRemoveCriterion={handleRemoveCriterion}
                                    />
                                     <Button onClick={handleAddCriterion} variant="outline" size="sm" className="border-dashed">
                                        <PlusCircle className="mr-2 h-4 w-4" />
                                        Ajouter un critère
                                    </Button>
                                </CardContent>
                            </Card>

                            {/* ═══ Sous-groupes : évaluation par sous-groupe ═══ */}
                            <SubgroupEvaluations
                                studentNames={syncedStudentNames}
                                criteria={module.evaluationData.criteria}
                                gradeLevels={gradeLevels}
                                workGroups={workGroups}
                                onUpdate={(groups) => updateField('workGroups', groups)}
                                onSaveResults={handleSaveSubgroupResults}
                            />
                            </>
                        ) : (
                            <>
                                <StandardModuleForm
                                    continuousAssessmentWeight={module.evaluationData.continuousAssessmentWeight ?? 40}
                                    setContinuousAssessmentWeight={(value) => updateField('continuousAssessmentWeight', value)}
                                />
                                <StandardGradesTable
                                    evaluationData={module.evaluationData}
                                    results={studentResults}
                                    moduleType={module.type}
                                    moduleName={module.name}
                                    onUpdate={(results) => updateField('studentResults', results)}
                                />
                            </>
                        )}

                        {/* ═══ Synthèse ═══ */}
                        <Card className="card-premium overflow-hidden">
                            <div className="h-1 bg-gradient-to-r from-accent via-primary to-accent" />
                            <CardHeader className="bg-gradient-to-r from-accent/5 to-transparent">
                                <CardTitle className="text-lg flex items-center gap-2">
                                    <FilePlus2 className="h-5 w-5 text-accent" />
                                    Synthèse des Évaluations
                                </CardTitle>
                                <CardDescription>
                                    {module.type === 'atelier'
                                        ? "Vérifiez le résultat de l'étudiant avant de l'enregistrer définitivement, puis réinitialisez pour la saisie suivante."
                                        : "Les notes se saisissent dans la table par étudiant. Le PV reprend les résultats enregistrés."}
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="flex flex-wrap items-center gap-4">
                                {module.type === 'atelier' && (
                                    <Button onClick={handlePrepareResult} className="bg-accent hover:bg-accent/90 text-accent-foreground">
                                        <FilePlus2 className="mr-2 h-4 w-4" />
                                        Vérifier et enregistrer
                                    </Button>
                                )}
                                 {hasSynthesisData && (
                                    <SummaryExportButtons
                                        allEvaluations={allSavedEvaluations}
                                        maxTotalPoints={TARGET_SUM_COEFFICIENTS}
                                        moduleName={module.name}
                                        evaluationData={module.evaluationData}
                                    />
                                )}
                                <PvExport
                                    evaluationData={module.evaluationData}
                                    moduleName={module.name}
                                />
                                {studentResults.length > 0 && (
                                    <p className="text-sm text-muted-foreground">
                                        {studentResults.length} résultat(s) enregistré(s) pour ce module
                                    </p>
                                )}
                            </CardContent>
                             {hasSynthesisData && (
                                <CardFooter className="border-t bg-muted/30">
                                    <div className="flex items-center gap-2">
                                        <div className="w-2 h-2 rounded-full bg-emerald-500" />
                                        <p className="text-sm text-muted-foreground font-medium">
                                            {allSavedEvaluations.length > 0
                                                ? `${allSavedEvaluations.length} évaluation(s) sauvegardée(s) dans la synthèse`
                                                : "Les sous-groupes et les résultats enregistrés sont repris dans la synthèse"}
                                        </p>
                                    </div>
                                </CardFooter>
                            )}
                        </Card>

                        {/* Écran de vérification : rien n'est écrit avant validation */}
                        <Dialog
                            open={pendingReview !== null}
                            onOpenChange={(open) => {
                                if (!open) setPendingReview(null);
                            }}
                        >
                            <DialogContent className="max-w-lg">
                                <DialogHeader>
                                    <DialogTitle>Vérifier avant enregistrement</DialogTitle>
                                    <DialogDescription>
                                        Contrôlez le résultat ci-dessous. Aucune donnée n&apos;est enregistrée tant que vous n&apos;avez pas validé.
                                    </DialogDescription>
                                </DialogHeader>

                                {pendingReview && (
                                    <div className="space-y-4">
                                        <div className="flex items-baseline justify-between rounded-lg border bg-muted/30 px-4 py-3">
                                            <div>
                                                <p className="text-sm text-muted-foreground">Étudiant</p>
                                                <p className="font-semibold">{pendingReview.studentName}</p>
                                            </div>
                                            <div className="text-right">
                                                <p className="text-sm text-muted-foreground">Note</p>
                                                <p className="text-2xl font-bold text-accent">
                                                    {pendingReview.totalPoints.toFixed(2)}
                                                    <span className="text-sm font-normal text-muted-foreground"> / {pendingReview.maxPoints}</span>
                                                </p>
                                            </div>
                                        </div>

                                        {pendingReview.criteria && pendingReview.criteria.length > 0 && (
                                            <div className="max-h-64 overflow-y-auto rounded-lg border">
                                                <table className="w-full text-sm">
                                                    <thead className="bg-muted/50 text-left">
                                                        <tr>
                                                            <th className="px-3 py-2">Critère</th>
                                                            <th className="px-3 py-2 text-center">Coeff.</th>
                                                            <th className="px-3 py-2 text-center">Note</th>
                                                            <th className="px-3 py-2 text-center">Points</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        {pendingReview.criteria.map((c) => (
                                                            <tr key={c.criterionId} className="border-t">
                                                                <td className="px-3 py-1.5">{c.name}</td>
                                                                <td className="px-3 py-1.5 text-center">{c.coefficient}</td>
                                                                <td className="px-3 py-1.5 text-center">{c.grade || "—"}</td>
                                                                <td className="px-3 py-1.5 text-center">{c.points.toFixed(2)}</td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        )}

                                        {pendingReview.moduleType !== 'atelier' && (
                                            <div className="space-y-1 rounded-lg border bg-muted/30 px-4 py-3 text-sm">
                                                <p>
                                                    Note CC : <strong>{(pendingReview.continuousAssessment ?? 0).toFixed(2)}</strong>
                                                    <span className="text-muted-foreground"> (poids {pendingReview.continuousAssessmentWeight ?? 40} %)</span>
                                                </p>
                                                <p>
                                                    Note examen : <strong>{(pendingReview.exam ?? 0).toFixed(2)}</strong>
                                                </p>
                                            </div>
                                        )}
                                    </div>
                                )}

                                <DialogFooter className="gap-2">
                                    <Button variant="outline" onClick={() => setPendingReview(null)}>
                                        Modifier
                                    </Button>
                                    <Button onClick={confirmResult}>
                                        <Save className="mr-2 h-4 w-4" />
                                        Enregistrer le résultat
                                    </Button>
                                </DialogFooter>
                            </DialogContent>
                        </Dialog>
                    </>
                )}

                {/* ── Tab: Encadrement (available for ALL module types) ── */}
                {activeTab === 'encadrement' && (
                    <ThesisSupervision
                        thesisStudents={thesisStudents}
                        setThesisStudents={(value) => updateField('thesisStudents', value)}
                    />
                )}

                {/* ── Tab: Canevas du Cours ── */}
                {activeTab === 'canevas' && (
                    <SyllabusTracker
                        syllabus={module.evaluationData.syllabus}
                        setSyllabus={(value) => updateField('syllabus', value)}
                        moduleName={module.name}
                        moduleId={module.id}
                    />
                )}

                {/* ── Tab: Présences (available for ALL module types) ── */}
                {activeTab === 'attendance' && (
                    <AttendanceRegistry
                        students={module.evaluationData.studentNames}
                        attendance={module.evaluationData.attendance}
                        setAttendance={(value) => updateField('attendance', value)}
                        establishmentName={module.evaluationData.establishmentName}
                        departmentName={module.evaluationData.departmentName}
                        studyLevel={module.evaluationData.studyLevel}
                        studySubLevel={module.evaluationData.studySubLevel}
                        teacherNames={module.evaluationData.teacherNames}
                        universityLogo={module.evaluationData.universityLogo}
                        moduleName={module.name}
                        adminEmail={module.evaluationData.adminEmail}
                        setAdminEmail={(value) => updateField('adminEmail', value)}
                    />
                )}

                {/* ── Tab: Dashboard Analytics ── */}
                {activeTab === 'dashboard' && (
                    <AnalyticsDashboard
                        evaluationData={module.evaluationData}
                        allSavedEvaluations={allSavedEvaluations}
                        moduleName={module.name}
                    />
                )}

                {/* ── Tab: Alertes & Notes rapides ── */}
                {activeTab === 'alerts' && (
                    <div className="space-y-6">
                        {/* Étudiants à risque */}
                        <AtRiskStudents
                            studentNames={module.evaluationData.studentNames}
                            attendance={module.evaluationData.attendance}
                            studentResults={studentResults}
                            quickNotes={quickNotes}
                            atRiskConfig={atRiskConfig}
                        />

                        {/* Notes rapides */}
                        <QuickNotes
                            studentNames={module.evaluationData.studentNames}
                            quickNotes={quickNotes}
                            onAddNote={(note) => {
                                updateField('quickNotes', [...quickNotes, note]);
                            }}
                            onDeleteNote={(noteId) => {
                                updateField('quickNotes', quickNotes.filter((n) => n.id !== noteId));
                            }}
                        />

                        {/* Groupes de travail */}
                        <WorkGroups
                            studentNames={module.evaluationData.studentNames}
                            workGroups={workGroups}
                            onUpdate={(groups) => updateField('workGroups', groups)}
                        />
                    </div>
                )}

                {/* ── Tab: Tutorat ── */}
                {activeTab === 'tutoring' && (
                    <TutoringTracker
                        studentNames={module.evaluationData.studentNames}
                        sessions={tutoringSessions}
                        onUpdate={(sessions) => updateField('tutoringSessions', sessions)}
                    />
                )}

                {/* ── Tab: Rapports Pédagogiques ── */}
                {activeTab === 'reports' && (
                    <PedagogicalReports
                        evaluationData={module.evaluationData}
                        moduleName={module.name}
                        moduleType={module.type}
                    />
                )}
            </div>
        </div>
    );
}

    