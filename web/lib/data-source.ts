import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { erroAntiFlood } from './anti-flood-feedback';
import { ehCaminhoAbsoluto } from './caminho-midia';
import { cloudFetch, cloudJson, cloudPost, cloudPostForm, cloudRequest, mcpRemote } from './cloud';
import type { Contacts } from './contacts';
import { buildContacts } from './contacts';
import type { GroupEntry } from './config';
import { readGroupsConfig } from './config';
import type { GroupSummary, MessageView } from './data';
import { listGroups, readGroupMessages } from './data';
import type { AgenteExecutor, AgenteModo, TriageState } from './triage';
import { readTriage, setAlert, setAutonomo, setMuted, setNote, setResolved, setTypos, setEtiquetas, setAgente, setExecutor, setLatenciaMaxima } from './triage';
import { readAgentSeen, setAgentSeenMany } from './agent-seen';
import type { Contrato } from './contratos';
import { readContratos, setContrato } from './contratos';
import type { EntradaFeature, Feature } from './features';
import { listarFeatures, registrarFeature } from './features';
import type { Dashboard } from './dashboard';
import type { CaixaEntrada, OpcoesCaixa } from './caixa-de-entrada';
import type { EntradaEvento, EstadoAgenda, Evento, PatchEvento } from './google/evento';
import { CONTROL_URL } from './paths';

/**
 * Facade for MCP data access. In LOCAL mode (default) it delegates to the
 * existing libs (passthrough — behavior untouched). In REMOTE mode (mcpRemote())
 * it fetches the SAME data over HTTP from the cloud panel; the domain logic
 * (compact, selectNew, resolveDestino...) keeps running in the MCP.
 */

export async function dsGroupMessages(slug: string): Promise<MessageView[]> {
  // all=1: the WHOLE history, as local mode reads it from disk. The route paginates by
  // default (panel window), and a silent window here made search, since,
  // the msgId of edit/react and the transcription batch see only the last 150.
  if (mcpRemote()) return cloudJson(`/api/messages?slug=${encodeURIComponent(slug)}&all=1`);
  return readGroupMessages(slug);
}

export async function dsListGroups(): Promise<GroupSummary[]> {
  if (mcpRemote()) return cloudJson('/api/groups/summary');
  return listGroups();
}

export async function dsTriage(): Promise<TriageState> {
  if (mcpRemote()) return cloudJson('/api/triage');
  return readTriage();
}

/** Raw shape of /api/contacts/raw (Map/Set become arrays on the wire). */
interface ContactsRaw {
  names: [string, string][];
  ownIds: string[];
  teamIds: string[];
  phones: [string, string][];
  lids: string[];
  hasSidecar: boolean;
}

export async function dsContacts(): Promise<Contacts> {
  if (!mcpRemote()) return buildContacts();
  const raw = await cloudJson<ContactsRaw>('/api/contacts/raw');
  return {
    names: new Map(raw.names),
    ownIds: new Set(raw.ownIds),
    teamIds: new Set(raw.teamIds),
    phones: new Map(raw.phones),
    lids: new Set(raw.lids),
    hasSidecar: raw.hasSidecar,
  };
}

export async function dsGroupsConfig(): Promise<GroupEntry[]> {
  if (!mcpRemote()) return readGroupsConfig();
  // In remote mode, the source is /api/groups (real config): the `id` is the @g.us JID — the
  // responder uses this id as the send DESTINATION, so a slug in its place breaks the
  // send (Baileys does not know slugs). matchGrupo matches a slug by slugifying the name.
  return cloudJson<GroupEntry[]>('/api/groups');
}

export async function dsAgentSeen(): Promise<Record<string, string>> {
  if (mcpRemote()) return cloudJson('/api/agent-seen');
  return readAgentSeen();
}

// ---------- ESCRITA ----------

