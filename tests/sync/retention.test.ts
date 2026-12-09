import { describe, expect, it } from 'vitest';

import {
  PURGE_SQL,
  RETENTION_DEFAULTS,
  formatReport,
  purgeSync,
  readPositiveInt,
  retentionCutoffs,
  retentionOptionsFromEnv,
} from '../../scripts/purge-sync.mjs';

/**
 * Tests de la purge de rétention (phase P4).
 *
 * La logique est vérifiée sur une base simulée qui applique les mêmes
 * conditions que le SQL (`created_at < seuil`, `deleted_at < seuil`,
 * `row_number() OVER (PARTITION BY user_id)`). Cela permet de valider la
 * politique — quelles lignes survivent — sans DATABASE_URL, puis de vérifier
 * séparément le contrat SQL (tables, colonnes, paramètres).
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-07T12:00:00.000Z');

interface ConflictRow {
  userId: string;
  createdAt: Date;
}

interface ModuleRow {
  userId: string;
  moduleId: string;
  deletedAt: Date | null;
}

interface ChangeRow {
  userId: string;
  seq: number;
  changedAt: Date;
}

interface FakeDatabase {
  conflicts: ConflictRow[];
  modules: ModuleRow[];
  changes: ChangeRow[];
  statements: Array<{ text: string; params: unknown[] }>;
}

function createFakeDatabase(): FakeDatabase {
  return { conflicts: [], modules: [], changes: [], statements: [] };
}

/** Applique réellement les suppressions, comme le ferait PostgreSQL. */
function fakeRunner(db: FakeDatabase) {
  return async (text: string, params: unknown[]) => {
    db.statements.push({ text, params });

    // Le plafond par compte doit être testé avant la purge par ancienneté :
    // les deux visent `sync_changes`.
    if (text.includes('row_number()')) {
      const keep = Number(params[0]);
      const perUser = new Map<string, ChangeRow[]>();
      for (const row of db.changes) {
        const bucket = perUser.get(row.userId) ?? [];
        bucket.push(row);
        perUser.set(row.userId, bucket);
      }
      const survivors: ChangeRow[] = [];
      let removed = 0;
      for (const bucket of perUser.values()) {
        const sorted = [...bucket].sort((a, b) => b.seq - a.seq);
        survivors.push(...sorted.slice(0, keep));
        removed += Math.max(0, sorted.length - keep);
      }
      db.changes = survivors;
      return [{ count: removed }];
    }

    if (text.includes('DELETE FROM sync_changes')) {
      const cutoff = Date.parse(String(params[0]));
      const before = db.changes.length;
      db.changes = db.changes.filter((row) => row.changedAt.getTime() >= cutoff);
      return [{ count: before - db.changes.length }];
    }

    if (text.includes('DELETE FROM sync_conflicts')) {
      const cutoff = Date.parse(String(params[0]));
      const before = db.conflicts.length;
      db.conflicts = db.conflicts.filter(
        (row) => row.createdAt.getTime() >= cutoff
      );
      return [{ count: before - db.conflicts.length }];
    }

    if (text.includes('DELETE FROM sync_modules')) {
      const cutoff = Date.parse(String(params[0]));
      const before = db.modules.length;
      db.modules = db.modules.filter(
        (row) => !(row.deletedAt && row.deletedAt.getTime() < cutoff)
      );
      return [{ count: before - db.modules.length }];
    }

    throw new Error(`Instruction inattendue : ${text}`);
  };
}

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

