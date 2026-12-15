import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { UpstreamCommit, UpstreamSnapshot } from './upstream-core.js';

/**
 * Network adapter of the upstream watcher: commits on Baileys' master (GitHub)
 * and the `latest` dist-tag (npm). `fetch` is injectable to test without a network.
 */

const GITHUB_COMMITS =
  'https://api.github.com/repos/WhiskeySockets/Baileys/commits?sha=master&per_page=30';
const NPM_DIST_TAGS = 'https://registry.npmjs.org/-/package/baileys/dist-tags';
const UA = 'whatsapp-automation-radar';

interface GithubCommit {
  sha?: string;
  commit?: { message?: string; author?: { date?: string } };
}

export interface UpstreamFetchOpts {
  /** GitHub token (any scope works for a public repo). Without it the anonymous limit
   *  is per IP — in the cloud the IP is shared and returns 403 right away. */
  token?: string | null;
}

export async function buscarUpstream(
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
  opts: UpstreamFetchOpts = {},
): Promise<UpstreamSnapshot> {
  // GitHub is the main source: without it there is nothing to compare → the error propagates.
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'user-agent': UA,
  };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const gh = await fetchFn(GITHUB_COMMITS, { headers });
  if (!gh.ok) throw new Error(`GitHub respondeu ${gh.status}`);
  const lista = (await gh.json()) as GithubCommit[];
  const commits: UpstreamCommit[] = [];
  for (const c of Array.isArray(lista) ? lista : []) {
    if (!c.sha) continue;
    commits.push({
      sha: c.sha.slice(0, 7),
      data: (c.commit?.author?.date ?? '').slice(0, 10),
      titulo: (c.commit?.message ?? '').split('\n')[0] ?? '',
    });
  }

  // npm is a complement: a failure becomes "no version", it does not bring down the check.
  let versaoNpm: string | null = null;
  try {
    const npm = await fetchFn(NPM_DIST_TAGS, { headers: { 'user-agent': UA } });
    if (npm.ok) {
      const tags = (await npm.json()) as { latest?: string };
      versaoNpm = typeof tags.latest === 'string' ? tags.latest : null;
    }
  } catch {
    versaoNpm = null;
  }

  return { commits, versaoNpm };
}

/**
 * Version of baileys that THIS process loads (not the root package.json's,
 * which is a range). Climbs from the resolved entrypoint until it finds the
 * package's package.json — baileys does not expose its own package.json in the exports.
 */
export function versaoBaileysInstalada(): string {
  const req = createRequire(import.meta.url);
  let dir = dirname(req.resolve('baileys'));
  for (let i = 0; i < 6; i++) {
    const candidato = join(dir, 'package.json');
    if (existsSync(candidato)) {
      const pkg = JSON.parse(readFileSync(candidato, 'utf8')) as {
        name?: string;
        version?: string;
      };
      if (pkg.name === 'baileys' && typeof pkg.version === 'string') return pkg.version;
    }
    const acima = dirname(dir);
    if (acima === dir) break;
    dir = acima;
  }
  return 'desconhecida';
}
