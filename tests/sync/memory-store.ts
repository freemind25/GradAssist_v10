/**
 * Magasin de synchronisation en mémoire — tests d'intégration uniquement.
 *
 * Reproduit le contrat de `SyncStore` sans PostgreSQL : il permet de vérifier
 * la garde, la validation, la fusion, l'idempotence et l'isolation des comptes
 * en l'absence de DATABASE_URL (CI et poste de développement).
 */

import type {
  ChangeRow,
  ConflictRecord,
  ModuleWrite,
  StoredModule,
  SyncStats,
  SyncStore,
} from '@/lib/sync/store';

interface MemoryChange extends ChangeRow {
  userId: string;
}

export interface MemorySyncStore extends SyncStore {
  conflicts: ConflictRecord[];
  operations: Set<string>;
  modulesFor(userId: string): Map<string, StoredModule>;
}

export function createMemorySyncStore(): MemorySyncStore {
  const modules = new Map<string, Map<string, StoredModule>>();
  const operations = new Set<string>();
  const changes: MemoryChange[] = [];
  const conflicts: ConflictRecord[] = [];
  let seq = 0;

  const modulesFor = (userId: string): Map<string, StoredModule> => {
    let bucket = modules.get(userId);
    if (!bucket) {
      bucket = new Map();
      modules.set(userId, bucket);
    }
    return bucket;
  };

  const store: MemorySyncStore = {
    conflicts,
    operations,
    modulesFor,

    async getModule(userId, moduleId) {
      return modules.get(userId)?.get(moduleId) ?? null;
    },

    async getModules(userId, moduleIds) {
      const bucket = modules.get(userId);
      if (!bucket) return [];
      return moduleIds
        .map((id) => bucket.get(id))
        .filter((row): row is StoredModule => Boolean(row));
    },

    async insertModule(write: ModuleWrite, expectedRevision) {
      const bucket = modulesFor(write.userId);
      const existing = bucket.get(write.moduleId);

      if (expectedRevision === null) {
        if (existing) return false;
      } else if (!existing || existing.revision !== expectedRevision) {
        return false;
      }

      bucket.set(write.moduleId, {
        moduleId: write.moduleId,
        revision: write.revision,
        payload: write.payload,
        clientUpdatedAt: write.clientUpdatedAt,
        serverUpdatedAt: new Date().toISOString(),
        lastDeviceId: write.lastDeviceId,
        deletedAt: write.deletedAt,
      });
      return true;
    },

    async appendChange(input) {
      seq += 1;
      changes.push({
        userId: input.userId,
        seq,
        moduleId: input.moduleId,
        revision: input.revision,
        operation: input.operation,
        changedAt: new Date().toISOString(),
      });
    },

    async claimOperation(input) {
      const key = `${input.userId}:${input.opId}`;
      if (operations.has(key)) return false;
      operations.add(key);
      return true;
    },

    async releaseOperation(userId, opId) {
      operations.delete(`${userId}:${opId}`);
    },

    async listChanges(userId, afterSeq, limit) {
      return changes
        .filter((change) => change.userId === userId && change.seq > afterSeq)
        .sort((a, b) => a.seq - b.seq)
        .slice(0, limit)
        .map(({ userId: _userId, ...row }) => row);
    },

    async latestSeq(userId) {
      const rows = changes.filter((change) => change.userId === userId);
      return rows.length > 0 ? rows[rows.length - 1].seq : 0;
    },

    async recordConflict(record) {
      conflicts.push(record);
    },

    async stats(userId): Promise<SyncStats> {
      const bucket = modules.get(userId);
      const rows = bucket ? [...bucket.values()] : [];
      const userChanges = changes.filter((change) => change.userId === userId);
      return {
        serverRevision: rows.reduce((max, row) => Math.max(max, row.revision), 0),
        moduleCount: rows.filter((row) => row.deletedAt === null).length,
        lastChangeAt:
          userChanges.length > 0
            ? userChanges[userChanges.length - 1].changedAt
            : null,
      };
    },
  };

  return store;
}
