import { mkdir, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';

/**
 * Writes JSON atomically (tmp + rename), creating the directory if needed.
 * Shared by the panel stores (triage, agent checkpoint, etc.).
 * The temp name is unique per process and UUID to avoid collision in concurrent writes.
 */
export async function writeJsonAtomic(path: string, data: unknown, opts: { mode?: number } = {}): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${process.pid}.${randomUUID()}.tmp`);
  // `mode` applies already on the temp file: a secret file never exists readable by others.
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', ...(opts.mode ? { mode: opts.mode } : {}) });
  await rename(tmp, path);
}
