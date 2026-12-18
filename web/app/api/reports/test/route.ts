import { NextResponse } from "next/server";
import { readGroupsConfig } from "@/lib/config";
import { dsSend } from "@/lib/data-source";
import { dayInZone, generateGroupReport } from "@/lib/relatorio-diario";
import { DEFAULT_REPORT } from "@/lib/report-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

interface Body {
  id?: string;
  /** false/absent = preview only (nothing is sent). true = also send it to the saved recipients. */
  send?: boolean;
}

/**
 * Test of the daily report of one group, built from its SAVED settings and today's messages so far.
 * Preview returns the text; `send: true` also delivers it to the recipients (marked "[Test]"),
 * through the normal send path, so anti-flood applies. Does not touch `lastSentDay`.
 */
export async function POST(req: Request) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const group = (await readGroupsConfig()).find((g) => g.id === body.id);
  if (!group) return NextResponse.json({ error: "group not found" }, { status: 404 });
  if (!group.slug) return NextResponse.json({ error: "group has no slug yet; wait for the collector to sync" }, { status: 409 });

  const report = group.report ?? DEFAULT_REPORT;
  if (body.send === true && report.recipients.length === 0) {
    return NextResponse.json({ error: "Save at least one recipient first." }, { status: 400 });
  }

  const day = dayInZone(new Date().toISOString(), report.timezone);
  let generated;
  try {
    generated = await generateGroupReport({ slug: group.slug, groupName: group.name, day, timezone: report.timezone });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
  if (generated.status === "empty") return NextResponse.json({ status: "empty", day });

  if (body.send !== true) return NextResponse.json({ status: "preview", day, text: generated.text });

  const text = `[Test] ${generated.text}`;
  const results: Array<{ phone: string; ok: boolean; error?: string }> = [];
  for (const phone of report.recipients) {
    try {
      await dsSend(`${phone}@s.whatsapp.net`, text);
      results.push({ phone, ok: true });
    } catch (err) {
      results.push({ phone, ok: false, error: (err as Error).message });
    }
  }
  return NextResponse.json({ status: "sent", day, text, results });
}
