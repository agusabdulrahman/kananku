// Ensures the media is local, downloading from the cloud on demand (caches afterwards).
import { access, mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { cloudEnabled, cloudFetch } from './cloud';
import { safeDataPath } from './paths';

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Is the media already on the local disk? Checks WITHOUT downloading anything from the cloud — unlike
 * `ensureLocalMedia`, which would download (and may hang until the cloudFetch timeout).
 * Used to decide what to process in a batch without hanging on the items that are only in the
 * cloud.
 */
export async function isMediaLocal(relPath: string): Promise<boolean> {
  return exists(safeDataPath(relPath));
}

/**
 * Absolute path of the media (relative to DATA_DIR). If it does not exist locally and the cloud
 * is configured, downloads from /api/media and caches. Without a cloud and without a file → error.
 */
export async function ensureLocalMedia(relPath: string): Promise<string> {
  const abs = safeDataPath(relPath);
  if (await exists(abs)) return abs;
  if (!cloudEnabled()) {
    throw new Error(`Media is not on the Mac and WAC_CLOUD_URL is not configured: ${relPath}`);
  }
  const url = `/api/media/${relPath.split('/').map(encodeURIComponent).join('/')}`;
  const res = await cloudFetch(url);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, Buffer.from(await res.arrayBuffer()));
  return abs;
}
