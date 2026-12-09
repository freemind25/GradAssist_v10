/**
 * Logique métier de la synchronisation : pull, push, status.
 *
 * Indépendante du transport (appelée par les routes) et du stockage (interface
 * `SyncStore`), donc testable sans navigateur ni base réelle.
 *
 * Garanties :
 *  - l'identité vient toujours de la session (`userId`), jamais du corps ;
 *  - chaque opération est bornée (taille, logo) avant toute écriture ;
 *  - l'idempotence repose sur `sync_operations (user_id, op_id)` ;
 *  - les écritures sont conditionnées à la révision lue (optimistic locking) :
 *    en cas de course, on relit et on refusionne ;
 *  - une version perdante n'est jamais supprimée : elle est archivée.
 */

import { mergeModuleDocument } from './merge';
import { moduleBytes, sanitizeForSync } from './sanitize';
import type { SyncStore } from './store';
import {
  SYNC_MAX_LOGO_BYTES,
  SYNC_MAX_MODULE_BYTES,
  type ModuleDocument,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  type SyncConflictSummary,
  type SyncOperation,
  type SyncOperationResult,
  type SyncStatusResponse,
} from './types';

/** Nombre de reprises en cas de course entre deux appareils. */
const MAX_WRITE_ATTEMPTS = 5;
/** Décalage futur maximal toléré pour un horodatage client. */
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

function duplicate(op: SyncOperation): SyncOperationResult {
  return { opId: op.opId, status: 'duplicate', revision: 0 };
}

function rejected(op: SyncOperation, error: string): SyncOperationResult {
  return { opId: op.opId, status: 'rejected', revision: 0, error };
}

/**
 * Borne l'horodatage client : jamais dans le futur de plus de 5 minutes,
 * jamais illisible. L'horloge serveur reste la référence d'écriture.
 */
export function clampClientTimestamp(raw: string, now = Date.now()): string {
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return new Date(now).toISOString();
  return new Date(Math.min(parsed, now + MAX_CLOCK_SKEW_MS)).toISOString();
}

/**
 * Arbitrage LWW, avec départage déterministe par `deviceId` à égalité.
 *
 * À horodatage égal, deux appareils différents sont départagés par identifiant.
 * Si c'est le *même* appareil (même `deviceId`), l'opération reçue est la plus
 * récente — les opérations d'un appareil arrivent dans l'ordre : une
 * modification puis une suppression dans la même milliseconde doit donc
 * aboutir à la suppression, et non être refusée comme « serveur gagnant ».
 */
export function preferLocalVersion(
  localUpdatedAt: string,
  serverUpdatedAt: string,
  deviceId: string,
  serverDeviceId: string | null
): boolean {
  const local = Date.parse(localUpdatedAt);
  const server = Date.parse(serverUpdatedAt);
  if (local !== server) return local > server;
  return deviceId >= (serverDeviceId ?? '');
}

export { sanitizeForSync } from './sanitize';

