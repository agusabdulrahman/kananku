import { NextResponse } from "next/server";
import { iaDaCaixa } from "@/lib/caixa-dados";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/caixa/ia: live deliveries of the send queue and questions awaiting the OK ("Com a IA" section of the queue). */
export async function GET() {
  return NextResponse.json(await iaDaCaixa());
}