export async function dsSetResolved(slug: string, value: string): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'resolved', slug, value }); return; }
  return setResolved(slug, value);
}
export async function dsSetMuted(slug: string, value: boolean): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'muted', slug, value }); return; }
  return setMuted(slug, value);
}
export async function dsSetNote(slug: string, value: string): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'note', slug, value }); return; }
  return setNote(slug, value);
}
export async function dsSetAlert(slug: string, value: boolean): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'alertar', slug, value }); return; }
  return setAlert(slug, value);
}
export async function dsSetAutonomo(slug: string, value: boolean): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'autonomo', slug, value }); return; }
  return setAutonomo(slug, value);
}
export async function dsSetTypos(slug: string, value: boolean): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'typos', slug, value }); return; }
  return setTypos(slug, value);
}
export async function dsSetLatenciaMaxima(slug: string, value: number | null): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'latenciaMaxima', slug, value }); return; }
  return setLatenciaMaxima(slug, value);
}
export async function dsSetAgente(slug: string, value: AgenteModo): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'agente', slug, value }); return; }
  return setAgente(slug, value);
}
export async function dsSetExecutor(slug: string, value: AgenteExecutor): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'executor', slug, value }); return; }
  return setExecutor(slug, value);
}
export async function dsSetEtiquetas(slug: string, etiquetas: string[]): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'etiquetas', slug, value: etiquetas }); return; }
  return setEtiquetas(slug, etiquetas);
}

export async function dsSetAgentSeen(updates: Record<string, string>): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/agent-seen', { updates }); return; }
  return setAgentSeenMany(updates);
}

export interface SendOpts {
  humano?: boolean;
  slug?: string;
  typos?: boolean;
  umBalao?: boolean;
  /** Explicit bubbles (one item = one bubble, in order) — the caller already decided the split. */
  baloes?: string[];
  urgencia?: 'agora' | 'normal' | 'calma';
  /** id of the received message to quote in the 1st bubble. */
  citar?: string;
  /** true = holds until delivery finishes (v1 format). Default: ticket right away. */
  aguardar?: boolean;
  /** Seconds the agent has already spent since it read the chat (discounted from latency). */
  decorrido_s?: number;
  latenciaMaxima_s?: number;
  /** How long a person would take to arrive at this reply (only a fraction becomes wait). */
  tempoHumano_s?: number;
  /** Stamp the sent messages as written by the panel's AI auto-send (label "AI"). */
  ator?: 'ia';
}

/**
 * Result of a humanized send. By default a `ticket` comes back (scheduled
 * delivery, goes out with human latency); with `aguardar` the final result comes back:
 * `cancelado` when the delivery was interrupted, `enviados` says how many
 * bubbles went out, `baloes` is the planned total.
 */
export interface SendResult {
  ticket?: string;
  previsao_s?: number;
  estado?: string;
  entregarEm?: string;
  regime?: string;
  /** Estimate of how long delivery takes after it starts typing (s). */
  duracao_s?: number;
  substituiu?: string;
  /** Of the replaced ticket: how many bubbles had already gone out, and which. */
  substituiu_enviados?: number;
  substituiu_baloes_enviados?: string[];
  /** Request bubbles dropped for repeating a recent message of the account. */
  descartados?: string[];
  /** JID on which the delivery was actually scheduled, and the request when WhatsApp corrected it (e.g. ninth digit). */
  jid?: string;
  jid_corrigido_de?: string;
  cancelado: boolean;
  enviados?: number;
  baloes?: number;
  motivo?: string;
}

export interface EntregaResumo {
  ticket: string;
  jid: string;
  slug: string;
  estado: string;
  motivo: string | null;
  enviados: number;
  total: number;
  previsao_s: number;
  entregarEm: string;
  lerEm: string;
  regime: string;
  mensagensNovas: number;
  origem: string;
  /** Estimate of typing duration (s) and when it started (null if still scheduled). */
  duracao_s?: number;
  iniciadoEm?: string | null;
}

export interface SendExtra {
  /** Cancellation coming from the caller (the `extra.signal` of the MCP tool). */
  signal?: AbortSignal;
}

