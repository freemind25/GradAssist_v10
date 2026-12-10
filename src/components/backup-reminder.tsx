"use client";

import { AlertTriangle, Download, History, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  formatBytes,
  type BackupStatus,
  type SafetySnapshotInfo,
} from "@/lib/backup-service";

/**
 * Rappel de sauvegarde.
 *
 * Les données pédagogiques ne quittent pas l'appareil : vider les données du
 * navigateur, changer de téléphone ou réinstaller l'application les efface
 * sans retour. Ce bandeau rend cet écart visible — il n'apparaît que lorsque
 * la dernière sauvegarde téléchargée est absente ou ancienne, ou lorsqu'une
 * copie de sécurité automatique est disponible.
 *
 * Il tient sur une seule ligne, pour rester lisible sans gêner le travail.
 * Composant purement présentatif : l'export et la restauration sont pilotés
 * par `page.tsx`, qui possède les modules.
 */

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("fr-FR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function delayLabel(days: number | null): string {
  if (days === null) return "aucune sauvegarde";
  if (days <= 0) return "sauvegarde aujourd'hui";
  if (days === 1) return "sauvegarde hier";
  return `sauvegarde il y a ${days} jours`;
}

export interface BackupReminderProps {
  status: BackupStatus;
  /** Taille des données en cours, pour situer l'enjeu. */
  storageBytes: number;
  safetySnapshot: SafetySnapshotInfo | null;
  onBackup: () => void;
  onRestoreSafety: () => void;
  onDismiss: () => void;
}

export function BackupReminder({
  status,
  storageBytes,
  safetySnapshot,
  onBackup,
  onRestoreSafety,
  onDismiss,
}: BackupReminderProps) {
  const showStale = status.stale;
  if (!showStale && !safetySnapshot) return null;

  const urgent = !status.lastBackupAt;

  return (
    <div className="space-y-2">
      {showStale && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-border/70 bg-card px-3 py-2 text-sm shadow-sm sm:items-center"
        >
          <AlertTriangle
            aria-hidden="true"
            className={`mt-0.5 h-4 w-4 shrink-0 sm:mt-0 ${
              urgent ? "text-destructive" : "text-amber-600"
            }`}
          />
          <p className="min-w-0 flex-1 leading-snug">
            <span className="font-medium text-foreground">
              {urgent
                ? "Vos données n'existent que dans ce navigateur"
                : "Votre sauvegarde est ancienne"}
            </span>
            <span className="block text-xs text-muted-foreground sm:inline sm:text-sm">
              {" "}
              — {formatBytes(storageBytes)} ·{" "}
              {urgent
                ? "vider le navigateur les effacerait"
                : delayLabel(status.daysSinceBackup)}
            </span>
          </p>
          <div className="flex w-full shrink-0 items-center gap-1 sm:w-auto">
            <Button
              size="sm"
              variant={urgent ? "default" : "outline"}
              onClick={onBackup}
              className="h-8 flex-1 sm:flex-none"
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              <span className="sm:hidden">Sauvegarder</span>
              <span className="hidden sm:inline">
                Télécharger une sauvegarde
              </span>
            </Button>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Masquer le rappel de sauvegarde"
              className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {safetySnapshot && (
        <div className="flex items-start gap-3 rounded-lg border border-border/60 bg-muted/40 px-3 py-2 text-xs text-muted-foreground sm:items-center">
          <History aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 sm:mt-0" />
          <p className="min-w-0 flex-1 leading-snug">
            Copie de sécurité du{" "}
            <span className="text-foreground">
              {formatDate(safetySnapshot.savedAt)}
            </span>{" "}
            ({safetySnapshot.moduleCount} module(s),{" "}
            {safetySnapshot.reason || "avant une opération"}). PDF de canevas et
            logo non inclus.
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={onRestoreSafety}
            className="h-8 shrink-0"
          >
            Restaurer
          </Button>
        </div>
      )}
    </div>
  );
}
