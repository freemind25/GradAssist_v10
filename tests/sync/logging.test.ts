import { readFileSync } from 'node:fs';
import path from 'node:path';

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { generateToken } from '@/lib/auth';
import { setSyncStoreForTests } from '@/lib/sync/store';
import { GET as pullRoute } from '@/app/api/sync/pull/route';
import { POST as pushRoute } from '@/app/api/sync/push/route';
import { GET as statusRoute } from '@/app/api/sync/status/route';

import { createMemorySyncStore } from './memory-store';

/**
 * Vérification « aucune donnée pédagogique dans les logs » (phase P4).
 *
 * Deux angles :
 *  1. **statique** : les appels `console.*` des fichiers serveur de
 *     synchronisation ne reçoivent jamais une donnée de requête (payload,
 *     instantané de base, document). Seul `error.message` est journalisé ;
 *  2. **dynamique** : un cycle réel (push + pull + status) sur un nom
 *     d'étudiant reconnaissable n'écrit rien dans la console.
 */

const BASE_URL = 'http://localhost:3000';
const STUDENT_NAME = 'BOUDIAF Nadia — note 17,5';

const SERVER_FILES = [
  'src/app/api/sync/push/route.ts',
  'src/app/api/sync/pull/route.ts',
  'src/app/api/sync/status/route.ts',
  'src/lib/sync/service.ts',
  'src/lib/sync/store.ts',
  'src/lib/sync/postgres-store.ts',
];

/** Extrait le texte des arguments de chaque appel `console.*` du fichier. */
function consoleArgumentSources(source: string): string[] {
  const calls: string[] = [];
  const marker = 'console.';
  let index = source.indexOf(marker);

  while (index !== -1) {
    const open = source.indexOf('(', index);
    if (open === -1) break;

    let depth = 0;
    let quote: string | null = null;
    let end = open;
    for (let i = open; i < source.length; i += 1) {
      const char = source[i];
      if (quote) {
        if (char === '\\') i += 1;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === '"' || char === "'" || char === '`') {
        quote = char;
      } else if (char === '(') {
        depth += 1;
      } else if (char === ')') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    calls.push(source.slice(open, end + 1));
    index = source.indexOf(marker, end + 1);
  }

  return calls;
}

describe('logs serveur de synchronisation', () => {
  it('ne journalise jamais un document, un payload ou une opération', () => {
    const forbidden = [
      'payload',
      'baseSnapshot',
      'parsed.data',
      'operations',
      'moduleDocument',
      'evaluationData',
      'rawBody',
      'req.body',
    ];

    const leaks: string[] = [];
    for (const file of SERVER_FILES) {
      const source = readFileSync(path.join(process.cwd(), file), 'utf8');
      for (const call of consoleArgumentSources(source)) {
        for (const word of forbidden) {
          if (call.includes(word)) {
            leaks.push(`${file} : ${call.replace(/\s+/g, ' ').slice(0, 160)}`);
          }
        }
      }
    }

    expect(leaks).toEqual([]);
  });

  it('ne journalise que le message d’erreur, jamais la requête', () => {
    const route = readFileSync(
      path.join(process.cwd(), 'src/app/api/sync/push/route.ts'),
      'utf8'
    );
    const calls = consoleArgumentSources(route);

    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call).toContain('error.message');
    }
  });
});

describe('cycle réussi sans donnée pédagogique en console', () => {
  let logs: string[][];

  beforeEach(() => {
    setSyncStoreForTests(createMemorySyncStore());
    logs = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logs.push(args.map((arg) => String(arg)));
      });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setSyncStoreForTests(null);
  });

  function request(
    target: string,
    options: { method?: 'GET' | 'POST'; body?: unknown } = {}
  ): NextRequest {
    const headers: Record<string, string> = {
      cookie: `gradeassist_session=${generateToken({
        userId: 'user_logs',
        email: 'logs@test.local',
        fullName: 'Utilisateur Logs',
        department: null,
        role: 'teacher',
      })}`,
    };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    return new NextRequest(`${BASE_URL}${target}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  }

  it('push, pull et status n’écrivent rien contenant une donnée pédagogique', async () => {
    const document = {
      id: 'module_logs',
      name: 'Évaluation sensible',
      type: 'standard',
      evaluationData: {
        studentNames: [STUDENT_NAME],
        selectedGrades: { [STUDENT_NAME]: 17.5 },
      },
    };

    const push = await pushRoute(
      request('/api/sync/push', {
        method: 'POST',
        body: {
          deviceId: 'dev_logs',
          operations: [
            {
              opId: '11111111-1111-4111-8111-111111111111',
              type: 'upsert',
              moduleId: 'module_logs',
              baseRevision: 0,
              baseSnapshot: null,
              payload: document,
              clientUpdatedAt: new Date().toISOString(),
            },
          ],
        },
      })
    );
    expect(push.status).toBe(200);

    const pull = await pullRoute(request('/api/sync/pull?cursor=0'));
    expect(pull.status).toBe(200);
    expect(JSON.stringify(await pull.json())).toContain('BOUDIAF');

    const status = await statusRoute(request('/api/sync/status'));
    expect(status.status).toBe(200);

    expect(logs).toEqual([]);
  });
});
