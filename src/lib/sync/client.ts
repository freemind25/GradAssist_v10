/**
 * Client de synchronisation (P2) : pull/push, file hors ligne, backoff.
 *
 * Le client ne connaît ni React, ni le DOM, ni Next.js : transport HTTP, file
 * IndexedDB et état persistant lui sont injectés. Il est donc testable en
 * Node, et `page.tsx` n'a qu'à lui fournir un adaptateur vers son état React.
 *
 * Ordre de travail d'un cycle : **push puis pull**. Pousser d'abord évite
 * d'écraser une modification locale non encore envoyée par la version du
 * serveur ; le serveur fusionne à trois voies, puis le pull rapporte le
 * résultat.
 *
 * Reprises : erreur réseau ou 5xx → nouvel essai après 2 s, 5 s, 15 s, 60 s ;
 * 429 → délai `Retry-After` ; 401 → aucun nouvel essai (il faut se
 * reconnecter) ; 400/413 → aucun nouvel essai (le lot est refusé).
 */

import { deepEqual } from './merge';
import { emptySyncState } from './outbox';
import type { OutboxEntry, SyncMetaStore, SyncOutbox, SyncState } from './outbox';
import { moduleBytes, sanitizeForSync } from './sanitize';
import {
  SYNC_MAX_MODULE_BYTES,
  type ModuleDocument,
  type PullResponse,
  type PushResponse,
  type SyncOperation,
} from './types';

/** Délais de reprise successifs (ms) : 2 s, 5 s, 15 s, 60 s. */
export const SYNC_BACKOFF_MS = [2_000, 5_000, 15_000, 60_000] as const;
/** Intervalle de sondage quand l'application est au premier plan. */
export const SYNC_POLL_MS = 30_000;
/** Taille des lots de `POST /api/sync/push` (limite serveur : 10). */
export const SYNC_BATCH_SIZE = 10;

export function backoffDelay(attempt: number): number {
  if (attempt <= 0) return SYNC_BACKOFF_MS[0];
  const index = Math.min(attempt, SYNC_BACKOFF_MS.length - 1);
  return SYNC_BACKOFF_MS[index];
}

export type SyncErrorCode =
  | 'network'
  | 'unauthorized'
  | 'rate-limited'
  | 'server'
  | 'invalid';

export class SyncError extends Error {
  readonly code: SyncErrorCode;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;

  constructor(
    code: SyncErrorCode,
    message: string,
    options: { retryable: boolean; retryAfterMs?: number }
  ) {
    super(message);
    this.name = 'SyncError';
    this.code = code;
    this.retryable = options.retryable;
    this.retryAfterMs = options.retryAfterMs;
  }
}

/** Transport minimal, injectable pour les tests. */
export interface SyncTransport {
  pull(cursor: number): Promise<PullResponse>;
  push(deviceId: string, operations: SyncOperation[]): Promise<PushResponse>;
}

/**
 * Module accepté en entrée.
 *
 * L'application type `evaluationData` avec l'interface `EvaluationData`, qui
 * n'a pas de signature d'index : elle n'est donc pas assignable à
 * `Record<string, unknown>` (type du protocole). On accepte ici la forme
 * structurelle réellement utilisée, le document étant revalidé côté serveur.
 */
export interface SyncableModule {
  id: string;
  name: string;
  type: string;
  evaluationData: unknown;
}

/** Accès aux modules de l'application (`null` = suppression). */
export interface LocalModules {
  read(moduleId: string): ModuleDocument | null;
  write(moduleId: string, document: ModuleDocument | null): void;
}

export interface SyncSummary {
  pushed: number;
  pulled: number;
  conflicts: number;
  rejected: number;
  cursor: number;
  serverRevision: number;
}

