"use client";

import { useEffect, useMemo, useState } from "react";
import type { EvaluationData, ModuleType, StudentResult } from "@/types";
import {
  buildStandardStudentResult,
  computeStandardFinalGrade,
  findStudentResult,
  upsertStudentResult,
} from "@/lib/student-grades";
import {
  exportStandardGradesCSV,
  exportStandardGradesPDF,
} from "@/lib/export-service";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { Download, FileText, Save, Users } from "lucide-react";

interface StandardGradesTableProps {
  evaluationData: EvaluationData;
  results: StudentResult[];
  moduleType: ModuleType;
  moduleName: string;
  onUpdate: (results: StudentResult[]) => void;
}

interface DraftGrade {
  continuousAssessment: string;
  exam: string;
}

const toDraft = (result: StudentResult | undefined): DraftGrade => ({
  continuousAssessment:
    typeof result?.continuousAssessment === "number"
      ? String(result.continuousAssessment)
      : "",
  exam: typeof result?.exam === "number" ? String(result.exam) : "",
});

function parseGrade(value: string): number | null {
  if (value.trim() === "") return null;
  const parsed = Number.parseFloat(value.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 20) return null;
  return parsed;
}

/**
 * Saisie et enregistrement des notes d'une matière classique, un étudiant par
 * ligne. Chaque ligne validée crée ou remplace le résultat de l'étudiant dans
 * `studentResults`, qui alimente le PV, les exports et les alertes.
 */
