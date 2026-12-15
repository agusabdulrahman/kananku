import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { DATA_DIR, safeDataPath } from "./paths";

/**
 * MODEL-AGNOSTIC memory layer of the copilot.
 *
 * Memory here is just **plain markdown in files** — nothing from Anthropic, no provider-specific
 * "memory tool". Consuming = reading the file and injecting the text
 * into the prompt context; this works with ANY model (Claude, GPT, Gemini,
 * local). This module does not import the Anthropic SDK on purpose: the coupling to
 * a provider lives only in buildPrompt (lib/copilot.ts). A future adapter for another
 * model reuses these functions directly.
 *
 * Two sources, merged into the copilot context:
 *  1. **Claude Code memory** (shared, maintained by me across sessions): the
 *     same `~/.claude/projects/<slug>/memory/*.md` files. When the operator asks
 *     me to "remember this", I write there — and the copilot starts reading the updated
 *     file. Read-only from the panel.
 *  2. **Per-group curated memory** (`data/<slug>/copilot/memory.md`): facts about
 *     the client of that group, editable in the panel. Specific, takes priority.
 */

/* ------------------------------------------------------------------ */
/* 1. Claude Code memory (shared, model-agnostic)                          */
/* ------------------------------------------------------------------ */

/**
 * Claude Code memory directory for THIS project. Claude Code stores
 * memory per project in `~/.claude/projects/<slugified-cwd>/memory/`, where the
 * slug is the project absolute path with `/` turning into `-` (the leading slash becomes
 * a leading `-`). We derive the slug from the repo root (`DATA_DIR/..`).
 * Explicit override via `COPILOT_CLAUDE_MEMORY_DIR` (e.g.: on a server without ~/.claude).
 */
export function claudeMemoryDir(): string {
  if (process.env.COPILOT_CLAUDE_MEMORY_DIR) {
    return resolve(process.env.COPILOT_CLAUDE_MEMORY_DIR);
  }
  const repoRoot = resolve(DATA_DIR, "..");
  const slug = repoRoot.split(sep).join("-");
  return join(homedir(), ".claude", "projects", slug, "memory");
}

/** Character budget of the injected shared memory (token cut). */
export const SHARED_MEMORY_BUDGET = Number(process.env.COPILOT_SHARED_MEMORY_BUDGET ?? 12_000);

export interface MemoryDoc {
  /** file slug (frontmatter `name` or file name without .md). */
  name: string;
  description: string;
  /** user | feedback | project | reference (frontmatter `metadata.type`). */
  type: string;
  body: string;
  /** mtime epoch ms — to prioritize the most recent memories when cutting to budget. */
  mtime: number;
}