export interface SyncClient {
  /** Un cycle complet ; les erreurs sont des `SyncError`. */
  syncOnce(): Promise<SyncSummary>;
  /** Un cycle, avec reprises et délais exponentiels. */
  syncWithRetry(): Promise<SyncSummary>;
  /** Note une modification locale (une seule opération en attente par module). */
  noteModuleChanged(module: SyncableModule): Promise<void>;
  /** Note plusieurs modules ; seuls ceux qui diffèrent de la base sont envoyés. */
  noteLocalModules(modules: readonly SyncableModule[]): Promise<void>;
  /** Tombstone local : supprime le module et programme sa suppression distante. */
  noteModuleDeleted(moduleId: string): Promise<void>;
  /** Nombre d'opérations en attente d'envoi (indicateur d'état). */
  pendingCount(): Promise<number>;
  /**
   * Purge locale (déconnexion) : vide la file et l'état de synchronisation de
   * cet appareil, pour qu'aucune modification d'un compte ne parte sous un
   * autre. Les données déjà envoyées restent sur le serveur.
   */
  reset(): Promise<void>;
}

export interface SyncClientOptions {
  transport: SyncTransport;
  outbox: SyncOutbox;
  meta: SyncMetaStore;
  local: LocalModules;
  /** Horloge injectable (tests). */
  now?: () => number;
  /** Générateur d'`opId` injectable (tests). */
  createOpId?: () => string;
  /** Attente injectable (tests). */
  delay?: (ms: number) => Promise<void>;
}

