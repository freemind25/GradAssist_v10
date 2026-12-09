import { describe, expect, it, vi } from 'vitest';

import {
  backoffDelay,
  createSyncClient,
  SyncError,
  SYNC_BATCH_SIZE,
  type LocalModules,
  type SyncTransport,
} from '@/lib/sync/client';
import {
  createMemoryMetaStore,
  createMemoryOutbox,
  type SyncState,
} from '@/lib/sync/outbox';
import { pullModules, pushOperations } from '@/lib/sync/service';
import type {
  ModuleDocument,
  PullResponse,
  PushResponse,
  SyncOperation,
} from '@/lib/sync/types';

import { createMemorySyncStore, type MemorySyncStore } from './memory-store';

/**
 * Client de synchronisation (P2).
 *
 * Les scénarios « deux appareils » passent par la vraie logique serveur
 * (`pushOperations` / `pullModules`) sur un magasin en mémoire : le client est
 * donc testé contre la fusion réelle, pas contre un double simplifié.
 */

const USER = 'user_a';

function document(
  id: string,
  overrides: Record<string, unknown> = {}
): ModuleDocument {
  return {
    id,
    name: 'Urbanisme',
    type: 'atelier',
    evaluationData: {
      attendance: {},
      selectedGrades: {},
      syllabus: { chapters: [], pdfFileName: null, pdfDataUrl: null },
      ...overrides,
    },
  };
}

function createLocal(initial: ModuleDocument[] = []): LocalModules & {
  snapshot(): ModuleDocument[];
} {
  const modules = new Map(initial.map((item) => [item.id, structuredClone(item)]));
  return {
    read: (moduleId) => modules.get(moduleId) ?? null,
    write: (moduleId, next) => {
      if (next === null) modules.delete(moduleId);
      else modules.set(moduleId, structuredClone(next));
    },
    snapshot: () => [...modules.values()],
  };
}

interface ServerOptions {
  store?: MemorySyncStore;
  onPush?: () => void;
  onPull?: () => void;
}

function createServerTransport(options: ServerOptions = {}) {
  const store = options.store ?? createMemorySyncStore();
  const calls = { push: 0, pull: 0 };

  const transport: SyncTransport = {
    async pull(cursor) {
      calls.pull += 1;
      options.onPull?.();
      return pullModules(store, USER, cursor, 100);
    },
    async push(deviceId, operations) {
      calls.push += 1;
      options.onPush?.();
      return pushOperations(store, USER, { deviceId, operations });
    },
  };

  return { store, calls, transport };
}

function emptyPull(cursor = 0): PullResponse {
  return {
    cursor,
    hasMore: false,
    serverTime: new Date().toISOString(),
    modules: [],
  };
}

function emptyPush(): PushResponse {
  return { results: [], serverRevision: 0 };
}

