"use client";

import { useMemo, useState } from "react";
import type { Criterion, GradeLevel, StudentResult, WorkGroup } from "@/types";
import { TARGET_SUM_COEFFICIENTS } from "@/config/grading-config";
import {
  buildSubgroupStudentResults,
  computeSubgroupPoints,
  hasSubgroupGrade,
} from "@/lib/subgroup-grades";
import { generateGroupedNumericGradeOptions } from "@/components/grade-table";
import type { NumericGradeGroup } from "@/components/grade-table";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CheckCircle2, Plus, Trash2, Users, X } from "lucide-react";

const GROUP_COLORS = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#06b6d4",
  "#ec4899",
  "#84cc16",
];

const NON_NOTE_VALUE = "__NONE__";

interface SubgroupEvaluationsProps {
  studentNames: string[];
  criteria: Criterion[];
  gradeLevels: GradeLevel[];
  workGroups: WorkGroup[];
  onUpdate: (groups: WorkGroup[]) => void;
  onSaveResults: (results: StudentResult[]) => void;
}

export function SubgroupEvaluations({
  studentNames,
  criteria,
  gradeLevels,
  workGroups,
  onUpdate,
  onSaveResults,
}: SubgroupEvaluationsProps) {
  const [newGroupName, setNewGroupName] = useState("");

  const validStudents = useMemo(
    () => studentNames.map((name) => name.trim()).filter(Boolean),
    [studentNames]
  );

  const gradeOptions = useMemo(() => {
    const all: Record<string, NumericGradeGroup[]> = {};
    criteria.forEach((criterion) => {
      all[criterion.id] = generateGroupedNumericGradeOptions(criterion, gradeLevels);
    });
    return all;
  }, [criteria, gradeLevels]);

  const createGroup = () => {
    const name = newGroupName.trim();
    if (!name) return;
    const color = GROUP_COLORS[workGroups.length % GROUP_COLORS.length];
    const group: WorkGroup = {
      id: `wg_${Date.now()}`,
      name,
      color,
      studentNames: [],
      selectedGrades: {},
      memberPoints: {},
    };
    onUpdate([...workGroups, group]);
    setNewGroupName("");
  };

  const updateGroup = (groupId: string, patch: Partial<WorkGroup>) => {
    onUpdate(workGroups.map((group) => (group.id === groupId ? { ...group, ...patch } : group)));
  };

  const deleteGroup = (groupId: string) => {
    onUpdate(workGroups.filter((group) => group.id !== groupId));
  };

  const addStudent = (groupId: string, studentName: string) => {
    if (!studentName) return;
    onUpdate(
      workGroups.map((group) => {
        if (group.id === groupId) {
          if (group.studentNames.includes(studentName)) return group;
          return { ...group, studentNames: [...group.studentNames, studentName] };
        }
        if (!group.studentNames.includes(studentName)) return group;
        const memberPoints = group.memberPoints ? { ...group.memberPoints } : undefined;
        if (memberPoints) delete memberPoints[studentName];
        return {
          ...group,
          studentNames: group.studentNames.filter((name) => name !== studentName),
          memberPoints,
        };
      })
    );
  };

  const removeStudent = (groupId: string, studentName: string) => {
    const group = workGroups.find((g) => g.id === groupId);
    if (!group) return;
    const memberPoints = group.memberPoints ? { ...group.memberPoints } : undefined;
    if (memberPoints) delete memberPoints[studentName];
    updateGroup(groupId, {
      studentNames: group.studentNames.filter((name) => name !== studentName),
      memberPoints,
    });
  };

  const updateGroupGrade = (group: WorkGroup, criterionId: string, value: string) => {
    updateGroup(group.id, {
      selectedGrades: { ...(group.selectedGrades ?? {}), [criterionId]: value },
    });
  };

  const updateMemberPoints = (group: WorkGroup, studentName: string, rawValue: string) => {
    const memberPoints = { ...(group.memberPoints ?? {}) };
    if (rawValue.trim() === "") {
      delete memberPoints[studentName];
    } else {
      const parsed = Number.parseFloat(rawValue);
      if (Number.isFinite(parsed)) {
        memberPoints[studentName] = Math.min(Math.max(parsed, 0), TARGET_SUM_COEFFICIENTS);
      }
    }
    updateGroup(group.id, { memberPoints });
  };

  return (
    <Card className="card-premium overflow-hidden">
      <div className="h-1 bg-gradient-to-r from-emerald-500/60 via-emerald-500 to-emerald-500/60" />
      <CardHeader className="bg-gradient-to-r from-emerald-500/5 to-transparent pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Users className="h-4 w-4 text-emerald-600" />
          Sous-groupes et évaluation
        </CardTitle>
        <CardDescription>
          Créez les sous-groupes de l&apos;atelier, notez chaque sous-groupe puis ajustez la note de
          chaque membre si besoin. Les résultats enregistrés alimentent le PV.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Création d'un sous-groupe */}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && createGroup()}
            placeholder="Nom du sous-groupe (ex. Groupe 1)..."
            aria-label="Nom du nouveau sous-groupe"
            className="flex-1"
          />
          <Button onClick={createGroup} disabled={!newGroupName.trim()} size="sm">
            <Plus className="mr-1.5 h-4 w-4" />
            Ajouter le sous-groupe
          </Button>
        </div>

        {workGroups.length === 0 ? (
          <div className="rounded-lg border border-dashed px-4 py-8 text-center text-muted-foreground">
            <Users className="mx-auto mb-2 h-8 w-8 opacity-50" />
            <p className="text-sm font-medium">Aucun sous-groupe pour le moment</p>
            <p className="mt-1 text-xs">
              Ajoutez un sous-groupe, assignez ses membres, puis saisissez sa grille de notes.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {workGroups.map((group) => {
              const groupPoints = computeSubgroupPoints(group.selectedGrades, criteria);
              const canSave =
                group.studentNames.length > 0 &&
                (hasSubgroupGrade(group) || Object.keys(group.memberPoints ?? {}).length > 0);
              const candidates = validStudents.filter(
                (name) => !group.studentNames.includes(name)
              );

              return (
                <div
                  key={group.id}
                  className="overflow-hidden rounded-xl border"
                  style={{ borderColor: group.color + "40" }}
                >
                  {/* En-tête du sous-groupe */}
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                    style={{ backgroundColor: group.color + "15" }}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 rounded-full"
                        style={{ backgroundColor: group.color }}
                        aria-hidden="true"
                      />
                      <span className="text-sm font-semibold">{group.name}</span>
                      <span className="text-xs text-muted-foreground">
                        ({group.studentNames.length} membre
                        {group.studentNames.length !== 1 ? "s" : ""})
                      </span>
                    </div>
                    <button
                      onClick={() => deleteGroup(group.id)}
                      className="text-muted-foreground transition-colors hover:text-destructive"
                      aria-label={`Supprimer le sous-groupe ${group.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="space-y-4 p-3">
                    {/* Membres */}
                    <div className="space-y-2">
                      {group.studentNames.length === 0 ? (
                        <p className="text-xs italic text-muted-foreground">
                          Aucun étudiant assigné à ce sous-groupe.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {group.studentNames.map((name) => (
                            <span
                              key={name}
                              className="inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs"
                              style={{
                                borderColor: group.color + "40",
                                backgroundColor: group.color + "10",
                              }}
                            >
                              {name}
                              <button
                                onClick={() => removeStudent(group.id, name)}
                                className="ml-0.5 text-muted-foreground hover:text-destructive"
                                aria-label={`Retirer ${name} du sous-groupe ${group.name}`}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}

                      {candidates.length > 0 && (
                        <Select
                          value=""
                          onValueChange={(value) => addStudent(group.id, value)}
                        >
                          <SelectTrigger
                            className="h-8 w-full max-w-xs text-xs"
                            aria-label={`Ajouter un étudiant au sous-groupe ${group.name}`}
                          >
                            <SelectValue placeholder="+ Ajouter un étudiant..." />
                          </SelectTrigger>
                          <SelectContent>
                            {candidates.map((name) => (
                              <SelectItem key={name} value={name}>
                                {name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </div>

                    {/* Grille d'évaluation du sous-groupe */}
                    {criteria.length === 0 ? (
                      <p className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
                        Ajoutez des critères dans la grille d&apos;évaluation pour noter ce
                        sous-groupe.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-xs font-medium text-muted-foreground">
                          Grille d&apos;évaluation du sous-groupe
                        </p>
                        <div className="space-y-1.5">
                          {criteria.map((criterion) => {
                            const raw = group.selectedGrades?.[criterion.id];
                            const points =
                              raw && raw !== NON_NOTE_VALUE ? Number.parseFloat(raw) : NaN;
                            return (
                              <div
                                key={criterion.id}
                                className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-background px-2.5 py-1.5"
                              >
                                <span className="min-w-[140px] flex-1 text-xs font-medium">
                                  {criterion.name}
                                </span>
                                <span className="text-[11px] text-muted-foreground">
                                  coeff. {criterion.coefficient}
                                </span>
                                <Select
                                  value={raw ?? ""}
                                  onValueChange={(value) =>
                                    updateGroupGrade(group, criterion.id, value)
                                  }
                                  disabled={criterion.coefficient === 0}
                                >
                                  <SelectTrigger
                                    className="h-8 w-[130px] text-xs font-semibold"
                                    aria-label={`Note du sous-groupe ${group.name} pour ${criterion.name}`}
                                  >
                                    <SelectValue
                                      placeholder={
                                        criterion.coefficient === 0 ? "N/A" : "Choisir..."
                                      }
                                    />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value={NON_NOTE_VALUE}>
                                      — Non Noté —
                                    </SelectItem>
                                    {(gradeOptions[criterion.id] ?? []).map((groupOption) => (
                                      <SelectGroup key={groupOption.label}>
                                        <SelectLabel className="text-xs font-semibold text-muted-foreground">
                                          {groupOption.label}
                                        </SelectLabel>
                                        {groupOption.options.map((option) => (
                                          <SelectItem
                                            key={`${criterion.id}-${groupOption.label}-${option.value}`}
                                            value={option.value}
                                          >
                                            <span className="font-mono">{option.label}</span>
                                          </SelectItem>
                                        ))}
                                      </SelectGroup>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <span className="w-12 text-right text-xs font-semibold tabular-nums">
                                  {Number.isFinite(points) ? points.toFixed(1) : "—"}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                        <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2">
                          <span className="text-xs font-medium text-muted-foreground">
                            Note du sous-groupe
                          </span>
                          <span className="text-sm font-bold tabular-nums">
                            {groupPoints.toFixed(2)}
                            <span className="text-xs font-normal text-muted-foreground">
                              {" "}
                              / {TARGET_SUM_COEFFICIENTS}
                            </span>
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Notes individuelles */}
                    {group.studentNames.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-medium text-muted-foreground">
                          Note individuelle par membre (vide = note du sous-groupe)
                        </p>
                        <div className="space-y-1.5">
                          {group.studentNames.map((name) => (
                            <div
                              key={name}
                              className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background px-3 py-1.5"
                            >
                              <span className="text-sm">{name}</span>
                              <div className="flex items-center gap-2">
                                <Input
                                  type="number"
                                  min="0"
                                  max={TARGET_SUM_COEFFICIENTS}
                                  step="0.5"
                                  value={group.memberPoints?.[name] ?? ""}
                                  onChange={(e) =>
                                    updateMemberPoints(group, name, e.target.value)
                                  }
                                  placeholder={groupPoints.toFixed(2)}
                                  aria-label={`Note individuelle de ${name} dans ${group.name}`}
                                  className="h-8 w-24 text-center text-sm font-semibold"
                                />
                                <span className="text-xs text-muted-foreground">
                                  / {TARGET_SUM_COEFFICIENTS}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <Button
                      size="sm"
                      onClick={() =>
                        onSaveResults(
                          buildSubgroupStudentResults({
                            group,
                            criteria,
                            maxPoints: TARGET_SUM_COEFFICIENTS,
                          })
                        )
                      }
                      disabled={!canSave}
                      className="bg-accent text-accent-foreground hover:bg-accent/90"
                    >
                      <CheckCircle2 className="mr-1.5 h-4 w-4" />
                      Enregistrer les résultats du sous-groupe
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
