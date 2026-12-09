/**
 * Abstraction de persistance de la synchronisation.
 *
 * Deux implémentations :
 *  - `postgres-store.ts` (Neon, production) ;
 *  - `tests/sync/memory-store.ts` (tests d'intégration, sans base).
 *
 * Les routes n'accèdent jamais directement au SQL : elles passent par
 * `getSyncStore()`, ce qui permet de tester le contrat complet (garde,
 * validation, fusion, idempotence) sans DATABASE_URL.
 */

export interface StoredModule {
  moduleId: string;
  revision: number;
  payload: unknown;
  /** Horodatage fourni par le client qui a produit la révision courante. */
  clientUpdatedAt: string;
  serverUpdatedAt: string;
  /** Appareil ayant produit la révision courante (arbitrage d'égalité). */
  lastDeviceId: string | null;
  deletedAt: string | null;
}

export interface ChangeRow {
  seq: number;
  moduleId: string;
  revision: number;
  operation: 'upsert' | 'delete';
  changedAt: string;
}

export interface ModuleWrite {
  userId: string;
  moduleId: string;
  revision: number;
  payload: unknown;
  clientUpdatedAt: string;
  lastDeviceId: string;
  deletedAt: string | null;
}

export interface ConflictRecord {
  userId: string;
  moduleId: string;
  field: string;
  losingPayload: unknown;
  winningRevision: number;
}

export interface SyncStats {
  serverRevision: number;
  moduleCount: number;
  lastChangeAt: string | null;
}

import { createPostgresSyncStore } from './postgres-store';

export interface SyncStore {
  getModule(userId: string, moduleId: string): Promise<StoredModule | null>;
  getModules(userId: string, moduleIds: string[]): Promise<StoredModule[]>;
  /**
   * Écrit une révision de façon conditionnelle.
   * `expectedRevision === null` crée le module ; sinon la mise à jour n'a lieu
   * que si la révision stockée vaut encore `expectedRevision`.
   * Renvoie `false` en cas de course (l'appelant relit et réessaie).
   */
  insertModule(write: ModuleWrite, expectedRevision: number | null): Promise<boolean>;
  appendChange(input: {
    userId: string;
    moduleId: string;
    revision: number;
    operation: 'upsert' | 'delete';
  }): Promise<void>;
  /** Réserve un `opId` ; `false` s'il a déjà été appliqué (retry réseau). */
  claimOperation(input: {
    userId: string;
    opId: string;
    moduleId: string;
    revision: number;
  }): Promise<boolean>;
  releaseOperation(userId: string, opId: string): Promise<void>;
  listChanges(userId: string, afterSeq: number, limit: number): Promise<ChangeRow[]>;
  latestSeq(userId: string): Promise<number>;
  recordConflict(record: ConflictRecord): Promise<void>;
  stats(userId: string): Promise<SyncStats>;
}

let testStore: SyncStore | null = null;

/** Point d'injection réservé aux tests d'intégration. */
export function setSyncStoreForTests(store: SyncStore | null): void {
  testStore = store;
}

/** Magasin actif : surcharge de test, sinon Neon. */
export function getSyncStore(): SyncStore {
  return testStore ?? createPostgresSyncStore();
}
