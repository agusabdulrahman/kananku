import { NextResponse } from "next/server";
import { limparCache } from "@/lib/google/calendario";
import { revogar } from "@/lib/google/oauth";
import { apagarToken, lerToken } from "@/lib/google/token-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Revokes at Google (if it responds) and deletes the token from the volume. */
export async function POST() {
  const t = await lerToken();
  if (t) await revogar(t.refresh_token);
  await apagarToken();
  limparCache();
  return NextResponse.json({ ok: true });
}
