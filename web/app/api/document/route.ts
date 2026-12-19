import { NextResponse } from "next/server";
import { ehCaminhoDeMidia } from "@/lib/caminho-midia";
import { extractDocumentText } from "@/lib/documents";

export const runtime = "nodejs";

interface Body {
  mediaPath?: string;
}

export async function POST(req: Request) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!body.mediaPath) {
    return NextResponse.json({ error: "mediaPath is required" }, { status: 400 });
  }
  if (!ehCaminhoDeMidia(body.mediaPath)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  try {
    const doc = await extractDocumentText(body.mediaPath);
    return NextResponse.json(doc);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "falha ao ler documento" },
      { status: 500 },
    );
  }
}