describe('seuils de rétention', () => {
  it('applique 90 jours pour les conflits, 30 pour les tombstones, 90 pour le journal', () => {
    const cutoffs = retentionCutoffs(NOW);

    expect(cutoffs.conflictsBefore.toISOString()).toBe(
      '2026-09-08T12:00:00.000Z'
    );
    expect(cutoffs.tombstonesBefore.toISOString()).toBe(
      '2026-11-07T12:00:00.000Z'
    );
    expect(cutoffs.changesBefore.toISOString()).toBe(
      '2026-09-08T12:00:00.000Z'
    );
    expect(cutoffs.maxChangesPerUser).toBe(RETENTION_DEFAULTS.maxChangesPerUser);
  });

  it('accepte des seuils explicites (essais sur base de test)', () => {
    const cutoffs = retentionCutoffs(NOW, { tombstoneDays: 1, changeDays: 2 });
    expect(cutoffs.tombstonesBefore.toISOString()).toBe(
      '2026-12-06T12:00:00.000Z'
    );
    expect(cutoffs.changesBefore.toISOString()).toBe('2026-12-05T12:00:00.000Z');
  });

  it('refuse un seuil nul, négatif ou non entier', () => {
    expect(() => retentionCutoffs(NOW, { conflictDays: 0 })).toThrow();
    expect(() => retentionCutoffs(NOW, { conflictDays: -3 })).toThrow();
    expect(() => retentionCutoffs(NOW, { changeDays: 1.5 })).toThrow();
    expect(() => retentionCutoffs(NOW, { maxChangesPerUser: NaN })).toThrow();
  });

  it('lit les seuils d’environnement et retombe sur les valeurs par défaut', () => {
    expect(retentionOptionsFromEnv({})).toEqual(RETENTION_DEFAULTS);
    expect(
      retentionOptionsFromEnv({
        SYNC_CONFLICT_RETENTION_DAYS: '10',
        SYNC_TOMBSTONE_RETENTION_DAYS: '2',
        SYNC_CHANGES_RETENTION_DAYS: '7',
        SYNC_CHANGES_MAX_PER_USER: '500',
      })
    ).toEqual({
      conflictDays: 10,
      tombstoneDays: 2,
      changeDays: 7,
      maxChangesPerUser: 500,
    });
  });

  it('refuse une valeur d’environnement invalide au lieu de purger trop large', () => {
    expect(() => readPositiveInt({ X: '0' }, 'X', 5)).toThrow();
    expect(() => readPositiveInt({ X: 'abc' }, 'X', 5)).toThrow();
    expect(() => readPositiveInt({ X: '-1' }, 'X', 5)).toThrow();
    expect(readPositiveInt({}, 'X', 5)).toBe(5);
    expect(readPositiveInt({ X: ' ' }, 'X', 5)).toBe(5);
  });
});

describe('purge de rétention', () => {
  it('supprime les conflits de plus de 90 jours et garde les récents', async () => {
    const db = createFakeDatabase();
    db.conflicts = [
      { userId: 'u1', createdAt: daysAgo(91) },
      { userId: 'u1', createdAt: daysAgo(90) }, // exactement au seuil : conservé
      { userId: 'u2', createdAt: daysAgo(45) },
    ];

    const report = await purgeSync({
      run: fakeRunner(db),
      now: NOW,
      options: { maxChangesPerUser: 1000 },
    });

    expect(report.deleted.conflicts).toBe(1);
    expect(db.conflicts).toHaveLength(2);
  });

  it('supprime les tombstones de plus de 30 jours sans toucher aux modules vivants', async () => {
    const db = createFakeDatabase();
    db.modules = [
      { userId: 'u1', moduleId: 'vieux', deletedAt: daysAgo(31) },
      { userId: 'u1', moduleId: 'recent', deletedAt: daysAgo(29) },
      { userId: 'u1', moduleId: 'vivant', deletedAt: null },
      { userId: 'u1', moduleId: 'supprime_aujourdhui', deletedAt: daysAgo(0) },
    ];

    const report = await purgeSync({
      run: fakeRunner(db),
      now: NOW,
      options: { maxChangesPerUser: 1000 },
    });

    expect(report.deleted.tombstones).toBe(1);
    expect(db.modules.map((row) => row.moduleId).sort()).toEqual([
      'recent',
      'supprime_aujourdhui',
      'vivant',
    ]);
  });

  it('purge le journal de plus de 90 jours, puis plafonne par compte', async () => {
    const db = createFakeDatabase();
    db.changes = [
      { userId: 'u1', seq: 1, changedAt: daysAgo(120) }, // trop ancien
      { userId: 'u1', seq: 2, changedAt: daysAgo(10) },
      { userId: 'u1', seq: 3, changedAt: daysAgo(9) },
      { userId: 'u1', seq: 4, changedAt: daysAgo(8) },
      { userId: 'u1', seq: 5, changedAt: daysAgo(7) },
      { userId: 'u2', seq: 6, changedAt: daysAgo(6) },
      { userId: 'u2', seq: 7, changedAt: daysAgo(5) },
    ];

    const report = await purgeSync({
      run: fakeRunner(db),
      now: NOW,
      options: { maxChangesPerUser: 2 },
    });

    expect(report.deleted.changesByAge).toBe(1);
    // u1 : 4 restants → 2 supprimés ; u2 : 2 restants → 0.
    expect(report.deleted.changesOverCap).toBe(2);
    expect(
      db.changes.map((row) => `${row.userId}:${row.seq}`).sort()
    ).toEqual(['u1:4', 'u1:5', 'u2:6', 'u2:7']);
  });

  it('est idempotent : une seconde exécution au même instant ne supprime rien', async () => {
    const db = createFakeDatabase();
    db.conflicts = [{ userId: 'u1', createdAt: daysAgo(400) }];
    db.modules = [
      { userId: 'u1', moduleId: 'a', deletedAt: daysAgo(60) },
      { userId: 'u1', moduleId: 'b', deletedAt: null },
    ];
    db.changes = [
      { userId: 'u1', seq: 1, changedAt: daysAgo(200) },
      { userId: 'u1', seq: 2, changedAt: daysAgo(1) },
    ];
    const run = fakeRunner(db);

    const first = await purgeSync({
      run,
      now: NOW,
      options: { maxChangesPerUser: 1000 },
    });
    expect(first.deleted).toEqual({
      conflicts: 1,
      tombstones: 1,
      changesByAge: 1,
      changesOverCap: 0,
    });

    const snapshot = JSON.stringify({
      conflicts: db.conflicts,
      modules: db.modules,
      changes: db.changes,
    });
    const second = await purgeSync({
      run,
      now: NOW,
      options: { maxChangesPerUser: 1000 },
    });

    expect(second.deleted).toEqual({
      conflicts: 0,
      tombstones: 0,
      changesByAge: 0,
      changesOverCap: 0,
    });
    expect(
      JSON.stringify({
        conflicts: db.conflicts,
        modules: db.modules,
        changes: db.changes,
      })
    ).toBe(snapshot);
  });

  it('ne renvoie jamais de contenu pédagogique dans son rapport', async () => {
    const db = createFakeDatabase();
    db.modules = [
      { userId: 'u1', moduleId: 'BOUDIAF_Nadia', deletedAt: daysAgo(40) },
    ];
    const report = await purgeSync({
      run: fakeRunner(db),
      now: NOW,
      options: { maxChangesPerUser: 1000 },
    });
    const text = formatReport(report).join('\n');

    expect(text).toContain('tombstones');
    expect(text).toContain('1 supprimé');
    expect(text).not.toContain('BOUDIAF');
    expect(text).not.toMatch(/payload|student|élève|note/i);
  });
});

