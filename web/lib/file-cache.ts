import { readFile, stat } from 'node:fs/promises';

/**
 * In-memory cache of a parsed file, invalidated by (mtime, size).
 *
 * Built for the collector pattern: append-only files that rarely change relative
 * to the panel read frequency. The hot path becomes a stat()
 * per file; the parse (read + JSON per line) only runs when the file
 * really changed. A single process per container — no distributed invalidation.
 */

interface Entry {
  mtimeMs: number;
  size: number;
  value: unknown;
}

const cache = new Map<string, Entry>();

/**
 * Returns the parse of the file, reusing the cache while (mtime, size) do not
 * change. A missing file → null (and it does not poison the cache: if it appears later,
 * it is read normally).
 */
export async function cachedByStat<T>(
  path: string,
  parse: (raw: string) => T,
): Promise<T | null> {
  let s: Awaited<ReturnType<typeof stat>>;
  try {
    s = await stat(path);
  } catch {
    cache.delete(path);
    return null;
  }

  const hit = cache.get(path);
  if (hit && hit.mtimeMs === s.mtimeMs && hit.size === s.size) {
    return hit.value as T;
  }

  const value = parse(await readFile(path, 'utf8'));
  cache.set(path, { mtimeMs: s.mtimeMs, size: s.size, value });
  return value;
}
