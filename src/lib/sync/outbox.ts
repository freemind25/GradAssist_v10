/**
 * File d'attente hors ligne (P2).
 *
 * Toute modification locale est d'abord écrite dans l'outbox IndexedDB, puis
 * poussée vers le serveur quand le réseau et la session le permettent. Rien
 * n'est perdu si l'utilisateur ferme l'application avant l'envoi.
 *
 * Deux règles :
 *  - **une seule entrée par module** : modifier dix fois un module hors ligne
 *    n'envoie qu'une opération, avec la dernière version et la révision de base
 *    d'origine (la fusion serveur reste correcte) ;
 *  - **`opId` stable** : une entrée garde son identifiant jusqu'à son
 *    acquittement, ce qui rend un renvoi après coupure réseau idempotent.
 *
 * L'état de synchronisation (curseur, révisions, documents de base) est
 * conservé dans la même base IndexedDB. Sans IndexedDB (mode privé, navigateur
 * ancien, tests), un magasin en mémoire prend le relais : la session reste
 * cohérente, l'outbox est simplement perdue au rechargement.
 */

import type { ModuleDocument } from './types';

/** Opération en attente d'envoi. */
export interface OutboxEntry {
  moduleId: string;
  opId: string;
  type: 'upsert' | 'delete';
  baseRevision: number;
  baseSnapshot: ModuleDocument | null;
  payload: ModuleDocument;
  clientUpdatedAt: string;
  enqueuedAt: string;
}

export interface SyncOutbox {
  /** Enregistre (ou remplace) l'opération en attente du module. */
  enqueue(entry: OutboxEntry): Promise<void>;
  /** Opérations en attente, dans l'ordre d'écriture. */
  pending(): Promise<OutboxEntry[]>;
  /** Retire les opérations acquittées (appliquées, fusionnées ou refusées). */
  acknowledge(moduleIds: string[]): Promise<void>;
  count(): Promise<number>;
  clear(): Promise<void>;
}

/** État durable de la synchronisation pour un compte sur cet appareil. */
export interface SyncState {
  /** Identifiant stable de l'appareil (départage d'égalité côté serveur). */
  deviceId: string;
  /** Dernier `seq` de changement serveur récupéré. */
  cursor: number;
  /** Dernière révision serveur connue, par module. */
  revisions: Record<string, number>;
  /**
   * Document tel qu'il a été reçu du serveur (dernier état commun). Sert de
   * base à la fusion à trois voies et de référence pour savoir s'il reste
   * quelque chose à envoyer.
   */
  bases: Record<string, ModuleDocument>;
  lastSyncAt: string | null;
  /**
   * Vrai après une déconnexion : la base de comparaison est perdue, mais les
   * modifications en attente ont été purgées, donc aucun module local n'est
   * considéré comme « non envoyé » et le pull peut adopter la version serveur.
   */
  resetPending: boolean;
}

export interface SyncMetaStore {
  load(): Promise<SyncState>;
  save(state: SyncState): Promise<void>;
}

export function emptySyncState(): SyncState {
  return {
    deviceId: '',
    cursor: 0,
    revisions: {},
    bases: {},
    lastSyncAt: null,
    resetPending: false,
  };
}

/** File en mémoire : tests, ou repli quand IndexedDB est indisponible. */
export function createMemoryOutbox(): SyncOutbox {
  const entries = new Map<string, OutboxEntry>();

  const ordered = (): OutboxEntry[] =>
    [...entries.values()].sort((a, b) => {
      const diff = Date.parse(a.enqueuedAt) - Date.parse(b.enqueuedAt);
      if (diff !== 0) return diff;
      return a.moduleId.localeCompare(b.moduleId);
    });

  return {
    async enqueue(entry) {
      entries.set(entry.moduleId, entry);
    },
    async pending() {
      return ordered();
    },
    async acknowledge(moduleIds) {
      for (const moduleId of moduleIds) entries.delete(moduleId);
    },
    async count() {
      return entries.size;
    },
    async clear() {
      entries.clear();
    },
  };
}

/** État en mémoire ; `load` renvoie toujours une copie. */
export function createMemoryMetaStore(initial?: Partial<SyncState>): SyncMetaStore {
  let state: SyncState = { ...emptySyncState(), ...initial };

  return {
    async load() {
      return structuredClone(state);
    },
    async save(next) {
      state = structuredClone(next);
    },
  };
}

// ── IndexedDB ────────────────────────────────────────────────────────────

const DB_NAME = 'GradeAssist_Sync';
const DB_VERSION = 1;
const OUTBOX_STORE = 'outbox';
const META_STORE = 'meta';
const META_KEY = 'state';

let databasePromise: Promise<IDBDatabase> | null = null;
/** Connexion résolue, pour reconnaître une poignée morte dans le cache. */
let currentDatabase: IDBDatabase | null = null;

/** Retire du cache la connexion `db` si c'est bien celle qui y est encore. */
function forgetDatabase(db: IDBDatabase): void {
  if (currentDatabase !== db) return;
  currentDatabase = null;
  databasePromise = null;
}

/**
 * Ferme la connexion partagée et la retire du cache : la prochaine opération en
 * ouvrira une neuve. À appeler avant de supprimer la base (déconnexion) ou de
 * migrer son schéma depuis un autre onglet.
 */
