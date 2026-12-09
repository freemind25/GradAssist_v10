import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  closeSyncDatabase,
  createSyncStorage,
  emptySyncState,
  type OutboxEntry,
} from '@/lib/sync/outbox';
import type { ModuleDocument } from '@/lib/sync/types';

/**
 * File hors ligne dans un vrai IndexedDB (`fake-indexeddb`) : la connexion
 * partagée doit survivre à une fermeture — ou être rouverte — au lieu d'être
 * resservie depuis le cache alors qu'elle est morte.
 */

const DB_NAME = 'GradeAssist_Sync';

function document(id: string, name = 'Urbanisme'): ModuleDocument {
  return {
    id,
    name,
    type: 'atelier',
    evaluationData: { attendance: {} },
  };
}

function entry(moduleId: string, overrides: Partial<OutboxEntry> = {}): OutboxEntry {
  const timestamp = new Date().toISOString();
  return {
    moduleId,
    opId: `op_${moduleId}_${Math.random().toString(36).slice(2, 8)}`,
    type: 'upsert',
    baseRevision: 0,
    baseSnapshot: null,
    payload: document(moduleId),
    clientUpdatedAt: timestamp,
    enqueuedAt: timestamp,
    ...overrides,
  };
}

function deleteDatabase(): Promise<void> {
  closeSyncDatabase();
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () =>
      reject(request.error ?? new Error('Suppression de la base impossible.'));
    request.onblocked = () =>
      reject(new Error('Suppression de la base bloquée par une connexion.'));
  });
}

beforeEach(async () => {
  await deleteDatabase();
});

afterEach(() => {
  closeSyncDatabase();
});

describe('stockage IndexedDB', () => {
  it('rouvre la connexion après fermeture au lieu de réutiliser une poignée morte', async () => {
    const storage = await createSyncStorage();
    expect(storage.persistent).toBe(true);

    await storage.outbox.enqueue(entry('module_1'));
    expect(await storage.outbox.count()).toBe(1);

    // Fermeture explicite : fin d'onglet, migration de schéma, déconnexion.
    closeSyncDatabase();

    // Avant correction, `createSyncStorage` fermait la connexion puis la
    // laissait dans le cache : ces appels levaient `InvalidStateError`.
    expect(await storage.outbox.count()).toBe(1);
    await storage.outbox.enqueue(entry('module_2'));
    expect((await storage.outbox.pending()).map((item) => item.moduleId)).toEqual([
      'module_1',
      'module_2',
    ]);
  });

  it('conserve l’état de synchronisation à travers fermeture et réouverture', async () => {
    const storage = await createSyncStorage();
    const state = { ...emptySyncState(), deviceId: 'device-1', cursor: 7 };
    state.bases.module_1 = document('module_1');
    await storage.meta.save(state);

    closeSyncDatabase();

    const reloaded = await storage.meta.load();
    expect(reloaded.deviceId).toBe('device-1');
    expect(reloaded.cursor).toBe(7);
    expect(reloaded.bases.module_1.name).toBe('Urbanisme');
  });

  it('crée un second stockage sur la connexion partagée', async () => {
    const first = await createSyncStorage();
    await first.outbox.enqueue(entry('module_1'));

    const second = await createSyncStorage();
    expect(second.persistent).toBe(true);
    expect(await second.outbox.count()).toBe(1);

    await second.outbox.acknowledge(['module_1']);
    expect(await first.outbox.count()).toBe(0);
  });
});