describe('cycle nominal', () => {
  it('envoie une modification locale puis récupère la révision serveur', async () => {
    const { store, transport, calls } = createServerTransport();
    const local = createLocal([document('module_1')]);
    const client = createSyncClient({
      transport,
      outbox: createMemoryOutbox(),
      meta: createMemoryMetaStore(),
      local,
    });

    await client.noteModuleChanged(local.read('module_1')!);
    expect(await client.pendingCount()).toBe(1);

    const summary = await client.syncOnce();

    expect(calls).toEqual({ push: 1, pull: 1 });
    expect(summary).toMatchObject({ pushed: 1, pulled: 1, rejected: 0 });
    expect(await client.pendingCount()).toBe(0);

    const stored = store.modulesFor(USER).get('module_1');
    expect(stored?.revision).toBe(1);
    expect(local.read('module_1')?.name).toBe('Urbanisme');
  });

  it('ne renvoie rien quand le module est identique à sa base', async () => {
    const { transport } = createServerTransport();
    const local = createLocal([document('module_1')]);
    const client = createSyncClient({
      transport,
      outbox: createMemoryOutbox(),
      meta: createMemoryMetaStore(),
      local,
    });

    await client.noteLocalModules(local.snapshot());
    await client.syncOnce();
    expect(await client.pendingCount()).toBe(0);

    // Même contenu : aucune nouvelle écriture.
    await client.noteLocalModules(local.snapshot());
    expect(await client.pendingCount()).toBe(0);
  });

  it('regroupe plusieurs saisies hors ligne en une seule opération', async () => {
    const { transport, calls } = createServerTransport();
    const local = createLocal([document('module_1')]);
    const client = createSyncClient({
      transport,
      outbox: createMemoryOutbox(),
      meta: createMemoryMetaStore(),
      local,
    });

    for (const name of ['V1', 'V2', 'V3']) {
      local.write('module_1', document('module_1', { projectName: name }));
      await client.noteModuleChanged(local.read('module_1')!);
      expect(await client.pendingCount()).toBe(1);
    }

    await client.syncOnce();
    expect(calls.push).toBe(1);
    expect(await client.pendingCount()).toBe(0);
  });

  it('découpe un arriéré en lots de dix opérations', async () => {
    const { store, transport, calls } = createServerTransport();
    const modules = Array.from({ length: 12 }, (_, index) =>
      document(`module_${index}`)
    );
    const local = createLocal(modules);
    const client = createSyncClient({
      transport,
      outbox: createMemoryOutbox(),
      meta: createMemoryMetaStore(),
      local,
    });

    await client.noteLocalModules(modules);
    await client.syncOnce();

    expect(SYNC_BATCH_SIZE).toBe(10);
    expect(calls.push).toBe(2);
    expect(store.modulesFor(USER).size).toBe(12);
  });

  it('suit la pagination du pull (hasMore)', async () => {
    const pages: PullResponse[] = [
      {
        cursor: 5,
        hasMore: true,
        serverTime: new Date().toISOString(),
        modules: [
          {
            moduleId: 'module_1',
            revision: 1,
            deleted: false,
            payload: document('module_1'),
            clientUpdatedAt: new Date().toISOString(),
            serverUpdatedAt: new Date().toISOString(),
          },
        ],
      },
      { ...emptyPull(9) },
    ];

    const transport: SyncTransport = {
      pull: vi.fn(async () => pages.shift()!),
      push: vi.fn(async () => emptyPush()),
    };
    const meta = createMemoryMetaStore();
    const local = createLocal();
    const client = createSyncClient({
      transport,
      outbox: createMemoryOutbox(),
      meta,
      local,
    });

    const summary = await client.syncOnce();
    expect(summary.pulled).toBe(1);
    expect(summary.cursor).toBe(9);
    expect(local.read('module_1')).not.toBeNull();
    expect((await meta.load()).cursor).toBe(9);
  });
});

