import { NextResponse } from "next/server";
import { readGroupMessages } from "@/lib/data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SAFE = /^[A-Za-z0-9._-]+$/;
// Default chat window: enough for context without serializing the whole
// history (a large group = tens of MB per request; the poll runs every 3s).
const DEFAULT_LIMIT = 150;
const MAX_LIMIT = 500;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const slug = url.searchParams.get("slug");
  if (!slug || !SAFE.test(slug)) {
    return NextResponse.json({ error: "slug inválido" }, { status: 400 });
  }
  const before = url.searchParams.get("before") ?? undefined;
  if (before && !/^[\w=+/-]{1,128}$/.test(before)) {
    return NextResponse.json({ error: "before inválido" }, { status: 400 });
  }
  // all=1 returns the whole history (consumer: the MCP in remote mode, which
  // needs the same view it would have reading the disk). The panel keeps paginating.
  if (url.searchParams.get("all") === "1") {
    return NextResponse.json(await readGroupMessages(slug, { before }));
  }
  const rawLimit = Number(url.searchParams.get("limit"));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(rawLimit, MAX_LIMIT)
    : DEFAULT_LIMIT;
  return NextResponse.json(await readGroupMessages(slug, { limit, before }));
}
