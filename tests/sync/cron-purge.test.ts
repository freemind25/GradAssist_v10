import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Purge planifiée (cron Vercel) : la route ne doit jamais s'exécuter sans
 * `CRON_SECRET`, et doit rapporter des volumes, jamais des données.
 */

const queryMock = vi.fn(async () => [{ count: 1 }]);

vi.mock('@neondatabase/serverless', () => ({
  neon: () => ({ query: queryMock }),
}));

const { GET } = await import('@/app/api/cron/purge/route');
const { isCronAuthorized } = await import('@/lib/sync/cron-auth');

const BASE_URL = 'http://localhost:3000';

function request(authorization?: string): NextRequest {
  const headers: Record<string, string> = {};
  if (authorization) headers.authorization = authorization;
  return new NextRequest(`${BASE_URL}/api/cron/purge`, { method: 'GET', headers });
}

describe('purge planifiée', () => {
  beforeEach(() => {
    queryMock.mockClear();
    process.env.CRON_SECRET = 'secret-de-test';
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost/db';
  });

  afterEach(() => {
    delete process.env.CRON_SECRET;
    delete process.env.DATABASE_URL;
  });

  it('compare le porteur au secret attendu', () => {
    expect(isCronAuthorized('Bearer abc', 'abc')).toBe(true);
    expect(isCronAuthorized('Bearer abd', 'abc')).toBe(false);
    expect(isCronAuthorized(null, 'abc')).toBe(false);
    expect(isCronAuthorized('Bearer abc', undefined)).toBe(false);
  });

  it('refuse de tourner quand le secret n’est pas configuré', async () => {
    delete process.env.CRON_SECRET;
    const response = await GET(request('Bearer secret-de-test'));
    expect(response.status).toBe(503);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('refuse un appel sans en-tête ou avec un mauvais jeton', async () => {
    const anonymous = await GET(request());
    expect(anonymous.status).toBe(401);
    const wrong = await GET(request('Bearer autre'));
    expect(wrong.status).toBe(401);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('applique les quatre purges avec le bon jeton', async () => {
    const response = await GET(request('Bearer secret-de-test'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.deleted).toEqual({
      conflicts: 1,
      tombstones: 1,
      changesByAge: 1,
      changesOverCap: 1,
    });
    expect(body.cutoffs.maxChangesPerUser).toBe(100_000);
    expect(queryMock).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(body)).not.toMatch(/payload|student/i);
  });
});
