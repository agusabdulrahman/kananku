import { NextResponse } from "next/server";
import { readPresence } from "@/lib/presence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SAFE = /^[A-Za-z0-9._-]+$/;

/**
 * CURRENT presence of a conversation: { status, lastSeen }.
 *   status: "typing" | "recording" | "online" | "offline" | null
 *   lastSeen: ms epoch | null  (only when offline, when the contact exposes it)
 * `presence: null` = no presence signal (sidecar missing/expired). Always 200.
 */
export async function GET(req: Request) {
  const slug = new URL(req.url).searchParams.get("slug");
  if (!slug || !SAFE.test(slug)) {
    return NextResponse.json({ error: "slug inválido" }, { status: 400 });
  }
  const presence = await readPresence(slug);
  return NextResponse.json({ presence });
}
