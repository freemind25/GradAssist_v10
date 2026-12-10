"use client";

import type * as React from 'react';
import { useRef } from 'react';
import Image from 'next/image';
import * as XLSX from 'xlsx';
import { extractStudentNames } from "@/lib/student-names";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Upload, PlusCircle, MinusCircle, ImageUp, XCircle, UserPlus, UserMinus, Mail } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { AiProviderSettings } from "@/components/ai-provider-settings";

interface StudentProjectInfoFormProps {
  studentNames: string[];
  setStudentNames: (names: string[]) => void;
  /** Renomme un étudiant et ses données liées ; sinon le nom est posé tel quel. */
  onStudentNameChange?: (index: number, value: string) => void;
  teacherNames: string[];
  setTeacherNames: (names: string[]) => void;
  projectName: string;
  setProjectName: (name: string) => void;
  studyLevel: string;
  setStudyLevel: (level: string) => void;
  studySubLevel: string;
  setStudySubLevel: (subLevel: string) => void;
  session: string;
  setSession: (session: string) => void;
  academicYear: string;
  setAcademicYear: (year: string) => void;
  universityName: string;
  setUniversityName: (name: string) => void;
  establishmentName: string;
  setEstablishmentName: (name: string) => void;
  departmentName: string;
  setDepartmentName: (name: string) => void;
  masterSpecialty: string;
  setMasterSpecialty: (specialty: string) => void;
  universityLogo: string | null;
  setUniversityLogo: (logo: string | null) => void;
  adminEmail?: string;
  setAdminEmail?: (email: string) => void;
}

const MAX_TEACHERS = 3;
const PLACEHOLDER_SESSION_VALUE = "__SELECT_LEVEL_FIRST__";

function resolveStudyLevelMeta(studyLevel: string) {
  const currentStudyLevel = studyLevel === "classique" ? "classique" : studyLevel;

  const meta = {
    availableSessions: [] as string[],
    availableSubLevels: [] as { value: string; label: string }[],
    showMasterSpecialty: false,
  };

  if (currentStudyLevel === "classique") {
    meta.availableSessions = [];
    meta.availableSubLevels = [
      { value: "1ère année", label: "1ère année" },
      { value: "2ème année", label: "2ème année" },
      { value: "3ème année", label: "3ème année" },
      { value: "4ème année", label: "4ème année" },
      { value: "5ème année", label: "5ème année" },
    ];
  } else if (currentStudyLevel === "Licence") {
    meta.availableSessions = ["S1", "S2", "S3", "S4", "S5", "S6"];
    meta.availableSubLevels = [
      { value: "L1", label: "Licence 1 (L1)" },
      { value: "L2", label: "Licence 2 (L2)" },
      { value: "L3", label: "Licence 3 (L3)" },
    ];
  } else if (currentStudyLevel === "Master") {
    meta.availableSessions = ["S1", "S2", "S3"];
    meta.availableSubLevels = [
      { value: "M1", label: "Master 1 (M1)" },
      { value: "M2", label: "Master 2 (M2)" },
    ];
    meta.showMasterSpecialty = true;
  }

  return {
    ...meta,
    currentStudyLevel,
  };
}

