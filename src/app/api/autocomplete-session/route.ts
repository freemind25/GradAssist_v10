import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { getTokenFromCookies, verifyToken } from "@/lib/auth";

export const runtime = "nodejs";

const UPSTREAM_URL = "https://autocomplete.dev/v1/browser-sessions";
const DEV_ORIGIN = "http://localhost:3000";

/**
 * [AUTOCOMPLETE] Session courte pour le SDK d'autocomplétion.
 *
 * POST /api/autocomplete-session
 * - Derrière la session applicative (cookie JWT) : 401 sans session.
 * - Origine exacte configurée : 403 sinon.
 * - Clé API gardée côté serveur : 503 tant qu'elle n'est pas configurée.
 * - Transmet à Autocomplete uniquement le SHA-256 de l'identifiant stable de
 *   l'utilisateur, avec des en-têtes neufs (aucun en-tête du navigateur).
 */
function configuredOrigin(): string {
  const fromEnv = process.env.AUTOCOMPLETE_WEBSITE_ORIGIN?.trim();
  if (fromEnv) return fromEnv;
  if (process.env.NODE_ENV !== "production") return DEV_ORIGIN;
  return "";
}

function hashUserId(userId: string): string {
  return createHash("sha256").update(userId).digest("hex");
}

export async function POST(request: Request) {
  const session = verifyToken(
    getTokenFromCookies(request.headers.get("cookie"))
  );
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const origin = configuredOrigin();
  if (!origin || request.headers.get("origin") !== origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const apiKey = process.env.AUTOCOMPLETE_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  try {
    const upstream = await fetch(UPSTREAM_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        user_id: hashUserId(session.userId),
        origin,
      }),
      signal: AbortSignal.timeout(5000),
      redirect: "error",
      cache: "no-store",
    });

    if (!upstream.ok) {
      return NextResponse.json(
        { error: "upstream_error" },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }

    const data = (await upstream.json()) as {
      token?: unknown;
      expires_at?: unknown;
      expires_in?: unknown;
    };

    if (typeof data.token !== "string" || typeof data.expires_at !== "number") {
      return NextResponse.json(
        { error: "invalid_response" },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }

    const expiresIn =
      typeof data.expires_in === "number"
        ? data.expires_in
        : Math.max(0, data.expires_at - Date.now() / 1000);

    return NextResponse.json(
      {
        token: data.token,
        expires_at: data.expires_at,
        expires_in: expiresIn,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { error: "upstream_error" },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
