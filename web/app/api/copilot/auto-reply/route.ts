import { NextResponse } from "next/server";
import { replyAutomatically } from "@/lib/auto-resposta";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

/**
 * Called by the collector when a message that is meant for the AI arrives in a chat with
 * auto-send on. Writes the reply and sends it, or says why it did not (see `replyAutomatically`).
 */
export async function POST(req: Request) {
  let body: { slug?: unknown; messageId?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  if (typeof body.slug !== "string" || !body.slug) return NextResponse.json({ error: "invalid slug" }, { status: 400 });
  if (typeof body.messageId !== "string" || !body.messageId) return NextResponse.json({ error: "invalid messageId" }, { status: 400 });
  try {
    return NextResponse.json(await replyAutomatically({ slug: body.slug, messageId: body.messageId }));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
}