describe('deux appareils', () => {
  function device(store: MemorySyncStore, clock: () => number) {
    const local = createLocal();
    const client = createSyncClient({
      transport: createServerTransport({ store }).transport,
      outbox: createMemoryOutbox(),
      meta: createMemoryMetaStore(),
      local,
      now: clock,
    });
    return { client, local };
  }

  it('fusionne des modifications concurrentes sur des champs différents', async () => {
    const store = createMemorySyncStore();
    const phone = device(store, () => Date.parse('2026-03-01T10:00:00.000Z'));
    const pc = device(store, () => Date.parse('2026-03-01T10:00:05.000Z'));

    // État initial partagé.
    phone.local.write(
      'module_1',
      document('module_1', {
        attendance: { '2026-03-01': { Alice: 'present' } },
        selectedGrades: { oral: '3' },
      })
    );
    await phone.client.noteLocalModules(phone.local.snapshot());
    await phone.client.syncOnce();
    await pc.client.syncOnce();

    // Hors ligne : le téléphone change une présence, le PC une note.
    phone.local.write(
      'module_1',
      document('module_1', {
        attendance: { '2026-03-01': { Alice: 'absent' } },
        selectedGrades: { oral: '3' },
      })
    );
    await phone.client.noteModuleChanged(phone.local.read('module_1')!);

    pc.local.write(
      'module_1',
      document('module_1', {
        attendance: { '2026-03-01': { Alice: 'present' } },
        selectedGrades: { oral: '5' },
      })
    );
    await pc.client.noteModuleChanged(pc.local.read('module_1')!);

    await phone.client.syncOnce();
    const pcSummary = await pc.client.syncOnce();

    expect(pcSummary.conflicts).toBe(0);
    expect(store.conflicts).toHaveLength(0);

    const evaluationData = pc.local.read('module_1')!.evaluationData as Record<
      string,
      unknown
    >;
    expect(evaluationData.attendance).toEqual({
      '2026-03-01': { Alice: 'absent' },
    });
    expect(evaluationData.selectedGrades).toEqual({ oral: '5' });

    // Le téléphone récupère la fusion au cycle suivant.
    await phone.client.syncOnce();
    const merged = phone.local.read('module_1')!.evaluationData as Record<
      string,
      unknown
    >;
    expect(merged.selectedGrades).toEqual({ oral: '5' });
    expect(merged.attendance).toEqual({
      '2026-03-01': { Alice: 'absent' },
    });
  });

  it('arbitre un conflit sur le même champ et adopte la version gagnante', async () => {
    const store = createMemorySyncStore();
    const phone = device(store, () => Date.parse('2026-03-01T10:00:00.000Z'));
    const pc = device(store, () => Date.parse('2026-03-01T10:00:10.000Z'));

    phone.local.write(
      'module_1',
      document('module_1', { attendance: { '2026-03-01': { Alice: 'present' } } })
    );
    await phone.client.noteLocalModules(phone.local.snapshot());
    await phone.client.syncOnce();
    await pc.client.syncOnce();

    phone.local.write(
      'module_1',
      document('module_1', { attendance: { '2026-03-01': { Alice: 'late' } } })
    );
    await phone.client.noteModuleChanged(phone.local.read('module_1')!);
    await phone.client.syncOnce();

    pc.local.write(
      'module_1',
      document('module_1', { attendance: { '2026-03-01': { Alice: 'absent' } } })
    );
    await pc.client.noteModuleChanged(pc.local.read('module_1')!);
    const summary = await pc.client.syncOnce();

    expect(summary.conflicts).toBe(1);
    expect(store.conflicts.length).toBeGreaterThan(0);
    expect(
      (pc.local.read('module_1')!.evaluationData as Record<string, unknown>)
        .attendance
    ).toEqual({ '2026-03-01': { Alice: 'absent' } });
  });

  it('propage une suppression sous forme de tombstone', async () => {
    const store = createMemorySyncStore();
    const phone = device(store, () => Date.parse('2026-03-01T10:00:00.000Z'));
    const pc = device(store, () => Date.parse('2026-03-01T10:00:00.000Z'));

    phone.local.write('module_1', document('module_1'));
    phone.local.write('module_2', document('module_2'));
    await phone.client.noteLocalModules(phone.local.snapshot());
    await phone.client.syncOnce();
    await pc.client.syncOnce();
    expect(pc.local.read('module_1')).not.toBeNull();

    phone.local.write('module_1', null);
    await phone.client.noteModuleDeleted('module_1');
    await phone.client.syncOnce();

    expect(store.modulesFor(USER).get('module_1')!.deletedAt).not.toBeNull();

    await pc.client.syncOnce();
    expect(pc.local.read('module_1')).toBeNull();
    // Les autres modules restent intacts.
    expect(pc.local.read('module_2')).not.toBeNull();
  });

  it('ne remplace pas une modification locale non encore envoyée', async () => {
    const remote = document('module_1', { projectName: 'version serveur' });

    const meta = createMemoryMetaStore({
      deviceId: 'dev_test',
      cursor: 1,
      revisions: { module_1: 1 },
      bases: { module_1: document('module_1', { projectName: 'base' }) },
    } satisfies Partial<SyncState>);

    const local = createLocal([
      document('module_1', { projectName: 'frappe en cours' }),
    ]);

    // Le pull reçoit une version distante plus récente.
    const pull = vi.fn(
      async (): Promise<PullResponse> => ({
        cursor: 2,
        hasMore: false,
        serverTime: new Date().toISOString(),
        modules: [
          {
            moduleId: 'module_1',
            revision: 2,
            deleted: false,
            payload: remote,
            clientUpdatedAt: new Date().toISOString(),
            serverUpdatedAt: new Date().toISOString(),
          },
        ],
      })
    );
    const client = createSyncClient({
      transport: { pull, push: async () => emptyPush() },
      outbox: createMemoryOutbox(),
      meta,
      local,
    });

    await client.syncOnce();

    expect(pull).toHaveBeenCalledWith(1);
    // La saisie non envoyée est conservée : le push suivant la fusionnera.
    expect(
      (local.read('module_1')!.evaluationData as Record<string, unknown>)
        .projectName
    ).toBe('frappe en cours');
  });
});

describe('données locales uniquement (DÉCISION 4)', () => {
  it('n’envoie jamais le PDF du canevas et le conserve localement', async () => {
    const { store, transport } = createServerTransport();
    const local = createLocal([
      document('module_1', {
        syllabus: {
          chapters: [],
          pdfFileName: 'cours.pdf',
          pdfDataUrl: 'data:application/pdf;base64,AAAA',
        },
      }),
    ]);
    const client = createSyncClient({
      transport,
      outbox: createMemoryOutbox(),
      meta: createMemoryMetaStore(),
      local,
    });

    await client.noteLocalModules(local.snapshot());
    await client.syncOnce();

    const storedPayload = store.modulesFor(USER).get('module_1')!.payload as {
      evaluationData: { syllabus: { pdfDataUrl: string | null } };
    };
    expect(storedPayload.evaluationData.syllabus.pdfDataUrl).toBeNull();

    // La copie locale garde son PDF.
    const localSyllabus = (
      local.read('module_1')!.evaluationData as Record<string, unknown>
    ).syllabus as { pdfDataUrl: string | null; pdfFileName: string | null };
    expect(localSyllabus.pdfDataUrl).toBe('data:application/pdf;base64,AAAA');
    expect(localSyllabus.pdfFileName).toBe('cours.pdf');
  });

  it('refuse de mettre en file un module au-delà de 1 Mo', async () => {
    const { transport } = createServerTransport();
    const local = createLocal([
      document('module_1', { quickNotes: 'x'.repeat(1_100_000) }),
    ]);
    const client = createSyncClient({
      transport,
      outbox: createMemoryOutbox(),
      meta: createMemoryMetaStore(),
      local,
    });

    await client.noteModuleChanged(local.read('module_1')!);
    expect(await client.pendingCount()).toBe(0);
  });
});

