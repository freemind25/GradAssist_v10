import { NextRequest, NextResponse } from "next/server";

import { enforceApiGuard, getSession } from "@/lib/api-guard";
import { pullModules } from "@/lib/sync/service";
import { getSyncStore } from "@/lib/sync/store";

/**
 * GET /api/sync/pull?cursor=<seq>&limit=<n>
 *
 * Renvoie les modules modifiés depuis `cursor` (tombstones compris).
 * `cursor=0` renvoie l'état complet du compte.
 *
 * Route hors du matcher du middleware : la garde (origine + quota + session)
 * est appliquée ici. L'identité vient exclusivement du cookie JWT.
 */

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;

function parseCursor(raw: string | null): number {
  const value = Number(raw ?? 0);
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

export async function GET(req: NextRequest) {
  const blocked = enforceApiGuard(req, {
    route: "sync-pull",
    limit: 600,
    windowMs: 10 * 60 * 1000,
    requireSession: true,
  });
  if (blocked) return blocked;

  const session = getSession(req);
  if (!session) {
    return NextResponse.json({ error: "Session requise." }, { status: 401 });
  }

  const params = req.nextUrl.searchParams;
  const cursor = parseCursor(params.get("cursor"));
  const requestedLimit = Number(params.get("limit") ?? DEFAULT_LIMIT);
  const limit =
    Number.isFinite(requestedLimit) && requestedLimit > 0
      ? Math.min(Math.floor(requestedLimit), MAX_LIMIT)
      : DEFAULT_LIMIT;

  try {
    const result = await pullModules(getSyncStore(), session.userId, cursor, limit);
    return NextResponse.json(result);
  } catch (error) {
    console.error(
      "[sync/pull] échec:",
      error instanceof Error ? error.message : "erreur inconnue"
    );
    return NextResponse.json(
      { error: "Synchronisation momentanément indisponible." },
      { status: 500 }
    );
  }
}