/** Collector refusal with its HTTP status (4xx = invalid request, 5xx = failure). */
export class ErroColetor extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function dsSend(
  jid: string,
  text: string,
  opts: SendOpts = {},
  extra: SendExtra = {},
): Promise<SendResult> {
  const body = { jid, text, ...opts };
  let res: Response;
  if (mcpRemote()) {
    res = await cloudPost('/api/send', body, { signal: extra.signal });
  } else {
    res = await fetch(`${CONTROL_URL}/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: extra.signal,
    });
  }
  const data = (await res.json()) as Record<string, unknown> & { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) {
    const message = data.error ?? 'falha no envio';
    throw erroAntiFlood(res.status, data, message) ?? new ErroColetor(message, res.status);
  }
  const str = (k: string) => (typeof data[k] === 'string' ? { [k]: data[k] as string } : {});
  const num = (k: string) => (typeof data[k] === 'number' ? { [k]: data[k] as number } : {});
  const lista = (k: string) =>
    Array.isArray(data[k]) ? { [k]: (data[k] as unknown[]).filter((x): x is string => typeof x === 'string') } : {};
  return {
    cancelado: data.cancelado === true,
    ...str('ticket'),
    ...num('previsao_s'),
    ...num('duracao_s'),
    ...str('estado'),
    ...str('entregarEm'),
    ...str('regime'),
    ...str('substituiu'),
    ...num('substituiu_enviados'),
    ...lista('substituiu_baloes_enviados'),
    ...lista('descartados'),
    ...str('jid'),
    ...str('jid_corrigido_de'),
    ...num('enviados'),
    ...num('baloes'),
    ...str('motivo'),
  };
}

/** State of a humanized delivery by ticket or by chat (null = none recorded). */
export async function dsStatusEntrega(ref: { jid?: string; ticket?: string }): Promise<EntregaResumo | null> {
  const q = ref.ticket ? `ticket=${encodeURIComponent(ref.ticket)}` : `jid=${encodeURIComponent(ref.jid ?? '')}`;
  let res: Response;
  if (mcpRemote()) {
    try {
      res = await cloudFetch(`/api/entregas?${q}`);
    } catch (e) {
      // cloudFetch throws on any status ≠ 2xx; a 404 here is "unknown ticket".
      if (e instanceof Error && /HTTP 404/.test(e.message)) return null;
      throw e;
    }
  } else {
    res = await fetch(
      ref.ticket
        ? `${CONTROL_URL}/entregas/${encodeURIComponent(ref.ticket)}`
        : `${CONTROL_URL}/entregas?jid=${encodeURIComponent(ref.jid ?? '')}`,
    );
  }
  if (res.status === 404) return null;
  const data = (await res.json()) as { ok?: boolean; error?: string; entrega?: EntregaResumo | null };
  if (!res.ok || !data.ok) throw new Error(data.error ?? 'falha ao consultar entrega');
  return data.entrega ?? null;
}

/** Cancels the scheduled or in-progress humanized delivery (what already went out stays). */
export async function dsCancelarEnvio(
  ref: { jid?: string; ticket?: string },
): Promise<{ cancelado: boolean; ticket?: string; enviados?: number }> {
  const res = mcpRemote()
    ? await cloudPost('/api/cancelar-envio', ref)
    : await fetch(`${CONTROL_URL}/cancelar-envio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ref),
      });
  const data = (await res.json()) as { ok?: boolean; error?: string; cancelado?: boolean; ticket?: string; enviados?: number };
  if (!res.ok || !data.ok) throw new Error(data.error ?? 'falha ao cancelar');
  return {
    cancelado: data.cancelado === true,
    ...(data.ticket ? { ticket: data.ticket } : {}),
    ...(typeof data.enviados === 'number' ? { enviados: data.enviados } : {}),
  };
}

/** Releases automatic sending in a chat blocked by anti-flood ("todos" releases everything). */
export async function dsLiberarAntiFlood(
  alvo: string,
): Promise<{ liberados: string[]; bloqueados: Array<{ jid: string; slug?: string; desde: number }> }> {
  const res = mcpRemote()
    ? await cloudPost('/api/anti-flood', { alvo })
    : await fetch(`${CONTROL_URL}/anti-flood/liberar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alvo }),
      });
  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    liberados?: string[];
    bloqueados?: Array<{ jid: string; slug?: string; desde: number }>;
  };
  if (!res.ok || !data.ok) throw new Error(data.error ?? 'falha ao liberar o anti-flood');
  return { liberados: data.liberados ?? [], bloqueados: data.bloqueados ?? [] };
}

/** Edits an OWN message already sent. */
export async function dsEditMessage(jid: string, msgId: string, texto: string): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/edit-message', { jid, msgId, text: texto }); return; }
  const res = await fetch(`${CONTROL_URL}/edit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jid, msgId, text: texto }),
  });
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) throw new Error(data.error ?? 'falha na edição');
}

