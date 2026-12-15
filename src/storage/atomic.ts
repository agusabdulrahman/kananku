import { randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Atomic JSON write (tmp + rename) for the collector's sidecars.
 * Mirror of the panel helper (web/lib/json-store): both sides write
 * to the same directories, and atomicity avoids reading a half-written file.
 */
export async function writeJsonAtomicNode(path: string, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${process.pid}.${randomUUID()}.tmp`);
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
}
