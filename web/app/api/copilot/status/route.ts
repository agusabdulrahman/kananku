import { NextResponse } from "next/server";
import { resolveProvider } from "@/lib/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * State of the copilot AI provider (for the UI: the right label + whether it is ready).
 * It does not expose the key — only the provider label and the resolved models.
 */
export async function GET() {
  const p = resolveProvider();
  if (!p) return NextResponse.json({ ready: false });
  return NextResponse.json({
    ready: true,
    label: p.label,
    model: p.modelFor(),
    draftModel: p.modelFor("rascunhar"),
  });
}