export function StudentProjectInfoForm({
  studentNames,
  setStudentNames,
  onStudentNameChange,
  teacherNames,
  setTeacherNames,
  projectName,
  setProjectName,
  studyLevel,
  setStudyLevel,
  studySubLevel,
  setStudySubLevel,
  session,
  setSession,
  academicYear,
  setAcademicYear,
  universityName,
  setUniversityName,
  establishmentName,
  setEstablishmentName,
  departmentName,
  setDepartmentName,
  masterSpecialty,
  setMasterSpecialty,
  universityLogo,
  setUniversityLogo,
  adminEmail = "",
  setAdminEmail,
}: StudentProjectInfoFormProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

  const meta = resolveStudyLevelMeta(studyLevel);
  const availableSessions = meta.availableSessions;
  const availableSubLevels = meta.availableSubLevels;
  const showMasterSpecialty = meta.showMasterSpecialty;

  const handleStudentNameChange = (index: number, value: string) => {
    if (onStudentNameChange) {
      onStudentNameChange(index, value);
      return;
    }
    const newNames = [...studentNames];
    newNames[index] = value;
    setStudentNames(newNames);
  };

  const handleAddStudentField = () => {
    setStudentNames([...studentNames, ""]);
  };

  const handleRemoveStudentField = (index: number) => {
    if (studentNames.length > 1) {
      const newNames = studentNames.filter((_, i) => i !== index);
      setStudentNames(newNames);
    }
  };

  const handleTeacherNameChange = (index: number, value: string) => {
    const newNames = [...teacherNames];
    newNames[index] = value;
    setTeacherNames(newNames);
  };

  const handleAddTeacherField = () => {
    if (teacherNames.length < MAX_TEACHERS) {
      setTeacherNames([...teacherNames, ""]);
    }
  };

  const handleRemoveTeacherField = (index: number) => {
    if (teacherNames.length > 1) {
      const newNames = teacherNames.filter((_, i) => i !== index);
      setTeacherNames(newNames);
    }
  };

  const handleFileUploadClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      try {
        const data = await file.arrayBuffer();
        const workbook = XLSX.read(data, { type: 'array' });

        if (workbook.SheetNames.length === 0) {
          toast({
            variant: "destructive",
            title: "Erreur Fichier Excel",
            description: "Le fichier Excel ne contient aucune feuille.",
          });
          return;
        }
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const excelRows = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

        if (!Array.isArray(excelRows) || excelRows.length <= 1) {
          toast({
            variant: "destructive",
            title: "Fichier Excel Vide",
            description: "Aucun nom d'étudiant trouvé dans le fichier (après l'en-tête).",
          });
          return;
        }

        // Gère les tableaux avec colonnes « Nom » et « Prénom » séparées
        // (fusion automatique), une colonne « Nom et Prénom » fusionnée,
        // ou une colonne de noms simple. La colonne « numéro » est ignorée.
        const extractedNames = extractStudentNames(excelRows);

        if (extractedNames.length === 0) {
          toast({
            variant: "destructive",
            title: "Aucun Nom Trouvé",
            description: "Aucun nom d'étudiant valide trouvé. La liste reste inchangée.",
          });
        } else {
          setStudentNames(extractedNames);
          toast({
            title: "Étudiants Importés",
            description: `${extractedNames.length} étudiant(s) ont été ajoutés à la liste.`,
          });
        }

      } catch (error) {
        console.error("Error parsing Excel file:", error);
        toast({
          variant: "destructive",
          title: "Erreur d'Importation Excel",
          description: "Impossible de lire le fichier Excel.",
        });
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    }
  };

  const handleLogoUploadClick = () => {
    logoInputRef.current?.click();
  };

  const handleLogoFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      // [SEC-08] Validation stricte : magic bytes + rejet SVG + taille 500 Ko max
      const { validateImageFile, fileToDataUrl, fileToPngDataUrl } = await import("@/lib/file-validation");
      const result = await validateImageFile(file);
      if (!result.valid) {
        toast({
          variant: "destructive",
          title: "Fichier refusé",
          description: result.error,
        });
        if (logoInputRef.current) logoInputRef.current.value = "";
        return;
      }
      try {
        // Le WebP est converti en PNG : jsPDF ne sait pas l'embarquer dans les rapports.
        const isWebp = result.format === "webp";
        const dataUrl = isWebp ? await fileToPngDataUrl(file) : await fileToDataUrl(file);
        setUniversityLogo(dataUrl);
        toast({
          title: "Logo importé",
          description: isWebp
            ? `Le logo WebP a été converti en PNG (${(file.size / 1024).toFixed(0)} Ko).`
            : `Le logo a été chargé (format ${result.format?.toUpperCase()}, ${(file.size / 1024).toFixed(0)} Ko).`,
        });
      } catch (err) {
        toast({
          variant: "destructive",
          title: "Erreur de lecture",
          description:
            err instanceof Error ? err.message : "Impossible de lire le fichier sélectionné.",
        });
      }
    }
    if (logoInputRef.current) logoInputRef.current.value = "";
  };

  const handleRemoveLogo = () => {
    setUniversityLogo(null);
    toast({ title: "Logo supprimé", description: "Le logo a été retiré." });
  };

  return (
    <Card className="card-premium overflow-hidden">
      <div className="h-1 bg-gradient-to-r from-primary/60 via-primary to-primary/60" />
      <CardHeader className="bg-gradient-to-r from-primary/5 to-transparent">
        <CardTitle className="text-lg">Informations Générales</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <Label htmlFor="universityName">Nom de l&apos;université</Label>
          <Input
            id="universityName"
            value={universityName}
            onChange={(e) => setUniversityName(e.target.value)}
            placeholder="Entrez le nom de l'université"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="universityLogoInput">Logo de l&apos;université</Label>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleLogoUploadClick}
              className="w-full"
            >
              <ImageUp className="mr-2 h-4 w-4" />
              {universityLogo ? "Changer le logo" : "Uploader le logo"}
            </Button>
            <input
              type="file"
              ref={logoInputRef}
              onChange={handleLogoFileChange}
              accept="image/png, image/jpeg, image/gif, image/webp"
              style={{ display: 'none' }}
            />
            {universityLogo && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={handleRemoveLogo}
              >
                <XCircle className="h-5 w-5 text-destructive" />
              </Button>
            )}
          </div>
          {universityLogo && (
            <div className="mt-2 p-2 border rounded-md flex justify-center items-center bg-muted/30 aspect-video max-h-32">
              <Image
                src={universityLogo}
                alt="Logo"
                width={100}
                height={100}
                className="object-contain rounded"
              />
            </div>
          )}
        </div>


        <div className="space-y-2">
          <Label htmlFor="establishmentName">Nom de l&apos;établissement</Label>
          <Input
            id="establishmentName"
            value={establishmentName}
            onChange={(e) => setEstablishmentName(e.target.value)}
            placeholder="Faculté / Institut"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="departmentName">Département</Label>
          <Input
            id="departmentName"
            value={departmentName}
            onChange={(e) => setDepartmentName(e.target.value)}
            placeholder="Nom du département"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="studyLevel">Niveau d&apos;étude</Label>
          <Select
            value={studyLevel}
            onValueChange={(value) => {
              setStudyLevel(value);
              setSession("");
              setStudySubLevel("");
              if (value !== "Master") setMasterSpecialty("");
            }}
          >
            <SelectTrigger id="studyLevel">
              <SelectValue placeholder="Choisir..." />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="classique">Système classique</SelectItem>
              <SelectItem value="Licence">Licence</SelectItem>
              <SelectItem value="Master">Master</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {availableSubLevels.length > 0 && (
          <div className="space-y-2">
            <Label htmlFor="studySubLevel">Année</Label>
            <Select
              value={studySubLevel}
              onValueChange={setStudySubLevel}
            >
              <SelectTrigger id="studySubLevel">
                <SelectValue placeholder="Choisir l'année" />
              </SelectTrigger>
              <SelectContent>
                {availableSubLevels.map((level) => (
                  <SelectItem key={level.value} value={level.value}>
                    {level.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {showMasterSpecialty && (
          <div className="space-y-2">
            <Label htmlFor="masterSpecialty">Spécialité du Master</Label>
            <Input
              id="masterSpecialty"
              value={masterSpecialty}
              onChange={(e) => setMasterSpecialty(e.target.value)}
              placeholder="Spécialité"
            />
          </div>
        )}

        <div className="md:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            <Label>Liste des Étudiants</Label>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleFileUploadClick}
              >
                <Upload className="mr-2 h-4 w-4" /> Importer (Excel)
              </Button>
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileChange}
                accept=".xlsx, .xls"
                style={{ display: "none" }}
              />
            </div>
          </div>
          <div className="grid gap-3">
            {studentNames.map((name, index) => (
              <div key={`student-${index}`} className="flex items-center gap-2">
                <Label htmlFor={`student-${index}`}>Nom Étudiant {index + 1}</Label>
                <Input
 id={`student-${index}`}
                  value={name}
                  onChange={(e) => handleStudentNameChange(index, e.target.value)}
                  placeholder={`Nom Étudiant ${index + 1}`}
                />
                {studentNames.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => handleRemoveStudentField(index)}
                  >
                    <MinusCircle className="h-5 w-5 text-destructive" />
                  </Button>
                )}
              </div>
            ))}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleAddStudentField}
            className="w-full sm:w-auto"
          >
            <PlusCircle className="mr-2 h-4 w-4" /> Ajouter un étudiant
          </Button>

        </div>

        <div className="md:col-span-2 space-y-4">
          <Label>Enseignants</Label>
          <div className="grid gap-3">
            {teacherNames.map((name, index) => (
              <div key={`teacher-${index}`} className="flex items-center gap-2">
                <Label htmlFor={`teacher-${index}`}>Nom Enseignant {index + 1}</Label>
                <Input
 id={`teacher-${index}`}
                  value={name}
                  onChange={(e) => handleTeacherNameChange(index, e.target.value)}
                  placeholder={`Nom Enseignant ${index + 1}`}
                />
                {teacherNames.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => handleRemoveTeacherField(index)}
                  >
                    <UserMinus className="h-5 w-5 text-destructive" />
                  </Button>
                )}
              </div>
            ))}
          </div>
          {teacherNames.length < MAX_TEACHERS && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleAddTeacherField}
              className="w-full sm:w-auto"
            >
              <UserPlus className="mr-2 h-4 w-4" /> Ajouter un enseignant
            </Button>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="adminEmail">Email de l&apos;administration</Label>
          <div className="relative">
            <Input
              id="adminEmail"
              type="email"
              value={adminEmail}
              onChange={(e) => setAdminEmail?.(e.target.value)}
              placeholder="dep-info@univ.dz"
              className="pl-9"
            />
            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          </div>
          <p className="text-[11px] text-muted-foreground">
            Adresse email pour l&apos;envoi des rapports mensuels d&apos;absences.
          </p>
        </div>

        <AiProviderSettings />

        <div className="space-y-2">
          <Label htmlFor="projectName">Intitulé du Projet</Label>
          <Input
            id="projectName"
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            placeholder="Nom du projet"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="session">Session (Semestre)</Label>
          <Select
            value={session || (availableSessions.length > 0 ? "" : PLACEHOLDER_SESSION_VALUE)}
            onValueChange={(value) => {
              if (value !== PLACEHOLDER_SESSION_VALUE) setSession(value)
            }}
            disabled={availableSessions.length === 0}
          >
            <SelectTrigger id="session">
              <SelectValue placeholder="Choisir le semestre" />
            </SelectTrigger>
            <SelectContent>
              {availableSessions.length > 0 ? (
                availableSessions.map((s) => (
                  <SelectItem key={s} value={s}>{s}</SelectItem>
                ))
              ) : (
                <SelectItem value={PLACEHOLDER_SESSION_VALUE} disabled>
                  Niveau non sélectionné
                </SelectItem>
              )}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="academicYear">Année Universitaire</Label>
          <Input
            id="academicYear"
            value={academicYear}
            onChange={(e) => setAcademicYear(e.target.value)}
            placeholder="Ex: 2024-2025"
          />
        </div>
      </CardContent>
    </Card>
  );
}
