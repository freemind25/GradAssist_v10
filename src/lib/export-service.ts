/**
 * Service centralisé pour l'export PDF et CSV
 */

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { Criterion, SelectedGrades, EvaluationData, StudentResult } from "@/types";
import { findStudentResult, resultGradeOutOf20 } from "@/lib/student-grades";
import { buildSynthesisRows } from "@/lib/synthesis-rows";
import { toast } from "@/hooks/use-toast";
import { saveDocument } from "@/lib/export-guard";
import { getLastAutoTableFinalY } from "@/lib/pdf-autotable";

const NON_NOTE_VALUE = "__NONE__";
const BASE_DOCUMENT_TITLE_PREFIX = "Fiche d'évaluation des travaux de l'atelier";

interface ExportIndividualParams {
  criteria: Criterion[];
  selectedGrades: SelectedGrades;
  studentNames: string[];
  teacherNames: string[];
  projectName: string;
  studyLevel: string;
  studySubLevel: string;
  session: string;
  academicYear: string;
  universityName: string;
  establishmentName: string;
  departmentName: string;
  masterSpecialty: string;
  universityLogo: string | null;
  totalPoints: number;
  maxTotalPoints: number;
  evaluationSheetTitleComplement: string;
}

interface ExportSummaryParams {
  allEvaluations: EvaluationData[];
  maxTotalPoints: number;
  moduleName: string;
  evaluationData?: EvaluationData;
}

const getPointsForSelectedGrade = (selectedGradeStr: string | undefined): number => {
  if (!selectedGradeStr || selectedGradeStr === NON_NOTE_VALUE) return 0;
  const points = parseFloat(selectedGradeStr);
  return isNaN(points) ? 0 : points;
};

const generateFileNameBase = (studentNames: string[], prefix = "evaluation"): string => {
  const primaryStudentName = (studentNames[0] || 'etudiant').replace(/\s+/g, '_');
  return studentNames.length > 1 ? `${primaryStudentName}_et_autres` : primaryStudentName;
};

const generateSummaryFileNameBase = (moduleName: string): string => {
  const date = new Date();
  const dateStr = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
  return `synthese_evaluations_${moduleName.replace(/\s/g, '_')}_${dateStr}`;
};

const getDocumentTitle = (complement: string): string => {
  return `${BASE_DOCUMENT_TITLE_PREFIX} ${complement || '...............................................................'}`;
};

const getImageTypeFromBase64 = (base64: string): string => {
  const match = base64.match(/^data:image\/(png|jpe?g|svg\+xml);base64,/);
  if (match?.[1]) {
    if (match[1] === 'jpeg' || match[1] === 'jpg') return 'JPEG';
    if (match[1] === 'svg+xml') return 'SVG';
    return match[1].toUpperCase();
  }
  return 'PNG';
};

const addLogoToPDF = (doc: jsPDF, logo: string, yPos: number, pageWidth: number, pageMargin: number): number => {
  try {
    // jsPDF décode l'en-tête de l'image de façon SYNCHRONE. Passer par
    // `new window.Image()` renvoyait width/height = 0 tant que l'image n'était
    // pas chargée, ce qui produisait un ratio NaN et un logo absent du PDF.
    const props = doc.getImageProperties(logo);
    const imageType = getImageTypeFromBase64(logo);
    const logoWidth = 25;
    const logoHeight = props.width > 0 ? (props.height * logoWidth) / props.width : logoWidth;
    doc.addImage(logo, imageType, pageWidth - pageMargin - logoWidth, yPos, logoWidth, logoHeight);
    return yPos + logoHeight + 5;
  } catch (e) {
    console.error("Error adding logo to PDF:", e);
    toast({ variant: "destructive", title: "Erreur Logo", description: "Impossible d'ajouter le logo au PDF." });
    return yPos;
  }
};

// Le téléchargement lui-même est délégué à `saveDocument` (export-guard), qui
// sait écrire sur l'appareil quand l'application tourne dans la WebView Android.

// [SEC-03] Sanitizer anti-formula injection CSV/Excel.
// Un attaquant peut saisir un nom d'étudiant commençant par =, +, -, @, TAB
// pour exécuter une formule malveillante à l'ouverture du fichier dans Excel.
// Référence : OWASP Formula Injection Cheat Sheet.
// Préfixe par apostrophe force le mode texte (les lecteurs CSV l'interprètent
// comme un échappement et n'affichent que le contenu, pas l'apostrophe).
const CSV_FORMULA_PREFIXES = /^[=+\-@\t\r]/;

