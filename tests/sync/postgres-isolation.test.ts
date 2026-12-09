import { randomUUID } from 'node:crypto';

import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Isolation des comptes sur un vrai PostgreSQL (Neon).
 *
 * Complète `api.test.ts`, qui tourne sur le magasin mémoire : ici, les mêmes
 * routes passent par `postgres-store.ts`, donc les clauses `WHERE user_id`,
 * la contrainte `UNIQUE (user_id, module_id)` et les suppressions en cascade
 * sont réellement exercées.
 *
 * Le test ne s'exécute que si `SYNC_TEST_DATABASE_URL` est défini (base de test
 * dédiée, jamais la production). Il crée deux comptes, vérifie qu'aucune ligne
 * ne fuit d'un compte à l'autre, puis les supprime (cascade sur les tables de
 * synchronisation).
 */

const testUrl = process.env.SYNC_TEST_DATABASE_URL;
if (testUrl) {
  // `src/lib/db.ts` lit DATABASE_URL à l'import : il faut la poser avant.
  process.env.DATABASE_URL = testUrl;
  process.env.JWT_SECRET ||= 'secret-de-test-postgres';
}

const suite = testUrl ? describe : describe.skip;

const USER_A = `user_iso_a_${randomUUID().slice(0, 8)}`;
const USER_B = `user_iso_b_${randomUUID().slice(0, 8)}`;

function moduleDocument(name: string) {
  return {
    id: 'module_1',
    name,
    type: 'atelier' as const,
    evaluationData: {
      attendance: {},
      selectedGrades: {},
      syllabus: { chapters: [], pdfFileName: null, pdfDataUrl: null },
    },
  };
}

function operation(name: string, overrides: Record<string, unknown> = {}) {
  return {
    opId: randomUUID(),
    type: 'upsert' as const,
    moduleId: 'module_1',
    baseRevision: 0,
    baseSnapshot: null,
    payload: moduleDocument(name),
    clientUpdatedAt: new Date().toISOString(),
    ...overrides,
  };
}

suite('isolation des comptes sur PostgreSQL', () => {
  let pushRoute: typeof import('@/app/api/sync/push/route')['POST'];
  let pullRoute: typeof import('@/app/api/sync/pull/route')['GET'];
  let statusRoute: typeof import('@/app/api/sync/status/route')['GET'];
  let tokenFor: (userId: string) => string;
  let sql: ReturnType<typeof import('@neondatabase/serverless')['neon']>;

  function makeRequest(
    path: string,
    userId: string | null,
    body?: unknown
  ): NextRequest {
    const headers: Record<string, string> = {};
    if (userId) headers.cookie = `gradeassist_session=${tokenFor(userId)}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    return new NextRequest(`http://localhost:3000${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  const push = (userId: string, operations: unknown[], deviceId = 'dev_a') =>
    pushRoute(
      makeRequest('/api/sync/push', userId, { deviceId, operations })
    );

  const pull = (userId: string) =>
    pullRoute(makeRequest('/api/sync/pull?cursor=0', userId));

  beforeAll(async () => {
    const { neon } = await import('@neondatabase/serverless');
    const { generateToken } = await import('@/lib/auth');
    sql = neon(testUrl as string);
    tokenFor = (userId) =>
      generateToken({
        userId,
        email: `${userId}@test.local`,
        fullName: `Utilisateur ${userId}`,
        department: null,
        role: 'teacher',
      });

    pushRoute = (await import('@/app/api/sync/push/route')).POST;
    pullRoute = (await import('@/app/api/sync/pull/route')).GET;
    statusRoute = (await import('@/app/api/sync/status/route')).GET;

    // Les modules référencent `users(id)` : les comptes doivent exister.
    for (const [id, email] of [
      [USER_A, `${USER_A}@test.local`],
      [USER_B, `${USER_B}@test.local`],
    ]) {
      await sql.query(
        `INSERT INTO users (id, email, password_hash, full_name, role)
         VALUES ($1, $2, 'x', $3, 'teacher') ON CONFLICT (id) DO NOTHING`,
        [id, email, `Utilisateur ${id}`]
      );
    }
  }, 30_000);

  afterAll(async () => {
    if (!sql) return;
    await sql.query(`DELETE FROM users WHERE id = ANY($1::text[])`, [
      [USER_A, USER_B],
    ]);
  }, 30_000);

  it('garde les modules de chaque compte séparés', async () => {
    const pushedA = await push(USER_A, [operation('Urbanisme A')]);
    expect(pushedA.status).toBe(200);
    const bodyA = await pushedA.json();
    expect(bodyA.results[0]).toMatchObject({ status: 'applied', revision: 1 });

    const pulledA = await pull(USER_A);
    const dataA = await pulledA.json();
    expect(dataA.modules).toHaveLength(1);
    expect(dataA.modules[0].payload.name).toBe('Urbanisme A');

    // Le compte B ne voit rien, même avec le même moduleId.
    const pulledB = await pull(USER_B);
    const dataB = await pulledB.json();
    expect(dataB.modules).toHaveLength(0);

    const statusB = await statusRoute(
      makeRequest('/api/sync/status', USER_B)
    );
    await expect(statusB.json()).resolves.toMatchObject({
      moduleCount: 0,
      serverRevision: 0,
    });

    // Le compte B écrit le même moduleId : sa ligne reste distincte.
    const pushedB = await push(USER_B, [operation('Urbanisme B')], 'dev_b');
    expect((await pushedB.json()).results[0]).toMatchObject({
      status: 'applied',
      revision: 1,
    });

    const rows = (await sql.query(
      `SELECT user_id, payload->>'name' AS name FROM sync_modules
       WHERE module_id = 'module_1' AND user_id = ANY($1::text[])
       ORDER BY user_id`,
      [[USER_A, USER_B]]
    )) as { user_id: string; name: string }[];
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.user_id).sort()).toEqual(
      [USER_A, USER_B].sort()
    );

    const pulledAAgain = await (await pull(USER_A)).json();
    expect(pulledAAgain.modules[0].payload.name).toBe('Urbanisme A');
  }, 30_000);

  it('ne laisse aucune ligne après suppression des comptes', async () => {
    const before = (await sql.query(
      `SELECT
         (SELECT COUNT(*)::int FROM sync_modules WHERE user_id = ANY($1::text[])) AS modules,
         (SELECT COUNT(*)::int FROM sync_changes WHERE user_id = ANY($1::text[])) AS changes,
         (SELECT COUNT(*)::int FROM sync_operations WHERE user_id = ANY($1::text[])) AS operations`,
      [[USER_A, USER_B]]
    )) as { modules: number; changes: number; operations: number }[];
    expect(before[0].modules).toBeGreaterThan(0);

    await sql.query(`DELETE FROM users WHERE id = ANY($1::text[])`, [
      [USER_A, USER_B],
    ]);

    const after = (await sql.query(
      `SELECT
         (SELECT COUNT(*)::int FROM sync_modules WHERE user_id = ANY($1::text[])) AS modules,
         (SELECT COUNT(*)::int FROM sync_changes WHERE user_id = ANY($1::text[])) AS changes,
         (SELECT COUNT(*)::int FROM sync_operations WHERE user_id = ANY($1::text[])) AS operations`,
      [[USER_A, USER_B]]
    )) as { modules: number; changes: number; operations: number }[];
    expect(after[0]).toEqual({ modules: 0, changes: 0, operations: 0 });
  }, 30_000);
});
