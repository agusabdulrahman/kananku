import { NextResponse } from "next/server";
import { generateGroupReport } from "@/lib/relatorio-diario";
import { REPORT_TIMEZONES, type ReportTimezone } from "@/lib/report-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The model call can take a while.
export const maxDuration = 90;

interface Body {
  slug?: string;
  groupName?: string;
  /** YYYY-MM-DD, counted in `timezone`. */
  day?: string;
  timezone?: string;
}

/** Writes the daily report of one group. Used by the collector's scheduler and the "send test" button. */
export async function POST(req: Request) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const { slug, groupName, day } = body;
  if (!slug || !groupName || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return NextResponse.json({ error: "slug, groupName and day (YYYY-MM-DD) are required" }, { status: 400 });
  }
  const timezone = REPORT_TIMEZONES.find((z) => z === body.timezone) as ReportTimezone | undefined;
  try {
    return NextResponse.json(await generateGroupReport({ slug, groupName, day, ...(timezone ? { timezone } : {}) }));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
}