async function applyOperation(
  store: SyncStore,
  userId: string,
  deviceId: string,
  op: SyncOperation
): Promise<SyncOperationResult> {
  const payload = sanitizeForSync(op.payload);
  const base = op.baseSnapshot ? sanitizeForSync(op.baseSnapshot) : null;
  const clientUpdatedAt = clampClientTimestamp(op.clientUpdatedAt);

  if (moduleBytes(payload) > SYNC_MAX_MODULE_BYTES) {
    return rejected(op, 'Module trop volumineux (limite : 1 Mo).');
  }

  const logo = (payload.evaluationData as Record<string, unknown>)?.universityLogo;
  if (typeof logo === 'string' && logo.length > SYNC_MAX_LOGO_BYTES) {
    return rejected(op, 'Logo trop volumineux (limite : 500 Ko).');
  }

  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
    const current = await store.getModule(userId, op.moduleId);

    let nextRevision: number;
    let nextPayload: ModuleDocument;
    let nextDeletedAt: string | null;
    let status: SyncOperationResult['status'] = 'applied';
    let conflicts: SyncConflictSummary[] = [];
    let losingPayload: unknown = null;

    if (op.type === 'delete') {
      if (!current) {
        // Une suppression sur une révision inconnue de ce compte ne doit pas
        // être acquittée : elle vise un identifiant d'un autre compte (ou purge).
        if (op.baseRevision > 0) {
          return rejected(op, 'Module introuvable pour cette révision de base.');
        }
        if (!(await store.claimOperation({ userId, opId: op.opId, moduleId: op.moduleId, revision: 0 }))) {
          return duplicate(op);
        }
        return { opId: op.opId, status: 'applied', revision: 0, deleted: true };
      }

      if (current.deletedAt) {
        if (!(await store.claimOperation({ userId, opId: op.opId, moduleId: op.moduleId, revision: current.revision }))) {
          return duplicate(op);
        }
        return {
          opId: op.opId,
          status: 'applied',
          revision: current.revision,
          deleted: true,
          document: current.payload as ModuleDocument,
        };
      }

      const localWins = preferLocalVersion(
        clientUpdatedAt,
        current.clientUpdatedAt,
        deviceId,
        current.lastDeviceId
      );

      if (!localWins) {
        if (!(await store.claimOperation({ userId, opId: op.opId, moduleId: op.moduleId, revision: current.revision }))) {
          return duplicate(op);
        }
        await store.recordConflict({
          userId,
          moduleId: op.moduleId,
          field: 'deleted',
          losingPayload: payload,
          winningRevision: current.revision,
        });
        return {
          opId: op.opId,
          status: 'conflict',
          revision: current.revision,
          deleted: false,
          document: current.payload as ModuleDocument,
          conflicts: [{ field: 'deleted', resolution: 'server-wins' }],
        };
      }

      nextRevision = current.revision + 1;
      nextPayload = current.payload as ModuleDocument;
      nextDeletedAt = new Date().toISOString();
    } else if (!current) {
      // Un `baseRevision > 0` sans module correspondant désigne un identifiant
      // inconnu de ce compte : on refuse plutôt que de créer un doublon.
      if (op.baseRevision > 0) {
        return rejected(op, 'Module introuvable pour cette révision de base.');
      }
      nextRevision = 1;
      nextPayload = payload;
      nextDeletedAt = null;
    } else if (current.revision === op.baseRevision) {
      nextRevision = current.revision + 1;
      nextPayload = payload;
      nextDeletedAt = null;
    } else if (!base) {
      // Base inconnue (stockage local purgé) : le serveur gagne, jamais
      // d'écrasement silencieux.
      if (!(await store.claimOperation({ userId, opId: op.opId, moduleId: op.moduleId, revision: current.revision }))) {
        return duplicate(op);
      }
      await store.recordConflict({
        userId,
        moduleId: op.moduleId,
        field: 'document',
        losingPayload: payload,
        winningRevision: current.revision,
      });
      return {
        opId: op.opId,
        status: 'conflict',
        revision: current.revision,
        deleted: false,
        document: current.payload as ModuleDocument,
        conflicts: [{ field: 'document', resolution: 'server-wins' }],
      };
    } else {
      const preferLocal = preferLocalVersion(
        clientUpdatedAt,
        current.clientUpdatedAt,
        deviceId,
        current.lastDeviceId
      );
      const merged = mergeModuleDocument<ModuleDocument>({
        base,
        local: payload,
        server: current.payload,
        preferLocal,
      });
      nextRevision = current.revision + 1;
      nextPayload = merged.document;
      // Un module supprimé ressuscite si la modification locale est postérieure.
      nextDeletedAt = current.deletedAt && !preferLocal ? current.deletedAt : null;
      status = merged.conflicts.length > 0 ? 'conflict' : 'merged';
      conflicts = merged.conflicts.map((field) => ({
        field,
        resolution: preferLocal ? 'last-write-wins' : 'server-wins',
      }));
      losingPayload = preferLocal ? current.payload : payload;
    }

    const claimed = await store.claimOperation({
      userId,
      opId: op.opId,
      moduleId: op.moduleId,
      revision: nextRevision,
    });
    if (!claimed) return duplicate(op);

    const written = await store.insertModule(
      {
        userId,
        moduleId: op.moduleId,
        revision: nextRevision,
        payload: nextPayload,
        clientUpdatedAt,
        lastDeviceId: deviceId,
        deletedAt: nextDeletedAt,
      },
      current ? current.revision : null
    );

    if (!written) {
      // Course avec un autre appareil : on rend la réservation et on relit.
      await store.releaseOperation(userId, op.opId);
      continue;
    }

    await store.appendChange({
      userId,
      moduleId: op.moduleId,
      revision: nextRevision,
      operation: nextDeletedAt ? 'delete' : 'upsert',
    });

    if (conflicts.length > 0) {
      for (const conflict of conflicts) {
        await store.recordConflict({
          userId,
          moduleId: op.moduleId,
          field: conflict.field,
          losingPayload,
          winningRevision: nextRevision,
        });
      }
    }

    return {
      opId: op.opId,
      status,
      revision: nextRevision,
      deleted: nextDeletedAt !== null,
      document: nextPayload,
      conflicts: conflicts.length > 0 ? conflicts : undefined,
    };
  }

  // Toutes les tentatives ont perdu la course : on renvoie l'état courant,
  // que le client applique avant de reprogrammer son envoi.
  const latest = await store.getModule(userId, op.moduleId);
  return {
    opId: op.opId,
    status: 'conflict',
    revision: latest?.revision ?? 0,
    deleted: latest ? latest.deletedAt !== null : false,
    document: latest ? (latest.payload as ModuleDocument) : undefined,
    conflicts: [{ field: 'document', resolution: 'server-wins' }],
  };
}

export async function pushOperations(
  store: SyncStore,
  userId: string,
  request: PushRequest
): Promise<PushResponse> {
  const results: SyncOperationResult[] = [];
  for (const operation of request.operations) {
    results.push(await applyOperation(store, userId, request.deviceId, operation));
  }
  const stats = await store.stats(userId);
  return { results, serverRevision: stats.serverRevision };
}

export async function pullModules(
  store: SyncStore,
  userId: string,
  cursor: number,
  limit: number
): Promise<PullResponse> {
  const changes = await store.listChanges(userId, cursor, limit);
  const nextCursor = changes.length > 0 ? changes[changes.length - 1].seq : cursor;
  const moduleIds = [...new Set(changes.map((change) => change.moduleId))];
  const rows = await store.getModules(userId, moduleIds);

  const modules = rows.map((row) => ({
    moduleId: row.moduleId,
    revision: row.revision,
    deleted: row.deletedAt !== null,
    payload: row.payload as ModuleDocument,
    clientUpdatedAt: row.clientUpdatedAt,
    serverUpdatedAt: row.serverUpdatedAt,
  }));

  return {
    cursor: nextCursor,
    hasMore: changes.length === limit,
    serverTime: new Date().toISOString(),
    modules,
  };
}

export async function syncStatus(
  store: SyncStore,
  userId: string
): Promise<SyncStatusResponse> {
  const stats = await store.stats(userId);
  return {
    serverRevision: stats.serverRevision,
    moduleCount: stats.moduleCount,
    lastChangeAt: stats.lastChangeAt,
  };
}
