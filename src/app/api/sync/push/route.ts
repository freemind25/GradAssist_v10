import { NextRequest, NextResponse } from "next/server";

import { enforceApiGuard, getSession } from "@/lib/api-guard";
import { pushOperations } from "@/lib/sync/service";
import { getSyncStore } from "@/lib/sync/store";
import { pushRequestSchema, SYNC_MAX_BODY_BYTES } from "@/lib/sync/types";

/**
 * POST /api/sync/push
 *
 * Applique un lot d'opérations (10 maximum) pour l'utilisateur de la session.
 * Répond 200 dès que le lot est bien formé : le statut est donné par
 * opération (`applied`, `merged`, `conflict`, `duplicate`, `rejected`).
 */

export async function POST(req: NextRequest) {
  const blocked = enforceApiGuard(req, {
    route: "sync-push",
    limit: 120,
    windowMs: 10 * 60 * 1000,
    requireSession: true,
  });
  if (blocked) return blocked;

  const session = getSession(req);
  if (!session) {
    return NextResponse.json({ error: "Session requise." }, { status: 401 });
  }

  const contentLength = Number(req.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > SYNC_MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: "Lot trop volumineux (limite : 4 Mo par requête)." },
      { status: 413 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return NextResponse.json({ error: "Corps illisible." }, { status: 400 });
  }

  if (Buffer.byteLength(rawBody, "utf8") > SYNC_MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: "Lot trop volumineux (limite : 4 Mo par requête)." },
      { status: 413 }
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "JSON invalide." }, { status: 400 });
  }

  const parsed = pushRequestSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Requête de synchronisation invalide.",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 }
    );
  }

  try {
    const result = await pushOperations(
      getSyncStore(),
      session.userId,
      parsed.data
    );
    return NextResponse.json(result);
  } catch (error) {
    console.error(
      "[sync/push] échec:",
      error instanceof Error ? error.message : "erreur inconnue"
    );
    return NextResponse.json(
      { error: "Synchronisation momentanément indisponible." },
      { status: 500 }
    );
  }
}
