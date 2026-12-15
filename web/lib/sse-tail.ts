/**
 * Pure core of the incremental JSONL tail for the SSE stream (/api/events).
 *
 * Works on Buffer (not string) because the read is by BYTE RANGE of the
 * file: a multibyte UTF-8 character may be cut in the middle between two
 * reads — decoding early would corrupt the text. It only decodes a COMPLETE line
 * (ended by \n); the rest stays in the carry for the next round.
 */

export interface LinhaJsonl {
  line: string;
  /** Absolute offset in the file right after this line `\n` — the resume cursor. */
  end: number;
}

/**
 * Splits `carry + chunk` into complete lines. `base` is the offset, in the file, of the
 * first byte of `carry`; `consumed` are the bytes that became a complete line
 * (the new base is `base + consumed`).
 */
export function tailJsonl(
  carry: Buffer,
  chunk: Buffer,
  base: number,
): { lines: LinhaJsonl[]; carry: Buffer; consumed: number } {
  const all = carry.length ? Buffer.concat([carry, chunk]) : chunk;
  const lines: LinhaJsonl[] = [];
  let start = 0;
  for (let i = all.indexOf(0x0a); i !== -1; i = all.indexOf(0x0a, start)) {
    const line = all.toString('utf8', start, i).trim();
    if (line) lines.push({ line, end: base + i + 1 });
    start = i + 1;
  }
  return { lines, carry: all.subarray(start), consumed: start };
}

export function splitJsonlBuffer(carry: Buffer, chunk: Buffer): { lines: string[]; carry: Buffer } {
  const r = tailJsonl(carry, chunk, 0);
  return { lines: r.lines.map((l) => l.line), carry: r.carry };
}

/**
 * Resume cursor: `slugA=offsetA;slugB=offsetB`. Travels in the `id:` of each
 * event and comes back in the `Last-Event-ID` header. An invalid piece is ignored.
 */
export function parseCursor(s: string | null | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const parte of (s ?? '').split(';')) {
    const i = parte.indexOf('=');
    if (i <= 0) continue;
    const slug = parte.slice(0, i).trim();
    const n = Number(parte.slice(i + 1));
    if (slug && Number.isInteger(n) && n >= 0) out.set(slug, n);
  }
  return out;
}

export function formatCursor(m: Map<string, number>): string {
  return [...m].map(([slug, n]) => `${slug}=${n}`).join(';');
}