export function closeSyncDatabase(): void {
  const db = currentDatabase;
  // Le cache est vidé *avant* `close()` : une fermeture explicite ne déclenche
  // pas `onclose`, le cache garderait donc une poignée morte.
  currentDatabase = null;
  databasePromise = null;
  if (!db) return;
  db.onclose = null;
  db.onversionchange = null;
  db.close();
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB indisponible.'));
  }
  if (databasePromise) return databasePromise;

  databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        db.createObjectStore(OUTBOX_STORE, { keyPath: 'moduleId' });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      currentDatabase = db;
      // Un autre onglet veut migrer le schéma : on libère la place, la
      // prochaine opération rouvrira sur la nouvelle version.
      db.onversionchange = () => {
        if (currentDatabase === db) closeSyncDatabase();
        else db.close();
      };
      // Connexion perdue (stockage évincé, onglet fermé brutalement) : ne
      // jamais la resservir depuis le cache.
      db.onclose = () => forgetDatabase(db);
      resolve(db);
    };
    request.onerror = () =>
      reject(request.error ?? new Error('Ouverture d’IndexedDB impossible.'));
    request.onblocked = () =>
      reject(new Error('IndexedDB bloquée par un autre onglet.'));
  }).catch((error: unknown) => {
    // Ne pas mémoriser un échec : un nouvel essai (après fermeture d'un
    // onglet bloquant) doit pouvoir aboutir.
    currentDatabase = null;
    databasePromise = null;
    throw error;
  });

  return databasePromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Requête IndexedDB échouée.'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('Transaction IndexedDB échouée.'));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('Transaction IndexedDB annulée.'));
  });
}

export function createIndexedDbOutbox(): SyncOutbox {
  return {
    async enqueue(entry) {
      const db = await openDatabase();
      const transaction = db.transaction(OUTBOX_STORE, 'readwrite');
      transaction.objectStore(OUTBOX_STORE).put(entry);
      await transactionDone(transaction);
    },

    async pending() {
      const db = await openDatabase();
      const transaction = db.transaction(OUTBOX_STORE, 'readonly');
      const rows = await requestToPromise(
        transaction.objectStore(OUTBOX_STORE).getAll() as IDBRequest<OutboxEntry[]>
      );
      await transactionDone(transaction);
      return rows.sort((a, b) => {
        const diff = Date.parse(a.enqueuedAt) - Date.parse(b.enqueuedAt);
        if (diff !== 0) return diff;
        return a.moduleId.localeCompare(b.moduleId);
      });
    },

    async acknowledge(moduleIds) {
      if (moduleIds.length === 0) return;
      const db = await openDatabase();
      const transaction = db.transaction(OUTBOX_STORE, 'readwrite');
      const store = transaction.objectStore(OUTBOX_STORE);
      for (const moduleId of moduleIds) store.delete(moduleId);
      await transactionDone(transaction);
    },

    async count() {
      const db = await openDatabase();
      const transaction = db.transaction(OUTBOX_STORE, 'readonly');
      const total = await requestToPromise(
        transaction.objectStore(OUTBOX_STORE).count()
      );
      await transactionDone(transaction);
      return total;
    },

    async clear() {
      const db = await openDatabase();
      const transaction = db.transaction(OUTBOX_STORE, 'readwrite');
      transaction.objectStore(OUTBOX_STORE).clear();
      await transactionDone(transaction);
    },
  };
}

export function createIndexedDbMetaStore(): SyncMetaStore {
  return {
    async load() {
      const db = await openDatabase();
      const transaction = db.transaction(META_STORE, 'readonly');
      const stored = await requestToPromise(
        transaction.objectStore(META_STORE).get(META_KEY) as IDBRequest<
          SyncState | undefined
        >
      );
      await transactionDone(transaction);
      return { ...emptySyncState(), ...(stored ?? {}) };
    },

    async save(state) {
      const db = await openDatabase();
      const transaction = db.transaction(META_STORE, 'readwrite');
      transaction.objectStore(META_STORE).put(state, META_KEY);
      await transactionDone(transaction);
    },
  };
}

export interface SyncStorage {
  outbox: SyncOutbox;
  meta: SyncMetaStore;
  /** `false` en repli mémoire : la file ne survit pas au rechargement. */
  persistent: boolean;
}

/**
 * Ouvre le stockage de synchronisation, avec repli mémoire si IndexedDB est
 * refusé (navigation privée, quota, navigateur ancien).
 */
export async function createSyncStorage(): Promise<SyncStorage> {
  try {
    // Simple vérification : la connexion ouverte ici reste celle que
    // `outbox` et `meta` réutiliseront. La fermer laisserait le cache sur une
    // poignée morte, et toute écriture hors ligne échouerait.
    await openDatabase();
    return {
      outbox: createIndexedDbOutbox(),
      meta: createIndexedDbMetaStore(),
      persistent: true,
    };
  } catch (error) {
    console.warn(
      'Synchronisation : IndexedDB indisponible, file en mémoire.',
      error instanceof Error ? error.message : error
    );
    return {
      outbox: createMemoryOutbox(),
      meta: createMemoryMetaStore(),
      persistent: false,
    };
  }
}
