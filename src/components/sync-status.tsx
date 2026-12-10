"use client";

/**
 * Affichage de la synchronisation (P3) : indicateur dans l'en-tête, bandeau de
 * consentement et message d'erreur avec « Réessayer ». Aucun état métier ici :
 * tout vient de `useSync` / `status.ts`.
 */

import { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Cloud,
  CloudOff,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { SyncStatusView } from "@/lib/sync/status";

interface SyncStatusProps {
  status: SyncStatusView;
  onRetry: () => void;
}

/** Pastille compacte de l'en-tête (« Synchronisé », « 3 en attente », …). */
export function SyncStatusIndicator({ status, onRetry }: SyncStatusProps) {
  const Icon =
    status.tone === "progress"
      ? Loader2
      : status.tone === "danger"
        ? CloudOff
        : Cloud;

  return (
    <div
      role="status"
      aria-live="polite"
      title={status.description}
      className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border border-white/15 bg-white/10 px-2.5 py-2 text-xs text-white/85 sm:px-3"
    >
      <Icon
        aria-hidden="true"
        className={`h-4 w-4 ${
          status.tone === "progress" ? "animate-spin" : ""
        } ${status.tone === "danger" ? "text-red-300" : ""}`}
      />
      {/* Le libellé reste visible sur mobile : tronqué plutôt que masqué. */}
      <span className="min-w-0 truncate font-medium">{status.label}</span>
      {status.canRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 underline underline-offset-2 hover:bg-white/10"
        >
          <RefreshCw aria-hidden="true" className="h-3 w-3" />
          Réessayer
        </button>
      )}
    </div>
  );
}

/**
 * Message d'erreur détaillé, sous l'en-tête : l'enseignant doit savoir si ses
 * données sont en sûreté et si réessayer a un sens.
 */
export function SyncErrorNotice({ status, onRetry }: SyncStatusProps) {
  if (status.phase !== "error") return null;

  return (
    <Alert variant={status.canRetry ? "default" : "destructive"}>
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>{status.label}</AlertTitle>
      <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <span>{status.description}</span>
        {status.canRetry && (
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RefreshCw className="mr-1.5 h-4 w-4" />
            Réessayer
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

/**
 * Bandeau de consentement (DÉCISION 2) : rien n'est envoyé avant l'accord.
 * « Plus tard » ne mémorise rien : le bandeau revient au prochain démarrage.
 */
export function SyncConsentBanner({ onAccept }: { onAccept: () => void }) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  return (
    <Alert>
      <ShieldCheck className="h-4 w-4" />
      <AlertTitle>Synchroniser mes données entre mes appareils ?</AlertTitle>
      <AlertDescription>
        <p className="mt-1">
          Vos modules, notes et présences seraient retrouvés sur vos autres
          appareils.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => {
              onAccept();
              setDismissed(true);
            }}
          >
            Activer la synchronisation
          </Button>
          <Button size="sm" variant="outline" onClick={() => setDismissed(true)}>
            Plus tard
          </Button>
        </div>
        <details className="mt-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">
            Détails et confidentialité
          </summary>
          <p className="mt-1 leading-relaxed">
            Les données sont enregistrées sur le serveur, isolées dans votre
            compte. Le PDF du canevas et les fichiers joints ne sont pas
            envoyés. Vous pouvez continuer à travailler hors ligne : les
            modifications partiront au retour du réseau.{" "}
            <Link
              href="/confidentialite"
              className="underline underline-offset-4 hover:text-accent"
            >
              Politique de confidentialité
            </Link>
          </p>
        </details>
      </AlertDescription>
    </Alert>
  );
}
