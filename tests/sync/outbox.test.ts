import { beforeEach, describe, expect, it } from 'vitest';

import {
  createMemoryMetaStore,
  createMemoryOutbox,
  createSyncStorage,
  emptySyncState,
  type OutboxEntry,
  type SyncOutbox,
} from '@/lib/sync/outbox';
import type { ModuleDocument } from '@/lib/sync/types';

/**
 * File hors ligne (P2) : une seule opération en attente par module, ordre
 * d'envoi stable, acquittement, et repli mémoire sans IndexedDB.
 */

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

let outbox: SyncOutbox;

beforeEach(() => {
  outbox = createMemoryOutbox();
});

describe('file hors ligne', () => {
  it('ne conserve qu’une opération par module (coalescence)', async () => {
    await outbox.enqueue(entry('module_1', { payload: document('module_1', 'V1') }));
    await outbox.enqueue(entry('module_1', { payload: document('module_1', 'V2') }));
    await outbox.enqueue(entry('module_2'));

    const pending = await outbox.pending();
    expect(pending).toHaveLength(2);
    expect(pending.map((item) => item.moduleId).sort()).toEqual([
      'module_1',
      'module_2',
    ]);
    expect(pending.find((item) => item.moduleId === 'module_1')?.payload.name).toBe(
      'V2'
    );
  });

  it('remplace une modification par une suppression (tombstone)', async () => {
    await outbox.enqueue(entry('module_1'));
    await outbox.enqueue(entry('module_1', { type: 'delete', baseRevision: 3 }));

    const pending = await outbox.pending();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ type: 'delete', baseRevision: 3 });
  });

  it('respecte l’ordre d’écriture et acquitte par module', async () => {
    await outbox.enqueue(
      entry('module_1', { enqueuedAt: '2026-01-01T10:00:00.000Z' })
    );
    await outbox.enqueue(
      entry('module_2', { enqueuedAt: '2026-01-01T09:00:00.000Z' })
    );

    expect((await outbox.pending()).map((item) => item.moduleId)).toEqual([
      'module_2',
      'module_1',
    ]);

    await outbox.acknowledge(['module_2']);
    expect(await outbox.count()).toBe(1);
    expect((await outbox.pending())[0].moduleId).toBe('module_1');

    await outbox.clear();
    expect(await outbox.count()).toBe(0);
  });
});

describe('état de synchronisation', () => {
  it('isole les copies rendues par le magasin', async () => {
    const meta = createMemoryMetaStore();
    const state = await meta.load();
    expect(state).toEqual(emptySyncState());

    state.cursor = 12;
    state.bases.module_1 = document('module_1');
    await meta.save(state);

    const reloaded = await meta.load();
    expect(reloaded.cursor).toBe(12);
    expect(reloaded.bases.module_1.name).toBe('Urbanisme');

    // Toute mutation ultérieure de l'objet chargé reste locale.
    reloaded.bases.module_1.name = 'modifié sans sauvegarde';
    expect((await meta.load()).bases.module_1.name).toBe('Urbanisme');
  });
});

describe('choix du stockage', () => {
  it('retombe sur la mémoire quand IndexedDB est absent', async () => {
    // L'environnement de test (Node) n'expose pas IndexedDB.
    const storage = await createSyncStorage();
    expect(storage.persistent).toBe(false);

    await storage.outbox.enqueue(entry('module_1'));
    expect(await storage.outbox.count()).toBe(1);
  });
});
