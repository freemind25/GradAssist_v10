/**
 * Protocole de synchronisation — types et validation partagés serveur/client.
 *
 * Les schémas `zod` sont la seule porte d'entrée des corps de requête : aucune
 * écriture ne doit se faire sur un objet non validé. Le document accepté est
 * volontairement strict au premier niveau (`userId` injecté → 400) ; les
 * champs internes de `evaluationData` évoluent avec l'application et restent
 * donc libres.
 */

import { z } from 'zod';

/** Nombre maximum d'opérations dans un lot (`POST /api/sync/push`). */
export const SYNC_MAX_OPERATIONS = 10;
/** Taille maximum d'un document de module, en octets UTF-8. */
export const SYNC_MAX_MODULE_BYTES = 1_000_000;
/** Taille maximum d'un corps de requête (marge sous la limite Vercel). */
export const SYNC_MAX_BODY_BYTES = 4_000_000;
/** Taille maximum du logo synchronisé (DÉCISION 4 — option A). */
export const SYNC_MAX_LOGO_BYTES = 500_000;

export const MODULE_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

const isoTimestamp = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: 'Horodatage ISO invalide.',
  });

/**
 * Document `EvaluationModule` synchronisé.
 * `strict()` au premier niveau : refuse tout champ inconnu, dont `userId`.
 */
export const moduleDocumentSchema = z
  .object({
    id: z.string().min(1).max(200),
    name: z.string().min(1).max(300),
    type: z.enum(['atelier', 'standard', 'mooc']),
    evaluationData: z.record(z.unknown()),
  })
  .strict();

export type ModuleDocument = z.infer<typeof moduleDocumentSchema>;

export const syncOperationSchema = z
  .object({
    opId: z.string().uuid(),
    type: z.enum(['upsert', 'delete']),
    moduleId: z.string().regex(MODULE_ID_PATTERN, 'moduleId invalide.'),
    baseRevision: z.number().int().min(0).max(1_000_000),
    baseSnapshot: moduleDocumentSchema.nullish(),
    payload: moduleDocumentSchema,
    clientUpdatedAt: isoTimestamp,
  })
  .strict();

export type SyncOperation = z.infer<typeof syncOperationSchema>;

export const pushRequestSchema = z
  .object({
    deviceId: z.string().min(1).max(64),
    operations: z
      .array(syncOperationSchema)
      .min(1)
      .max(SYNC_MAX_OPERATIONS),
  })
  .strict();

export type PushRequest = z.infer<typeof pushRequestSchema>;

export type SyncOperationStatus =
  | 'applied'
  | 'merged'
  | 'conflict'
  | 'duplicate'
  | 'rejected';

export interface SyncConflictSummary {
  field: string;
  resolution: 'last-write-wins' | 'server-wins';
}

export interface SyncOperationResult {
  opId: string;
  status: SyncOperationStatus;
  revision: number;
  document?: ModuleDocument;
  deleted?: boolean;
  conflicts?: SyncConflictSummary[];
  error?: string;
}

export interface PushResponse {
  results: SyncOperationResult[];
  serverRevision: number;
}

export interface PulledModule {
  moduleId: string;
  revision: number;
  deleted: boolean;
  payload: ModuleDocument;
  clientUpdatedAt: string;
  serverUpdatedAt: string;
}

export interface PullResponse {
  cursor: number;
  hasMore: boolean;
  serverTime: string;
  modules: PulledModule[];
}

export interface SyncStatusResponse {
  serverRevision: number;
  moduleCount: number;
  lastChangeAt: string | null;
}
