// Lossless merge of the collector's append-only .jsonl files (cloud ∪ local).

/** Non-empty lines, trimmed. */
function lines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

/**
 * messages.jsonl: union by `id`. On an id tie, the LOCAL version wins
 * (it has the Mac's resolved context). Sorts by `timestamp` (ISO, lexicographically
 * sortable). Idempotent. Returns jsonl with a trailing `\n`.
 */
export function mergeMessagesById(local: string, remote: string): string {
  const byId = new Map<string, { ts: string; line: string }>();
  const add = (line: string) => {
    let obj: { id?: string; timestamp?: string };
    try {
      obj = JSON.parse(line);
    } catch {
      return;
    }
    if (!obj.id) return;
    byId.set(obj.id, { ts: obj.timestamp ?? '', line });
  };
  for (const l of lines(remote)) add(l); // remoto primeiro…
  for (const l of lines(local)) add(l); // …local overwrites on a tie
  const sorted = [...byId.values()].sort((a, b) => a.ts.localeCompare(b.ts));
  return sorted.length ? sorted.map((v) => v.line).join('\n') + '\n' : '';
}

/** .jsonl sidecars (immutable facts): dedup by whole line, order preserved. */
export function mergeDedupLines(local: string, remote: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of [...lines(local), ...lines(remote)]) {
    if (seen.has(l)) continue;
    seen.add(l);
    out.push(l);
  }
  return out.length ? out.join('\n') + '\n' : '';
}
