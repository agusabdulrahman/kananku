import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic } from './json-store';
import { DATA_DIR } from './paths';
import { slugify } from './slug';

/** Mode of the per-chat triage agent: absent = 'off' (does not read). */
export type AgenteModo = 'off' | 'issue' | 'pr';
/** Who executes the issue when the operator approves: absent = 'claude'. */
export type AgenteExecutor = 'claude' | 'copilot';

/** Triage state of the panel (slug = group). Panel file; the collector does not touch it. */
const TRIAGE_FILE = join(DATA_DIR, '.triage.json');

export interface TriageState {
  resolved: Record<string, string>; // slug -> ISO timestamp "resolved up to here"
  muted: Record<string, boolean>; // slug -> muted (collects but does not alert)
  notes: Record<string, string>; // slug -> notas livres (mini-CRM)
  lastSeen: Record<string, string>; // slug -> ISO timestamp of the last visit
  copilot: Record<string, boolean>; // slug -> AI copilot on (opt-in per group)
  alertar: Record<string, boolean>; // slug -> notify on the Mac when a msg arrives (opt-in per chat)
  autonomo: Record<string, boolean>; // slug -> agent sends without confirming (default absent = confirm)
  typos: Record<string, true>; // slug -> deliberate typo on when sending (opt-in per chat; default absent = OFF)
  memorySources: Record<string, string[]>; // slug -> list of absolute linked memory dirs
  etiquetas: Record<string, string[]>; // slug -> chat tags (company/contract/personal)
  agente: Record<string, AgenteModo>; // slug -> triage agent mode (absent = off)
  executor: Record<string, AgenteExecutor>; // slug -> issue executor (absent = claude)
  latenciaMaxima: Record<string, number>; // slug -> cap (s) of the human delivery latency (absent = default)
  sinaisIgnorados: Record<string, string>; // key "${slug}|${tipo}" -> ISO timestamp of when it was ignored
}

function emptyState(): TriageState {
  return { resolved: {}, muted: {}, notes: {}, lastSeen: {}, copilot: {}, alertar: {}, autonomo: {}, typos: {}, memorySources: {}, etiquetas: {}, agente: {}, executor: {}, latenciaMaxima: {}, sinaisIgnorados: {} };
}

/** Normalizes a raw object into Record<string, T>, discarding entries of the wrong type. */
function pick<T>(raw: unknown, ok: (v: unknown) => v is T): Record<string, T> {
  const out: Record<string, T> = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (ok(v)) out[k] = v;
    }
  }
  return out;
}

const isString = (v: unknown): v is string => typeof v === 'string';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isTrue = (v: unknown): v is true => v === true;
const isPositivo = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const isAgenteModo = (v: unknown): v is AgenteModo => v === 'issue' || v === 'pr';
const isExecutor = (v: unknown): v is AgenteExecutor => v === 'copilot';
const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Normalizes Record<string, string[]> discarding invalid entries. */
function pickArrays(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (isStringArray(v)) out[k] = v;
    }
  }
  return out;
}

/** Reads the triage state (default empty if it does not exist or is corrupted). */
export async function readTriage(): Promise<TriageState> {
  try {
    const parsed = JSON.parse(await readFile(TRIAGE_FILE, 'utf8')) as Record<string, unknown>;
    return {
      resolved: pick(parsed.resolved, isString),
      muted: pick(parsed.muted, isBool),
      notes: pick(parsed.notes, isString),
      lastSeen: pick(parsed.lastSeen, isString),
      copilot: pick(parsed.copilot, isBool),
      alertar: pick(parsed.alertar, isBool),
      autonomo: pick(parsed.autonomo, isBool),
      typos: pick(parsed.typos, isTrue),
      memorySources: pickArrays(parsed.memorySources),
      etiquetas: pickArrays(parsed.etiquetas),
      agente: pick(parsed.agente, isAgenteModo),
      executor: pick(parsed.executor, isExecutor),
      latenciaMaxima: pick(parsed.latenciaMaxima, isPositivo),
      sinaisIgnorados: pick(parsed.sinaisIgnorados, isString),
    };
  } catch {
    return emptyState();
  }
}

/** Marks resolved up to the timestamp; pass '' to undo (removes the entry). */
export async function setResolved(slug: string, isoTimestamp: string): Promise<void> {
  const state = await readTriage();
  if (isoTimestamp) state.resolved[slug] = isoTimestamp;
  else delete state.resolved[slug];
  await writeJsonAtomic(TRIAGE_FILE, state);
}

/** Mutes/unmutes a group (collects but does not alert). */
export async function setMuted(slug: string, muted: boolean): Promise<void> {
  const state = await readTriage();
  if (muted) state.muted[slug] = true;
  else delete state.muted[slug];
  await writeJsonAtomic(TRIAGE_FILE, state);
}

/** Turns the AI copilot of a group on/off (opt-in per group; default = absent = off). */
export async function setCopilot(slug: string, enabled: boolean): Promise<void> {
  const state = await readTriage();
  if (enabled) state.copilot[slug] = true;
  else delete state.copilot[slug];
  await writeJsonAtomic(TRIAGE_FILE, state);
}

