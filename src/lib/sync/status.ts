/**
 * État de synchronisation lisible par l'enseignant (P3).
 *
 * Ce module ne dépend ni de React ni du DOM : il transforme les faits bruts du
 * client (consentement, cycle en cours, file, dernière réussite, erreur) en un
 * libellé, une description et une couleur. L'indicateur, le bandeau et les
 * tests partagent ainsi exactement la même règle.
 */

import { SyncError } from './client';

export type SyncPhase =
  | 'init'
  | 'paused'
  | 'syncing'
  | 'pending'
  | 'synced'
  | 'error';

export type SyncTone = 'neutral' | 'progress' | 'success' | 'warning' | 'danger';

/** Message d'erreur présentable, avec la possibilité de réessayer. */
export interface SyncErrorView {
  title: string;
  description: string;
  /** `false` : réessayer à l'identique échouerait (session expirée, refus). */
  canRetry: boolean;
}

export interface SyncStatusInput {
  /** L'enseignant a accepté le stockage côté serveur. */
  consent: boolean;
  /** Le client et son stockage local sont prêts. */
  ready: boolean;
  /** `false` : file en mémoire, perdue au rechargement. */
  persistent: boolean;
  syncing: boolean;
  /** Opérations en attente d'envoi. */
  pending: number;
  lastSyncAt: string | null;
  error: SyncErrorView | null;
}

export interface SyncStatusView {
  phase: SyncPhase;
  tone: SyncTone;
  label: string;
  description: string;
  canRetry: boolean;
}

/**
 * Convertit une erreur de synchronisation en message actionnable. Les codes
 * viennent de `SyncError` ; tout le reste est traité comme une panne
 * réessayable, sans exposer de détail technique à l'enseignant.
 */
export function describeSyncError(cause: unknown): SyncErrorView {
  if (cause instanceof SyncError) {
    switch (cause.code) {
      case 'network':
        return {
          title: 'Hors ligne',
          description:
            'Les modifications restent enregistrées sur cet appareil et seront envoyées dès le retour du réseau.',
          canRetry: true,
        };
      case 'unauthorized':
        return {
          title: 'Session expirée',
          description:
            'Reconnectez-vous pour reprendre la synchronisation. Vos données restent sur cet appareil.',
          canRetry: false,
        };
      case 'rate-limited':
        return {
          title: 'Trop de requêtes',
          description:
            'La synchronisation reprend automatiquement dans quelques instants.',
          canRetry: true,
        };
      case 'server':
        return {
          title: 'Serveur indisponible',
          description:
            'Le service de synchronisation ne répond pas. Vos données restent sur cet appareil.',
          canRetry: true,
        };
      case 'invalid':
        return {
          title: 'Synchronisation refusée',
          description:
            'Le serveur a refusé cette modification. Vos données locales restent intactes.',
          canRetry: false,
        };
    }
  }

  return {
    title: 'Synchronisation impossible',
    description:
      'Une erreur inattendue est survenue. Vos données restent sur cet appareil.',
    canRetry: true,
  };
}

const PERSISTENCE_WARNING =
  ' La file hors ligne n’est pas conservée après un rechargement : gardez l’application ouverte jusqu’à la fin de l’envoi.';

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function buildSyncStatus(input: SyncStatusInput): SyncStatusView {
  // Avant tout : le client ouvre son stockage. Cet état passe avant le
  // consentement, sinon l'en-tête annoncerait « en pause » alors que le
  // démarrage est encore en cours et que le bandeau n'est pas encore affiché.
  if (!input.ready) {
    return {
      phase: 'init',
      tone: 'progress',
      label: 'Préparation…',
      description: 'Ouverture du stockage local de la synchronisation.',
      canRetry: false,
    };
  }

  if (!input.consent) {
    return {
      phase: 'paused',
      tone: 'neutral',
      label: 'Synchronisation en pause',
      description:
        'Vos données ne quittent pas cet appareil. Activez la synchronisation pour les retrouver sur vos autres appareils.',
      canRetry: false,
    };
  }

  if (input.error) {
    return {
      phase: 'error',
      tone: input.error.canRetry ? 'warning' : 'danger',
      label: input.error.title,
      description: input.error.description,
      canRetry: input.error.canRetry,
    };
  }

  if (input.syncing) {
    return {
      phase: 'syncing',
      tone: 'progress',
      label: 'Synchronisation…',
      description: 'Échange en cours avec le serveur.',
      canRetry: false,
    };
  }

  if (input.pending > 0) {
    const plural = input.pending > 1 ? 's' : '';
    return {
      phase: 'pending',
      tone: 'warning',
      label: `${input.pending} modification${plural} en attente`,
      description:
        'Elles seront envoyées à la prochaine synchronisation.' +
        (input.persistent ? '' : PERSISTENCE_WARNING),
      canRetry: false,
    };
  }

  if (input.lastSyncAt) {
    const time = formatTime(input.lastSyncAt);
    return {
      phase: 'synced',
      tone: 'success',
      label: 'Synchronisé',
      description:
        (time ? `Dernier échange à ${time}.` : 'Dernier échange réussi.') +
        (input.persistent ? '' : PERSISTENCE_WARNING),
      canRetry: false,
    };
  }

  return {
    phase: 'synced',
    tone: 'success',
    label: 'À jour',
    description:
      'Toutes les modifications sont enregistrées sur le serveur.' +
      (input.persistent ? '' : PERSISTENCE_WARNING),
    canRetry: false,
  };
}
