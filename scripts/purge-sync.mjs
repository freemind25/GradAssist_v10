#!/usr/bin/env node
/**
 * Purge de rétention de la synchronisation — GradeAssist (phase P4).
 *
 * Usage : `npm run db:purge` (après avoir renseigné DATABASE_URL).
 *
 * Applique les décisions de rétention validées :
 *
 *  - `sync_conflicts`  : versions perdantes archivées, conservées 90 jours ;
 *  - `sync_modules`    : tombstones (`deleted_at`) conservés 30 jours ;
 *  - `sync_changes`    : journal conservé 90 jours, et plafonné à
 *                        100 000 entrées par compte (les plus récentes).
 *
 * Principes :
 *  - **idempotent** : les seuils sont des dates absolues ; une seconde
 *    exécution le même jour ne supprime plus rien et n'échoue pas ;
 *  - **sans données pédagogiques en sortie** : le script n'imprime que des
 *    volumes et des seuils, jamais un document, un nom ou un champ ;
 *  - **sans effet sur la lecture d'un client** : la purge des tombstones et
 *    du journal peut seulement retarder la propagation d'une suppression
 *    déjà ancienne (voir docs/SYNC.md, section P4) ;
 *  - chaque catégorie est une instruction unique (`WITH deleted AS (DELETE …
 *    RETURNING 1) SELECT COUNT(*)`), donc atomique et comptable.
 *
 * Les seuils peuvent être ajustés par variables d'environnement, ce qui sert
 * aux essais sur une base de test :
 *
 *   SYNC_CONFLICT_RETENTION_DAYS=90
 *   SYNC_TOMBSTONE_RETENTION_DAYS=30
 *   SYNC_CHANGES_RETENTION_DAYS=90
 *   SYNC_CHANGES_MAX_PER_USER=100000
 */

import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { neon } from '@neondatabase/serverless';
import dotenv from 'dotenv';

/** Durée d'une journée en millisecondes. */
const DAY_MS = 24 * 60 * 60 * 1000;

/** Seuils par défaut (décisions validées, option A). */
export const RETENTION_DEFAULTS = Object.freeze({
  conflictDays: 90,
  tombstoneDays: 30,
  changeDays: 90,
  maxChangesPerUser: 100_000,
});

/**
 * Instructions de purge. Chacune renvoie une ligne `{ count }`.
 *
 * `$1` est toujours un horodatage ISO (ou, pour le plafond, le nombre de
 * lignes à conserver par compte).
 */
export const PURGE_SQL = Object.freeze({
  conflicts: `WITH deleted AS (
  DELETE FROM sync_conflicts
  WHERE created_at < $1::timestamptz
  RETURNING 1
)
SELECT COUNT(*)::int AS count FROM deleted`,

  tombstones: `WITH deleted AS (
  DELETE FROM sync_modules
  WHERE deleted_at IS NOT NULL AND deleted_at < $1::timestamptz
  RETURNING 1
)
SELECT COUNT(*)::int AS count FROM deleted`,

  changesByAge: `WITH deleted AS (
  DELETE FROM sync_changes
  WHERE changed_at < $1::timestamptz
  RETURNING 1
)
SELECT COUNT(*)::int AS count FROM deleted`,

  changesOverCap: `WITH ranked AS (
  SELECT seq, row_number() OVER (PARTITION BY user_id ORDER BY seq DESC) AS position
  FROM sync_changes
), deleted AS (
  DELETE FROM sync_changes c
  USING ranked r
  WHERE c.seq = r.seq AND r.position > $1
  RETURNING 1
)
SELECT COUNT(*)::int AS count FROM deleted`,
});

/**
 * Lit un entier strictement positif depuis l'environnement.
 * @param {Record<string, string | undefined>} env
 * @param {string} name
 * @param {number} fallback
 * @returns {number}
 */
export function readPositiveInt(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(
      `${name} doit être un entier strictement positif (reçu : « ${raw} »).`
    );
  }
  return value;
}

/**
 * Seuils de rétention dérivés d'un instant de référence.
 *
 * @param {Date} [now] instant de référence (par défaut : maintenant)
 * @param {Partial<{ conflictDays: number, tombstoneDays: number, changeDays: number, maxChangesPerUser: number }>} [options]
 * @returns {{ conflictsBefore: Date, tombstonesBefore: Date, changesBefore: Date, maxChangesPerUser: number }}
 */
export function retentionCutoffs(now = new Date(), options = {}) {
  const settings = { ...RETENTION_DEFAULTS, ...options };
  for (const [name, value] of Object.entries(settings)) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`Seuil de rétention invalide : ${name} = ${value}.`);
    }
  }
  const ago = (days) => new Date(now.getTime() - days * DAY_MS);
  return {
    conflictsBefore: ago(settings.conflictDays),
    tombstonesBefore: ago(settings.tombstoneDays),
    changesBefore: ago(settings.changeDays),
    maxChangesPerUser: settings.maxChangesPerUser,
  };
}