describe('contrat SQL', () => {
  it('vise les bonnes tables et colonnes', () => {
    expect(PURGE_SQL.conflicts).toContain('DELETE FROM sync_conflicts');
    expect(PURGE_SQL.conflicts).toContain('created_at < $1::timestamptz');

    expect(PURGE_SQL.tombstones).toContain('DELETE FROM sync_modules');
    expect(PURGE_SQL.tombstones).toContain('deleted_at IS NOT NULL');
    expect(PURGE_SQL.tombstones).toContain('deleted_at < $1::timestamptz');

    expect(PURGE_SQL.changesByAge).toContain('DELETE FROM sync_changes');
    expect(PURGE_SQL.changesByAge).toContain('changed_at < $1::timestamptz');

    // Le plafond est par compte : jamais un simple `LIMIT` global, qui
    // viderait le journal d'un autre utilisateur.
    expect(PURGE_SQL.changesOverCap).toContain('PARTITION BY user_id');
    expect(PURGE_SQL.changesOverCap).toContain('r.position > $1');
    expect(PURGE_SQL.changesOverCap).not.toMatch(/\bLIMIT\b/);
  });

  it('compte les lignes supprimées et paramètre chaque instruction', async () => {
    const db = createFakeDatabase();
    await purgeSync({
      run: fakeRunner(db),
      now: NOW,
      options: { maxChangesPerUser: 42 },
    });

    expect(db.statements).toHaveLength(4);
    expect(db.statements.map((s) => s.text)).toEqual([
      PURGE_SQL.conflicts,
      PURGE_SQL.tombstones,
      PURGE_SQL.changesByAge,
      PURGE_SQL.changesOverCap,
    ]);

    const [conflicts, tombstones, changesByAge, changesOverCap] = db.statements;
    expect(conflicts.params).toEqual(['2026-09-08T12:00:00.000Z']);
    expect(tombstones.params).toEqual(['2026-11-07T12:00:00.000Z']);
    expect(changesByAge.params).toEqual(['2026-09-08T12:00:00.000Z']);
    expect(changesOverCap.params).toEqual([42]);
  });
});