/** Reacts (emoji) to a message; an empty emoji removes it. */
export async function dsReact(
  jid: string,
  msgId: string,
  emoji: string,
  participant?: string,
  fromMe?: boolean,
): Promise<void> {
  const body = { jid, msgId, emoji, participant, fromMe };
  if (mcpRemote()) { await cloudPost('/api/react', body); return; }
  const res = await fetch(`${CONTROL_URL}/react`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) throw new Error(data.error ?? 'falha na reação');
}

interface SendMediaArgs {
  jid: string;
  kind: string;
  path: string;
  caption?: string;
  fileName?: string;
  mimetype?: string;
}
/**
 * Path that `responder_midia` sends to `dsSendMedia`. Absolute passes as it came.
 * Relative (mediaPath): `resolveLocal` always runs (it is what refuses a path outside
 * DATA_DIR). Local: returns the absolute, as before. Remote: absolute only if the file
 * exists here; otherwise it stays relative, for the cloud to resolve in its DATA_DIR (received
 * media, still only in the cloud).
 */
export function caminhoEnvioMidia(
  path: string,
  resolveLocal: (rel: string) => string,
  existe: (abs: string) => boolean,
): string {
  if (ehCaminhoAbsoluto(path)) return path;
  const local = resolveLocal(path);
  if (!mcpRemote()) return local;
  return existe(local) ? local : path;
}

export async function dsSendMedia(args: SendMediaArgs, extra: SendExtra = {}): Promise<void> {
  if (mcpRemote()) {
    // The cloud does not see the local disk. If the file exists here (a new file from the
    // operator, or already-downloaded media), it uploads the BYTES via multipart (without inflating into
    // base64/JSON — important for video); otherwise it forwards the path as a mediaPath
    // resident in the cloud (resend of synced media).
    if (existsSync(args.path)) {
      const bytes = await readFile(args.path);
      const form = new FormData();
      form.set('jid', args.jid);
      form.set('kind', args.kind);
      if (args.caption) form.set('caption', args.caption);
      if (args.fileName) form.set('fileName', args.fileName);
      if (args.mimetype) form.set('mimetype', args.mimetype);
      const blob = new Blob([bytes], args.mimetype ? { type: args.mimetype } : {});
      form.set('file', blob, args.fileName ?? 'file');
      await cloudPostForm('/api/send-media-json', form, { signal: extra.signal });
      return;
    }
    await cloudPost('/api/send-media-json', args, { signal: extra.signal });
    return;
  }
  const res = await fetch(`${CONTROL_URL}/send-media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal: extra.signal,
  });
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) {
    const message = data.error ?? 'falha no envio';
    throw erroAntiFlood(res.status, data, message) ?? new ErroColetor(message, res.status);
  }
}

interface PerfilArgs {
  name?: string;
  status?: string;
  picturePath?: string;
}
export async function dsEditarPerfil(args: PerfilArgs): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/profile', args); return; }
  const fwd = async (rota: string, body: unknown): Promise<void> => {
    const res = await fetch(`${CONTROL_URL}${rota}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) throw new Error(data.error ?? `falha em ${rota}`);
  };
  if (args.name) await fwd('/profile/name', { name: args.name });
  if (args.status) await fwd('/profile/status', { status: args.status });
  if (args.picturePath) await fwd('/profile/picture', { path: args.picturePath });
}

export async function dsContratos(): Promise<Record<string, Contrato>> {
  if (mcpRemote()) return cloudJson('/api/contratos');
  return readContratos();
}
export async function dsSetContrato(slug: string, patch: Partial<Contrato>): Promise<Contrato> {
  if (mcpRemote()) {
    const res = await cloudPost('/api/contratos', { slug, patch });
    return ((await res.json()) as { contrato: Contrato }).contrato;
  }
  return setContrato(slug, patch);
}

