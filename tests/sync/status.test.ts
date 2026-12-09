import { describe, expect, it } from 'vitest';

import { SyncError } from '@/lib/sync/client';
import {
  buildSyncStatus,
  describeSyncError,
  type SyncStatusInput,
} from '@/lib/sync/status';

/**
 * État de synchronisation affiché (P3) : libellés, priorité des cas et
 * messages d'erreur avec ou sans nouvelle tentative.
 */

function input(overrides: Partial<SyncStatusInput> = {}): SyncStatusInput {
  return {
    consent: true,
    ready: true,
    persistent: true,
    syncing: false,
    pending: 0,
    lastSyncAt: null,
    error: null,
    ...overrides,
  };
}

describe('messages d’erreur', () => {
  it('propose de réessayer quand le réseau manque', () => {
    const view = describeSyncError(
      new SyncError('network', 'Réseau indisponible.', { retryable: true })
    );
    expect(view).toMatchObject({ title: 'Hors ligne', canRetry: true });
    expect(view.description).toContain('cet appareil');
  });

  it('n’invite pas à réessayer après expiration de session', () => {
    const view = describeSyncError(
      new SyncError('unauthorized', 'Session expirée.', { retryable: false })
    );
    expect(view).toMatchObject({ title: 'Session expirée', canRetry: false });
    expect(view.description).toContain('Reconnectez-vous');
  });

  it('traite une panne serveur comme réessayable', () => {
    const view = describeSyncError(
      new SyncError('server', 'Indisponible.', { retryable: true })
    );
    expect(view.canRetry).toBe(true);
    expect(view.title).toBe('Serveur indisponible');
  });

  it('n’expose jamais le détail technique d’une erreur inconnue', () => {
    const view = describeSyncError(new Error('ECONNRESET 10.0.0.1:5432'));
    expect(view.title).toBe('Synchronisation impossible');
    expect(view.description).not.toContain('ECONNRESET');
    expect(view.canRetry).toBe(true);
  });
});

describe('indicateur d’état', () => {
  it('reste en pause tant que le consentement manque', () => {
    const status = buildSyncStatus(input({ consent: false }));
    expect(status).toMatchObject({
      phase: 'paused',
      tone: 'neutral',
      canRetry: false,
    });
    expect(status.label).toBe('Synchronisation en pause');
  });

  it('annonce la préparation avant le consentement et le bandeau', () => {
    const status = buildSyncStatus(input({ ready: false, consent: false }));
    expect(status).toMatchObject({
      phase: 'init',
      tone: 'progress',
      label: 'Préparation…',
      canRetry: false,
    });
    expect(status.description).toContain('stockage local');
  });

  it('affiche le nombre de modifications en attente', () => {
    expect(buildSyncStatus(input({ pending: 1 })).label).toBe(
      '1 modification en attente'
    );
    expect(buildSyncStatus(input({ pending: 3 })).label).toBe(
      '3 modifications en attente'
    );
  });

  it('privilégie l’erreur sur un cycle en cours', () => {
    const status = buildSyncStatus(
      input({
        syncing: true,
        error: {
          title: 'Hors ligne',
          description: 'En attente du réseau.',
          canRetry: true,
        },
      })
    );
    expect(status.phase).toBe('error');
    expect(status.tone).toBe('warning');
    expect(status.canRetry).toBe(true);
  });

  it('annonce la dernière synchronisation réussie', () => {
    const status = buildSyncStatus(
      input({ lastSyncAt: '2026-12-07T09:05:00.000Z' })
    );
    expect(status.phase).toBe('synced');
    expect(status.label).toBe('Synchronisé');
    expect(status.description).toMatch(/Dernier échange à \d{2}:\d{2}/);
  });

  it('signale une file non persistante', () => {
    const status = buildSyncStatus(
      input({ persistent: false, lastSyncAt: '2026-12-07T09:05:00.000Z' })
    );
    expect(status.description).toContain('pas conservée après un rechargement');
  });
});