function sanitizeCsvCell(value: string | undefined | null): string {
  if (!value) return "";
  const trimmed = String(value);
  // Double les guillemets internes (RFC 4180)
  const escaped = trimmed.replace(/"/g, '""');
  // Préfixe par apostrophe si la valeur commence par un caractère de formule
  if (CSV_FORMULA_PREFIXES.test(trimmed)) {
    return `'${escaped}`;
  }
  return escaped;
}

function csvCell(value: string | undefined | null): string {
  return `"${sanitizeCsvCell(value)}"`;
}

export const exportIndividualCSV = async (params: ExportIndividualParams): Promise<void> => {
  const { criteria, selectedGrades, studentNames, teacherNames, projectName, studyLevel, studySubLevel, session, academicYear, universityName, establishmentName, departmentName, masterSpecialty, universityLogo, totalPoints, maxTotalPoints, evaluationSheetTitleComplement } = params;

  // Plus de préfixe « data:text/csv » : downloadFile écrit un Blob, le préfixe
  // serait donc recopié littéralement en tête du fichier.
  let csv = `${sanitizeCsvCell(getDocumentTitle(evaluationSheetTitleComplement))}\n`;
  if (universityLogo) csv += "Logo Université:,(Logo fourni)\n";
  csv += `Université:,${csvCell(universityName)}\nÉtablissement:,${csvCell(establishmentName)}\nDépartement:,${csvCell(departmentName)}\n`;
  csv += `Niveau d'étude:,${csvCell(studyLevel ? `${studyLevel} - ${studySubLevel}` : 'N/A')}\n`;
  if (studyLevel === "Master") csv += `Spécialité Master:,${csvCell(masterSpecialty)}\n`;

  csv += `Nom de l'étudiant(e/s):,${csvCell(studentNames.filter(n => n.trim()).join(', '))}\n`;
  csv += `Nom de l'enseignant(e/s):,${csvCell(teacherNames.filter(n => n.trim()).join(', '))}\n`;
  csv += `Intitulé du Projet:,${csvCell(projectName)}\nSession:,${csvCell(session)}\nAnnée Universitaire:,${csvCell(academicYear)}\n\n`;
  csv += "Critère,Coefficient,Note Attribuée,Points Obtenus\n";

  criteria.forEach(c => {
    const grade = selectedGrades[c.id];
    const displayGrade = (grade && grade !== NON_NOTE_VALUE && c.coefficient > 0) ? grade : "N/A";
    const points = c.coefficient > 0 ? getPointsForSelectedGrade(grade) : 0;
    csv += `${csvCell(c.name)},${c.coefficient},${csvCell(displayGrade)},${points.toFixed(2)}\n`;
  });

  csv += `\nTotal des Points,""," ",${totalPoints.toFixed(2)}\nSur,""," ",${maxTotalPoints.toFixed(2)}\n`;
  const fileName = `evaluation_${generateFileNameBase(studentNames)}.csv`;
  await saveDocument(
    fileName,
    new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" })
  );
};

// ══════════════════════════════════════════════════════════════
//  MATIÈRE CLASSIQUE / MOOC — notes par étudiant
// ══════════════════════════════════════════════════════════════

export interface StandardGradesExportParams {
  moduleName: string;
  evaluationData: EvaluationData;
  results: StudentResult[];
}

interface StandardGradeRow {
  name: string;
  continuousAssessment: number | null;
  exam: number | null;
  finalGrade: number | null;
}

function buildStandardGradeRows({
  evaluationData,
  results,
}: StandardGradesExportParams): StandardGradeRow[] {
  const names = evaluationData.studentNames.map((name) => name.trim()).filter(Boolean);
  const extraNames = results
    .map((result) => result.studentName)
    .filter((name) => !names.includes(name));
  return [...names, ...extraNames].map((name) => {
    const result = findStudentResult(results, name);
    return {
      name,
      continuousAssessment: result?.continuousAssessment ?? null,
      exam: result?.exam ?? null,
      finalGrade: result ? resultGradeOutOf20(result) : null,
    };
  });
}

const formatGrade = (value: number | null): string =>
  value === null ? "" : value.toFixed(2);

const standardGradesFileNameBase = (params: StandardGradesExportParams): string => {
  const year = (params.evaluationData.academicYear || "annee").replace(/\//g, "-");
  return `notes_${params.moduleName.replace(/\s+/g, "_")}_${year}`;
};

export const exportStandardGradesCSV = async (
  params: StandardGradesExportParams
): Promise<void> => {
  const rows = buildStandardGradeRows(params);
  if (rows.length === 0) {
    toast({
      variant: "destructive",
      title: "Aucune Donnée",
      description: "Ajoutez au moins un étudiant avant d'exporter.",
    });
    return;
  }

  const d = params.evaluationData;
  let csv = `Notes par étudiant - ${sanitizeCsvCell(params.moduleName)}\n`;
  csv += `Université:,${csvCell(d.universityName)}\nÉtablissement:,${csvCell(d.establishmentName)}\nDépartement:,${csvCell(d.departmentName)}\n`;
  csv += `Session:,${csvCell(d.session)}\nAnnée Universitaire:,${csvCell(d.academicYear)}\n`;
  csv += `Pondération CC:,${d.continuousAssessmentWeight ?? 40}%\n\n`;
  csv += "Nom de l'étudiant(e),Note CC (/20),Note Examen (/20),Moyenne (/20)\n";

  rows.forEach((row) => {
    csv += [
      csvCell(row.name),
      formatGrade(row.continuousAssessment),
      formatGrade(row.exam),
      formatGrade(row.finalGrade),
    ].join(",") + "\n";
  });

  await saveDocument(
    `${standardGradesFileNameBase(params)}.csv`,
    new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" })
  );
};

export const exportStandardGradesPDF = async (
  params: StandardGradesExportParams
): Promise<void> => {
  const rows = buildStandardGradeRows(params);
  if (rows.length === 0) {
    toast({
      variant: "destructive",
      title: "Aucune Donnée",
      description: "Ajoutez au moins un étudiant avant d'exporter.",
    });
    return;
  }

  const d = params.evaluationData;
  const doc = new jsPDF();
  const pageMargin = 14;
  let yPos = 18;

  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.text(`Notes par étudiant - ${params.moduleName}`, pageMargin, yPos);
  yPos += 8;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  const lines = [
    `Université : ${d.universityName || 'N/A'}`,
    `Établissement : ${d.establishmentName || 'N/A'}`,
    `Département : ${d.departmentName || 'N/A'}`,
    `Session : ${d.session || 'N/A'} — Année : ${d.academicYear || 'N/A'}`,
    `Pondération : CC ${d.continuousAssessmentWeight ?? 40}% / Examen ${100 - (d.continuousAssessmentWeight ?? 40)}%`,
  ];
  lines.forEach((line) => {
    doc.text(line, pageMargin, yPos);
    yPos += 5;
  });

  autoTable(doc, {
    head: [["Nom de l'étudiant(e)", "Note CC (/20)", "Note Examen (/20)", "Moyenne (/20)"]],
    body: rows.map((row) => [
      row.name,
      formatGrade(row.continuousAssessment),
      formatGrade(row.exam),
      formatGrade(row.finalGrade),
    ]),
    startY: yPos + 4,
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 2 },
    headStyles: {
      fillColor: [30, 80, 140],
      textColor: 255,
      fontStyle: 'bold',
      halign: 'center',
    },
    columnStyles: {
      1: { halign: 'center' },
      2: { halign: 'center' },
      3: { halign: 'center', fontStyle: 'bold' },
    },
  });

  await saveDocument(`${standardGradesFileNameBase(params)}.pdf`, doc.output("blob"));
};

export const exportSummaryCSV = async (params: ExportSummaryParams): Promise<void> => {
  const { allEvaluations, maxTotalPoints, moduleName, evaluationData } = params;
  const rows = buildSynthesisRows(params);
  const first = allEvaluations[0] ?? evaluationData;

  if (rows.length === 0 || !first) {
    toast({ variant: "destructive", title: "Aucune Donnée", description: "Aucune évaluation à exporter." });
    return;
  }

  let csv = `Synthèse des Évaluations - ${sanitizeCsvCell(moduleName)}\n`;
  if (first.evaluationSheetTitleComplement && first.evaluationSheetTitleComplement !== "...............................................................") {
    csv += `Contexte:,${csvCell(first.evaluationSheetTitleComplement)}\n`;
  }
  csv += `Université:,${csvCell(first.universityName)}\nÉtablissement:,${csvCell(first.establishmentName)}\nDépartement:,${csvCell(first.departmentName)}\n\n`;
  csv += "N°,Groupe,Nom de l'étudiant(e/s),Nom de l'enseignant(e/s),Intitulé du Projet,Niveau d'étude,Spécialité Master,Session,Année Universitaire,Note Finale,Sur\n";

  rows.forEach((row) => {
    // [SEC-03] Toutes les cellules utilisateur passent par csvCell()
    csv += [
      row.number,
      csvCell(row.group),
      csvCell(row.students),
      csvCell(row.teachers),
      csvCell(row.project),
      csvCell(row.level),
      csvCell(row.specialty),
      csvCell(row.session),
      csvCell(row.year),
      row.grade === null ? "" : row.grade.toFixed(2),
      maxTotalPoints.toFixed(2),
    ].join(',') + '\n';
  });

  const fileName = `${generateSummaryFileNameBase(moduleName)}.csv`;
  await saveDocument(
    fileName,
    new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" })
  );
};

export const exportIndividualPDF = async (params: ExportIndividualParams): Promise<void> => {
  const { criteria, selectedGrades, studentNames, teacherNames, projectName, studyLevel, studySubLevel, session, academicYear, universityName, establishmentName, departmentName, masterSpecialty, universityLogo, totalPoints, maxTotalPoints, evaluationSheetTitleComplement } = params;

  const doc = new jsPDF();
  let yPos = 15;
  const lineHeight = 6;
  const pageMargin = 14;
  const pageWidth = doc.internal.pageSize.getWidth();

  if (universityLogo) yPos = addLogoToPDF(doc, universityLogo, yPos, pageWidth, pageMargin);

  doc.setFontSize(18);
  const titleLines = doc.splitTextToSize(getDocumentTitle(evaluationSheetTitleComplement), pageWidth - (pageMargin * 2) - (universityLogo ? 30 : 0));
  doc.text(titleLines, pageMargin, yPos);
  yPos += lineHeight * titleLines.length + (titleLines.length > 1 ? 2 : 4);
  
  doc.setFontSize(11);
  const addLine = (text: string) => { doc.text(text, pageMargin, yPos); yPos += lineHeight; };
  addLine(`Université: ${universityName || 'N/A'}`);
  addLine(`Établissement: ${establishmentName || 'N/A'}`);
  addLine(`Département: ${departmentName || 'N/A'}`);
  addLine(`Niveau d'étude: ${studyLevel ? `${studyLevel} - ${studySubLevel}`: 'N/A'}`);
  if (studyLevel === "Master") addLine(`Spécialité Master: ${masterSpecialty || 'N/A'}`);
  
  addLine(`Nom de l'étudiant(e/s): ${studentNames.filter(n => n.trim()).join(', ') || 'N/A'}`);
  addLine(`Nom de l'enseignant(e/s): ${teacherNames.filter(n => n.trim()).join(', ') || 'N/A'}`);
  addLine(`Intitulé du Projet: ${projectName || 'N/A'}`);
  addLine(`Session: ${session || 'N/A'}`);
  addLine(`Année Universitaire: ${academicYear || 'N/A'}`);
  
  const tableRows: (string | number)[][] = criteria.map(c => {
    const grade = selectedGrades[c.id];
    const displayGrade = (grade && grade !== NON_NOTE_VALUE && c.coefficient > 0) ? grade : "N/A";
    const points = c.coefficient > 0 ? getPointsForSelectedGrade(grade) : 0;
    return [`${c.name}${c.details ? '\\n(' + c.details.replace(/\n/g, '\\n') + ')' : ''}`, c.coefficient, displayGrade, points.toFixed(2)];
  });

  autoTable(doc, {
    head: [["Critère d'Évaluation", "Coeff.", "Note Attribuée", "Points Obtenus"]],
    body: tableRows,
    startY: yPos + 2,
    theme: 'grid',
    styles: { halign: 'left' as const, fontSize: 10, cellPadding: 2 },
    headStyles: { fillColor: [30, 130, 100] as [number, number, number], textColor: 255, fontStyle: 'bold' as const, halign: 'center' as const },
    columnStyles: { 0: { cellWidth: 'auto' as const, halign: 'left' as const }, 1: { cellWidth: 15, halign: 'center' as const }, 2: { cellWidth: 35, halign: 'center' as const }, 3: { cellWidth: 30, halign: 'center' as const } },
    didParseCell: (data) => { if (data.column.index === 0 && typeof data.cell.raw === 'string' && data.cell.raw.includes('\\n')) data.cell.styles.valign = 'middle'; }
  });
  
  const finalY = getLastAutoTableFinalY(doc, yPos + 50);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(`Note Finale: ${totalPoints.toFixed(2)} / ${maxTotalPoints.toFixed(2)}`, pageMargin, finalY + 10);
  const pdfFileName = `evaluation_${generateFileNameBase(studentNames)}.pdf`;
  await saveDocument(pdfFileName, doc.output("blob"));
};

export const exportSummaryPDF = async (params: ExportSummaryParams): Promise<void> => {
  const { allEvaluations, maxTotalPoints, moduleName, evaluationData } = params;
  const rows = buildSynthesisRows(params);
  const first = allEvaluations[0] ?? evaluationData;

  if (rows.length === 0 || !first) {
    toast({ variant: "destructive", title: "Aucune Donnée", description: "Aucune évaluation à exporter." });
    return;
  }

  const doc = new jsPDF({ orientation: 'landscape' });
  let yPos = 15;
  const lineHeight = 7;
  const pageMargin = 14;
  const pageWidth = doc.internal.pageSize.getWidth();
  
  if (first.universityLogo) {
    try {
      const img = new window.Image();
      img.src = first.universityLogo;
      const imageType = getImageTypeFromBase64(first.universityLogo);
      const logoWidth = 20;
      const logoHeight = (img.height * logoWidth) / img.width;
      doc.addImage(first.universityLogo, imageType, pageWidth - pageMargin - logoWidth, yPos, logoWidth, logoHeight);
      yPos = Math.max(yPos, yPos + logoHeight - 10);
    } catch (e) { console.error("Error adding logo:", e); }
  }
  
  doc.setFontSize(16);
  doc.text(`Synthèse des Évaluations - ${moduleName}`, pageMargin, yPos); 
  yPos += lineHeight * 1.5;
  
  doc.setFontSize(10);
  const addLine = (text: string, factor = 0.8) => { doc.text(text, pageMargin, yPos); yPos += lineHeight * factor; };
  if (first.evaluationSheetTitleComplement && first.evaluationSheetTitleComplement !== "...............................................................") {
    addLine(`Contexte: ${first.evaluationSheetTitleComplement}`);
  }
  addLine(`Université: ${first.universityName || 'N/A'}`);
  addLine(`Établissement: ${first.establishmentName || 'N/A'}`);
  addLine(`Département: ${first.departmentName || 'N/A'}`, 1.2);

  const tableRows: (string | number)[][] = rows.map((row) => [
    row.number,
    row.group || '—',
    row.students,
    row.teachers,
    row.project,
    row.level,
    row.specialty,
    row.session,
    row.year,
    row.grade === null ? '' : row.grade.toFixed(2),
  ]);

  autoTable(doc, {
    head: [["N°", "Groupe", "Étudiant(e/s)", "Enseignant(e/s)", "Projet", "Niveau", "Spécialité", "Sess.", "Année Univ.", `Note (/${maxTotalPoints.toFixed(2)})`]],
    body: tableRows,
    startY: yPos,
    theme: 'grid',
    styles: { fontSize: 7, cellPadding: 1.5 },
    headStyles: { fillColor: [30, 130, 100] as [number, number, number], textColor: 255, fontStyle: 'bold' as const, halign: 'center' as const },
    columnStyles: { 0: { cellWidth: 8, halign: 'center' as const }, 1: { cellWidth: 24, halign: 'left' as const, fontStyle: 'bold' as const }, 2: { cellWidth: 68, halign: 'left' as const }, 3: { cellWidth: 30, halign: 'left' as const }, 4: { cellWidth: 'auto' as const, halign: 'left' as const }, 5: { cellWidth: 20, halign: 'center' as const }, 6: { cellWidth: 26, halign: 'left' as const }, 7: { cellWidth: 10, halign: 'center' as const }, 8: { cellWidth: 16, halign: 'center' as const }, 9: { cellWidth: 16, halign: 'center' as const, fontStyle: 'bold' as const } },
  });

  const summaryFileName = `${generateSummaryFileNameBase(moduleName)}.pdf`;
  await saveDocument(summaryFileName, doc.output("blob"));
};
