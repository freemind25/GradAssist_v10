/**
 * Implémentation Neon PostgreSQL du magasin de synchronisation.
 *
 * Toutes les requêtes sont paramétrées et filtrées par `user_id` : la clé
 * d'accès est toujours le couple `(user_id, module_id)`, jamais le seul
 * `module_id`.
 */

import { sql } from '@/lib/db';
import type {
  ChangeRow,
  ConflictRecord,
  ModuleWrite,
  StoredModule,
  SyncStats,
  SyncStore,
} from './store';

function toIso(value: unknown): string {
  return new Date(value as string | number | Date).toISOString();
}

function toStoredModule(row: Record<string, unknown>): StoredModule {
  return {
    moduleId: String(row.module_id),
    revision: Number(row.revision),
    payload: row.payload,
    clientUpdatedAt: toIso(row.client_updated_at),
    serverUpdatedAt: toIso(row.server_updated_at),
    lastDeviceId: row.last_device_id === null ? null : String(row.last_device_id),
    deletedAt: row.deleted_at === null ? null : toIso(row.deleted_at),
  };
}

export function createPostgresSyncStore(): SyncStore {
  return {
    async getModule(userId, moduleId) {
      const rows = (await sql`
        SELECT module_id, revision, payload, client_updated_at,
               server_updated_at, last_device_id, deleted_at
        FROM sync_modules
        WHERE user_id = ${userId} AND module_id = ${moduleId}
        LIMIT 1
      `) as Record<string, unknown>[];
      return rows[0] ? toStoredModule(rows[0]) : null;
    },

    async getModules(userId, moduleIds) {
      if (moduleIds.length === 0) return [];
      const rows = (await sql`
        SELECT module_id, revision, payload, client_updated_at,
               server_updated_at, last_device_id, deleted_at
        FROM sync_modules
        WHERE user_id = ${userId} AND module_id = ANY(${moduleIds}::text[])
      `) as Record<string, unknown>[];
      return rows.map(toStoredModule);
    },

    async insertModule(write: ModuleWrite, expectedRevision) {
      if (expectedRevision === null) {
        const rows = (await sql`
          INSERT INTO sync_modules (
            user_id, module_id, revision, payload, client_updated_at,
            last_device_id, deleted_at
          )
          VALUES (
            ${write.userId}, ${write.moduleId}, ${write.revision},
            ${JSON.stringify(write.payload)}::jsonb,
            ${write.clientUpdatedAt}::timestamptz,
            ${write.lastDeviceId}, ${write.deletedAt}::timestamptz
          )
          ON CONFLICT (user_id, module_id) DO NOTHING
          RETURNING revision
        `) as unknown[];
        return rows.length > 0;
      }

      const rows = (await sql`
        UPDATE sync_modules
        SET revision = ${write.revision},
            payload = ${JSON.stringify(write.payload)}::jsonb,
            client_updated_at = ${write.clientUpdatedAt}::timestamptz,
            last_device_id = ${write.lastDeviceId},
            deleted_at = ${write.deletedAt}::timestamptz,
            server_updated_at = NOW()
        WHERE user_id = ${write.userId}
          AND module_id = ${write.moduleId}
          AND revision = ${expectedRevision}
        RETURNING revision
      `) as unknown[];
      return rows.length > 0;
    },

    async appendChange(input) {
      await sql`
        INSERT INTO sync_changes (user_id, module_id, revision, operation)
        VALUES (${input.userId}, ${input.moduleId}, ${input.revision}, ${input.operation})
      `;
    },

    async claimOperation(input) {
      const rows = (await sql`
        INSERT INTO sync_operations (user_id, op_id, module_id, revision)
        VALUES (${input.userId}, ${input.opId}::uuid, ${input.moduleId}, ${input.revision})
        ON CONFLICT (user_id, op_id) DO NOTHING
        RETURNING op_id
      `) as unknown[];
      return rows.length > 0;
    },

    async releaseOperation(userId, opId) {
      await sql`
        DELETE FROM sync_operations
        WHERE user_id = ${userId} AND op_id = ${opId}::uuid
      `;
    },

    async listChanges(userId, afterSeq, limit) {
      const rows = (await sql`
        SELECT seq, module_id, revision, operation, changed_at
        FROM sync_changes
        WHERE user_id = ${userId} AND seq > ${afterSeq}
        ORDER BY seq ASC
        LIMIT ${limit}
      `) as Record<string, unknown>[];
      return rows.map(
        (row): ChangeRow => ({
          seq: Number(row.seq),
          moduleId: String(row.module_id),
          revision: Number(row.revision),
          operation: row.operation === 'delete' ? 'delete' : 'upsert',
          changedAt: toIso(row.changed_at),
        })
      );
    },

    async latestSeq(userId) {
      const rows = (await sql`
        SELECT COALESCE(MAX(seq), 0) AS seq
        FROM sync_changes
        WHERE user_id = ${userId}
      `) as Record<string, unknown>[];
      return Number(rows[0]?.seq ?? 0);
    },

    async recordConflict(record: ConflictRecord) {
      await sql`
        INSERT INTO sync_conflicts (
          user_id, module_id, field, losing_payload, winning_revision
        )
        VALUES (
          ${record.userId}, ${record.moduleId}, ${record.field},
          ${JSON.stringify(record.losingPayload)}::jsonb,
          ${record.winningRevision}
        )
      `;
    },

    async stats(userId): Promise<SyncStats> {
      const rows = (await sql`
        SELECT COALESCE(MAX(revision), 0) AS server_revision,
               COUNT(*) FILTER (WHERE deleted_at IS NULL) AS module_count,
               MAX(c.changed_at) AS last_change_at
        FROM sync_modules m
        LEFT JOIN LATERAL (
          SELECT MAX(changed_at) AS changed_at
          FROM sync_changes
          WHERE user_id = m.user_id
        ) c ON TRUE
        WHERE m.user_id = ${userId}
      `) as Record<string, unknown>[];
      const row = rows[0] ?? {};
      return {
        serverRevision: Number(row.server_revision ?? 0),
        moduleCount: Number(row.module_count ?? 0),
        lastChangeAt:
          row.last_change_at === null || row.last_change_at === undefined
            ? null
            : toIso(row.last_change_at),
      };
    },
  };
}
