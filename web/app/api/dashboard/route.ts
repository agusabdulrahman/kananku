import { NextResponse } from "next/server";
import { montarDashboardAtual } from "@/lib/dashboard-atual";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Dashboard of the monitored groups; the build (with a 60 s cache) lives in `lib/dashboard-atual`. */
export async function GET() {
  return NextResponse.json(await montarDashboardAtual());
}