/**
 * Seuils lus depuis l'environnement (valeurs par défaut si absent).
 * @param {Record<string, string | undefined>} env
 */
export function retentionOptionsFromEnv(env = process.env) {
  return {
    conflictDays: readPositiveInt(
      env,
      'SYNC_CONFLICT_RETENTION_DAYS',
      RETENTION_DEFAULTS.conflictDays
    ),
    tombstoneDays: readPositiveInt(
      env,
      'SYNC_TOMBSTONE_RETENTION_DAYS',
      RETENTION_DEFAULTS.tombstoneDays
    ),
    changeDays: readPositiveInt(
      env,
      'SYNC_CHANGES_RETENTION_DAYS',
      RETENTION_DEFAULTS.changeDays
    ),
    maxChangesPerUser: readPositiveInt(
      env,
      'SYNC_CHANGES_MAX_PER_USER',
      RETENTION_DEFAULTS.maxChangesPerUser
    ),
  };
}

/**
 * Exécute les quatre purges, dans l'ordre : conflits, tombstones, journal par
 * ancienneté, puis journal au-delà du plafond par compte.
 *
 * @param {{
 *   run: (text: string, params: unknown[]) => Promise<Array<Record<string, unknown>>>,
 *   now?: Date,
 *   options?: Partial<{ conflictDays: number, tombstoneDays: number, changeDays: number, maxChangesPerUser: number }>,
 * }} input
 * @returns {Promise<{
 *   cutoffs: { conflictsBefore: Date, tombstonesBefore: Date, changesBefore: Date, maxChangesPerUser: number },
 *   deleted: { conflicts: number, tombstones: number, changesByAge: number, changesOverCap: number },
 * }>}
 */
export async function purgeSync({ run, now = new Date(), options = {} }) {
  const cutoffs = retentionCutoffs(now, options);
  const count = async (text, params) => {
    const rows = await run(text, params);
    const value = Number(rows?.[0]?.count ?? 0);
    return Number.isFinite(value) && value > 0 ? value : 0;
  };

  const conflicts = await count(PURGE_SQL.conflicts, [
    cutoffs.conflictsBefore.toISOString(),
  ]);
  const tombstones = await count(PURGE_SQL.tombstones, [
    cutoffs.tombstonesBefore.toISOString(),
  ]);
  const changesByAge = await count(PURGE_SQL.changesByAge, [
    cutoffs.changesBefore.toISOString(),
  ]);
  const changesOverCap = await count(PURGE_SQL.changesOverCap, [
    cutoffs.maxChangesPerUser,
  ]);

  return {
    cutoffs,
    deleted: { conflicts, tombstones, changesByAge, changesOverCap },
  };
}

/**
 * Rapport lisible : uniquement des dates et des volumes.
 * @param {Awaited<ReturnType<typeof purgeSync>>} report
 * @returns {string[]}
 */
export function formatReport(report) {
  const { cutoffs, deleted } = report;
  return [
    `  seuils           : conflits avant ${cutoffs.conflictsBefore.toISOString()}, ` +
      `tombstones avant ${cutoffs.tombstonesBefore.toISOString()}, ` +
      `journal avant ${cutoffs.changesBefore.toISOString()}`,
    `  conflits         : ${deleted.conflicts} supprimé(s)`,
    `  tombstones       : ${deleted.tombstones} supprimé(s)`,
    `  journal (âge)    : ${deleted.changesByAge} supprimé(s)`,
    `  journal (plafond): ${deleted.changesOverCap} supprimé(s) ` +
      `(max ${cutoffs.maxChangesPerUser}/compte)`,
  ];
}

async function main() {
  dotenv.config({ path: '.env.local' });
  dotenv.config();

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error(
      '✖ DATABASE_URL n’est pas défini.\n' +
        '  Ajoutez-le dans .env.local (Neon → Connection string), puis relancez :\n' +
        '  npm run db:purge'
    );
    process.exit(1);
  }

  let options;
  try {
    options = retentionOptionsFromEnv(process.env);
  } catch (error) {
    console.error('✖ Configuration invalide :', error.message);
    process.exit(1);
  }

  const sql = neon(databaseUrl);
  const startedAt = Date.now();
  console.log('→ Purge de rétention de la synchronisation');

  try {
    const report = await purgeSync({
      run: (text, params) => sql.query(text, params),
      options,
    });
    for (const line of formatReport(report)) console.log(line);
    console.log(`✔ Terminé en ${Date.now() - startedAt} ms (aucune donnée pédagogique n’est affichée).`);
  } catch (error) {
    console.error(
      '✖ Purge échouée :',
      error instanceof Error ? error.message : 'erreur inconnue'
    );
    process.exit(1);
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  main();
}
