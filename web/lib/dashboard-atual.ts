import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { readGroupsConfig } from './config';
import { type Contacts, buildContacts, numberFromJid, roleOf } from './contacts';
import { CONTRATO_PADRAO, type Contrato, readContratos } from './contratos';
import { type Dashboard, montarDashboard } from './dashboard';
import { type MessageRecord, conversationName, readGroupRecords } from './data';
import { listarFeatures } from './features';
import type { EntradaMetrica } from './metricas';
import { DATA_DIR } from './paths';
import { slugify } from './slug';

const CACHE_MS = 60_000;
const CONTRATOS_FILE = () => join(DATA_DIR, '.contratos.json');
const FEATURES_FILE = () => join(DATA_DIR, 'features.jsonl');

let cache: { emMs: number; contratosMtime: number; featuresMtime: number; valor: Dashboard } | null = null;

/** mtime of the file in ms; absent or unreadable → 0 (the cache treats it as "does not exist yet"). */
async function mtime(path: string): Promise<number> {
  try {
    return (await stat(path)).mtimeMs;
  } catch {
    return 0;
  }
}

/** Messages with the sender role: the team talking in the group is not client demand. */
function comPapel(registros: MessageRecord[], contatos: Contacts): EntradaMetrica['mensagens'] {
  return registros.map((r) => ({
    timestamp: r.timestamp,
    fromMe: Boolean(r.fromMe),
    papel: roleOf(contatos, numberFromJid(r.sender ?? '')),
  }));
}

/** A chat with no contract or delivery has no business data to show on the dashboard. */
function temNegocio(contrato: Contrato | undefined, entregas: number): boolean {
  if (entregas > 0) return true;
  if (!contrato) return false;
  return (
    contrato.estado !== CONTRATO_PADRAO.estado ||
    contrato.inicio !== CONTRATO_PADRAO.inicio ||
    contrato.fim !== CONTRATO_PADRAO.fim ||
    contrato.valorMensal !== CONTRATO_PADRAO.valorMensal ||
    contrato.nota !== CONTRATO_PADRAO.nota
  );
}

/**
 * Builds the dashboard from the monitored groups; 60 s in-memory cache.
 * Exported apart from the route (`web/app/api/dashboard/route.ts`) and from the facade
 * (`dsDashboard` in `data-source.ts`) so both import it without depending on each other.
 *
 * The TTL exists because rebuilding re-reads the messages of every chat — expensive. But the
 * cache is keyed ALSO by the mtime of the two business files (contracts and
 * deliveries), so any write — panel, MCP or workflow — shows up right away;
 * only the message count may lag up to 60 s behind.
 */
export async function montarDashboardAtual(): Promise<Dashboard> {
  const agora = Date.now();
  const [contratosMtime, featuresMtime] = await Promise.all([mtime(CONTRATOS_FILE()), mtime(FEATURES_FILE())]);
  if (
    cache &&
    agora - cache.emMs < CACHE_MS &&
    cache.contratosMtime === contratosMtime &&
    cache.featuresMtime === featuresMtime
  ) {
    return cache.valor;
  }

  const [config, contatos] = await Promise.all([readGroupsConfig().catch(() => []), buildContacts()]);
  const entradas: EntradaMetrica[] = [];
  const vistos = new Set<string>();
  for (const g of config) {
    if (!g.watch) continue;
    const slug = g.slug ?? slugify(g.name);
    const registros = await readGroupRecords(slug);
    vistos.add(slug);
    entradas.push({ slug, nome: g.name, mensagens: comPapel(registros, contatos) });
  }

  const [contratos, features] = await Promise.all([readContratos(), listarFeatures()]);

  // A client served by DM does not appear in groups.config (which only lists groups),
  // but their contract and deliveries exist — so they enter the dashboard as soon
  // as there is one of the two. A DM with no business data stays out.
  const entregasPorSlug = new Map<string, number>();
  for (const f of features) entregasPorSlug.set(f.slug, (entregasPorSlug.get(f.slug) ?? 0) + 1);
  const candidatos = new Set<string>([...Object.keys(contratos), ...entregasPorSlug.keys()]);
  for (const slug of candidatos) {
    if (!slug.startsWith('dm-') || vistos.has(slug)) continue;
    if (!temNegocio(contratos[slug], entregasPorSlug.get(slug) ?? 0)) continue;
    // readGroupRecords returns [] when the directory does not exist; the catch covers only
    // a malformed slug that safeDataPath refuses — the row still counts for the contract.
    const registros = await readGroupRecords(slug).catch(() => []);
    entradas.push({
      slug,
      nome: conversationName(slug, slug, registros),
      mensagens: comPapel(registros, contatos),
    });
  }

  const valor = montarDashboard(entradas, contratos, features, agora);
  cache = { emMs: agora, contratosMtime, featuresMtime, valor };
  return valor;
}
