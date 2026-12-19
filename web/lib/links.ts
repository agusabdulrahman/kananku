import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { DATA_DIR } from './paths';

/**
 * Links a client repository to a WhatsApp group/DM (bidirectional).
 *
 * Two sides:
 *  - `data/links.json` (here) — central WhatsApp→repo index that the panel uses.
 *  - `<repoPath>/.claude/whatsapp.json` + a line in `<repoPath>/CLAUDE.md` —
 *    the repo→WhatsApp side, which Claude reads on its own when opening the client repo.
 *
 * The central file lives in DATA_DIR (gitignored), keyed by the chat slug.
 */
const LINKS_FILE = join(DATA_DIR, 'links.json');

export type LinkTipo = 'grupo' | 'dm' | 'projeto';

export interface LinkEntry {
  repoPath: string;
  cliente: string;
  tipo: LinkTipo;
  notas: string;
  /** GitHub repository, `owner/repo` — where the triage agent opens issues. */
  github?: string;
  /** Name of the Claude Code memory directory for this repo (see brainDirDe). */
  brainDir?: string;
}

export type LinksMap = Record<string, LinkEntry>;

const GITHUB_RE = /^[\w.-]+\/[\w.-]+$/;

/** `owner/repo`, with no URL or extra path. */
export function githubValido(s: string): boolean {
  return GITHUB_RE.test(s);
}

/**
 * Claude Code stores a project memory in `~/.claude/projects/<dir>/memory`,
 * where `<dir>` is the absolute path with every character outside [A-Za-z0-9] replaced
 * by a hyphen. We reproduce the encoding to locate the memory in the brain.
 */
export function brainDirDe(repoPath: string): string {
  return repoPath.replace(/[^A-Za-z0-9]/g, '-');
}

/**
 * Combines the partial body of a POST to `/api/links` with the existing entry,
 * without erasing any field by omission: a `github` absent from the body keeps the
 * current github (erasing it turns off the chat triage agent), and `brainDir`
 * is only recomputed when `repoPath` changes or no brainDir exists yet.
 */
export function mesclarLink(existente: LinkEntry | undefined, novo: LinkEntry, githubInformado: boolean): LinkEntry {
  const mesclado: LinkEntry = { ...novo };
  if (!githubInformado && existente?.github) mesclado.github = existente.github;
  const repoPathMudou = existente?.repoPath !== novo.repoPath;
  mesclado.brainDir = repoPathMudou || !existente?.brainDir ? brainDirDe(novo.repoPath) : existente.brainDir;
  return mesclado;
}

function isLinkEntry(v: unknown): v is LinkEntry {
  return (
    !!v &&
    typeof v === 'object' &&
    typeof (v as LinkEntry).repoPath === 'string' &&
    typeof (v as LinkEntry).cliente === 'string'
  );
}

/** Reads the central index (default {} if it does not exist or is corrupted). */
export async function readLinks(): Promise<LinksMap> {
  try {
    const parsed = JSON.parse(await readFile(LINKS_FILE, 'utf8')) as Record<string, unknown>;
    const out: LinksMap = {};
    for (const [slug, entry] of Object.entries(parsed)) {
      if (isLinkEntry(entry)) {
        const entry2: LinkEntry = {
          repoPath: entry.repoPath,
          cliente: entry.cliente,
          tipo: (['grupo', 'dm', 'projeto'].includes(entry.tipo) ? entry.tipo : 'projeto') as LinkTipo,
          notas: typeof entry.notas === 'string' ? entry.notas : '',
        };
        if (typeof entry.github === 'string' && githubValido(entry.github)) entry2.github = entry.github;
        if (typeof entry.brainDir === 'string' && /^[A-Za-z0-9-]+$/.test(entry.brainDir)) {
          entry2.brainDir = entry.brainDir;
        }
        out[slug] = entry2;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Creates/updates the slug entry in the central index (atomic write). */
export async function writeLink(slug: string, entry: LinkEntry): Promise<void> {
  const links = await readLinks();
  links[slug] = entry;
  await writeJsonAtomic(LINKS_FILE, links);
}

/** Removes the slug from the central index. Does not touch the client repo files. */
export async function removeLink(slug: string): Promise<void> {
  const links = await readLinks();
  if (!(slug in links)) return;
  delete links[slug];
  await writeJsonAtomic(LINKS_FILE, links);
}

const MARK_START = '<!-- wa-link:start -->';
const MARK_END = '<!-- wa-link:end -->';

/** Block that goes in the client CLAUDE.md — what triggers automatic discovery. */
function claudeMdBlock(slug: string, entry: LinkEntry): string {
  const quem = entry.cliente ? ` (${entry.cliente})` : '';
  return [
    MARK_START,
    `This project's WhatsApp: \`${slug}\`${quem}. Query the history through the MCP \`whatsapp-collector\``,
    `using that slug (e.g. resumo_do_dia, ler_mensagens, buscar). "Any new message?": \`caixa_de_entrada\``,
    `with \`grupos: ["${slug}"]\` (cheap; \`ler_mensagens\` only to read the conversation). To follow it actively (get`,
    `woken up when a msg arrives), arm a Monitor on \`data/${slug}/messages.jsonl\`. Details in \`.claude/whatsapp.json\`.`,
    MARK_END,
  ].join('\n');
}

/** Replaces the existing wa-link block, or appends a new one at the end. Idempotent. */
function upsertBlock(existing: string, block: string): string {
  const start = existing.indexOf(MARK_START);
  const end = existing.indexOf(MARK_END);
  if (start !== -1 && end !== -1 && end > start) {
    const before = existing.slice(0, start);
    const after = existing.slice(end + MARK_END.length);
    return `${before}${block}${after}`;
  }
  const base = existing.trimEnd();
  return base ? `${base}\n\n${block}\n` : `${block}\n`;
}

/**
 * Writes the client repo side: `.claude/whatsapp.json` + a line in `CLAUDE.md`.
 * Validates that repoPath is absolute and an existing directory (the panel is localhost-only,
 * but we do not want to write to an arbitrary/invalid path).
 */
export async function writeClientFiles(slug: string, entry: LinkEntry): Promise<void> {
  if (!isAbsolute(entry.repoPath)) {
    throw new Error('repoPath precisa ser um caminho absoluto');
  }
  let st;
  try {
    st = await stat(entry.repoPath);
  } catch {
    throw new Error(`repoPath does not exist: ${entry.repoPath}`);
  }
  if (!st.isDirectory()) throw new Error(`repoPath is not a directory: ${entry.repoPath}`);

  // .claude/whatsapp.json
  const dotClaude = join(entry.repoPath, '.claude');
  await mkdir(dotClaude, { recursive: true });
  const clientFile = {
    grupo: slug,
    cliente: entry.cliente,
    tipo: entry.tipo,
    notas: entry.notas,
  };
  await writeJsonAtomic(join(dotClaude, 'whatsapp.json'), clientFile);

  // CLAUDE.md (creates or upserts the marked block)
  const claudeMd = join(entry.repoPath, 'CLAUDE.md');
  let current = '';
  try {
    current = await readFile(claudeMd, 'utf8');
  } catch {
    current = '';
  }
  const next = upsertBlock(current, claudeMdBlock(slug, entry));
  await writeFileAtomic(claudeMd, next);
}

// ---------- util ----------

async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  await writeFileAtomic(path, `${JSON.stringify(data, null, 2)}\n`);
}

async function writeFileAtomic(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${Date.now()}.tmp`);
  await writeFile(tmp, content, 'utf8');
  await rename(tmp, path);
}