/** Turns the alert (Mac notification) of a chat on/off — group or DM (opt-in per conversation).
 * Normalizes the key with slugify: the notifier does fs.watch on data/<slug>/, so a raw group
 * name ("Acme Corp") as the key would produce ENOENT. slugify is idempotent over slugs
 * and already-valid dm-<id>, and converts name→slug (acme-corp), matching the real folder. */
export async function setAlert(slug: string, enabled: boolean): Promise<void> {
  const key = slugify(slug);
  const state = await readTriage();
  if (enabled) state.alertar[key] = true;
  else delete state.alertar[key];
  await writeJsonAtomic(TRIAGE_FILE, state);
}

/** Turns the AUTONOMOUS MODE of a chat on/off (the agent sends without confirming with the human).
 * Default absent = `confirmar` (safe: the AI shows the text and waits for OK). A convention respected
 * by the AI + persisted state — it is NOT a code lock (the handler does not refuse a send). Same
 * key normalization as setAlert (idempotent slugify). */
export async function setAutonomo(slug: string, enabled: boolean): Promise<void> {
  const key = slugify(slug);
  const state = await readTriage();
  if (enabled) state.autonomo[key] = true;
  else delete state.autonomo[key];
  await writeJsonAtomic(TRIAGE_FILE, state);
}

/** Turns the DELIBERATE TYPO of a chat on/off (the humanized delivery engine errs on purpose
 * sometimes). Default absent = OFF. Same key normalization as setAlert/setAutonomo (slugify
 * idempotente). */
export async function setTypos(slug: string, enabled: boolean): Promise<void> {
  const key = slugify(slug);
  const state = await readTriage();
  if (enabled) state.typos[key] = true;
  else delete state.typos[key];
  await writeJsonAtomic(TRIAGE_FILE, state);
}

/** Cap (seconds) of the human latency of the chat deliveries; null goes back to the default. */
export async function setLatenciaMaxima(slug: string, segundos: number | null): Promise<void> {
  const key = slugify(slug);
  const state = await readTriage();
  if (segundos && segundos > 0) state.latenciaMaxima[key] = Math.round(segundos);
  else delete state.latenciaMaxima[key];
  await writeJsonAtomic(TRIAGE_FILE, state);
}

/** Sets the free note of a group; an empty note removes the entry. */
export async function setNote(slug: string, note: string): Promise<void> {
  const state = await readTriage();
  const clean = note.trim();
  if (clean) state.notes[slug] = clean;
  else delete state.notes[slug];
  await writeJsonAtomic(TRIAGE_FILE, state);
}

/** Records the last visit to the group; pass '' to clear. */
export async function setLastSeen(slug: string, isoTimestamp: string): Promise<void> {
  const state = await readTriage();
  if (isoTimestamp) state.lastSeen[slug] = isoTimestamp;
  else delete state.lastSeen[slug];
  await writeJsonAtomic(TRIAGE_FILE, state);
}

/** Sets the memory sources linked to the group (list of absolute dirs). An empty list removes it. */
export async function setMemorySources(slug: string, dirs: string[]): Promise<void> {
  if (!dirs.every((d) => typeof d === 'string')) throw new Error('dirs inválidos');
  const state = await readTriage();
  const clean = dirs.filter(Boolean);
  if (clean.length > 0) state.memorySources[slug] = clean;
  else delete state.memorySources[slug];
  await writeJsonAtomic(TRIAGE_FILE, state);
}

/** Sets the tags of a chat (company/contract). An empty list removes it. */
export async function setEtiquetas(slug: string, etiquetas: string[]): Promise<void> {
  const state = await readTriage();
  const limpas = [...new Set(etiquetas.map((e) => e.trim()).filter(Boolean))];
  if (limpas.length > 0) state.etiquetas[slug] = limpas;
  else delete state.etiquetas[slug];
  await writeJsonAtomic(TRIAGE_FILE, state);
}

/** Sets the triage agent mode of the chat. 'off' (default) removes the key. */
export async function setAgente(slug: string, modo: AgenteModo): Promise<void> {
  const key = slugify(slug);
  const state = await readTriage();
  if (modo === 'off') delete state.agente[key];
  else state.agente[key] = modo;
  await writeJsonAtomic(TRIAGE_FILE, state);
}

/** Sets who executes the approved issues of the chat. 'claude' (default) removes the key. */
export async function setExecutor(slug: string, executor: AgenteExecutor): Promise<void> {
  const key = slugify(slug);
  const state = await readTriage();
  if (executor === 'claude') delete state.executor[key];
  else state.executor[key] = executor;
  await writeJsonAtomic(TRIAGE_FILE, state);
}

/** Ignores/un-ignores a signal of the day (key `${slug}|${tipo}`). */
export async function setSinalIgnorado(chave: string, ignorado: boolean): Promise<void> {
  const state = await readTriage();
  if (ignorado) state.sinaisIgnorados[chave] = new Date().toISOString();
  else delete state.sinaisIgnorados[chave];
  await writeJsonAtomic(TRIAGE_FILE, state);
}