function newUuid(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();
  // Repli déterministe : uniquement si `crypto.randomUUID` est absent.
  return `xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx`.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

function defaultDelay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Conserve les champs strictement locaux du document (le PDF du canevas)
 * lorsqu'on adopte la version serveur, qui ne les contient pas.
 */
function withLocalOnlyFields(
  remote: ModuleDocument,
  local: ModuleDocument | null
): ModuleDocument {
  const next = structuredClone(remote) as ModuleDocument;
  const localPdf = (local?.evaluationData as Record<string, unknown> | undefined)
    ?.syllabus as Record<string, unknown> | undefined;
  const nextData = next.evaluationData as Record<string, unknown>;
  const nextSyllabus = nextData?.syllabus as Record<string, unknown> | undefined;

  if (localPdf?.pdfDataUrl && nextSyllabus) {
    nextSyllabus.pdfDataUrl = localPdf.pdfDataUrl;
    if (nextSyllabus.pdfFileName == null) {
      nextSyllabus.pdfFileName = localPdf.pdfFileName ?? null;
    }
  }
  return next;
}

export function createSyncClient(options: SyncClientOptions): SyncClient {
  const { transport, outbox, meta, local } = options;
  const now = options.now ?? (() => Date.now());
  const createOpId = options.createOpId ?? newUuid;
  const delay = options.delay ?? defaultDelay;

  let inFlight: Promise<SyncSummary> | null = null;

  const nowIso = (): string => new Date(now()).toISOString();

  const ensureDeviceId = (state: SyncState): void => {
    if (!state.deviceId) state.deviceId = `dev_${newUuid()}`;
  };

  /**
   * Vrai si le module local n'est plus identique à sa base serveur : dans ce
   * cas la version distante ne doit pas l'écraser, le prochain push fusionnera.
   */
  const hasUnpushedChanges = (
    state: SyncState,
    moduleId: string
  ): boolean => {
    const current = local.read(moduleId);
    if (!current) return false;
    // Après une déconnexion, la base est perdue mais les modifications en
    // attente ont été purgées : on laisse le pull adopter la version serveur.
    if (state.resetPending) return false;
    const base = state.bases[moduleId];
    if (!base) return true;
    return !deepEqual(sanitizeForSync(current), sanitizeForSync(base));
  };

  const adopt = (
    state: SyncState,
    moduleId: string,
    document: ModuleDocument
  ): void => {
    const next = withLocalOnlyFields(document, local.read(moduleId));
    local.write(moduleId, next);
    state.bases[moduleId] = next;
  };

  const toOperation = (entry: OutboxEntry): SyncOperation => ({
    opId: entry.opId,
    type: entry.type,
    moduleId: entry.moduleId,
    baseRevision: entry.baseRevision,
    baseSnapshot: entry.baseSnapshot,
    payload: entry.payload,
    clientUpdatedAt: entry.clientUpdatedAt,
  });

  const applyPushResults = async (
    state: SyncState,
    entries: OutboxEntry[],
    response: PushResponse,
    summary: SyncSummary
  ): Promise<void> => {
    const byOpId = new Map(entries.map((entry) => [entry.opId, entry]));
    const acknowledged: string[] = [];

    for (const result of response.results) {
      const entry = byOpId.get(result.opId);
      if (!entry) continue;

      const moduleId = entry.moduleId;
      acknowledged.push(moduleId);

      if (result.status === 'rejected') {
        // Le lot est refusé : le réessayer à l'identique échouerait encore.
        summary.rejected += 1;
        continue;
      }
      if (result.status === 'duplicate') continue;

      state.revisions[moduleId] = result.revision;

      if (result.deleted) {
        if (!hasUnpushedChanges(state, moduleId)) {
          local.write(moduleId, null);
          delete state.bases[moduleId];
        }
        continue;
      }

      if (result.status === 'conflict') summary.conflicts += 1;

      if (result.document) {
        const current = local.read(moduleId);
        // N'adopte que si rien n'a été saisi depuis l'envoi : sinon la frappe
        // en cours serait écrasée par la réponse.
        if (!current || deepEqual(sanitizeForSync(current), entry.payload)) {
          // Une réponse de conflit porte le document fusionné : il devient la
          // nouvelle base locale, y compris pour les champs arbitrés.
          adopt(state, moduleId, result.document);
        }
      }
    }

    summary.pushed += acknowledged.length;
    await outbox.acknowledge(acknowledged);
  };

  const applyRemoteModules = (
    state: SyncState,
    page: PullResponse,
    summary: SyncSummary
  ): void => {
    for (const remote of page.modules) {
      const moduleId = remote.moduleId;

      if (remote.deleted) {
        // Tombstone : la suppression ne s'applique que si l'appareil n'a pas
        // de modification postérieure non encore poussée.
        if (!hasUnpushedChanges(state, moduleId)) {
          local.write(moduleId, null);
          delete state.bases[moduleId];
        }
        state.revisions[moduleId] = remote.revision;
        summary.pulled += 1;
        continue;
      }

      if (hasUnpushedChanges(state, moduleId)) continue;

      adopt(state, moduleId, remote.payload);
      state.revisions[moduleId] = remote.revision;
      summary.pulled += 1;
    }
  };

  const runOnce = async (): Promise<SyncSummary> => {
    const state = await meta.load();
    ensureDeviceId(state);

    const summary: SyncSummary = {
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      rejected: 0,
      cursor: state.cursor,
      serverRevision: 0,
    };

    const pending = await outbox.pending();
    for (let index = 0; index < pending.length; index += SYNC_BATCH_SIZE) {
      const batch = pending.slice(index, index + SYNC_BATCH_SIZE);
      const response = await transport.push(
        state.deviceId,
        batch.map(toOperation)
      );
      summary.serverRevision = response.serverRevision;
      await applyPushResults(state, batch, response, summary);
      await meta.save(state);
    }

    let hasMore = true;
    while (hasMore) {
      const page = await transport.pull(state.cursor);
      applyRemoteModules(state, page, summary);
      state.cursor = page.cursor;
      summary.cursor = page.cursor;
      hasMore = page.hasMore;
      await meta.save(state);
    }

    state.lastSyncAt = nowIso();
    state.resetPending = false;
    await meta.save(state);
    return summary;
  };

  return {
    async syncOnce() {
      if (inFlight) return inFlight;
      inFlight = runOnce().finally(() => {
        inFlight = null;
      });
      return inFlight;
    },

    async syncWithRetry() {
      const maxAttempts = SYNC_BACKOFF_MS.length + 1;
      let lastError: unknown = null;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          return await this.syncOnce();
        } catch (error) {
          lastError = error;
          const retryable = error instanceof SyncError && error.retryable;
          if (!retryable || attempt === maxAttempts - 1) throw error;
          const wait =
            error instanceof SyncError && error.retryAfterMs !== undefined
              ? error.retryAfterMs
              : backoffDelay(attempt);
          await delay(wait);
        }
      }

      throw lastError;
    },

    async noteModuleChanged(module) {
      const state = await meta.load();
      const base = state.bases[module.id] ?? null;
      const payload = sanitizeForSync(module as unknown as ModuleDocument);

      // Rien à envoyer si le contenu synchronisable n'a pas bougé.
      if (base && deepEqual(sanitizeForSync(base), payload)) return;
      // Un module au-delà de la limite serveur serait refusé à chaque essai.
      if (moduleBytes(payload) > SYNC_MAX_MODULE_BYTES) return;

      const timestamp = nowIso();
      await outbox.enqueue({
        moduleId: module.id,
        opId: createOpId(),
        type: 'upsert',
        baseRevision: state.revisions[module.id] ?? 0,
        baseSnapshot: base ? sanitizeForSync(base) : null,
        payload,
        clientUpdatedAt: timestamp,
        enqueuedAt: timestamp,
      });
    },

    async noteLocalModules(modules) {
      for (const item of modules) {
        await this.noteModuleChanged(item);
      }
    },

    async noteModuleDeleted(moduleId) {
      const state = await meta.load();
      const base = state.bases[moduleId] ?? null;
      const timestamp = nowIso();

      await outbox.enqueue({
        moduleId,
        opId: createOpId(),
        type: 'delete',
        baseRevision: state.revisions[moduleId] ?? 0,
        baseSnapshot: base ? sanitizeForSync(base) : null,
        // Le serveur ignore le contenu d'une suppression ; il exige seulement
        // un document bien formé.
        payload:
          base !== null
            ? sanitizeForSync(base)
            : {
                id: moduleId,
                name: 'Module supprimé',
                type: 'atelier',
                evaluationData: {},
              },
        clientUpdatedAt: timestamp,
        enqueuedAt: timestamp,
      });

      delete state.bases[moduleId];
      await meta.save(state);
    },

    async pendingCount() {
      return outbox.count();
    },

    async reset() {
      await outbox.clear();
      // Appareil et curseur repartent de zéro : au prochain compte, le pull
      // rapportera l'état complet du serveur. `resetPending` indique que la base
      // de comparaison est perdue, sans modification en attente.
      await meta.save({ ...emptySyncState(), resetPending: true });
    },
  };
}

