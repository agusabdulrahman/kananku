/**
 * Date formatting for the UI, with a fixed Brasília timezone.
 *
 * Two families, because the data has two formats and a different rule for each:
 *
 * - Pure DATE (`YYYY-MM-DD`, like `contrato.inicio`/`contrato.fim`): it has no time
 *   nor timezone. Passing it through `new Date()` interprets it as UTC midnight and, in a
 *   negative timezone, the display goes back a day (`2026-12-31` would become `30/12`). That is why the
 *   cut is done by string slice, with no `Date` in between.
 * - INSTANT (full ISO, like `geradoEm`): there it is `Date` + `Intl` with a
 *   fixed `timeZone`. The fixed timezone is also what makes the server HTML match the
 *   browser one (same pattern as `horaBRT` in `./context`).
 *
 * Pure and with no `node:*` — the client component imports it directly.
 */

const FUSO = 'America/Sao_Paulo';
const DATA_RE = /^\d{4}-\d{2}-\d{2}/;

/** `2026-12-31` → `31/12`. Empty/invalid → `—`. */
export function dataCurta(data: string | null | undefined): string {
  if (!data || !DATA_RE.test(data)) return '—';
  return `${data.slice(8, 10)}/${data.slice(5, 7)}`;
}

/** `2026-12-31` → `31/12/2026`. Empty/invalid → `—`. */
export function dataLonga(data: string | null | undefined): string {
  if (!data || !DATA_RE.test(data)) return '—';
  return `${data.slice(8, 10)}/${data.slice(5, 7)}/${data.slice(0, 4)}`;
}

/** ISO instant → `31/12` in Brasília. Empty/invalid → `—`. */
export function instanteCurto(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit' }).format(d);
}

/** ISO instant → `31/12/2026 21:05` in Brasília. Invalid → the raw ISO. */
export function instanteLongo(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}