describe('reprises et erreurs', () => {
  it('respecte la progression 2 s / 5 s / 15 s / 60 s', () => {
    expect(backoffDelay(0)).toBe(2_000);
    expect(backoffDelay(1)).toBe(5_000);
    expect(backoffDelay(2)).toBe(15_000);
    expect(backoffDelay(3)).toBe(60_000);
    expect(backoffDelay(9)).toBe(60_000);
  });

  it('réessaie après une erreur serveur puis réussit', async () => {
    let attempts = 0;
    const push = vi.fn(async (_deviceId: string, operations: SyncOperation[]) => {
      attempts += 1;
      if (attempts < 3) {
        throw new SyncError('server', 'indisponible', { retryable: true });
      }
      return {
        results: operations.map((operation) => ({
          opId: operation.opId,
          status: 'applied' as const,
          revision: 1,
        })),
        serverRevision: 1,
      };
    });

    const delay = vi.fn(async (_ms: number) => undefined);
    const client = createSyncClient({
      transport: { pull: async () => emptyPull(), push },
      outbox: createMemoryOutbox(),
      meta: createMemoryMetaStore(),
      local: createLocal(),
      delay,
    });
    // Aucun module en attente : le push n'est pas appelé, on force donc un lot.
    await client.noteModuleChanged(document('module_1'));

    const summary = await client.syncWithRetry();
    expect(summary.pushed).toBe(1);
    expect(delay.mock.calls.map(([ms]) => ms)).toEqual([2_000, 5_000]);
    expect(push).toHaveBeenCalledTimes(3);
  });

  it('ne réessaie pas une session expirée (401)', async () => {
    const delay = vi.fn(async () => undefined);
    const client = createSyncClient({
      transport: {
        pull: async () => {
          throw new SyncError('unauthorized', 'session expirée', {
            retryable: false,
          });
        },
        push: async () => emptyPush(),
      },
      outbox: createMemoryOutbox(),
      meta: createMemoryMetaStore(),
      local: createLocal(),
      delay,
    });

    await expect(client.syncWithRetry()).rejects.toMatchObject({
      code: 'unauthorized',
    });
    expect(delay).not.toHaveBeenCalled();
  });

  it('respecte Retry-After sur un 429', async () => {
    const delay = vi.fn(async () => undefined);
    let failed = false;
    const client = createSyncClient({
      transport: {
        pull: async () => {
          if (!failed) {
            failed = true;
            throw new SyncError('rate-limited', 'trop de requêtes', {
              retryable: true,
              retryAfterMs: 7_000,
            });
          }
          return emptyPull();
        },
        push: async () => emptyPush(),
      },
      outbox: createMemoryOutbox(),
      meta: createMemoryMetaStore(),
      local: createLocal(),
      delay,
    });

    await expect(client.syncWithRetry()).resolves.toMatchObject({ pulled: 0 });
    expect(delay).toHaveBeenCalledWith(7_000);
  });
});

describe('déconnexion', () => {
  it('purge la file et l’état local sans toucher aux données déjà envoyées', async () => {
    const { store, transport, calls } = createServerTransport();
    const local = createLocal([document('module_1')]);
    const meta = createMemoryMetaStore();
    const client = createSyncClient({
      transport,
      outbox: createMemoryOutbox(),
      meta,
      local,
    });

    await client.noteModuleChanged(local.read('module_1')!);
    await client.syncOnce();
    expect((await meta.load()).cursor).toBeGreaterThan(0);

    // Une modification encore hors ligne au moment de la déconnexion.
    local.write('module_1', document('module_1', { projectName: 'hors ligne' }));
    await client.noteModuleChanged(local.read('module_1')!);
    expect(await client.pendingCount()).toBe(1);

    await client.reset();

    expect(await client.pendingCount()).toBe(0);
    const state = await meta.load();
    expect(state.cursor).toBe(0);
    expect(state.deviceId).toBe('');
    expect(state.bases).toEqual({});

    // Rien n'est perdu côté serveur, et aucune requête n'a été émise.
    expect(store.modulesFor(USER).size).toBe(1);
    expect(calls).toEqual({ push: 1, pull: 1 });
  });
});