// ── Transport HTTP ───────────────────────────────────────────────────────

interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  signal?: AbortSignal;
}

async function requestJson<T>(
  fetchImpl: typeof fetch,
  url: string,
  options: RequestOptions
): Promise<T> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      headers:
        options.body === undefined
          ? { accept: 'application/json' }
          : { accept: 'application/json', 'content-type': 'application/json' },
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new SyncError('network', 'Synchronisation interrompue.', {
        retryable: true,
      });
    }
    throw new SyncError('network', 'Réseau indisponible.', {
      retryable: true,
    });
  }

  if (!response.ok) {
    const retryAfterSec = Number(response.headers.get('retry-after'));
    const retryAfterMs =
      Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? retryAfterSec * 1000
        : undefined;

    if (response.status === 401) {
      throw new SyncError(
        'unauthorized',
        'Session expirée : reconnectez-vous pour synchroniser.',
        { retryable: false }
      );
    }
    if (response.status === 429) {
      throw new SyncError(
        'rate-limited',
        'Trop de requêtes : la synchronisation reprend automatiquement.',
        { retryable: true, retryAfterMs }
      );
    }
    if (response.status >= 500) {
      throw new SyncError('server', 'Synchronisation momentanément indisponible.', {
        retryable: true,
      });
    }
    throw new SyncError(
      'invalid',
      'Requête de synchronisation refusée par le serveur.',
      { retryable: false }
    );
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new SyncError('server', 'Réponse de synchronisation illisible.', {
      retryable: true,
    });
  }
}

/** Transport réel : les routes `/api/sync/*`, avec le cookie de session. */
export function createHttpTransport(
  fetchImpl?: typeof fetch
): SyncTransport {
  const doFetch: typeof fetch =
    fetchImpl ?? ((input, init) => fetch(input, init));

  return {
    pull(cursor) {
      return requestJson<PullResponse>(
        doFetch,
        `/api/sync/pull?cursor=${encodeURIComponent(String(cursor))}`,
        { method: 'GET' }
      );
    },
    push(deviceId, operations) {
      return requestJson<PushResponse>(doFetch, '/api/sync/push', {
        method: 'POST',
        body: { deviceId, operations },
      });
    },
  };
}
