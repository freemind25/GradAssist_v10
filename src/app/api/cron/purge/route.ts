import { NextRequest, NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";

import {
  formatReport,
  purgeSync,
  retentionOptionsFromEnv,
} from "../../../../../scripts/purge-sync.mjs";

/**
 * Purge de rétention planifiée — GradeAssist.
 *
 * `vercel.json` déclenche cette route une fois par jour (03:00 UTC). Elle
 * applique les mêmes seuils que `npm run db:purge` : mêmes instructions SQL,
 * même idempotence, mêmes variables d'environnement.
 *
 * Sécurité : la route n'écrit rien sans `CRON_SECRET`. Vercel envoie
 * automatiquement `Authorization: Bearer $CRON_SECRET` quand la variable
 * existe ; sans elle, la route refuse de s'exécuter (503) plutôt que de
 * laisser une purge ouverte à tous.
 *
 * Confidentialité : la réponse ne contient que des volumes et des seuils,
 * jamais un document, un nom ou un champ.
 */

export const dynamic = "force-dynamic";

/** Compare l'en-tête d'autorisation au secret attendu. */
export function isCronAuthorized(
  authorization: string | null,
  secret: string | undefined
): boolean {
  if (!secret) return false;
  return authorization === `Bearer ${secret}`;
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "CRON_SECRET n’est pas configuré. La purge planifiée est désactivée.",
      },
      { status: 503 }
    );
  }

  if (!isCronAuthorized(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ ok: false, error: "Non autorisé." }, { status: 401 });
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    return NextResponse.json(
      {
        ok: false,
        error: "DATABASE_URL n’est pas configuré. La purge planifiée est désactivée.",
      },
      { status: 503 }
    );
  }

  const startedAt = Date.now();
  try {
    const sql = neon(databaseUrl);
    const report = await purgeSync({
      run: (text, params) => sql.query(text, params),
      options: retentionOptionsFromEnv(process.env),
    });

    console.log("[cron/purge] terminé", formatReport(report).join(" | "));

    return NextResponse.json({
      ok: true,
      durationMs: Date.now() - startedAt,
      deleted: report.deleted,
      cutoffs: {
        conflictsBefore: report.cutoffs.conflictsBefore.toISOString(),
        tombstonesBefore: report.cutoffs.tombstonesBefore.toISOString(),
        changesBefore: report.cutoffs.changesBefore.toISOString(),
        maxChangesPerUser: report.cutoffs.maxChangesPerUser,
      },
    });
  } catch (error) {
    console.error(
      "[cron/purge] échec:",
      error instanceof Error ? error.message : "erreur inconnue"
    );
    return NextResponse.json(
      { ok: false, error: "Purge momentanément indisponible." },
      { status: 500 }
    );
  }
}
