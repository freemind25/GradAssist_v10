#!/usr/bin/env node
/**
 * Lanceur de migrations SQL versionnées — GradeAssist.
 *
 * Usage : `npm run db:migrate` (après avoir renseigné DATABASE_URL).
 *
 * Principes :
 *  - chaque fichier `migrations/NNN_*.sql` est appliqué au plus une fois ;
 *  - le registre `schema_migrations` conserve version + empreinte SHA-256 ;
 *  - un fichier déjà appliqué qui change d'empreinte est une erreur (on ne
 *    réécrit jamais silencieusement un schéma en production) ;
 *  - chaque fichier doit être écrit en instructions séparées par `;`, sans
 *    corps `$$ … $$` : le lanceur découpe avant exécution (le pilote HTTP
 *    Neon n'accepte qu'une instruction par requête).
 */

import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

import { neon } from '@neondatabase/serverless';
import dotenv from 'dotenv';

// `.env.local` d'abord (convention Next.js), puis `.env` en complément.
dotenv.config({ path: '.env.local' });
dotenv.config();

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error(
    '✖ DATABASE_URL n’est pas défini.\n' +
      '  Ajoutez-le dans .env.local (Neon → Connection string), puis relancez :\n' +
      '  npm run db:migrate'
  );
  process.exit(1);
}

const sql = neon(databaseUrl);
const migrationsDir = path.resolve(process.cwd(), 'migrations');

/** Retire les commentaires `--` et découpe le fichier en instructions. */
function splitStatements(source) {
  return source
    .split('\n')
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);
}

async function main() {
  await sql.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       version    TEXT PRIMARY KEY,
       checksum   TEXT NOT NULL,
       applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
     )`
  );

  let files;
  try {
    files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  } catch {
    console.error(`✖ Dossier introuvable : ${migrationsDir}`);
    process.exit(1);
  }

  if (files.length === 0) {
    console.log('• Aucune migration à appliquer.');
    return;
  }

  const applied = await sql.query('SELECT version, checksum FROM schema_migrations');
  const appliedChecksums = new Map(applied.map((row) => [row.version, row.checksum]));

  let appliedCount = 0;

  for (const file of files) {
    const source = await readFile(path.join(migrationsDir, file), 'utf8');
    const checksum = createHash('sha256').update(source).digest('hex');
    const previous = appliedChecksums.get(file);

    if (previous) {
      if (previous !== checksum) {
        console.error(
          `✖ ${file} a été modifié après son application.\n` +
            '  Créez une nouvelle migration au lieu de réécrire celle-ci.'
        );
        process.exit(1);
      }
      console.log(`• ${file} — déjà appliqué`);
      continue;
    }

    const statements = splitStatements(source);
    console.log(`→ ${file} (${statements.length} instruction(s))`);
    for (const statement of statements) {
      await sql.query(statement);
    }
    await sql.query(
      'INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)',
      [file, checksum]
    );
    appliedCount += 1;
  }

  console.log(
    appliedCount > 0
      ? `✔ ${appliedCount} migration(s) appliquée(s).`
      : '✔ Schéma déjà à jour.'
  );
}

main().catch((error) => {
  console.error(
    '✖ Migration échouée :',
    error instanceof Error ? error.message : error
  );
  process.exit(1);
});