export function StandardGradesTable({
  evaluationData,
  results,
  moduleType,
  moduleName,
  onUpdate,
}: StandardGradesTableProps) {
  const { toast } = useToast();
  const weight = evaluationData.continuousAssessmentWeight ?? 40;

  const studentNames = useMemo(
    () => evaluationData.studentNames.map((name) => name.trim()).filter(Boolean),
    [evaluationData.studentNames]
  );

  const [draft, setDraft] = useState<Record<string, DraftGrade>>({});

  // Initialise les brouillons quand la liste des étudiants change. `results`
  // est volontairement absent : enregistrer une ligne ne doit pas effacer les
  // notes déjà tapées dans les autres lignes.
  useEffect(() => {
    setDraft((current) => {
      const next: Record<string, DraftGrade> = {};
      for (const name of studentNames) {
        next[name] = current[name] ?? toDraft(findStudentResult(results, name));
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentNames]);

  const draftFor = (name: string): DraftGrade => draft[name] ?? { continuousAssessment: "", exam: "" };

  /** Vrai si la saisie diffère de la note déjà enregistrée. */
  const isDirty = (name: string): boolean => {
    const saved = toDraft(findStudentResult(results, name));
    const values = draftFor(name);
    return (
      values.continuousAssessment.trim() !== saved.continuousAssessment ||
      values.exam.trim() !== saved.exam
    );
  };

  const dirtyNames = studentNames.filter(isDirty);

  const setDraftField = (name: string, field: keyof DraftGrade, value: string) => {
    setDraft((current) => ({
      ...current,
      [name]: { ...draftFor(name), [field]: value },
    }));
  };

  /** Enregistre toutes les lignes modifiées dont les deux notes sont valides. */
  const saveAll = () => {
    if (dirtyNames.length === 0) {
      toast({
        title: "Aucune modification",
        description: "Toutes les notes sont déjà enregistrées.",
      });
      return;
    }

    const invalid: string[] = [];
    let next = results;
    let savedCount = 0;

    for (const name of dirtyNames) {
      const values = draftFor(name);
      const continuousAssessment = parseGrade(values.continuousAssessment);
      const exam = parseGrade(values.exam);
      if (continuousAssessment === null || exam === null) {
        invalid.push(name);
        continue;
      }
      next = upsertStudentResult(
        next,
        buildStandardStudentResult({
          studentName: name,
          continuousAssessment,
          exam,
          continuousAssessmentWeight: weight,
          moduleType,
        })
      );
      savedCount += 1;
    }

    if (savedCount > 0) onUpdate(next);

    if (invalid.length > 0) {
      toast({
        variant: "destructive",
        title:
          savedCount > 0
            ? `${savedCount} note(s) enregistrée(s), ${invalid.length} ignorée(s)`
            : "Notes invalides",
        description: `Renseignez la note CC et la note d'examen entre 0 et 20 : ${invalid.join(", ")}.`,
      });
      return;
    }

    toast({
      title: `${savedCount} note(s) enregistrée(s)`,
      description: "Les moyennes sont à jour.",
    });
  };

  const saveRow = (name: string) => {
    const values = draftFor(name);
    const continuousAssessment = parseGrade(values.continuousAssessment);
    const exam = parseGrade(values.exam);
    if (continuousAssessment === null || exam === null) {
      toast({
        variant: "destructive",
        title: "Notes invalides",
        description: "Renseignez la note CC et la note d'examen, entre 0 et 20.",
      });
      return;
    }

    const result = buildStandardStudentResult({
      studentName: name,
      continuousAssessment,
      exam,
      continuousAssessmentWeight: weight,
      moduleType,
    });
    onUpdate(upsertStudentResult(results, result));

    toast({
      title: "Note enregistrée",
      description: `${name} — ${result.totalPoints.toFixed(2)} / 20.`,
    });
  };

  const exportParams = { moduleName, evaluationData, results };

  return (
    <Card className="card-premium overflow-hidden">
      <div className="h-1 bg-gradient-to-r from-primary/60 via-primary to-primary/60" />
      <CardHeader className="bg-gradient-to-r from-primary/5 to-transparent pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Users className="h-4 w-4" />
          Notes par étudiant
        </CardTitle>
        <CardDescription>
          Saisissez le contrôle continu et l&apos;examen de chaque étudiant. La
          moyenne est calculée avec la pondération de {weight} % pour le CC.
        </CardDescription>
        {studentNames.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
            <span
              className={
                dirtyNames.length > 0
                  ? "inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                  : "inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground"
              }
            >
              <span
                aria-hidden="true"
                className={
                  dirtyNames.length > 0
                    ? "h-1.5 w-1.5 rounded-full bg-amber-500"
                    : "h-1.5 w-1.5 rounded-full bg-emerald-500"
                }
              />
              {dirtyNames.length > 0
                ? `${dirtyNames.length} note${dirtyNames.length > 1 ? "s" : ""} non enregistrée${dirtyNames.length > 1 ? "s" : ""}`
                : "Toutes les notes sont enregistrées"}
            </span>
            <Button
              size="sm"
              onClick={saveAll}
              disabled={dirtyNames.length === 0}
            >
              <Save className="mr-1.5 h-3.5 w-3.5" />
              Tout enregistrer
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {studentNames.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Ajoutez des étudiants dans l&apos;onglet Informations ou dans la
            section « Étudiants évalués ».
          </p>
        ) : (
          <>
          {/* Mobile : une carte par étudiant, pour garder la saisie et le
              bouton Enregistrer visibles sans défilement horizontal. */}
          <div className="space-y-3 sm:hidden">
            {studentNames.map((name) => {
              const values = draftFor(name);
              const cc = parseGrade(values.continuousAssessment);
              const exam = parseGrade(values.exam);
              const average =
                cc !== null && exam !== null
                  ? computeStandardFinalGrade(cc, exam, weight)
                  : null;
              return (
                <div
                  key={name}
                  className={`rounded-xl border p-3 space-y-3 ${
                    isDirty(name) ? "border-amber-300/70" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-sm break-words">{name}</span>
                    <span className="text-sm font-semibold shrink-0">
                      {average === null ? "—" : `${average.toFixed(2)} / 20`}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="text-xs text-muted-foreground">CC (/20)</span>
                      <input
                        aria-label={`Note CC de ${name}`}
                        type="number"
                        min="0"
                        max="20"
                        step="0.25"
                        value={values.continuousAssessment}
                        onChange={(event) =>
                          setDraftField(name, "continuousAssessment", event.target.value)
                        }
                        className="w-full h-10 px-2 rounded-lg border border-border/60 bg-background text-center focus:border-primary/40 focus:ring-1 focus:ring-primary/20 outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs text-muted-foreground">Examen (/20)</span>
                      <input
                        aria-label={`Note d'examen de ${name}`}
                        type="number"
                        min="0"
                        max="20"
                        step="0.25"
                        value={values.exam}
                        onChange={(event) =>
                          setDraftField(name, "exam", event.target.value)
                        }
                        className="w-full h-10 px-2 rounded-lg border border-border/60 bg-background text-center focus:border-primary/40 focus:ring-1 focus:ring-primary/20 outline-none"
                      />
                    </label>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full"
                    onClick={() => saveRow(name)}
                  >
                    <Save className="mr-1.5 h-3.5 w-3.5" />
                    Enregistrer
                  </Button>
                </div>
              );
            })}
          </div>

          {/* Écran large : table classique. */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="px-3 py-2 font-medium">Étudiant</th>
                  <th className="px-3 py-2 font-medium text-center">CC (/20)</th>
                  <th className="px-3 py-2 font-medium text-center">Examen (/20)</th>
                  <th className="px-3 py-2 font-medium text-center">Moyenne</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {studentNames.map((name) => {
                  const values = draftFor(name);
                  const cc = parseGrade(values.continuousAssessment);
                  const exam = parseGrade(values.exam);
                  const average =
                    cc !== null && exam !== null
                      ? computeStandardFinalGrade(cc, exam, weight)
                      : null;
                  return (
                    <tr key={name} className="border-t">
                      <td className="px-3 py-2 font-medium">{name}</td>
                      <td className="px-3 py-2 text-center">
                        <input
                          aria-label={`Note CC de ${name}`}
                          type="number"
                          min="0"
                          max="20"
                          step="0.25"
                          value={values.continuousAssessment}
                          onChange={(event) =>
                            setDraftField(name, "continuousAssessment", event.target.value)
                          }
                          className="w-20 h-9 px-2 rounded-lg border border-border/60 bg-background text-center focus:border-primary/40 focus:ring-1 focus:ring-primary/20 outline-none"
                        />
                      </td>
                      <td className="px-3 py-2 text-center">
                        <input
                          aria-label={`Note d'examen de ${name}`}
                          type="number"
                          min="0"
                          max="20"
                          step="0.25"
                          value={values.exam}
                          onChange={(event) =>
                            setDraftField(name, "exam", event.target.value)
                          }
                          className="w-20 h-9 px-2 rounded-lg border border-border/60 bg-background text-center focus:border-primary/40 focus:ring-1 focus:ring-primary/20 outline-none"
                        />
                      </td>
                      <td className="px-3 py-2 text-center font-semibold">
                        {average === null ? "—" : average.toFixed(2)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => saveRow(name)}
                        >
                          <Save className="mr-1.5 h-3.5 w-3.5" />
                          Enregistrer
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}

        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button
            variant="outline"
            size="sm"
            onClick={() => exportStandardGradesCSV(exportParams)}
          >
            <Download className="mr-2 h-4 w-4" />
            Exporter en CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => exportStandardGradesPDF(exportParams)}
          >
            <FileText className="mr-2 h-4 w-4" />
            Exporter en PDF
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
