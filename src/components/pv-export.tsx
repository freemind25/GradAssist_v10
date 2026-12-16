"use client";

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { Button } from "@/components/ui/button";
import { FileDown } from "lucide-react";
import { saveDocument } from "@/lib/export-guard";
import { resultGradeOutOf20 } from "@/lib/student-grades";
import {
  collectEvaluationStudentNames,
  resolveStudentResultForDisplay,
} from "@/lib/subgroup-grades";
import { splitStudentName } from "@/lib/student-name";
import type { EvaluationData } from "@/types";

interface PvExportProps {
  evaluationData: EvaluationData;
  moduleName: string;
}

export function PvExport({ evaluationData, moduleName }: PvExportProps) {
  const generatePv = async () => {
    const d = evaluationData;
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 12;
    const contentWidth = pageWidth - margin * 2;

    // ── Colors ──
    const primaryColor: [number, number, number] = [30, 80, 140];
    const darkText: [number, number, number] = [30, 30, 30];
    const grayText: [number, number, number] = [100, 100, 100];

    // ══════════════════════════════════════════════════════════════
    //  HEADER — Official Algerian University Format
    // ══════════════════════════════════════════════════════════════

    let yPos = 10;

    // ── Left header: Republic info ──
    doc.setFontSize(8);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...darkText);
    doc.text("Republique Algerienne Democratique et Populaire", margin, yPos);
    yPos += 4;

    doc.setFontSize(7);
    doc.setFont("helvetica", "normal");
    doc.text("Ministere de l'Enseignement Superieur et de la Recherche Scientifique", margin, yPos);
    yPos += 4;

    // University name
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(d.universityName || "............", margin, yPos);
    yPos += 5;

    // Institute
    doc.setFontSize(8);
    doc.setFont("helvetica", "normal");
    doc.text(d.establishmentName || "............", margin, yPos);
    yPos += 4;

    // Department
    doc.text(d.departmentName || "............", margin, yPos);

    // ── Right header: Logo + Arabic text ──
    if (d.universityLogo) {
      try {
        // Dimensions lues de façon synchrone : `new window.Image()` renvoyait
        // 0/0 tant que l'image n'était pas chargée (ratio NaN, logo absent).
        const props = doc.getImageProperties(d.universityLogo);
        const logoWidth = 22;
        const logoHeight = props.width > 0 ? (props.height * logoWidth) / props.width : logoWidth;
        const typeMatch = d.universityLogo.match(/^data:image\/(png|jpe?g|gif);base64,/);
        const logoType =
          typeMatch?.[1] === "jpeg" || typeMatch?.[1] === "jpg"
            ? "JPEG"
            : typeMatch?.[1] === "gif"
              ? "GIF"
              : "PNG";
        doc.addImage(d.universityLogo, logoType, pageWidth - margin - logoWidth, 8, logoWidth, logoHeight);
      } catch {
        // Logo illisible : on continue sans lui plutôt que d'échouer.
      }
    }

    // Arabic header text (right-aligned)
    doc.setFontSize(7);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(...grayText);
    const arabicLines = [
      "الجمهورية الجزائرية الديمقراطية الشعبية",
      "وزارة التعليم العالي والبحث العلمي",
      d.universityName || "جامعة قسنطينة 3",
    ];
    let arabicY = 10;
    arabicLines.forEach((line) => {
      doc.text(line, pageWidth - margin - 24, arabicY, { align: "right" });
      arabicY += 4;
    });

    // ── Separator line ──
    yPos = Math.max(yPos, arabicY) + 2;
    doc.setDrawColor(...primaryColor);
    doc.setLineWidth(0.5);
    doc.line(margin, yPos, pageWidth - margin, yPos);
    yPos += 6;

    // ══════════════════════════════════════════════════════════════
    //  METADATA FIELDS
    // ══════════════════════════════════════════════════════════════

    doc.setFontSize(8);
    doc.setTextColor(...darkText);

    const leftCol = margin;
    const midCol = pageWidth / 2;

    // Left column
    doc.setFont("helvetica", "bold");
    doc.text("Annee Academique:", leftCol, yPos);
    doc.setFont("helvetica", "normal");
    doc.text(d.academicYear || "............", leftCol + 32, yPos);

    doc.setFont("helvetica", "bold");
    doc.text("Filiere:", leftCol, yPos + 5);
    doc.setFont("helvetica", "normal");
    doc.text(d.masterSpecialty || d.departmentName || "............", leftCol + 18, yPos + 5);

    doc.setFont("helvetica", "bold");
    doc.text("Specialite:", leftCol, yPos + 10);
    doc.setFont("helvetica", "normal");
    doc.text(d.departmentName || "............", leftCol + 22, yPos + 10);

    doc.setFont("helvetica", "bold");
    doc.text("Niveau:", leftCol, yPos + 15);
    doc.setFont("helvetica", "normal");
    doc.text(
      d.studyLevel && d.studySubLevel ? `${d.studyLevel} ${d.studySubLevel}` : "............",
      leftCol + 16,
      yPos + 15
    );

    // Right column
    doc.setFont("helvetica", "bold");
    doc.text("Domaine:", midCol, yPos);
    doc.setFont("helvetica", "normal");
    doc.text(d.departmentName || "........................................", midCol + 20, yPos);

    doc.setFont("helvetica", "bold");
    doc.text("Periode:", midCol, yPos + 5);
    doc.setFont("helvetica", "normal");
    doc.text(d.session || "............", midCol + 18, yPos + 5);

    doc.setFont("helvetica", "bold");
    doc.text("Enseignant:", midCol, yPos + 10);
    doc.setFont("helvetica", "normal");
    doc.text(d.teacherNames.filter((n) => n.trim()).join(", ") || "............", midCol + 24, yPos + 10);

    doc.setFont("helvetica", "bold");
    doc.text("Section/Groupe:", midCol, yPos + 15);
    doc.setFont("helvetica", "normal");
    const groupNames = (d.workGroups ?? [])
      .map((group) => group.name.trim())
      .filter(Boolean)
      .join(", ");
    doc.text(groupNames || "............", midCol + 30, yPos + 15);

    // ── Matière line (full width) ──
    yPos += 22;
    doc.setFont("helvetica", "bold");
    doc.text("Matiere:", leftCol, yPos);
    doc.setFont("helvetica", "normal");
    doc.text(moduleName || "............", leftCol + 18, yPos);

    // ══════════════════════════════════════════════════════════════
    //  TITLE
    // ══════════════════════════════════════════════════════════════

    yPos += 8;
    doc.setFillColor(240, 240, 240);
    doc.rect(margin, yPos - 4, contentWidth, 8, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(...primaryColor);
    doc.text("PV des notes CC par matiere (Enseignant)", pageWidth / 2, yPos + 1, { align: "center" });

    // ══════════════════════════════════════════════════════════════
    //  GRADES TABLE
    // ══════════════════════════════════════════════════════════════

    yPos += 8;

    // Les étudiants peuvent venir de la liste principale, des sous-groupes ou
    // des résultats enregistrés : le PV n'est plus vide si la liste a été vidée.
    const studentNames = collectEvaluationStudentNames(d);

    // Build table data
    const tableRows: (string | number)[][] = studentNames.map((name, i) => {
      // Fusion des colonnes « Nom » et « Prénom » en une seule « Nom-Prénom » :
      // on garde la mise en forme d'origine (premier mot en majuscules) mais on
      // évite la coupure ambiguë d'un nom composé entre deux colonnes.
      const { nom, prenom } = splitStudentName(name);
      const fullName = [nom, prenom].filter(Boolean).join(' ');
      // La note vient du résultat validé de l'étudiant, ou à défaut de son
      // sous-groupe noté. Pour un atelier, la note CC est la note ramenée sur 20.
      const result = resolveStudentResultForDisplay(d, name);
      const finalGrade = result ? resultGradeOutOf20(result) : null;
      const continuousAssessment =
        result && result.moduleType !== "atelier"
          ? (result.continuousAssessment ?? null)
          : finalGrade;
      return [
        i + 1,
        // Le matricule n'existe pas dans les données : case laissée vide plutôt
        // qu'un numéro inventé qui aurait l'air officiel.
        "",
        fullName,
        continuousAssessment === null ? "" : continuousAssessment.toFixed(2),
        finalGrade === null ? "" : finalGrade.toFixed(2),
        "",
      ];
    });

    autoTable(doc, {
      startY: yPos,
      head: [["#", "Matricule", "Nom-Prénom", "Note CC", "Note corrigee", "Signature"]],
      body: tableRows,
      theme: "grid",
      styles: {
        fontSize: 8,
        cellPadding: 2,
        halign: "center",
        lineColor: [180, 180, 180],
        lineWidth: 0.3,
      },
      headStyles: {
        fillColor: primaryColor,
        textColor: 255,
        fontStyle: "bold",
        halign: "center",
        fontSize: 8,
      },
      columnStyles: {
        0: { cellWidth: 10, halign: "center" },
        1: { cellWidth: 28, halign: "center", font: "helvetica", fontSize: 7 },
        2: { cellWidth: 70, halign: "left", fontStyle: "bold" },
        3: { cellWidth: 22, halign: "center" },
        4: { cellWidth: 22, halign: "center" },
        5: { cellWidth: 30, halign: "center" },
      },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      margin: { left: margin, right: margin },
      didParseCell: (data) => {
        // Style alternating rows
        if (data.section === "body" && data.row.index % 2 === 1) {
          data.cell.styles.fillColor = [243, 244, 246];
        }
      },
    });

    // ══════════════════════════════════════════════════════════════
    //  FOOTER
    // ══════════════════════════════════════════════════════════════

    const finalY = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable?.finalY || pageHeight - 30;

    if (finalY + 20 < pageHeight) {
      doc.setFontSize(7);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(...grayText);
      doc.text(`Fait le ${new Date().toLocaleDateString("fr-FR")}`, margin, finalY + 8);
      doc.text("Signature de l'enseignant:", pageWidth - margin - 50, finalY + 8);
      doc.line(pageWidth - margin - 50, finalY + 12, pageWidth - margin, finalY + 12);
    }

    // ── Save ──
    const annee = (d.academicYear || "annee").replace(/\//g, "-");
    const filename = `PV_notes_${moduleName.replace(/\s/g, "_")}_${annee}.pdf`;
    await saveDocument(filename, doc.output("blob"));
  };

  return (
    <Button
      onClick={generatePv}
      variant="outline"
      size="sm"
      className="gap-1.5 border-primary/30 text-primary hover:bg-primary/10"
    >
      <FileDown className="h-4 w-4" />
      PV des Notes
    </Button>
  );
}
