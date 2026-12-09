import { NextRequest, NextResponse } from "next/server";

import { enforceApiGuard, getSession } from "@/lib/api-guard";
import { syncStatus } from "@/lib/sync/service";
import { getSyncStore } from "@/lib/sync/store";

/**
 * GET /api/sync/status
 *
 * Indicateur léger : révision serveur, nombre de modules, dernier changement.
 * Aucun document pédagogique n'est renvoyé.
 */

export async function GET(req: NextRequest) {
  const blocked = enforceApiGuard(req, {
    route: "sync-status",
    limit: 600,
    windowMs: 10 * 60 * 1000,
    requireSession: true,
  });
  if (blocked) return blocked;

  const session = getSession(req);
  if (!session) {
    return NextResponse.json({ error: "Session requise." }, { status: 401 });
  }

  try {
    const result = await syncStatus(getSyncStore(), session.userId);
    return NextResponse.json(result);
  } catch (error) {
    console.error(
      "[sync/status] échec:",
      error instanceof Error ? error.message : "erreur inconnue"
    );
    return NextResponse.json(
      { error: "Synchronisation momentanément indisponible." },
      { status: 500 }
    );
  }
}
