import { randomUUID } from 'node:crypto';

import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it } from 'vitest';

import { generateToken } from '@/lib/auth';
import { setSyncStoreForTests } from '@/lib/sync/store';
import { GET as pullRoute } from '@/app/api/sync/pull/route';
import { POST as pushRoute } from '@/app/api/sync/push/route';
import { GET as statusRoute } from '@/app/api/sync/status/route';

import { createMemorySyncStore, type MemorySyncStore } from './memory-store';

/**
 * Tests d'intégration de l'API de synchronisation (phase P1).
 * Exercent les vrais route handlers : garde d'origine/quota/session, validation
 * zod, révisions, idempotence, fusion de conflits et isolation des comptes.
 */

const BASE_URL = 'http://localhost:3000';

function tokenFor(userId: string): string {
  return generateToken({
    userId,
    email: `${userId}@test.local`,
    fullName: `Utilisateur ${userId}`,
    department: null,
    role: 'teacher',
  });
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  rawBody?: string;
  userId?: string | null;
  origin?: string;
}

function makeRequest(path: string, options: RequestOptions = {}): NextRequest {
  const headers: Record<string, string> = {};
  if (options.userId !== null) {
    headers.cookie = `gradeassist_session=${tokenFor(options.userId ?? 'user_a')}`;
  }
  if (options.origin) headers.origin = options.origin;

  let body: string | undefined;
  if (options.rawBody !== undefined) {
    body = options.rawBody;
  } else if (options.body !== undefined) {
    body = JSON.stringify(options.body);
  }
  if (body !== undefined) headers['content-type'] = 'application/json';

  return new NextRequest(`${BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body,
  });
}

function moduleDocument(overrides: Record<string, unknown> = {}) {
  return {
    id: 'module_1',
    name: 'Urbanisme',
    type: 'atelier' as const,
    evaluationData: {
      attendance: {},
      selectedGrades: {},
      syllabus: { chapters: [], pdfFileName: null, pdfDataUrl: null },
      ...overrides,
    },
  };
}

function operation(overrides: Record<string, unknown> = {}) {
  return {
    opId: randomUUID(),
    type: 'upsert' as const,
    moduleId: 'module_1',
    baseRevision: 0,
    baseSnapshot: null,
    payload: moduleDocument(),
    clientUpdatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function pushRequest(userId: string, operations: unknown[], deviceId = 'dev_a') {
  return makeRequest('/api/sync/push', {
    method: 'POST',
    userId,
    body: { deviceId, operations },
  });
}

async function push(
  store: MemorySyncStore,
  userId: string,
  operations: unknown[],
  deviceId = 'dev_a'
) {
  setSyncStoreForTests(store);
  const response = await pushRoute(pushRequest(userId, operations, deviceId));
  return { status: response.status, body: await response.json() };
}

async function pull(store: MemorySyncStore, userId: string, cursor = 0) {
  setSyncStoreForTests(store);
  const response = await pullRoute(
    makeRequest(`/api/sync/pull?cursor=${cursor}`, { userId })
  );
  return { status: response.status, body: await response.json() };
}

let store: MemorySyncStore;

beforeEach(() => {
  store = createMemorySyncStore();
  setSyncStoreForTests(store);
});

describe('garde et validation', () => {
  it('refuse une requête sans session (401)', async () => {
    const response = await pullRoute(
      makeRequest('/api/sync/pull', { userId: null })
    );
    expect(response.status).toBe(401);
  });

  it('refuse une origine étrangère (403)', async () => {
    const response = await pushRoute(
      makeRequest('/api/sync/push', {
        method: 'POST',
        origin: 'https://evil.example',
        body: { deviceId: 'dev', operations: [operation()] },
      })
    );
    expect(response.status).toBe(403);
  });

  it('refuse un payload invalide sans rien écrire (400)', async () => {
    const injected = { ...operation(), userId: 'user_b' };
    const response = await pushRoute(pushRequest('user_a', [injected]));
    expect(response.status).toBe(400);
    expect(store.modulesFor('user_a').size).toBe(0);

    const badModuleId = await pushRoute(
      pushRequest('user_a', [operation({ moduleId: 'a b!' })])
    );
    expect(badModuleId.status).toBe(400);

    const emptyBatch = await pushRoute(pushRequest('user_a', []));
    expect(emptyBatch.status).toBe(400);
  });

  it('refuse un lot trop volumineux (413)', async () => {
    const response = await pushRoute(
      makeRequest('/api/sync/push', {
        method: 'POST',
        rawBody: 'x'.repeat(4_100_000),
      })
    );
    expect(response.status).toBe(413);
  });
});

describe('push / pull nominal', () => {
  it('crée un module, le renvoie au pull et expose le statut', async () => {
    const pushed = await push(store, 'user_a', [operation()]);
    expect(pushed.status).toBe(200);
    expect(pushed.body.results[0]).toMatchObject({
      status: 'applied',
      revision: 1,
    });

    const pulled = await pull(store, 'user_a');
    expect(pulled.body.cursor).toBeGreaterThan(0);
    expect(pulled.body.modules).toHaveLength(1);
    expect(pulled.body.modules[0]).toMatchObject({
      moduleId: 'module_1',
      revision: 1,
      deleted: false,
    });

    const statusResponse = await statusRoute(
      makeRequest('/api/sync/status', { userId: 'user_a' })
    );
    await expect(statusResponse.json()).resolves.toMatchObject({
      serverRevision: 1,
      moduleCount: 1,
    });
  });

  it('déduplique un même opId (retry réseau)', async () => {
    const op = operation();
    const first = await push(store, 'user_a', [op]);
    const second = await push(store, 'user_a', [op]);

    expect(first.body.results[0].status).toBe('applied');
    expect(second.body.results[0].status).toBe('duplicate');
    expect(second.body.serverRevision).toBe(1);
    expect(store.conflicts).toHaveLength(0);
  });

  it('propage une suppression sous forme de tombstone', async () => {
    await push(store, 'user_a', [operation()]);
    const deleted = await push(store, 'user_a', [
      operation({ type: 'delete', baseRevision: 1 }),
    ]);

    expect(deleted.body.results[0]).toMatchObject({
      status: 'applied',
      revision: 2,
      deleted: true,
    });

    const pulled = await pull(store, 'user_a');
    expect(pulled.body.modules[0]).toMatchObject({
      moduleId: 'module_1',
      revision: 2,
      deleted: true,
    });
  });
});

describe('fusion entre deux appareils', () => {
  it('fusionne des modifications concurrentes sur des champs différents', async () => {
    const initial = moduleDocument({
      attendance: { '2024-05-21': { Alice: 'present' } },
      selectedGrades: { oral: '3' },
    });
    const first = await push(store, 'user_a', [
      operation({ payload: initial }),
    ]);
    expect(first.body.results[0].revision).toBe(1);

    // Téléphone : modifie les présences depuis la révision 1.
    const phonePayload = moduleDocument({
      attendance: { '2024-05-21': { Alice: 'absent' } },
      selectedGrades: { oral: '3' },
    });
    const phone = await push(
      store,
      'user_a',
      [
        operation({
          baseRevision: 1,
          baseSnapshot: initial,
          payload: phonePayload,
          clientUpdatedAt: new Date(Date.now() + 1000).toISOString(),
        }),
      ],
      'dev_phone'
    );
    expect(phone.body.results[0].status).toBe('applied');

    // PC : modifie les notes depuis la révision 1 (désormais en retard).
    const pcPayload = moduleDocument({
      attendance: { '2024-05-21': { Alice: 'present' } },
      selectedGrades: { oral: '5' },
    });
    const pc = await push(
      store,
      'user_a',
      [
        operation({
          baseRevision: 1,
          baseSnapshot: initial,
          payload: pcPayload,
          clientUpdatedAt: new Date(
            Date.now() + 1000 + MAX_SKEW_SAFE_OFFSET
          ).toISOString(),
        }),
      ],
      'dev_pc'
    );

    expect(pc.body.results[0].status).toBe('merged');
    expect(pc.body.results[0].document.evaluationData).toMatchObject({
      attendance: { '2024-05-21': { Alice: 'absent' } },
      selectedGrades: { oral: '5' },
    });
    expect(store.conflicts).toHaveLength(0);
  });

  it('arbitre un conflit sur le même champ et archive la version perdante', async () => {
    const initial = moduleDocument({
      attendance: { '2024-05-21': { Alice: 'present' } },
    });
    await push(store, 'user_a', [operation({ payload: initial })]);

    const serverPayload = moduleDocument({
      attendance: { '2024-05-21': { Alice: 'late' } },
    });
    await push(
      store,
      'user_a',
      [
        operation({
          baseRevision: 1,
          baseSnapshot: initial,
          payload: serverPayload,
          clientUpdatedAt: new Date(Date.now() + 1000).toISOString(),
        }),
      ],
      'dev_phone'
    );

    const loser = moduleDocument({
      attendance: { '2024-05-21': { Alice: 'absent' } },
    });
    const conflicting = await push(
      store,
      'user_a',
      [
        operation({
          baseRevision: 1,
          baseSnapshot: initial,
          payload: loser,
          clientUpdatedAt: new Date(Date.now() + 2000).toISOString(),
        }),
      ],
      'dev_pc'
    );

    const result = conflicting.body.results[0];
    expect(result.status).toBe('conflict');
    expect(result.conflicts.length).toBeGreaterThan(0);
    expect(result.document.evaluationData.attendance).toEqual({
      '2024-05-21': { Alice: 'absent' },
    });
    expect(store.conflicts.length).toBeGreaterThan(0);
    expect(store.conflicts[0]).toMatchObject({ moduleId: 'module_1' });
  });

  it('fait gagner le serveur quand le client n’a plus de base', async () => {
    await push(store, 'user_a', [operation()]);
    const stale = await push(store, 'user_a', [
      operation({ baseRevision: 0, baseSnapshot: null, payload: moduleDocument({ projectName: 'local' }) }),
    ]);

    expect(stale.body.results[0].status).toBe('conflict');
    expect(stale.body.results[0]).toMatchObject({
      conflicts: [{ field: 'document', resolution: 'server-wins' }],
    });
  });
});

describe('isolation des comptes', () => {
  it('ne laisse pas un compte lire, écraser ou supprimer les données d’un autre', async () => {
    await push(store, 'user_a', [operation()]);

    const pulledByB = await pull(store, 'user_b');
    expect(pulledByB.body.modules).toEqual([]);

    const overwrite = await push(store, 'user_b', [
      operation({ baseRevision: 1, payload: moduleDocument({ projectName: 'B' }) }),
    ]);
    expect(overwrite.body.results[0].status).toBe('rejected');

    const deleteByB = await push(store, 'user_b', [
      operation({ type: 'delete', baseRevision: 1 }),
    ]);
    expect(deleteByB.body.results[0].status).toBe('rejected');

    const pulledByA = await pull(store, 'user_a');
    expect(pulledByA.body.modules[0]).toMatchObject({
      moduleId: 'module_1',
      revision: 1,
      deleted: false,
    });
  });
});

describe('limites de contenu (DÉCISION 4, option A)', () => {
  it('retire le PDF du canevas du document synchronisé', async () => {
    const payload = moduleDocument({
      syllabus: {
        chapters: [],
        pdfFileName: 'cours.pdf',
        pdfDataUrl: 'data:application/pdf;base64,AAAA',
      },
    });
    await push(store, 'user_a', [operation({ payload })]);

    const pulled = await pull(store, 'user_a');
    expect(pulled.body.modules[0].payload.evaluationData.syllabus).toEqual({
      chapters: [],
      pdfFileName: 'cours.pdf',
      pdfDataUrl: null,
    });
  });

  it('refuse un logo de plus de 500 Ko', async () => {
    const payload = moduleDocument({
      universityLogo: `data:image/png;base64,${'A'.repeat(600_000)}`,
    });
    const pushed = await push(store, 'user_a', [operation({ payload })]);

    expect(pushed.body.results[0].status).toBe('rejected');
    expect(pushed.body.results[0].error).toContain('Logo');
    expect(store.modulesFor('user_a').size).toBe(0);
  });
});

/** Marge sous le plafond d'horloge (5 min) pour les horodatages de test. */
const MAX_SKEW_SAFE_OFFSET = 120_000;
