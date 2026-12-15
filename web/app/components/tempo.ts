import { relativeLabel } from "@/lib/sla";

/** "há 12min", "há 3 dias" from an ISO instant; invalid becomes a dash. Client only (uses the clock). */
export function haQuanto(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "—" : relativeLabel(Math.max(0, Date.now() - t));
}
