// Pulls the .jsonl files from the cloud and merges them into the local data/ (Mac side).
// Silent no-op without WAC_CLOUD_URL. Exits 0 even on error (does not block `dev`).
// Incremental: skips files whose cloud mtime did not change since the last sync.
// Downloads in parallel (the bottleneck is per-request latency over Tailscale, not bandwidth).
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { cloudEnabled, cloudFetch, cloudUrl } from '../web/lib/cloud';
import { mergeDedupLines, mergeMessagesById } from './lib/jsonl-merge';

const DATA_DIR = resolve(process.env.WAC_DATA_DIR ?? join(process.cwd(), 'data'));
const STATE_FILE = join(DATA_DIR, '.sync-state.json');
const CONCURRENCY = Number(process.env.WAC_SYNC_CONCURRENCY ?? '8');

async function readOrEmpty(p: string): Promise<string> {
  try {
    return await readFile(p, 'utf8');
  } catch {
    return '';
  }
}

async function readState(): Promise<Record<string, number>> {
  try {
    return JSON.parse(await readFile(STATE_FILE, 'utf8')) as Record<string, number>;
  } catch {
    return {};
  }
}

async function writeAtomic(p: string, content: string): Promise<void> {
  await mkdir(dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  await writeFile(tmp, content);
  await rename(tmp, p);
}

/** Baixa um .jsonl da nuvem (descomprime se veio gzipado pela rota). */
async function fetchText(rel: string): Promise<string> {
  const enc = rel.split('/').map(encodeURIComponent).join('/');
  const res = await cloudFetch(`/api/sync/file/${enc}`);
  const buf = Buffer.from(await res.arrayBuffer());
  return res.headers.get('x-wac-gzip') === '1' ? gunzipSync(buf).toString('utf8') : buf.toString('utf8');
}

/** Runs `fn` over `items` with at most `n` in flight at the same time. */
async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const worker = async (): Promise<void> => {
    while (i < items.length) {
      await fn(items[i++]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

async function main(): Promise<void> {
  if (!cloudEnabled()) {
    console.log('[sync] WAC_CLOUD_URL not set — skipping.');
    return;
  }
  console.log(`[sync] puxando de ${cloudUrl()} …`);
  const manifest = (await (await cloudFetch('/api/sync/manifest')).json()) as {
    files: { path: string; mtime: number }[];
  };
  // Scope: 'local' (default) only syncs groups the Mac ALREADY follows — avoids
  // pulling the hundreds of DMs/groups that the history sync brought to the cloud. 'all' = everything.
  let files = manifest.files;
  if ((process.env.WAC_SYNC_SCOPE ?? 'local') === 'local') {
    const localGroups = new Set(await readdir(DATA_DIR).catch(() => []));
    files = files.filter((f) => localGroups.has(f.path.split('/')[0]));
  }
  const state = await readState();
  const toFetch = files.filter((f) => state[f.path] === undefined || f.mtime > state[f.path]);
  const skipped = files.length - toFetch.length;
  let changed = 0;
  let failed = 0;

  await pool(toFetch, CONCURRENCY, async ({ path: rel, mtime }) => {
    try {
      const remote = await fetchText(rel);
      const localPath = join(DATA_DIR, rel);
      const local = await readOrEmpty(localPath);
      const out = rel.endsWith('messages.jsonl')
        ? mergeMessagesById(local, remote)
        : mergeDedupLines(local, remote);
      if (out && out !== local) {
        await writeAtomic(localPath, out);
        changed++;
      }
      state[rel] = mtime; // only marks as synced on success
    } catch (err) {
      failed++;
      console.error(`[sync] falhou ${rel}:`, (err as Error)?.message ?? err);
    }
  });

  await writeAtomic(STATE_FILE, JSON.stringify(state));
  console.log(`[sync] done — ${changed} updated, ${skipped} unchanged, ${failed} failed.`);
}

main().catch((err) => {
  console.error('[sync] falhou (seguindo sem bloquear):', (err as Error)?.message ?? err);
  process.exitCode = 0;
});