export async function dsFeatures(filtro: { slug?: string; desde?: string } = {}): Promise<Feature[]> {
  if (mcpRemote()) {
    const q = new URLSearchParams();
    if (filtro.slug) q.set('slug', filtro.slug);
    if (filtro.desde) q.set('desde', filtro.desde);
    return cloudJson(`/api/features?${q.toString()}`);
  }
  return listarFeatures(filtro);
}
// cloudPost uses the panel Basic Auth; /api/v1/features requires a Bearer. So the
// remote mode calls the PANEL route (/api/features, POST below), not v1.
export async function dsRegistrarFeature(entrada: EntradaFeature): Promise<{ feature: Feature; duplicada: boolean }> {
  if (mcpRemote()) {
    const res = await cloudPost('/api/features', entrada);
    return (await res.json()) as { feature: Feature; duplicada: boolean };
  }
  return registrarFeature(entrada);
}

export async function dsDashboard(): Promise<Dashboard> {
  if (mcpRemote()) return cloudJson('/api/dashboard');
  const { montarDashboardAtual } = await import('./dashboard-atual');
  return montarDashboardAtual();
}

export async function dsCaixaEntrada(opts: OpcoesCaixa = {}): Promise<CaixaEntrada> {
  if (mcpRemote()) {
    const q = new URLSearchParams();
    if (opts.todos) q.set('todos', '1');
    if (opts.desde) q.set('desde', opts.desde);
    if (opts.grupos?.length) q.set('grupos', opts.grupos.join(','));
    if (opts.dias) q.set('dias', String(opts.dias));
    return cloudJson(`/api/caixa/entrada?${q.toString()}`);
  }
  const { caixaDeEntrada } = await import('./caixa-de-entrada');
  return caixaDeEntrada(opts);
}

/** Voice skill measured from the history (remote: the cloud collector measures; local: measures here). */
export async function dsGerarVoz(opts: import('./voz/gerar').OpcoesVoz = {}): Promise<import('./voz/gerar').ResultadoVoz> {
  if (mcpRemote()) {
    const q = new URLSearchParams();
    if (opts.antes) q.set('antes', opts.antes);
    if (opts.trabalho?.length) q.set('trabalho', opts.trabalho.join(','));
    if (opts.pessoal?.length) q.set('pessoal', opts.pessoal.join(','));
    if (opts.minimo) q.set('minimo', String(opts.minimo));
    if (opts.nome) q.set('nome', opts.nome);
    return cloudJson(`/api/voz?${q.toString()}`);
  }
  const { gerarVoz } = await import('./voz/gerar');
  return gerarVoz(opts);
}

/** The agenda only exists in the cloud: the Google token lives on the panel volume. */
function exigirNuvem(): void {
  if (!mcpRemote()) throw new Error('a agenda mora na nuvem: ligue WAC_MCP_REMOTE=1 com WAC_CLOUD_* configurado');
}

export async function dsAgendaEstado(): Promise<EstadoAgenda> {
  exigirNuvem();
  return (await (await cloudRequest('GET', '/api/agenda/estado')).json()) as EstadoAgenda;
}

export async function dsAgendaEventos(de: string, ate: string, agendas?: string[]): Promise<Evento[]> {
  exigirNuvem();
  const q = new URLSearchParams({ de, ate });
  if (agendas?.length) q.set('agendas', agendas.join(','));
  return (await (await cloudRequest('GET', `/api/agenda/eventos?${q}`)).json()) as Evento[];
}

export async function dsAgendaCriar(e: EntradaEvento): Promise<Evento> {
  exigirNuvem();
  return ((await (await cloudRequest('POST', '/api/agenda/eventos', e)).json()) as { evento: Evento }).evento;
}

export async function dsAgendaEditar(agenda: string, id: string, patch: PatchEvento): Promise<Evento> {
  exigirNuvem();
  const res = await cloudRequest('PATCH', '/api/agenda/eventos', { ...patch, agenda, id });
  return ((await res.json()) as { evento: Evento }).evento;
}

export async function dsAgendaApagar(agenda: string, id: string): Promise<void> {
  exigirNuvem();
  await cloudRequest('DELETE', `/api/agenda/eventos?${new URLSearchParams({ agenda, id })}`);
}