/** Extracts a simple field (`name: x`) from the frontmatter block. */
function frontmatterField(fm: string, key: string): string {
  const m = fm.match(new RegExp(`^\\s*${key}:\\s*(.+)$`, "m"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
}

/** Parses a memory file (YAML frontmatter + markdown body). */
function parseMemoryDoc(file: string, raw: string, mtime: number): MemoryDoc {
  const fmMatch = raw.match(/^---\n([\s\S]*?)\n---\n?/);
  const fm = fmMatch ? fmMatch[1] : "";
  const body = fmMatch ? raw.slice(fmMatch[0].length) : raw;
  return {
    name: frontmatterField(fm, "name") || file.replace(/\.md$/, ""),
    description: frontmatterField(fm, "description"),
    type: frontmatterField(fm, "type"),
    body: body.trim(),
    mtime,
  };
}

export interface ClaudeMemory {
  /** Raw content of MEMORY.md (one-line-per-memory index), if it exists. */
  index: string;
  docs: MemoryDoc[];
}

/**
 * Reads the memory of a Claude Code projects directory. Plain markdown — any
 * process/model consumes it. A missing directory (e.g.: server without ~/.claude) → empty, no error.
 * If `dir` is omitted, uses this project directory (original behavior).
 */
export async function readClaudeMemory(dir?: string): Promise<ClaudeMemory> {
  const memDir = dir ?? claudeMemoryDir();
  let files: string[];
  try {
    files = await readdir(memDir);
  } catch {
    return { index: "", docs: [] };
  }
  let index = "";
  const docs: MemoryDoc[] = [];
  for (const file of files) {
    if (!file.endsWith(".md")) continue;
    const full = join(memDir, file);
    const raw = await readFile(full, "utf8").catch(() => "");
    if (!raw) continue;
    if (file === "MEMORY.md") {
      index = raw.trim();
      continue;
    }
    const { mtimeMs } = await stat(full).catch(() => ({ mtimeMs: 0 }));
    docs.push(parseMemoryDoc(file, raw, mtimeMs));
  }
  // Most recent first — it is what survives the budget cut.
  docs.sort((a, b) => b.mtime - a.mtime);
  return { index, docs };
}

/* ------------------------------------------------------------------ */
/* 1b. Listing and linked reading of Claude Code projects                 */
/* ------------------------------------------------------------------ */

export interface ProjectInfo {
  /** Slug of the directory inside ~/.claude/projects/ */
  slug: string;
  /** Absolute path to the project memory/ folder */
  dir: string;
  /** Friendly label derived from the slug (last readable segment of the path) */
  name: string;
  /** Number of .md files in the memory/ folder */
  count: number;
}

/**
 * Derives a readable name from the Claude Code project slug.
 * The slug is the absolute path with `/` → `-` (the leading slash becomes `-` at the start).
 * E.g.: `-Users-eu-projetos-meu-projeto` → `meu-projeto`
 */
function slugToName(slug: string): string {
  // Reconstructs the path: replaces `-` with `/` but respects internal hyphens
  // taking into account that the slug starts with `-` (leading slash).
  // Strategy: take the last non-empty segment after splitting by `/`.
  // For that, we rebuild the full path by inverting the slug.
  // Slug: -Users-eu-projetos-meu-projeto
  // Path: /Users/eu/projetos/meu-projeto
  // Problem: hyphens in a folder name vs path separators are ambiguous.
  // Pragmatic solution: take the last N tokens separated by `-` and join them with `-`
  // The last "segment" is the part after the last known path separator.
  // We use a heuristic: take everything after the last block of common path tokens.
  const cleaned = slug.startsWith("-") ? slug.slice(1) : slug;
  // Tries to rebuild the path and take the basename
  // Since the slug may have hyphens in folder names, we take the last 1-2 tokens
  // separated by hyphen as the name (usually works for project names)
  const parts = cleaned.split("-").filter(Boolean);
  // Returns the last non-empty token as the main name, with a prefix if short
  if (parts.length === 0) return slug;
  const last = parts[parts.length - 1];
  // If the second-to-last part looks like a "namespace" (SaaS, company, etc.), shows both
  const secondToLast = parts.length >= 2 ? parts[parts.length - 2] : "";
  const shortNames = ["ia", "v2", "v1", "app", "api", "web", "bot", "new"];
  if (last.length <= 3 || shortNames.includes(last.toLowerCase())) {
    return secondToLast ? `${secondToLast}-${last}` : last;
  }
  return last;
}

/**
 * Lists all Claude Code projects in ~/.claude/projects/ that have memory.
 * Returns only those with at least 1 .md file in memory/.
 * Sorts by file count desc.
 */
export async function listClaudeProjects(): Promise<ProjectInfo[]> {
  const projectsDir = join(homedir(), ".claude", "projects");
  let slugs: string[];
  try {
    slugs = await readdir(projectsDir);
  } catch {
    return [];
  }

  const results: ProjectInfo[] = [];
  for (const slug of slugs) {
    const memDir = join(projectsDir, slug, "memory");
    let files: string[];
    try {
      files = await readdir(memDir);
    } catch {
      continue;
    }
    const mdFiles = files.filter((f) => f.endsWith(".md"));
    if (mdFiles.length === 0) continue;
    results.push({
      slug,
      dir: memDir,
      name: slugToName(slug),
      count: mdFiles.length,
    });
  }

  results.sort((a, b) => b.count - a.count);
  return results;
}

/**
 * Reads memory from multiple linked directories, concatenating via formatClaudeMemory.
 * Validates that each dir is absolute and ignores nonexistent dirs.
 * Budget shared across all dirs.
 */
export async function readBoundMemory(dirs: string[]): Promise<string> {
  const validDirs = dirs.filter((d) => isAbsolute(d));
  if (validDirs.length === 0) return "";

  const allMems = await Promise.all(validDirs.map((d) => readClaudeMemory(d)));
  // Merges indexes and docs from all the directories
  const merged: ClaudeMemory = { index: "", docs: [] };
  const indexParts: string[] = [];
  for (const mem of allMems) {
    if (mem.index) indexParts.push(mem.index);
    merged.docs.push(...mem.docs);
  }
  merged.index = indexParts.join("\n");
  merged.docs.sort((a, b) => b.mtime - a.mtime);

  return formatClaudeMemory(merged);
}

/**
 * Builds the text block of the shared memory for the prompt, respecting the
 * character budget. Always includes the index (cheap, gives the map of what
 * exists); then injects the memory bodies (most recent first) up to the cap.
 * Plain text: works with any model.
 */
export function formatClaudeMemory(mem: ClaudeMemory, budget = SHARED_MEMORY_BUDGET): string {
  if (!mem.index && mem.docs.length === 0) return "";
  const parts: string[] = [];
  if (mem.index) parts.push(`ÍNDICE:\n${mem.index}`);
  let used = parts.join("\n").length;
  let truncated = 0;
  for (const doc of mem.docs) {
    const header = doc.description ? `## ${doc.name} — ${doc.description}` : `## ${doc.name}`;
    const block = `${header}\n${doc.body}`;
    if (used + block.length > budget) {
      truncated++;
      continue;
    }
    parts.push(block);
    used += block.length;
  }
  if (truncated > 0) {
    parts.push(`(+${truncated} memória(s) omitida(s) por limite de contexto — veja o índice acima.)`);
  }
  return parts.join("\n\n");
}

/* ------------------------------------------------------------------ */
/* 2. Per-group curated memory (editable in the panel)                    */
/* ------------------------------------------------------------------ */

/**
 * Reads the group curated memory (`data/<slug>/copilot/memory.md`). Free text
 * (does not require frontmatter). Missing → empty string.
 */
export async function readGroupMemory(slug: string): Promise<string> {
  try {
    return await readFile(safeDataPath(slug, "copilot", "memory.md"), "utf8");
  } catch {
    return "";
  }
}

/** Writes the group memory with an atomic write (tmp + rename), creating the dir first. */
export async function writeGroupMemory(slug: string, content: string): Promise<void> {
  const path = safeDataPath(slug, "copilot", "memory.md");
  await mkdir(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${process.pid}-${Date.now()}.tmp`);
  await writeFile(tmp, content, "utf8");
  await rename(tmp, path);
}
