/*
 * Copyright 2026 Rodrigo Sumioshi
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Primeiro de todos: fixa WAC_DATA_DIR e carrega o .env antes de `../lib/paths` avaliar.
import "./env";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { promisify } from "node:util";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
// Panel imports go by RELATIVE path, never by the "@/" alias: this
// file runs under tsx (outside Next), which does not resolve the tsconfig paths —
// the alias passes tsc and next build and only breaks when the MCP starts.
import { ErroAntiFlood } from "../lib/anti-flood-feedback";
import { comConta, contaAtiva, contas } from "../lib/contas";
import { casaMensagemBusca, normalizarBusca } from "../lib/busca";
import { compact } from "../lib/context";
import { type MessageView } from "../lib/data";
import { ensureLocalMedia } from "../lib/cloud-media";
import { extractDocumentText } from "../lib/documents";
import { DATA_DIR, safeDataPath } from "../lib/paths";
import { ehCaminhoAbsoluto } from "../lib/caminho-midia";
import { marcarRajadas } from "../lib/rajada";
import { alvoDaReacao, pastaDoChat } from "../lib/reagir-alvo";
import { canonicalSlug, matchGrupo, slugDoChat } from "../lib/resolve-grupo";
import { slugify } from "../lib/slug";
import { skillDeVoz } from "../lib/skill-voz";
import { filtrarContatos } from "../lib/contatos-filtro";
import { fundirMensagens, slugsIrmaosDeDm } from "../lib/dm-irmaos";
import { mediaPathPorId, transcribe, transcribeBatch } from "../lib/transcribe";
import { assistirVideo } from "../lib/assistir-video";
import { anotarSaude, lerAvisosDeSaude } from "../lib/saude-ia";
import { ultimaMidiaPath } from "../lib/ultima-midia";
import { selectNew } from "../lib/novidades";
import { startOrcaRemoteRelayLoop } from "../lib/orca-relay";
import { baselineDoChat, carregarBaselinePadrao, contextoDeEscrita, type ContextoEscrita } from "../lib/estilo/contexto";
import { resumirEstilo } from "../lib/estilo/resumo";
import { revisar, type Revisao } from "../lib/estilo/revisar";
import { INSTRUCAO_PRIMEIRA_PESSOA, travaAutonoma, travaQueBloqueia, type Trava } from "../lib/estilo/identidade";
import { horaBrt, instrucaoDeSaudacao, saudacaoDoHorario, saudacaoNaEntrega } from "../lib/estilo/saudacao";
import { escolherCandidato } from "../lib/estilo/escolher";
import { avaliarPostura, historicoDaConversa, type LinhaHistorico } from "../lib/estilo/postura";
import { registrarRevisao } from "../lib/estilo/registro";
import {
  dsGroupMessages,
  dsListGroups,
  dsGroupsConfig,
  dsContacts,
  dsTriage,
  dsAgentSeen,
  dsSetAgentSeen,
  dsSetResolved,
  dsSetMuted,
  dsSetNote,
  dsSetAlert,
  dsSetAutonomo,
  dsCancelarEnvio,
  dsLiberarAntiFlood,
  dsStatusEntrega,
  dsSetLatenciaMaxima,
  dsSend,
  dsSendMedia,
  dsEditarPerfil,
  dsEditMessage,
  dsReact,
  dsSetTypos,
  dsSetEtiquetas,
  dsSetAgente,
  dsSetExecutor,
  dsSetContrato,
  dsRegistrarFeature,
  dsDashboard,
  dsCaixaEntrada,
  dsGerarVoz,
  dsAgendaApagar,
  dsAgendaCriar,
  dsAgendaEditar,
  dsAgendaEstado,
  dsAgendaEventos,
  caminhoEnvioMidia } from "../lib/data-source";
import type { EntregaResumo } from "../lib/data-source";
import { diaBrt, resumoParaIa, somarDias } from "../lib/agenda-semana";
import { mensagensDoDiaBrt, validarDataDia } from "../lib/resumo-dia";
import { numberFromJid, roleOf, sendableDmJid } from "../lib/contacts";
import { patchDaTool } from "../lib/contrato-mcp";
import { explicarSinal } from "../lib/dashboard";

// Environment (root .env, fixed WAC_DATA_DIR in this repo) is resolved in ./env, imported
// before any lib so that `paths` arrives already defined.

/**
 * contacts() scans ALL messages.jsonl files to build the index of ~18k
 * contacts — expensive. Each tool used to call it from scratch (friction #15: it weighed on DM sends and
 * on autonomous mode). The MCP server stays alive during the MCP session, so we cache
 * with a short TTL: several tools in the same session reuse it, but new contacts show up
 * within CONTACTS_TTL_MS. It invalidates itself — no eternal staleness.
 */
const CONTACTS_TTL_MS = 60_000;
let contactsCache: { at: number; value: Awaited<ReturnType<typeof dsContacts>> } | null = null;
async function contacts(): Promise<Awaited<ReturnType<typeof dsContacts>>> {
  const now = Date.now();
  if (contactsCache && now - contactsCache.at < CONTACTS_TTL_MS) return contactsCache.value;
  const value = await dsContacts();
  contactsCache = { at: now, value };
  return value;
}

/**
 * Messages of a conversation. For a DM, merges the sibling slugs (phone and LID of the
 * same person) — otherwise whoever reads only one loses half the conversation until the
 * collector's reconciler merges the directories.
 */
async function mensagensDaConversa(slug: string): Promise<{ msgs: MessageView[]; slugs: string[] }> {
  if (!/^dm-\d+$/.test(slug)) return { msgs: await dsGroupMessages(slug), slugs: [slug] };
  const existentes = new Set((await dsListGroups()).map((g) => g.slug));
  const slugs = slugsIrmaosDeDm(slug, await contacts(), existentes);
  if (slugs.length === 1) return { msgs: await dsGroupMessages(slugs[0] ?? slug), slugs };
  const listas = await Promise.all(slugs.map((sl) => dsGroupMessages(sl)));
  return { msgs: fundirMensagens(listas), slugs };
}

/**
 * Write context of a chat: latest messages from the account and from the client,
 * conversation state and the operator's baseline. A failure at any point degrades
 * to "no window" (the guard still runs on the blocks), never to skipping.
 */
async function contextoDoChat(
  grupo: string,
  verificarTrava = true,
): Promise<{
  slug: string;
  label: string;
  jid: string | null;
  ctx: ContextoEscrita;
  modo: "confirmar" | "autonomo";
  typos: boolean;
  latenciaMaxima_s: number | undefined;
  trava: Trava | null;
  historico: LinhaHistorico[];
}> {
  const destino = await resolveDestino(grupo);
  const slug = destino.slug ?? slugify(grupo);
  const padrao = await carregarBaselinePadrao(DATA_DIR);
  // One triage fetch serves mode, typos and latency.
  const t = await dsTriage().catch(() => ({
    autonomo: {} as Record<string, boolean>,
    typos: {} as Record<string, boolean>,
    latenciaMaxima: {} as Record<string, number>,
  }));
  const modo = t.autonomo?.[slug] === true ? "autonomo" : "confirmar";
  let ctx: ContextoEscrita;
  let trava: Trava | null = null;
  let historico: LinhaHistorico[] = [];
  let conversa: Awaited<ReturnType<typeof mensagensDaConversa>> | undefined;
  let c: Awaited<ReturnType<typeof contacts>> | undefined;
  try {
    conversa = await mensagensDaConversa(slug);
    c = await contacts();
    const { msgs } = conversa;
    ctx = contextoDeEscrita(msgs, c, new Date(), baselineDoChat(slug, msgs, padrao));
    historico = historicoDaConversa(msgs, c);
  } catch {
    ctx = contextoDeEscrita([], { names: new Map(), ownIds: new Set(), teamIds: new Set(), phones: new Map(), lids: new Set(), hasSidecar: false } as never, new Date(), padrao);
  }
  if (verificarTrava && modo === "autonomo" && conversa && c) {
    trava = await travaAutonoma(conversa.msgs, c, new Date());
  }
  const typos = t.typos?.[slug] === true;
  const latenciaMaxima_s = t.latenciaMaxima?.[slug];
  return { slug, label: destino.label, jid: destino.jid, ctx, modo, typos, latenciaMaxima_s, trava, historico };
}

/** Posture of the draft (understanding, agreement, fix); a failed call does not hold the send. */
async function posturaDoRascunho(historico: LinhaHistorico[], baloes: string[]) {
  const p = await avaliarPostura({ historico, baloes });
  if (p.erro) process.stderr.write(`[whatsapp-mcp] ${p.erro}\n`);
  await anotarPostura(p);
  return p;
}

/** Only counts what actually tried to evaluate: "not needed" is neither success nor failure. */
async function anotarPostura(p: { avaliado: boolean; erro?: string }) {
  if (p.erro) await anotarSaude("postura", p.erro);
  else if (p.avaliado) await anotarSaude("postura", null);
}

/**
 * In autonomous mode, the agent steps aside when the operator takes over by hand or
 * when the contact asks whether it is an AI. In `confirmar` the operator sees the text first.
 */
function recusaAutonoma(
  modo: "confirmar" | "autonomo",
  trava: Trava | null,
  acao: string,
  operadorPediu = false,
) {
  const t = travaQueBloqueia(modo, trava, operadorPediu);
  if (!t) return null;
  if (t.regra === "perguntou_ia") {
    const resposta = { ok: false, trava_autonoma: t, error: `autonomous mode locked (${t.regra}); nothing was ${acao}. ${t.motivo}.` };
    return { ...text(resposta), structuredContent: resposta, isError: true };
  }
  const saida = " If the operator asked for this send now, call again with `operador_pediu: true`.";
  return fail(`autonomous mode locked (${t.regra}); nothing was ${acao}. ${t.motivo}.${saida}`);
}

const OPERADOR_PEDIU = z
  .boolean()
  .optional()
  .describe(
    "true ONLY when the operator asked, in this conversation, for this send to this chat. Releases the autonomous lock " +
      "set when they replied from their phone (`operador_assumiu`); never the 'is it an AI?' one (`perguntou_ia`). " +
      "Never use it on your own to get around the lock.",
  );

/**
 * When the agent last read each chat (preparar_resposta/ler_mensagens).
 * The responder sends `decorrido_s` = time since that read: human latency
 * discounts what the agent already spent thinking, otherwise the wait adds up twice.
 */
const ultimaLeitura = new Map<string, number>();

function decorridoDesdeLeitura(slug: string): number | undefined {
  const t = ultimaLeitura.get(slug);
  return t ? Math.round((Date.now() - t) / 1000) : undefined;
}

function formatarPrevisao(s: number | undefined): string {
  if (s === undefined) return "?";
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1).replace(/\.0$/, "")} h`;
}

/**
 * Status sentence for the agent with how long delivery really takes: "0/3" in the
 * middle of typing is normal, not a hang — without this the agent concludes the
 * service went down and resends.
 */
export function descreverEntrega(e: EntregaResumo, agora: number = Date.now()): string {
  const base = `Ticket ${e.ticket}: ${e.estado}${e.motivo ? ` (${e.motivo})` : ""}, ${e.enviados}/${e.total} bubbles`;
  if (e.estado === "agendado") {
    const falta = Math.max(0, (new Date(e.entregarEm).getTime() - agora) / 1000);
    return `${base}. Starts typing in ~${formatarPrevisao(falta)}` + (e.duracao_s !== undefined ? ` and takes ~${formatarPrevisao(e.duracao_s)} more to go out in full.` : ".");
  }
  if (e.estado === "entregando") {
    const ha = e.iniciadoEm ? Math.max(0, (agora - new Date(e.iniciadoEm).getTime()) / 1000) : undefined;
    const resta = e.duracao_s !== undefined && ha !== undefined ? Math.max(0, e.duracao_s - ha) : undefined;
    return (
      `${base}. Typing${ha !== undefined ? ` for ${formatarPrevisao(ha)}` : ""}` +
      (resta !== undefined ? `, should finish in ~${formatarPrevisao(resta)}` : "") +
      ". This is the human pace of delivery, not a hang; wait before resending."
    );
  }
  return `${base}.`;
}

function pendingMedia(msgs: MessageView[]): string[] {
  return msgs
    .filter((m) => (m.type === "audio" || m.type === "video") && !m.transcript && m.mediaPath)
    .map((m) => m.mediaPath as string);
}

/**
 * Resolves the mediaPath of a media tool: uses `mediaPath` if given, otherwise takes
 * the group's latest media among `tipos` (when `ultima` or no path was
 * given). Returns {path} or {erro} so the tool fails with a clear message.
 */
/** Resolves the `grupo` the agent passed (slug, name, jid or new name of a renamed one) to the stable slug. */
async function slugDeChat(grupo: string): Promise<{ slug: string; nota_slug?: string }> {
  return slugDoChat(grupo, await dsGroupsConfig());
}

async function resolverMidia(
  grupo: string,
  mediaPath: string | undefined,
  tipos: readonly string[],
): Promise<{ path: string } | { erro: string }> {
  if (mediaPath) return { path: mediaPath };
  const ultima = ultimaMidiaPath((await mensagensDaConversa(grupo)).msgs, tipos);
  return ultima
    ? { path: ultima }
    : { erro: `no media (${tipos.join("/")}) found in "${grupo}"` };
}

/**
 * Server `instructions`: the MCP client loads this text at the start of the session,
 * along with the tool names (even before the schemas, when tool search is
 * on). It is the only place that guarantees the rule reaches the agent BEFORE it
 * decides to send. 2KB cap in Claude Code — anything past that is truncated.
 */
const VOZ = skillDeVoz();

const CONTAS = contas();

const INSTRUCTIONS_BASE = [
  "WhatsApp collector: read history, follow chats and reply for them.",
  "",
  "BEFORE WRITING a WhatsApp message (responder, responder_midia, editar_mensagem),",
  VOZ.preenchida
    ? `LOAD the operator's voice skill (Skill tool): \`${VOZ.nome}\`.`
    : "LOAD the operator's voice skill (`voz-do-operador` or the filled-in version).",
  "It defines their spelling and register; without it the message comes out sounding like an AI. If it still has",
  "placeholders or does not exist, proceed with normal care and tell the operator.",
  "Then `comunicacao-cliente` (conduct). Never `humanizer` on a conversation bubble.",
  "",
  "BEFORE DRAFTING: preparar_resposta(grupo) shows what the account already used in the chat and what",
  "the client left open. The responder reviews the text and refuses repetition, guilt",
  "or repeated apology, saying what to change; send 2-3 `candidatos` and the code picks.",
  "",
  "MODE PER CHAT (estado_triagem / definir_modo): in 'confirmar' (default) SHOW the text",
  "and wait for the operator's OK before sending. It is a convention, not a lock: do not bypass it.",
  "",
  "RECORD DELIVERIES: when finishing a feature for a client, registrar_feature(grupo, nome, ref).",
  "",
  "DELIVERY: responder returns a TICKET; the msg goes out later, with human latency. status_envio",
  "tracks it; cancelar_envio cancels (if the operator says 'cancela', call IMMEDIATELY).",
  "'Entrega interrompida' on standby: reread the chat and reply again. `urgencia: 'agora'`",
  "only when the client is waiting for an ok. After cancelling or interrupting, ler_mensagens first.",
  "Pass `tempo_humano_s` (how long a person would take): the code delays only a fraction of it.",
].join("\n");

const INSTRUCTIONS =
  CONTAS.length > 1
    ? [
        `ACCOUNTS: ${CONTAS.length} WhatsApps (${CONTAS.map((c) => c.nome).join(", ")}). Every tool`,
        `accepts \`conta\` (default "${CONTAS[0].nome}"). Slugs and chats belong to each account: reply on the`,
        "account the chat is on.",
        "",
        INSTRUCTIONS_BASE,
      ].join("\n")
    : INSTRUCTIONS_BASE;

/**
 * Local MCP server over the WhatsApp collector's data.
 * Reuses the same libs as the panel (lib/data, lib/config, lib/transcribe).
 * Talks over stdio — only runs when the client (Claude) calls a tool.
 */
const INFO = {
  name: "whatsapp-collector",
  version: process.env.WACREW_MCP_VERSION ?? "0.1.0",
};

/**
 * The tools are registered once, in a registry, and assembled into a new McpServer per
 * connection: stdio uses a single one; HTTP mode (remote connector) assembles one per request,
 * with or without the write tools depending on the access scope.
 */
const TOOLS: Array<{ nome: string; config: unknown; handler: unknown }> = [];
const server = {
  registerTool: (nome: string, config: unknown, handler: unknown) => {
    TOOLS.push({ nome, config, handler });
  },
} as unknown as Pick<McpServer, "registerTool">;

/** Tools that only read: this is what a "read-only" access sees. */
const TOOLS_DE_LEITURA = new Set([
  "listar_grupos",
  "ler_mensagens",
  "buscar",
  "transcrever",
  "resumo_do_dia",
  "ver_imagem",
  "ver_video",
  "assistir_video",
  "ler_documento",
  "listar_contatos",
  "preparar_resposta",
  "revisar_texto",
  "status_envio",
  "ler_notas",
  "novidades",
  "dashboard",
  "caixa_de_entrada",
  "estado_triagem",
  "agenda_ver",
  "gerar_voz",
]);

/** Builds an MCP server with the registered tools (all of them, or only the read ones). */
export function novoServidor(somenteLeitura = false): McpServer {
  const s = new McpServer(INFO, {
    instructions: somenteLeitura
      ? `${INSTRUCTIONS}\n\nREAD-ONLY ACCESS: this connection reads and searches, but does not send or change anything.`
      : INSTRUCTIONS,
  });
  const registrar = s.registerTool.bind(s) as (nome: string, config: unknown, handler: unknown) => void;
  for (const t of TOOLS) {
    if (!somenteLeitura || TOOLS_DE_LEITURA.has(t.nome)) registrar(t.nome, t.config, t.handler);
  }
  return s;
}

/**
 * With more than one account configured (`lib/contas.ts`), every tool gets the optional
 * `conta` parameter and runs with that account active: cloud access reads from it. With a single
 * account, nothing changes in the schema.
 */
if (CONTAS.length > 1) {
  const nomes = CONTAS.map((c) => c.nome) as [string, ...string[]];
  const original = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
  type Config = { inputSchema?: Record<string, unknown> } & Record<string, unknown>;
  type Handler = (args: Record<string, unknown>, extra: unknown) => unknown;
  (server as unknown as { registerTool: (...args: unknown[]) => unknown }).registerTool = (...args: unknown[]) => {
    const [nome, config, handler] = args as [unknown, Config, Handler];
    const inputSchema = {
      ...(config.inputSchema ?? {}),
      conta: z
        .enum(nomes)
        .optional()
        .describe(`Which WhatsApp to use (${nomes.join(", ")}). Without it, "${nomes[0]}".`),
    };
    const comContaHandler = (args: Record<string, unknown>, extra: unknown) => {
      const { conta, ...resto } = (args ?? {}) as Record<string, unknown> & { conta?: string };
      return comConta(conta, () => handler(resto, extra));
    };
    return original(nome, { ...config, inputSchema }, comContaHandler);
  };
}

function text(value: unknown) {
  const body = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return { content: [{ type: "text" as const, text: body }] };
}

function fail(message: string) {
  return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
}

function falhaEnvio(erro: unknown) {
  if (!(erro instanceof ErroAntiFlood)) {
    return fail(erro instanceof Error ? erro.message : "collector offline?");
  }
  const conta = CONTAS.length > 1 ? contaAtiva()?.nome : undefined;
  const feedback = { ...erro.feedback };
  if (conta && feedback.ler && feedback.liberar) {
    feedback.ler = { ...feedback.ler, args: { ...feedback.ler.args, conta } };
    feedback.liberar = { ...feedback.liberar, args: { ...feedback.liberar.args, conta } };
  }
  const resposta = { ok: false, error: erro.message, anti_flood: feedback };
  return { ...text(resposta), structuredContent: resposta, isError: true };
}

/**
 * Standardized return of the WRITE tools (responder, marcar_resolvido, etc.).
 * They used to return only a PT sentence, while the read ones returned JSON —
 * hard to chain ("sent → now mark resolved"). Now it returns
 * `{ ok: true, ...fields, msg }`: stable fields to chain + the friendly sentence
 * in `msg`. `text()` already serializes the object.
 */
function ok(fields: Record<string, unknown>, msg: string) {
  return text({ ok: true, ...fields, msg });
}

server.registerTool(
  "listar_grupos",
  {
    description:
      "Lists all collected chats, groups and DMs (slug, name, message count, date of the last one), plus the monitored groups " +
      "and the renamed ones. Start here: the slug is the identifier the other tools ask for. To find a person by " +
      "name or number, use 'listar_contatos'.",
    inputSchema: {},
  },
  async () => {
    try {
      const grupos = await dsListGroups();
      const config = await dsGroupsConfig();
      // Renamed group: the current name no longer matches the directory slug.
      // Tells the agent to keep using the stable slug (the history is there).
      const renomeados = config
        .filter((g) => g.slug && slugify(g.name) !== g.slug)
        .map((g) => ({ slug: g.slug, nome_atual: g.name }));
      return text({
        grupos,
        monitorados: config.filter((g) => g.watch).map((g) => g.name),
        ...(renomeados.length
          ? { renomeados, nota: "renamed groups: use the `slug` (stable); the name changed but the history stays in the same directory" }
          : {}),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "failed to list groups");
    }
  },
);

server.registerTool(
  "ler_mensagens",
  {
    description:
      "Reads the history of ONE chat, group or DM (text + transcriptions already done). For 'who is waiting' across all chats use " +
      "'caixa_de_entrada'; for what arrived since the last check in chats with alerts, 'novidades'; for a whole day to summarize, " +
      "'resumo_do_dia'; to find a term, 'buscar'. Filters by start date and limits " +
      "the count. Default: the 50 most recent (pass a larger 'limite', or 'desde', to go further) — " +
      "avoids dumping the whole group when you only want recent context. " +
      "Each msg carries `timestamp` (UTC) and `hora_brt` (Brasília time already converted) — use hora_brt " +
      "when talking about time with the operator, do NOT read the UTC as if it were local. Media with accompanying text carries " +
      "that text in `legenda` (it describes the media), not in `texto` (which is a loose text msg) — so you " +
      "know the caption refers to THAT video/image, and do not confuse it with a text sent afterwards. " +
      "Messages stuck together from the same sender (rajada: video+text+audio in one go) share a " +
      "`rajada` (id) — treat them as one block on the same subject, not loose items.",
    inputSchema: {
      grupo: z
        .string()
        .describe(
          "group slug (from listar_grupos) OR of a DM: `dm-<55DDDnumber>` (the number you already have, " +
            "digits only) or the jid. Phone and LID of the same person are merged on read.",
        ),
      desde: z.string().optional().describe("ISO date/datetime; only messages from then on"),
      limite: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("maximum messages (most recent); default 50 when 'desde' is also absent"),
    },
  },
  async ({ grupo, desde, limite }) => {
    try {
      // Canonicalizes: if the agent passed the name/jid/new-name slug of a renamed
      // group, read from the stable directory instead of failing on an empty dir.
      const { slug, nota_slug } = await slugDeChat(grupo);
      const notaRename = nota_slug ? { nota_slug } : {};
      const conversa = await mensagensDaConversa(slug);
      let msgs = conversa.msgs;
      const totalGrupo = msgs.length;
      const notaFusao =
        conversa.slugs.length > 1
          ? { nota_fusao: `DM read from ${conversa.slugs.length} slugs of the same person: ${conversa.slugs.join(", ")}` }
          : {};
      if (desde) msgs = msgs.filter((m) => m.timestamp >= desde);
      // Default of 50 only when no filter was given — otherwise respect what the
      // agent asked for (desde without limite brings the whole period; an explicit limite wins).
      const teto = limite ?? (desde ? undefined : 50);
      if (teto) msgs = msgs.slice(-teto);
      const c = await contacts();
      ultimaLeitura.set(slug, Date.now());
      return text({
        grupo: slug,
        ...notaRename,
        ...notaFusao,
        total: msgs.length,
        ...(msgs.length < totalGrupo && !desde && !limite
          ? { nota: `showing the ${msgs.length} most recent of ${totalGrupo}; pass limite/desde for more` }
          : {}),
        // marcarRajadas groups msgs stuck together from the same sender (video+text+audio
        // in one go get the same `rajada` — so the AI does not mix subjects).
        mensagens: marcarRajadas(msgs.map((m) => compact(m, c))),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "failed to read messages");
    }
  },
);

server.registerTool(
  "buscar",
  {
    description:
      "Searches for text in messages and transcriptions (case and accent insensitive). Without 'grupo', searches all. Returns the snippets " +
      "that match (most recent first), capped at 'limite' (default 50) so it does not blow up — if it " +
      "truncates, the return says so in 'truncado'. To read the conversation around a result, use 'ler_mensagens' with 'desde'.",
    inputSchema: {
      texto: z
        .string()
        .refine((s) => normalizarBusca(s.trim()).length > 0, {
          message: "search term cannot be empty",
        })
        .describe("term to search for (case and accent insensitive)"),
      grupo: z.string().optional().describe("slug to restrict to one group"),
      limite: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("max results (default 50); avoids sweeping all groups and blowing up"),
    },
  },
  async ({ texto, grupo, limite }) => {
    try {
      const alvo = normalizarBusca(texto.trim());
      if (!alvo) return fail("search term cannot be empty");
      const teto = limite ?? 50;
      const c = await contacts();
      const resolvido = grupo ? await slugDeChat(grupo) : undefined;
      const slugs = resolvido ? [resolvido.slug] : (await dsListGroups()).map((g) => g.slug);
      const hits: Array<{ grupo: string; ts: string } & ReturnType<typeof compact>> = [];
      for (const slug of slugs) {
        const msgs = resolvido ? (await mensagensDaConversa(slug)).msgs : await dsGroupMessages(slug);
        for (const m of msgs) {
          if (casaMensagemBusca(m, alvo)) hits.push({ grupo: slug, ts: m.timestamp, ...compact(m, c) });
        }
      }
      // Most recent first, then apply the cap.
      hits.sort((a, b) => (a.ts < b.ts ? 1 : -1));
      const total = hits.length;
      const resultados = hits.slice(0, teto).map(({ ts: _ts, ...r }) => r);
      return text({
        termo: texto,
        ...(resolvido?.nota_slug ? { nota_slug: resolvido.nota_slug } : {}),
        encontrados: total,
        resultados,
        ...(total > teto ? { truncado: `showing ${teto} of ${total}; refine the term or pass limite` } : {}),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "search failed");
    }
  },
);

server.registerTool(
  "transcrever",
  {
    description:
      "Transcribes audio/video (local MLX, large-v3) and returns the text; reuses cache. " +
      "ONE specific media: pass `mediaPath` (the 'midia' field of ler_mensagens) OR `id` (the 'id' field " +
      "of the message) — both work; any other parameter name is ignored. " +
      "WITHOUT either: transcribes a batch of the group's pending items (up to 8 NEW per call; what already " +
      "has a transcription takes no slot and comes in `em_cache`; those only in the cloud download in " +
      "parallel). If more remain beyond the cap, the return has `restantes` — call again and the batch ADVANCES. " +
      "In remote mode the transcription is published to the cloud, so ler_mensagens starts returning `transcricao`.",
    inputSchema: {
      grupo: z.string().describe("group slug"),
      mediaPath: z
        .string()
        .optional()
        .describe("relative mediaPath ('midia' field) of ONE media"),
      id: z
        .string()
        .optional()
        .describe("message id ('id' field of ler_mensagens) of ONE media — alternative to mediaPath"),
    },
  },
  async ({ grupo: grupoPedido, mediaPath, id }) => {
    try {
      const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
      const nota = nota_slug ? { nota_slug } : {};
      if (!mediaPath && id) {
        const r = mediaPathPorId((await mensagensDaConversa(grupo)).msgs, id);
        if (!r.ok) return fail(r.motivo);
        mediaPath = r.mediaPath;
      }
      if (mediaPath) {
        const t = await transcribe(grupo, mediaPath);
        return nota_slug
          ? { content: [{ type: "text" as const, text: t }, { type: "text" as const, text: nota_slug }] }
          : text(t);
      }
      // Without mediaPath: batch of LOCAL pending items, capped (absorbs the old
      // transcrever_lote). Skips those only in the cloud and limits per call so the
      // call does not hang downloading/transcribing dozens in series.
      const pend = pendingMedia((await mensagensDaConversa(grupo)).msgs);
      if (!pend.length) return text("No audio/video pending transcription.");
      const { textos, restantes, emCache } = await transcribeBatch(grupo, pend);
      return text({
        ...nota,
        pendentes: pend.length,
        transcritos: textos.length,
        textos: textos.map(([midia, texto]) => ({ midia, texto })),
        ...(emCache.length
          ? { em_cache: emCache.length, nota_cache: "already transcribed before — ler_mensagens returns the text; they do not count toward the batch" }
          : {}),
        ...(restantes > 0
          ? { restantes, nota: "call again to transcribe the rest (cap per call; the batch advances)" }
          : {}),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "transcription failed");
    }
  },
);

server.registerTool(
  "resumo_do_dia",
  {
    description:
      "Returns ALL the messages of a chat on a given day (text + transcriptions, transcribing any missing audio) for you to summarize. " +
      "Default: today (Brasília date). For recent messages without a per-day cut, use 'ler_mensagens'.",
    inputSchema: {
      grupo: z.string().describe("group slug"),
      data: z.string().optional().describe("YYYY-MM-DD; default = today"),
    },
  },
  async ({ grupo: grupoPedido, data }) => {
    try {
      const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
      const dia = data === undefined ? diaBrt(Date.now()) : validarDataDia(data);
      let msgs = mensagensDoDiaBrt((await mensagensDaConversa(grupo)).msgs, dia);
      // Transcribes the day's missing LOCAL audio/video (warm model, capped —
      // does not hang the call on those only in the cloud nor on big batches).
      const pend = pendingMedia(msgs);
      let restantes = 0;
      if (pend.length) {
        const r = await transcribeBatch(grupo, pend);
        restantes = r.restantes;
        msgs = mensagensDoDiaBrt((await mensagensDaConversa(grupo)).msgs, dia);
      }
      const c = await contacts();
      return text({
        grupo: grupoPedido,
        ...(nota_slug ? { nota_slug } : {}),
        dia,
        ...(restantes > 0
          ? { faltam_transcrever: restantes, nota: "run resumo_do_dia again to transcribe more" }
          : {}),
        total: msgs.length,
        mensagens: msgs.map((m) => compact(m, c)),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "failed to build the day");
    }
  },
);

const IMAGE_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

server.registerTool(
  "ver_imagem",
  {
    description:
      "Actually shows an image (print/screenshot/sticker) from a group so the AI can see it. Use when you need to understand the visual content — e.g. a screenshot of a bug the client sent. " +
      "Without mediaPath, shows the group's LAST image/sticker (shortcut for 'see the image that just arrived', with no need for ler_mensagens first).",
    inputSchema: {
      grupo: z.string().describe("group slug"),
      mediaPath: z
        .string()
        .optional()
        .describe("message mediaPath ('midia' field); absent = the group's last image/sticker"),
    },
  },
  async ({ grupo: grupoPedido, mediaPath }) => {
    try {
      const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
      const r = await resolverMidia(grupo, mediaPath, ["image", "sticker"]);
      if ("erro" in r) return fail(r.erro);
      const buf = await readFile(await ensureLocalMedia(r.path));
      const mimeType = IMAGE_MIME[extname(r.path).toLowerCase()] ?? "image/jpeg";
      return {
        content: [
          { type: "image" as const, data: buf.toString("base64"), mimeType },
          ...(nota_slug ? [{ type: "text" as const, text: nota_slug }] : []),
        ],
      };
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao ler imagem");
    }
  },
);

const pexec = promisify(execFile);

/** Samples up to `count` frames from a video/GIF (via ffmpeg) and returns them as base64 JPEGs. */
async function sampleVideoFrames(absPath: string, count: number): Promise<string[]> {
  let duration = 0;
  try {
    const { stdout } = await pexec("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=nw=1:nk=1",
      absPath,
    ]);
    duration = Number.parseFloat(stdout.trim()) || 0;
  } catch {
    duration = 0;
  }
  const dir = await mkdtemp(join(tmpdir(), "wac-frames-"));
  try {
    const frames: string[] = [];
    const n = Math.max(1, count);
    for (let i = 0; i < n; i++) {
      const t = duration > 0 ? (duration * (i + 0.5)) / n : 0;
      const out = join(dir, `f${i}.jpg`);
      try {
        await pexec("ffmpeg", [
          "-ss",
          t.toFixed(3),
          "-i",
          absPath,
          "-frames:v",
          "1",
          "-q:v",
          "3",
          "-y",
          out,
        ]);
        frames.push((await readFile(out)).toString("base64"));
      } catch {
        // a specific frame failed; continue to the next
      }
    }
    return frames;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

server.registerTool(
  "ver_video",
  {
    description:
      "Grabs a few frames (still images) from a chat video or GIF, with no audio and at no cost (local ffmpeg). " +
      "Use for a GIF/meme or a quick look at the visuals. It hears nothing: to understand what is shown AND said " +
      "(e.g. a client recording an error on screen) use 'assistir_video' (paid); for speech only, 'transcrever'. " +
      "Without mediaPath, uses the group's LAST video/GIF.",
    inputSchema: {
      grupo: z.string().describe("group slug"),
      mediaPath: z
        .string()
        .optional()
        .describe("message mediaPath ('midia' field); absent = the group's last video/GIF"),
      frames: z
        .number()
        .int()
        .min(1)
        .max(8)
        .optional()
        .describe("nº de frames a amostrar (default 3)"),
    },
  },
  async ({ grupo: grupoPedido, mediaPath, frames }) => {
    try {
      const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
      const r = await resolverMidia(grupo, mediaPath, ["video", "gif"]);
      if ("erro" in r) return fail(r.erro);
      const imgs = await sampleVideoFrames(await ensureLocalMedia(r.path), frames ?? 3);
      if (!imgs.length) return fail("could not extract frames (is ffmpeg available?)");
      return {
        content: [
          ...imgs.map((data) => ({ type: "image" as const, data, mimeType: "image/jpeg" })),
          ...(nota_slug ? [{ type: "text" as const, text: nota_slug }] : []),
        ],
      };
    } catch (e) {
      return fail(e instanceof Error ? e.message : "failed to read video");
    }
  },
);

server.registerTool(
  "assistir_video",
  {
    description:
      "Watches a whole video with Gemini (image and audio together) and returns what appears and what is said, with MM:SS timestamps. " +
      "Unlike 'ver_video', which only grabs frames with no sound. " +
      "Use when the video content matters: a client showing an error on screen, explaining something on video, or sending a video LINK " +
      "(YouTube, Instagram, TikTok). Costs ~US$ 0.03–0.05 per minute of video (OpenRouter): call on demand, never in " +
      "batch. For a GIF/meme or just a quick look: prefer 'ver_video' (free). " +
      "Chat video: `grupo` + `id` ('id' field of ler_mensagens) or `mediaPath`; with neither, the group's LAST video. " +
      "Link: `url` (grupo optional). `pergunta` focuses the answer. Cap: 20 min of video.",
    inputSchema: {
      grupo: z.string().optional().describe("group slug (required when there is no url)"),
      id: z.string().optional().describe("video message id ('id' field of ler_mensagens)"),
      mediaPath: z.string().optional().describe("video mediaPath ('midia' field)"),
      url: z.string().optional().describe("video link (YouTube, Instagram, TikTok…) instead of a chat attachment"),
      pergunta: z.string().optional().describe("what you want to know about the video; absent = full description"),
    },
  },
  async ({ grupo: grupoPedido, id, mediaPath, url, pergunta }) => {
    try {
      if (url) {
        const r = await assistirVideo({ url: url.trim(), pergunta });
        await anotarSaude("video", null);
        return text({ fonte: r.fonte, url, modelo: r.modelo, custo_usd: r.custoUsd, resposta: r.texto });
      }
      if (!grupoPedido) return fail("pass `grupo` (chat video) or `url` (video link)");
      const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
      const nota = nota_slug ? { nota_slug } : {};
      if (!mediaPath && id) {
        const p = mediaPathPorId((await mensagensDaConversa(grupo)).msgs, id);
        if (!p.ok) return fail(p.motivo);
        mediaPath = p.mediaPath;
      }
      const m = await resolverMidia(grupo, mediaPath, ["video", "gif"]);
      if ("erro" in m) return fail(m.erro);
      const r = await assistirVideo({ arquivo: await ensureLocalMedia(m.path), pergunta });
      await anotarSaude("video", null);
      return text({ ...nota, fonte: "anexo do chat", midia: m.path, modelo: r.modelo, custo_usd: r.custoUsd, resposta: r.texto });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "failed to watch the video";
      // A video that is too long or an invalid link is a problem with the request, not the service.
      if (/OpenRouter|OPENROUTER_API_KEY|Gemini|timeout|aborted|fetch failed/i.test(msg)) await anotarSaude("video", msg);
      return fail(msg);
    }
  },
);

server.registerTool(
  "ler_documento",
  {
    description:
      "Reads the text content of a document the client sent (PDF, .docx, .txt, .csv...). Use when you need to understand what a received file says — e.g. contract, quote, exported spreadsheet. " +
      "If a 'note' comes back saying there is no extractable text (scanned PDF), try 'ver_imagem' on the same file. " +
      "Without mediaPath, reads the group's LAST document.",
    inputSchema: {
      grupo: z.string().describe("group slug"),
      mediaPath: z
        .string()
        .optional()
        .describe("message mediaPath ('midia' field); absent = the group's last document"),
    },
  },
  async ({ grupo: grupoPedido, mediaPath }) => {
    try {
      const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
      const r = await resolverMidia(grupo, mediaPath, ["document"]);
      if ("erro" in r) return fail(r.erro);
      const doc = await extractDocumentText(r.path);
      return text(nota_slug ? { nota_slug, ...doc } : doc);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao ler documento");
    }
  },
);

server.registerTool(
  "listar_contatos",
  {
    description:
      "Finds WHO is who: name, role (me = you, team = your team, client = client), DM jid and the " +
      "DM slug ready for ler_mensagens. Phone and LID of the same person come on a single line. " +
      "PASS `busca` (part of the name or the number, with or without formatting/ninth digit) — the account may have " +
      "thousands of contacts and without a filter only the first 100 come. If you ALREADY HAVE the number, you do not even need it: " +
      "the DM is the slug `dm-<55DDDnumber>` straight in ler_mensagens/responder.",
    inputSchema: {
      busca: z.string().optional().describe("part of the name or number (e.g. 'ana', '+55 11 98765-4321')"),
      limite: z.number().int().positive().max(500).optional().describe("maximum people (default 100)"),
    },
  },
  async ({ busca, limite }) => {
    try {
      const c = await contacts();
      const linhas = [...c.names.entries()].map(([id, nome]) => ({
        id,
        nome,
        papel: roleOf(c, id),
        // jid de DM pra usar no 'responder', resolvido pelo sidecar (LID→telefone).
        dmJid: sendableDmJid(c, id),
      }));
      const r = filtrarContatos(linhas, busca, limite ?? 100);
      return text({
        total: r.total,
        mostrados: r.mostrados.length,
        ...(r.truncado ? { truncado: true, nota: "pass `busca` (name or number) to find someone specific" } : {}),
        contatos: r.mostrados,
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao listar contatos");
    }
  },
);

/**
 * Resolves the send destination from `grupo`:
 *  - `@g.us` jid           → group, directly;
 *  - DM (jid with @, or a bare number/LID) → ALWAYS re-resolves the user-part through the sidecar
 *    via `sendableDmJid`, so a LID (e.g. `212...@s.whatsapp.net`) becomes the real
 *    phone instead of a nonexistent destination (the old cause of "ghost messages");
 *  - otherwise            → group name/id in groups.config.json.
 */
async function resolveDestino(
  grupo: string,
): Promise<{ jid: string | null; label: string; slug?: string }> {
  const g = grupo.trim();
  if (g.endsWith("@g.us")) {
    const match = matchGrupo(g, await dsGroupsConfig());
    return { jid: g, label: match?.name ?? g, ...(match ? { slug: canonicalSlug(match) } : {}) };
  }
  // DM slug (`dm-<phone>` or `dm-<lid>`): resolves through the sidecar; the canonical
  // slug (profile/typos/mode) is the phone's when it is known.
  const dm = /^dm-(\d+)$/.exec(g);
  if (dm?.[1]) {
    const jid = sendableDmJid(await contacts(), dm[1]);
    if (!jid) return { jid: null, label: g };
    const slug = jid.endsWith("@s.whatsapp.net") ? `dm-${numberFromJid(jid)}` : g;
    return { jid, label: jid, slug };
  }
  if (g.includes("@") || /^\d{8,}$/.test(g)) {
    const userPart = numberFromJid(g);
    const jid = sendableDmJid(await contacts(), userPart);
    if (!jid) return { jid: null, label: g };
    // Same rule as the `dm-<n>` branch: the real folder is `dm-<phone>` (or the handle
    // when only the LID is known). Without this, `reagir`/`contextoDoChat` fall
    // back to the jid's slugify (`5511...-s-whatsapp-net`) and get the folder wrong.
    return { jid, label: jid, slug: `dm-${numberFromJid(jid)}` };
  }
  // Group: matches by jid, exact name OR slug (see matchGrupo / resolve-grupo.ts).
  // The returned slug is the CANONICAL (persisted) one — stable even if the group is renamed.
  const match = matchGrupo(g, await dsGroupsConfig());
  return match
    ? { jid: match.id, label: match.name, slug: canonicalSlug(match) }
    : { jid: null, label: g };
}

server.registerTool(
  "preparar_resposta",
  {
    description:
      "Step 1 of 2 of sending: call BEFORE writing any message to a chat (takes no text). Returns what the account already used in the last 5 messages " +
      "there (openings, verbs, punctuation, sizes), the conversation state (active/cold, what the client left " +
      "open, whether the operator already replied by hand), `trava_autonoma` when there is one, and `instrucoes` to vary. " +
      "In autonomous mode, the system reviews ambiguous mentions of the AI by context. If there is an identity lock, follow the return before drafting. Write following the " +
      "instructions; `responder` reviews and refuses what overshoots. To check a draft already written, use 'revisar_texto'.",
    inputSchema: { grupo: z.string().describe("slug, nome exato ou jid do chat") },
  },
  async ({ grupo }) => {
    try {
      const { slug, label, jid, ctx, modo, historico, trava } = await contextoDoChat(grupo);
      const estilo = resumirEstilo(ctx.ultimasMinhas, ctx.baseline);
      const travaIdentidade = trava?.regra === "perguntou_ia" ? trava : null;
      const postura = await avaliarPostura({ historico: travaIdentidade ? [] : historico });
      await anotarPostura(postura);
      const e = ctx.estado;
      const agora = new Date();
      const mediana = ctx.baseline.tamanhoMediana || 24;
      const instrucoes = [
        INSTRUCAO_PRIMEIRA_PESSOA,
        `size: the operator's median is ${mediana} chars (~5 words per bubble, p75 = 51); write short, only the essentials, without explaining what was not asked`,
        ...estilo.instrucoes,
      ];
      if (e.estado === "fria" && (ctx.intervaloDesdeMinhaUltima_s ?? Infinity) > 4 * 3600) instrucoes.push(`conversation cold for hours: a short greeting fits; ${instrucaoDeSaudacao(agora)}`);
      if (e.estado === "ativa") instrucoes.push("active conversation: go straight to the subject, no greeting");
      if (e.perguntasAbertas.length) instrucoes.push(`cliente deixou ${e.perguntasAbertas.length} pergunta(s) em aberto: responde uma e, se precisar, diz quando vem o resto`);
      if (e.operadorRespondeuNaMao) instrucoes.push("the operator replied by hand a moment ago: do not repeat or reply on top");
      if (e.rajadaDoClienteEmAndamento) instrucoes.push("the client is still sending: wait for the burst to end before replying");
      for (const a of postura.alertas) instrucoes.push(`postura, ${a}`);
      const pendente = jid ? await dsStatusEntrega({ jid }).catch(() => null) : null;
      const entrega_pendente =
        pendente && (pendente.estado === "agendado" || pendente.estado === "entregando") ? pendente : null;
      if (entrega_pendente) {
        instrucoes.push(
          `a ${entrega_pendente.estado} delivery already exists for this chat (ticket ${entrega_pendente.ticket}, ${entrega_pendente.enviados}/${entrega_pendente.total} bubbles already went out): a new responder cancels only what is missing; do not repeat those that went out`,
        );
      }
      ultimaLeitura.set(slug, Date.now());
      return text({
        destino: label,
        modo,
        agora_brt: horaBrt(agora),
        saudacao_do_horario: saudacaoDoHorario(agora),
        estado_conversa: e,
        estilo_recente: estilo,
        baseline: { origem: ctx.baseline.origem, n: ctx.baseline.n },
        entrega_pendente,
        ...(travaIdentidade ? { trava_autonoma: travaIdentidade } : {}),
        ...(postura.alertas.length ? { postura: postura.alertas } : {}),
        instrucoes,
      });
    } catch (err) {
      return fail(err instanceof Error ? err.message : "falha ao montar o contexto");
    }
  },
);

server.registerTool(
  "revisar_texto",
  {
    description:
      "Passo 2 de 2 do envio: revisa um rascunho JÁ ESCRITO, sem enviar (o contexto antes de escrever vem de 'preparar_resposta'). " +
      "Checks repetition against the chat's latest messages, colons and other tells, " +
      "self-incrimination, apology, form of address. Returns ok/score/hits/sugestoes. In 'confirmar' mode, review, " +
      "fix, and only then show the text to the operator. 'responder' runs this same review on send.",
    inputSchema: {
      grupo: z.string().describe("slug, nome exato ou jid do chat"),
      baloes: z.array(z.string().min(1)).min(1).max(8).describe("draft, one item per bubble"),
    },
  },
  async ({ grupo, baloes }) => {
    try {
      const { ctx, historico } = await contextoDoChat(grupo, false);
      const lista = baloes.map((b) => b.trim()).filter(Boolean);
      const rev = revisar({ ...ctx, agora: new Date(), baloes: lista });
      const postura = await posturaDoRascunho(historico, lista);
      if (!postura.hits.length) return text(rev);
      return text({
        ...rev,
        ok: false,
        hits: [...rev.hits, ...postura.hits],
        sugestoes: [...new Set([...postura.hits.map((h) => h.sugestao), ...rev.sugestoes])],
        resumo: `${rev.resumo}; postura: ${postura.hits.map((h) => h.regra).join(", ")}`,
      });
    } catch (err) {
      return fail(err instanceof Error ? err.message : "falha ao revisar");
    }
  },
);

server.registerTool(
  "responder",
  {
    description:
      "Envia uma mensagem de texto no WhatsApp — para um GRUPO (slug/nome/jid) ou um CONTATO em DM " +
      "(`dm-<55DDDnumber>`). FIRST CONTACT works: the number does NOT need to be in listar_contatos or have " +
      "a prior conversation — pass `dm-<55DDDnumber>` the way the number came (with or without the ninth digit) and the " +
      "collector confirms on WhatsApp which account it is before sending. If the return brings `jid_corrigido_de`, " +
      "use the `slug_correto` from then on; a number not on WhatsApp is refused with a reason, nothing goes out. " +
      "First contact ALWAYS goes through the operator's OK on the text, even if other chats run in autonomous mode " +
      "(conduta na skill `comunicacao-cliente`). " +
      `VOICE: load the operator's voice skill (${VOZ.preenchida ? `\`${VOZ.nome}\`` : "`voz-do-operador` or the filled-in one on this machine"}) ` +
      "ANTES de redigir — ela define grafia, registro e a camada " +
      "de venda do operador, medidos no texto real dele. Depois `comunicacao-cliente` (conduta: o que " +
      "responder, three modes, error without self-deprecation, urgencia). " +
      "CONFIRMATION: each chat has a mode (definir_modo). In 'confirmar' mode (DEFAULT), you MUST " +
      "ter mostrado o texto e recebido OK do operador antes de chamar. " +
      "No modo 'autonomo', pode enviar direto. O retorno traz o `modo` do chat. " +
      "(This is a convention you respect, not a code lock — do not bypass 'confirmar'.) " +
      "BUBBLES: by default the text is sliced into up to 3 bubbles (blank paragraphs = your " +
      "explicit breaks). Use `um_balao: true` when the message must arrive WHOLE in a single bubble — " +
      "cohesive/technical text (changelog, list, step-by-step instructions), or when the operator asks " +
      "'send it in one message'. When YOU already decided the split (4, 5 bubbles…), pass `baloes` " +
      "(list, one item = one bubble, up to 8) in ONE call — NEVER call responder several times to " +
      "simulate bubbles: each call is a separate delivery with seen/typing. Short, " +
      "informal conversation works better in bubbles. " +
      "REVIEW: before sending, the text goes through review (repetition against the chat's latest messages, " +
      "colons and tells, self-incrimination, apology). A refusal returns hits and suggestions; rewrite and " +
      "chame de novo. Chame preparar_resposta ANTES de redigir. " +
      "DELIVERY: returns a TICKET at once; the message goes out later with human latency (seconds in an " +
      "active conversation, minutes to hours in a cold one), seen before typing, typing at the operator's " +
      "operador. Novo responder no mesmo chat SUBSTITUI o ticket anterior. Acompanhe com status_envio; " +
      "cancelar_envio cancels. If the standby warns 'Entrega interrompida', reread the chat and reply again.",
    inputSchema: {
      grupo: z
        .string()
        .describe(
          "group slug (the same as ler_mensagens/listar_grupos), exact name, `dm-<55DDDnumber>` for a DM " +
            "(works for a new number, with no prior conversation), OR a jid (group @g.us / DM " +
            "'<number>@s.whatsapp.net'). Slug is the safest way.",
        ),
      texto: z.string().optional().describe("message to send (required if `baloes` is not passed)"),
      baloes: z
        .array(z.string().min(1))
        .min(1)
        .max(8)
        .optional()
        .describe(
          "bubbles you already decided, in order (one item = one bubble). Replaces `texto`/`um_balao`; " +
            "everything goes out in a single humanized delivery.",
        ),
      um_balao: z
        .boolean()
        .optional()
        .describe(
          "true = sends the WHOLE text in a single bubble (no slicing), keeping the " +
            "humanized delivery (seen/typing). Default false = splits into up to 3 bubbles.",
        ),
      candidatos: z
        .array(z.array(z.string().min(1)).min(1).max(8))
        .min(2)
        .max(3)
        .optional()
        .describe(
          "2 or 3 alternative versions of the SAME reply (each = a list of bubbles). The code reviews all of them and " +
            "sends only the one that deviates least from the operator. Exclusive with texto/baloes. Use when the message " +
            "for mais que um 'ok'.",
        ),
      revisao: z
        .enum(["ignorar"])
        .optional()
        .describe(
          "'ignorar' skips ONLY the style score (never the form-of-address/guilt blocks). Only when the operator " +
            "approved the text exactly as is and the review refused it.",
        ),
      urgencia: z
        .enum(["agora", "normal", "calma"])
        .optional()
        .describe(
          "'agora' = client waiting for an ok (only the 5 s window); 'normal' (default) = human latency by the " +
            "conversation state; 'calma' = update with no rush (forces the cold regime: minutes to hours).",
        ),
      operador_pediu: OPERADOR_PEDIU,
      tempo_humano_s: z
        .number()
        .min(0)
        .max(86_400)
        .optional()
        .describe(
          "quanto uma PESSOA levaria entre ler a mensagem e mandar ESTA resposta: 'blz' = segundos; " +
            "responder depois de pensar = 1-3 min; corrigir um bug e subir = 15-30 min. Pese o clima: " +
            "pushy or rude client, estimate less. The code applies only a fraction (cap of 4 min) and " +
            "discounts the time you already spent working; watching/reading the client's media is already included automatically. " +
            "It does not delay your work, only the delivery.",
        ),
      citar: z
        .string()
        .optional()
        .describe("id of the received message to reply to: the 1st bubble goes out quoting it"),
      aguardar: z
        .boolean()
        .optional()
        .describe(
          "true = holds the call until delivery finishes (old behavior; Esc cancels). " +
            "Default false: devolve o ticket na hora.",
        ),
    },
  },
  async (
    {
      grupo,
      texto: textoArg,
      baloes,
      um_balao,
      candidatos,
      revisao,
      urgencia,
      tempo_humano_s,
      citar,
      aguardar,
      operador_pediu,
    },
    extra,
  ) => {
    try {
      const listaBase = (baloes ?? []).map((b) => b.trim()).filter(Boolean);
      const textoBase = listaBase.length ? listaBase.join("\n\n") : (textoArg ?? "").trim();
      if (!candidatos && !textoBase) return fail("passe `texto`, `baloes` ou `candidatos`");
      if (candidatos && textoBase) return fail("`candidatos` is exclusive with `texto`/`baloes`");

      const { slug, label, jid, ctx, modo, typos, latenciaMaxima_s, trava, historico } = await contextoDoChat(grupo);
      if (!jid) return fail(`destination not found: ${grupo}`);
      const travado = recusaAutonoma(modo, trava, "enviado", operador_pediu === true);
      if (travado) return travado;
      const ignorarScore = revisao === "ignorar";

      let lista = listaBase;
      let texto = textoBase;
      let rev: Revisao | undefined;
      let escolhido: number | undefined;
      let descartados: Array<{ indice: number; score: number; sugestao?: string }> | undefined;

      if (candidatos) {
        const cands = candidatos.map((c) => c.map((b) => b.trim()).filter(Boolean));
        // An empty candidate is refused up front: silently dropping it would misalign the
        // `escolhido`/`descartados` indexes and the calibration log.
        const vazio = cands.findIndex((c) => !c.length);
        if (vazio >= 0) return fail(`candidate ${vazio} is empty; send only candidates with text`);
        const r = escolherCandidato(cands, { ...ctx, ignorarScore, agora: new Date() });
        if (r.indice < 0) {
          void registrarRevisao(DATA_DIR, {
            ts: new Date().toISOString(),
            slug,
            tool: "responder",
            score: Math.min(...r.todas.map((t) => t.score)),
            hits: [],
            bloqueios: r.todas.flatMap((t) => t.bloqueios.map((b) => b.regra)),
            enviado: false,
            candidatos: cands.length,
          });
          return fail(
            `nenhum candidato passou; nada foi enviado. ${r.todas.map((t, i) => `[${i}] ${t.resumo}`).join(" | ")}. ` +
              `Suggestions: ${[...new Set(r.todas.flatMap((t) => t.sugestoes))].join("; ")}. Rewrite and call again.`,
          );
        }
        escolhido = r.indice;
        rev = r.revisao!;
        lista = cands[r.indice]!;
        texto = lista.join("\n\n");
        descartados = r.todas
          .map((t, i) => ({ indice: i, score: t.score, sugestao: t.sugestoes[0] }))
          .filter((d) => d.indice !== r.indice);
      } else {
        const baloesRascunho = lista.length ? lista : [texto];
        rev = revisar({ ...ctx, baloes: baloesRascunho, ignorarScore, agora: new Date() });
        if (!rev.ok) {
          void registrarRevisao(DATA_DIR, {
            ts: new Date().toISOString(),
            slug,
            tool: "responder",
            score: rev.score,
            hits: rev.hits.map((h) => h.regra),
            bloqueios: rev.bloqueios.map((b) => b.regra),
            enviado: false,
          });
          return fail(
            `review refused (${rev.resumo}); nothing was sent. ` +
              `${[...rev.bloqueios, ...rev.hits].map((h) => `${h.regra}: ${h.motivo}`).join(" | ")}. ` +
              `Suggestions: ${rev.sugestoes.join("; ")}. Rewrite following the suggestions and call again.`,
          );
        }
      }

      if (!rev) return fail("review not produced");

      // Text approved by the operator (revisao: 'ignorar') does not go through the posture check.
      if (!ignorarScore) {
        const postura = await posturaDoRascunho(historico, lista.length ? lista : [texto]);
        if (postura.hits.length) {
          void registrarRevisao(DATA_DIR, {
            ts: new Date().toISOString(),
            slug,
            tool: "responder",
            score: rev.score,
            hits: postura.hits.map((h) => h.regra),
            bloqueios: [],
            enviado: false,
          });
          return fail(
            `postura recusou; nada foi enviado. ${postura.hits.map((h) => `${h.regra}: ${h.motivo}`).join(" | ")}. ` +
              `Suggestions: ${postura.hits.map((h) => h.sugestao).join("; ")}. Rewrite and call again.`,
          );
        }
      }

      // extra.signal aborts when the client cancels the tool (operator's Esc):
      // it travels to the collector, which holds the next bubble.
      const decorrido_s = decorridoDesdeLeitura(slug);
      const r = await dsSend(
        jid,
        texto,
        {
          humano: true,
          slug,
          typos,
          umBalao: um_balao === true,
          ...(lista.length ? { baloes: lista } : {}),
          ...(urgencia ? { urgencia } : {}),
          ...(citar ? { citar } : {}),
          ...(aguardar === true ? { aguardar: true } : {}),
          ...(decorrido_s !== undefined ? { decorrido_s } : {}),
          ...(latenciaMaxima_s !== undefined ? { latenciaMaxima_s } : {}),
          ...(tempo_humano_s !== undefined ? { tempoHumano_s: tempo_humano_s } : {}),
        },
        { signal: extra.signal },
      );
      // Delivery goes out with human latency: a period greeting that would only go out in the
      // next period ("bom dia" at 12:40) is cancelled before the first bubble.
      const avisoSaudacao = r.ticket && aguardar !== true ? saudacaoNaEntrega(texto, r.entregarEm) : null;
      if (avisoSaudacao && r.ticket) {
        const c = await dsCancelarEnvio({ ticket: r.ticket }).catch(() => null);
        void registrarRevisao(DATA_DIR, {
          ts: new Date().toISOString(),
          slug,
          tool: "responder",
          score: rev.score,
          hits: [...rev.hits.map((h) => h.regra), "saudacao_na_entrega"],
          bloqueios: [],
          enviado: false,
          ...(candidatos ? { candidatos: candidatos.length, escolhido } : {}),
        });
        return fail(
          `${avisoSaudacao}. ${c?.cancelado ? "I cancelled the delivery; nothing from this message went out" : "Could not cancel: check with status_envio before resending"}. Rewrite and call again.`,
        );
      }
      void registrarRevisao(DATA_DIR, {
        ts: new Date().toISOString(),
        slug,
        tool: "responder",
        score: rev.score,
        hits: rev.hits.map((h) => h.regra),
        bloqueios: [],
        enviado: !r.cancelado,
        ...(candidatos ? { candidatos: candidatos.length, escolhido } : {}),
      });
      const campos = {
        destino: label,
        jid,
        modo,
        baloes: r.baloes ?? (lista.length || 1),
        revisao: { score: rev.score, hits: rev.hits.map((h) => h.regra) },
        ...(escolhido !== undefined ? { escolhido, descartados } : {}),
      };
      if (r.ticket && aguardar !== true) {
        return ok(
          {
            ...campos,
            ticket: r.ticket,
            previsao_s: r.previsao_s,
            estado: r.estado,
            entregarEm: r.entregarEm,
            regime: r.regime,
            ...(r.duracao_s !== undefined ? { duracao_s: r.duracao_s } : {}),
            ...(r.substituiu
              ? {
                  substituiu: r.substituiu,
                  substituiu_enviados: r.substituiu_enviados ?? 0,
                  substituiu_baloes_enviados: r.substituiu_baloes_enviados ?? [],
                }
              : {}),
            ...(r.descartados?.length ? { descartados: r.descartados } : {}),
            ...(r.jid_corrigido_de && r.jid
              ? { jid: r.jid, jid_corrigido_de: r.jid_corrigido_de, slug_correto: `dm-${r.jid.split("@")[0]}` }
              : {}),
          },
          `Delivery scheduled for "${label}": ticket ${r.ticket}, starts typing in ~${formatarPrevisao(r.previsao_s)} (regime ${r.regime ?? "?"})` +
            (r.duracao_s !== undefined
              ? ` and takes ~${formatarPrevisao(r.duracao_s)} more to go out in full (${r.baloes ?? (lista.length || 1)} bubble(s), at the operator's typing pace). Do not conclude it hung before then.`
              : ".") +
            (r.substituiu
              ? ` Replaced ticket ${r.substituiu}, which HAD ALREADY SENT ${r.substituiu_enviados ?? 0} bubble(s)` +
                (r.substituiu_baloes_enviados?.length ? `: ${r.substituiu_baloes_enviados.map((b) => `«${b}»`).join(" | ")}. The client already received those; do not repeat them.` : ".")
              : "") +
            (r.descartados?.length
              ? ` ${r.descartados.length} bubble(s) of your request did NOT go in because they repeat a message sent a moment ago: ${r.descartados.map((b) => `«${b}»`).join(" | ")}.`
              : "") +
            (r.jid_corrigido_de && r.jid
              ? ` WhatsApp corrected the destination: that number's account is ${r.jid} (the request was ${r.jid_corrigido_de}). From now on use the chat \`dm-${r.jid.split("@")[0]}\` to read and reply.`
              : "") +
            (escolhido !== undefined ? ` Candidato ${escolhido} escolhido (score ${rev.score}).` : "") +
            " Track with status_envio; cancelar_envio cancels. If the standby warns 'Entrega interrompida', reread the chat.",
        );
      }
      if (r.cancelado) {
        const enviados = r.enviados ?? 0;
        return ok(
          { ...campos, cancelado: true, enviados },
          `Send CANCELLED: ${enviados} of ${r.baloes ?? "?"} bubbles went out before. Check with ler_mensagens what reached the chat before resending.`,
        );
      }
      return ok(
        campos,
        `Mensagem enviada para "${label}".${escolhido !== undefined ? ` Candidato ${escolhido} escolhido (score ${rev.score}).` : ""}`,
      );
    } catch (e) {
      return falhaEnvio(e);
    }
  },
);

server.registerTool(
  "responder_midia",
  {
    description:
      "Sends a file to a WhatsApp group: image with caption, document/PDF, audio (voice note) or video. " +
      "RULE: only call AFTER confirming the recipient and the file with the user. If there is a caption, the text must go through the operator's voice skill and be confirmed, same as 'responder'. " +
      "The 'path' can be absolute (new file on disk) OR the mediaPath of an already received message ('midia' field) to resend.",
    inputSchema: {
      grupo: z.string().describe("nome exato do grupo OU o jid"),
      kind: z.enum(["image", "document", "audio", "video"]).describe("tipo do arquivo"),
      path: z.string().describe("caminho absoluto do arquivo OU mediaPath relativo (de uma mensagem recebida)"),
      caption: z.string().optional().describe("caption (ignored for audio); write in the operator's voice, it is reviewed like responder"),
      fileName: z.string().optional().describe("required for document — displayed name"),
      mimetype: z.string().optional().describe("optional (document); inferred from the extension if absent"),
      operador_pediu: OPERADOR_PEDIU,
    },
  },
  async ({ grupo, kind, path, caption, fileName, mimetype, operador_pediu }, extra) => {
    try {
      const { ctx, modo, trava } = await contextoDoChat(grupo);
      const travado = recusaAutonoma(modo, trava, "enviado", operador_pediu === true);
      if (travado) return travado;
      if (caption?.trim()) {
        const rev = revisar({ ...ctx, agora: new Date(), baloes: [caption.trim()] });
        if (!rev.ok) return fail(`review refused the caption (${rev.resumo}); nothing was sent. Suggestions: ${rev.sugestoes.join("; ")}.`);
      }
      const { jid, label } = await resolveDestino(grupo);
      if (!jid) return fail(`destination not found: ${grupo}`);
      // absolute path = file on disk; relative = mediaPath inside DATA_DIR.
      // A relative path that does not exist here (received media, still only in the cloud) goes as it came:
      // the cloud resolves it in its own DATA_DIR; making it a local absolute path would be refused there.
      const abs = caminhoEnvioMidia(path, (rel) => safeDataPath(rel), existsSync);
      if (kind === "document" && !fileName) return fail("fileName is required for document");
      await dsSendMedia({ jid, kind, path: abs, caption, fileName, mimetype }, { signal: extra.signal });
      return ok({ destino: label, jid, kind }, `Arquivo (${kind}) enviado para "${label}".`);
    } catch (e) {
      return falhaEnvio(e);
    }
  },
);

server.registerTool(
  "cancelar_envio",
  {
    description:
      "Cancels a SCHEDULED or IN-PROGRESS humanized delivery: a bubble that has not gone out yet will not; " +
      "what already went out stays. Use at once, WITHOUT confirming, when the operator says 'cancela'/'para'/'não manda'. " +
      "Por chat (grupo) ou por ticket. Depois chame ler_mensagens no chat pra ver o que chegou a sair antes de reenviar.",
    inputSchema: {
      grupo: z.string().optional().describe("slug, nome exato ou jid do chat cujo envio deve parar"),
      ticket: z.string().optional().describe("ticket id returned by responder"),
    },
  },
  async ({ grupo, ticket }) => {
    try {
      if (!grupo && !ticket) return fail("passe grupo ou ticket");
      let jid: string | undefined;
      let label = ticket ?? "";
      if (grupo) {
        const d = await resolveDestino(grupo);
        if (!d.jid) return fail(`destination not found: ${grupo}`);
        jid = d.jid;
        label = d.label;
      }
      const r = await dsCancelarEnvio(ticket ? { ticket } : { jid });
      return ok(
        { destino: label, jid, cancelado: r.cancelado, ...(r.ticket ? { ticket: r.ticket } : {}), ...(r.enviados !== undefined ? { enviados: r.enviados } : {}) },
        r.cancelado
          ? `Delivery ${r.ticket ?? ""}${grupo ? ` for "${label}"` : ""} cancelled (${r.enviados ?? 0} bubble(s) had already gone out) — check with ler_mensagens.`
          : `No scheduled or in-progress delivery${grupo ? ` for "${label}"` : ` with ticket ${ticket}`} (it already finished or never started).`,
      );
    } catch (e) {
      return fail(e instanceof Error ? e.message : "collector offline?");
    }
  },
);

server.registerTool(
  "liberar_anti_flood",
  {
    description:
      "Releases automatic sending in a chat the anti-flood blocked (refusal with rule 'bloqueado'). " +
      "Use when the operator asks, or when the 'bloqueado' refusal arrives and you have something legitimate to reply: " +
      "first combine everything that is missing into a single message, then release and send that message once. " +
      "Do not release to repeat what was already refused nor in sequence in the same chat. Without grupo, lists what is blocked.",
    inputSchema: {
      grupo: z
        .string()
        .optional()
        .describe("slug, exact name or jid of the chat; 'todos' releases all; empty only lists"),
    },
  },
  async ({ grupo }) => {
    try {
      if (!grupo) {
        const r = await dsLiberarAntiFlood("__nenhum__");
        return ok(
          { bloqueados: r.bloqueados },
          r.bloqueados.length
            ? `Bloqueados: ${r.bloqueados.map((b) => b.slug ?? b.jid).join(", ")}.`
            : "Nenhum chat bloqueado pelo anti-flood.",
        );
      }
      let alvo = grupo;
      let label = grupo;
      if (grupo.trim().toLowerCase() !== "todos") {
        const d = await resolveDestino(grupo);
        if (!d.jid) return fail(`destination not found: ${grupo}`);
        alvo = d.jid;
        label = d.label;
      }
      const r = await dsLiberarAntiFlood(alvo);
      return ok(
        { liberados: r.liberados, bloqueados: r.bloqueados },
        r.liberados.length
          ? `Anti-flood released in ${r.liberados.join(", ")}. The pacing rules still apply: send a single message.`
          : `"${label}" was not blocked.`,
      );
    } catch (e) {
      return fail(e instanceof Error ? e.message : "collector offline?");
    }
  },
);

server.registerTool(
  "status_envio",
  {
    description:
      "State of a humanized delivery: by chat (grupo) or by ticket. Returns state (agendado/entregando/" +
      "entregue/cancelado/interrompido), reason, bubbles sent/total and forecast. Use after 'responder' to know if " +
      "the message already went out: 'entregando 0/N' for a few minutes is the human pace, not a hang. Pass grupo OR ticket; " +
      "to cancel, 'cancelar_envio'.",
    inputSchema: {
      grupo: z.string().optional().describe("slug, exact name or jid"),
      ticket: z.string().optional().describe("ticket id returned by responder"),
    },
  },
  async ({ grupo, ticket }) => {
    try {
      if (!grupo && !ticket) return fail("passe grupo ou ticket");
      let jid: string | undefined;
      if (!ticket && grupo) {
        const d = await resolveDestino(grupo);
        if (!d.jid) return fail(`destination not found: ${grupo}`);
        jid = d.jid;
      }
      const e = await dsStatusEntrega(ticket ? { ticket } : { jid });
      if (!e) return ok({ entrega: null }, "Nenhuma entrega registrada pra esse chat/ticket.");
      return ok({ entrega: e }, descreverEntrega(e));
    } catch (e) {
      return fail(e instanceof Error ? e.message : "collector offline?");
    }
  },
);

server.registerTool(
  "editar_mensagem",
  {
    description:
      "Edits a message ALREADY SENT by you/the AI (WhatsApp marks it 'edited'). Use to fix " +
      "an error or update info in a recent msg. Only works on OWN messages (fromMe) — WARNING: " +
      "messages the OPERATOR sent from their phone are also fromMe (same account) and are editable by " +
      "this tool. So NEVER choose the msgId by position ('the last one'): get it via ler_mensagens and " +
      "CHECK that the target msg's text is exactly what you want to replace before calling. " +
      "CONFIRMATION: same convention as responder — in 'confirmar' mode, show the new text and wait for " +
      "OK before calling.",
    inputSchema: {
      grupo: z.string().describe("group/DM slug, exact name, OR jid"),
      msgId: z.string().describe("id of the message to edit (from ler_mensagens)"),
      texto: z.string().describe("complete NEW text (replaces the previous one)"),
      operador_pediu: OPERADOR_PEDIU,
    },
  },
  async ({ grupo, msgId, texto, operador_pediu }) => {
    try {
      const { ctx, modo, trava } = await contextoDoChat(grupo);
      const travado = recusaAutonoma(modo, trava, "editado", operador_pediu === true);
      if (travado) return travado;
      const rev = revisar({ ...ctx, agora: new Date(), baloes: [texto.trim()] });
      if (!rev.ok) return fail(`review refused (${rev.resumo}); nothing was edited. Suggestions: ${rev.sugestoes.join("; ")}.`);
      const { jid, label } = await resolveDestino(grupo);
      if (!jid) return fail(`destination not found: ${grupo}`);
      await dsEditMessage(jid, msgId, texto);
      return ok({ destino: label, msgId }, `Mensagem editada em "${label}".`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "collector offline?");
    }
  },
);

server.registerTool(
  "reagir",
  {
    description:
      "Reacts to a message with an emoji (👍, ❤️, 😂...). Sometimes the human reply is ONLY a reaction — " +
      "prefer that to an 'ok!' bubble when it fits. An empty emoji ('') REMOVES the reaction. The msgId comes from " +
      "ler_mensagens. The tool resolves the full key (author/fromMe) on its own from the history — " +
      "manual participant/fromMe only as a rare override.",
    inputSchema: {
      grupo: z.string().describe("group/DM slug, exact name, OR jid"),
      msgId: z.string().describe("target message id (from ler_mensagens)"),
      emoji: z.string().describe("reaction emoji; '' removes"),
      participant: z.string().optional().describe("rare override: jid of the msg author"),
      fromMe: z.boolean().optional().describe("rare override: true if the target msg is the collector's"),
    },
  },
  async ({ grupo, msgId, emoji, participant, fromMe }) => {
    try {
      const destino = await resolveDestino(grupo);
      const { jid, label } = destino;
      if (!jid) return fail(`destination not found: ${grupo}`);
      // The reaction key needs fromMe (and, in a group, the author participant) —
      // without them WhatsApp silently drops the reaction on the device. The
      // history knows whose msg it is, so we resolve it here instead of requiring it
      // from the caller. Manual override only when the caller passes it explicitly.
      if (participant === undefined && fromMe === undefined) {
        const slug = pastaDoChat(destino, grupo);
        const alvo = alvoDaReacao((await mensagensDaConversa(slug)).msgs, msgId);
        if (!alvo.found) {
          return fail(
            `message ${msgId} not found in the history of "${label}" (folder ${slug}); ` +
              "check the msgId in ler_mensagens — a reaction with an incomplete key would be discarded by WhatsApp",
          );
        }
        fromMe = alvo.fromMe;
        participant = alvo.participant;
      }
      await dsReact(jid, msgId, emoji, participant, fromMe);
      return ok({ destino: label, msgId, emoji }, emoji ? `Reaction ${emoji} sent.` : "Reaction removed.");
    } catch (e) {
      return fail(e instanceof Error ? e.message : "collector offline?");
    }
  },
);

server.registerTool(
  "editar_perfil",
  {
    description:
      "Edits the operator's WhatsApp PROFILE: name, about/status and/or photo. " +
      "Pass only the fields you want to change. 'foto' is an absolute image path OR the mediaPath of a received message. " +
      "CONFIRMATION: the profile is PUBLIC (every contact sees it). You MUST show the operator what will change and get the OK BEFORE calling — " +
      "same convention as 'responder'. It is not a code lock; do not bypass it. " +
      "LIMIT: catalog, location, link and official hours of the business are read-only on WhatsApp (not editable from here).",
    inputSchema: {
      nome: z.string().optional().describe("new profile name (push name)"),
      recado: z.string().optional().describe("new about/status text of the profile"),
      foto: z
        .string()
        .optional()
        .describe("absolute path of an image OR relative mediaPath (of a received message)"),
    },
  },
  async ({ nome, recado, foto }) => {
    if (!nome && !recado && !foto) {
      return fail("nada para editar: passe nome, recado e/ou foto");
    }
    const aplicado: string[] = [];
    try {
      const picturePath = foto ? (ehCaminhoAbsoluto(foto) ? foto : safeDataPath(foto)) : undefined;
      await dsEditarPerfil({
        name: nome,
        status: recado,
        picturePath,
      });
      if (nome) aplicado.push("nome");
      if (recado) aplicado.push("recado");
      if (foto) aplicado.push("foto");
      return ok({ aplicado }, `Perfil atualizado (${aplicado.join(", ")}).`);
    } catch (e) {
      const falha = e instanceof Error ? e.message : "collector offline?";
      return fail(
        aplicado.length
          ? `parcial — aplicado: ${aplicado.join(", ")}; falhou no resto: ${falha}`
          : falha,
      );
    }
  },
);

server.registerTool(
  "marcar_resolvido",
  {
    description:
      "Takes a chat (group or DM) off the pending queue by marking it resolved up to a moment: a client message that " +
      "arrives AFTER sends it back to the queue. Sends nothing and does not notify the client. Without 'ate', uses now. To stop alerting " +
      "the chat for good, use 'silenciar_grupo'.",
    inputSchema: {
      grupo: z.string().describe("group slug (from listar_grupos)"),
      ate: z
        .string()
        .optional()
        .describe("ISO timestamp 'resolved up to here'; default = now"),
    },
  },
  async ({ grupo, ate }) => {
    try {
      const iso = ate ?? new Date().toISOString();
      await dsSetResolved(grupo, iso);
      return ok({ grupo, ate: iso }, `Group "${grupo}" marked as resolved until ${iso}.`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao marcar resolvido");
    }
  },
);

server.registerTool(
  "silenciar_grupo",
  {
    description:
      "Mutes (true) or unmutes (false) a chat, group or DM: messages keep being collected and readable, but the chat " +
      "leaves the pending queue and does not alert. Use for an announcement group or a conversation that needs no reply. Reversible. To take it " +
      "off the queue only until now (it returns if the client writes), use 'marcar_resolvido'.",
    inputSchema: {
      grupo: z.string().describe("group slug (from listar_grupos)"),
      silenciar: z.boolean().describe("true = mute; false = unmute"),
    },
  },
  async ({ grupo, silenciar }) => {
    try {
      await dsSetMuted(grupo, silenciar);
      return ok({ grupo, silenciado: silenciar }, `Grupo "${grupo}" ${silenciar ? "silenciado" : "dessilenciado"}.`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao silenciar grupo");
    }
  },
);

server.registerTool(
  "anotar",
  {
    description:
      "Saves the free-form note (mini-CRM) of a chat, REPLACING the previous one entirely: to append, read first with " +
      "'ler_notas'. Use for context that is not in the messages (agreements, contacts, client preferences). " +
      "Stays only in the panel, the client does not see it. An empty note deletes it.",
    inputSchema: {
      grupo: z.string().describe("group slug (from listar_grupos)"),
      nota: z.string().describe("note text; empty removes the entry"),
    },
  },
  async ({ grupo, nota }) => {
    try {
      await dsSetNote(grupo, nota);
      return ok({ grupo, removida: nota.trim() === "" }, `Nota do grupo "${grupo}" salva.`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao anotar");
    }
  },
);

server.registerTool(
  "ler_notas",
  {
    description: "Reads the free-form notes (mini-CRM) saved with 'anotar'. With 'grupo', only that chat's; without, all. Read-only.",
    inputSchema: {
      grupo: z.string().optional().describe("slug to restrict to one group"),
    },
  },
  async ({ grupo: grupoPedido }) => {
    try {
      const { notes } = await dsTriage();
      if (grupoPedido) {
        const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
        return text({ ...(nota_slug ? { nota_slug } : {}), grupo: grupoPedido, nota: notes[grupo] ?? null });
      }
      return text({ notas: notes });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao ler notas");
    }
  },
);

server.registerTool(
  "alertar_chat",
  {
    description:
      "Turns the MAC NOTIFICATION (for the human) on/off when a client message arrives in a chat — " +
      "group OR DM — by slug. It does NOT wake the agent nor make Claude react on its own: it is only a screen " +
      "notice for the operator. (For the AGENT to be woken by a new message — monitor/autonomous mode — arm " +
      "a Monitor on `data/<slug>/messages.jsonl`, see CLAUDE.md.) Opt-in per conversation. After being " +
      "notified, use `novidades` to pull what arrived.",
    inputSchema: {
      grupo: z.string().describe("group or DM slug (from listar_grupos; DM = dm-<id>)"),
      ativar: z.boolean().describe("true = starts notifying you; false = stops"),
    },
  },
  async ({ grupo, ativar }) => {
    try {
      await dsSetAlert(grupo, ativar);
      return ok({ grupo, alertando: ativar }, `Alerta de "${grupo}" ${ativar ? "ligado" : "desligado"}.`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao definir alerta");
    }
  },
);

server.registerTool(
  "definir_modo",
  {
    description:
      "Sets whether a chat is in AUTONOMOUS mode (the AI sends without confirming) or CONFIRM (default: the AI " +
      "shows the text and waits for the operator's OK before sending). Persisted per chat — you turn it on once and " +
      "it holds until turned off, with no need to re-agree on every msg. `responder` reads this mode. It is a " +
      "convention respected by the AI, not a code lock. It is the SAME switch as the panel copilot's " +
      "'Auto-send': with the chat's copilot on, 'autonomo' makes the panel reply by itself " +
      "(DM: every message; group: only when the account is mentioned or quoted), through the same path as responder " +
      "(review, anti-flood, human latency). If you also serve this chat, run ler_mensagens before " +
      "replying: the panel may have answered already. It also turns on the chat's triage agent " +
      "(agente: off/issue/pr) and picks the executor (claude/copilot).",
    inputSchema: {
      grupo: z.string().describe("group or DM slug (from listar_grupos; DM = dm-<id>)"),
      autonomo: z
        .boolean()
        .optional()
        .describe("true = AI sends directly; false = back to the default 'confirm first'; absent = leave as is"),
      typos: z
        .boolean()
        .optional()
        .describe(
          "turns on/off a deliberate typo (rare, ~3%) fixed with a '*word' bubble — humanization; default OFF",
        ),
      latencia_maxima_s: z
        .number()
        .int()
        .positive()
        .nullable()
        .optional()
        .describe("cap (seconds) on the human latency of this chat's deliveries; null = default (4 h)"),
      agente: z
        .enum(["off", "issue", "pr"])
        .optional()
        .describe(
          "chat triage agent: off (does not read), issue (creates an issue and waits for your ok), pr (issue goes out already flagged for the executor)",
        ),
      executor: z
        .enum(["claude", "copilot"])
        .optional()
        .describe("who runs the approved issue; default claude"),
    },
  },
  async ({ grupo, autonomo, typos, agente, executor, latencia_maxima_s }) => {
    try {
      if (autonomo !== undefined) await dsSetAutonomo(grupo, autonomo);
      if (typos !== undefined) await dsSetTypos(grupo, typos);
      if (latencia_maxima_s !== undefined) await dsSetLatenciaMaxima(grupo, latencia_maxima_s);
      const triagem = await dsTriage().catch(() => null);
      const chave = slugify(grupo);
      const auto_envio_pelo_painel = triagem ? triagem.autonomo?.[chave] === true && triagem.copilot?.[chave] === true : undefined;
      if (agente !== undefined) await dsSetAgente(grupo, agente);
      if (executor !== undefined) await dsSetExecutor(grupo, executor);
      const partes: string[] = [];
      if (autonomo !== undefined) partes.push(`modo ${autonomo ? "AUTÔNOMO" : "CONFIRMAR"}`);
      if (agente !== undefined) partes.push(`agente ${agente}`);
      if (executor !== undefined) partes.push(`executor ${executor}`);
      if (typos !== undefined) partes.push(`typos ${typos ? "on" : "off"}`);
      if (latencia_maxima_s !== undefined) partes.push(`max latency ${latencia_maxima_s === null ? "default" : `${latencia_maxima_s} s`}`);
      return ok(
        { grupo, modo: autonomo === undefined ? undefined : autonomo ? "autonomo" : "confirmar", typos, agente, executor, latencia_maxima_s, auto_envio_pelo_painel },
        partes.length ? `"${grupo}": ${partes.join(", ")}.` : `"${grupo}": nada alterado.`,
      );
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao definir modo");
    }
  },
);

server.registerTool(
  "novidades",
  {
    description:
      "Pulls the new messages from chats flagged with an alert since the last time you looked, and marks them as seen. " +
      "To see who is waiting across all chats without marking anything, use 'caixa_de_entrada'. " +
      "FILTERS only CLIENT messages (drops yours and the team's) — in an internal group this may " +
      "come back empty even with new msgs; in that case the return has `ignoradas_por_papel` and a note " +
      "suggesting ler_mensagens. Use when notified of a new message. Advances the checkpoint (does not " +
      "repeat next time) unless marcar=false. With 'grupo', restricts to one chat.",
    inputSchema: {
      grupo: z.string().optional().describe("slug to restrict to one chat; absent = all alerted ones"),
      marcar: z
        .boolean()
        .optional()
        .describe("default true (advances the checkpoint); false = just peeks, does not mark as seen"),
    },
  },
  async ({ grupo, marcar }) => {
    try {
      const triage = await dsTriage();
      const alertados = grupo
        ? [grupo]
        : Object.keys(triage.alertar).filter((s) => triage.alertar[s]);
      if (alertados.length === 0) {
        return text({ chats: [], total: 0, nota: "Nenhum chat com alerta ligado (use alertar_chat)." });
      }
      const [c, seen] = await Promise.all([contacts(), dsAgentSeen()]);
      const chats: unknown[] = [];
      const updates: Record<string, string> = {};
      let total = 0;
      let ignoradas = 0;
      for (const slug of alertados) {
        const msgs = await dsGroupMessages(slug);
        const { mensagens, latest, ignoradasNaoCliente } = selectNew(msgs, seen[slug], c);
        if (latest) updates[slug] = latest;
        ignoradas += ignoradasNaoCliente;
        if (mensagens.length === 0) continue;
        total += mensagens.length;
        chats.push({
          grupo: slug,
          nome: msgs.at(-1)?.group ?? slug,
          novas: mensagens.length,
          mensagens: mensagens.slice(-30), // display cap
        });
      }
      if (marcar !== false) await dsSetAgentSeen(updates);
      // A silent empty result was friction: distinguish "nothing new" from "there was something new
      // but I filtered it all by role" (common in an internal group where everyone is team).
      if (total === 0 && ignoradas > 0) {
        return text({
          chats: [],
          total: 0,
          ignoradas_por_papel: ignoradas,
          nota: `${ignoradas} new msg(s), but none from a client (they are from team/you). To see them anyway, use ler_mensagens.`,
        });
      }
      return text({ chats, total });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao buscar novidades");
    }
  },
);

server.registerTool(
  "etiquetar",
  {
    description:
      "Sets the LABELS of a chat (company/contract/personal — e.g. 'Company A', 'Freelance'). " +
      "It is the tag saying which work context that group/contact belongs to — use it to know WHO " +
      "you are talking to before drafting. An empty list removes all. To READ the labels of all chats, " +
      "use estado_triagem (`etiquetas` field).",
    inputSchema: {
      grupo: z.string().describe("group or DM slug (from listar_grupos; DM = dm-<id>)"),
      etiquetas: z
        .array(z.string())
        .describe("complete list of the chat's labels (replaces the current ones; [] removes)"),
    },
  },
  async ({ grupo, etiquetas }) => {
    try {
      await dsSetEtiquetas(grupo, etiquetas);
      return ok({ grupo, etiquetas }, `Etiquetas de "${grupo}": ${etiquetas.join(", ") || "(nenhuma)"}.`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao etiquetar");
    }
  },
);

server.registerTool(
  "definir_contrato",
  {
    description:
      "Sets a chat's commercial state: estado (ativo/encerrado/pausado/sem), start and end (YYYY-MM-DD), " +
      "monthly value and note. Only the fields passed change. The dashboard crosses this with activity to flag " +
      "a client too active for the contract, upcoming renewal and cost per delivery. To read, use the dashboard tool. " +
      "limite_mensagens = client messages in 30 days the plan allows (null removes the limit); above it the dashboard flags acima-do-contrato.",
    inputSchema: {
      grupo: z.string().describe("group or DM slug"),
      estado: z.enum(["ativo", "encerrado", "pausado", "sem"]).optional(),
      inicio: z.string().nullable().optional().describe("YYYY-MM-DD ou null"),
      fim: z.string().nullable().optional().describe("YYYY-MM-DD ou null"),
      valorMensal: z.number().nullable().optional().describe("reais per month, or null"),
      limite_mensagens: z
        .number()
        .int()
        .min(1)
        .nullable()
        .optional()
        .describe("client messages in 30 days the plan allows (integer ≥ 1); null removes the limit"),
      nota: z.string().optional(),
    },
  },
  async ({ grupo, ...args }) => {
    try {
      const contrato = await dsSetContrato(grupo, patchDaTool(args));
      return ok({ grupo, contrato }, `Contract of "${grupo}": ${contrato.estado}${contrato.fim ? ` until ${contrato.fim}` : ""}.`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao definir contrato");
    }
  },
);

server.registerTool(
  "registrar_feature",
  {
    description:
      "Records a feature DELIVERED to a client (call when finishing a delivery). Feeds the dashboard's " +
      "per-client delivery counter. If you pass `ref` (PR/issue URL) and it is already recorded in THIS " +
      "chat, it is not duplicated (the same ref in another client is another delivery). Merged PRs that close triage " +
      "issues are added automatically; use this tool for what did not go through a PR.",
    inputSchema: {
      grupo: z.string().describe("client's group or DM slug"),
      nome: z.string().describe("short name of the feature"),
      ref: z.string().optional().describe("PR, issue or commit URL (optional; deduplicates)"),
    },
  },
  async ({ grupo, nome, ref }) => {
    try {
      const r = await dsRegistrarFeature({ slug: grupo, nome, ref: ref ?? null, origem: "mcp", por: "mcp" });
      return ok(
        { grupo, feature: r.feature, duplicada: r.duplicada },
        r.duplicada ? `Already recorded: "${r.feature.nome}" (${r.feature.em}).` : `Delivery recorded for "${grupo}": ${nome}.`,
      );
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao registrar entrega");
    }
  },
);

server.registerTool(
  "dashboard",
  {
    description:
      "Business view per client: 30 d activity, contract, 30 d/total deliveries, messages and value per delivery, " +
      "and SIGNALS (encerrado-ativo, sem-contrato-ativo, pausado-ativo, renovacao-30d, sem-entrega-30d) with a sentence " +
      "explaining each one. Use it to answer 'who is too active for the contract', 'who renews this month', " +
      "'how many deliveries client X received'. `so_sinais: true` returns only the rows with a signal. Contracts and " +
      "deliveries reflect immediately; message activity can lag by up to 60 s.",
    inputSchema: {
      so_sinais: z.boolean().optional().describe("true = only clients with some signal"),
    },
  },
  async ({ so_sinais }) => {
    try {
      const d = await dsDashboard();
      const linhas = (so_sinais ? d.linhas.filter((l) => l.sinais.length > 0) : d.linhas).map((l) => ({
        ...l,
        sinais_explicados: l.sinais.map((s) => `${s}: ${explicarSinal(s)}`),
      }));
      return text({ geradoEm: d.geradoEm, totais: d.totais, linhas });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao montar dashboard");
    }
  },
);

server.registerTool(
  "caixa_de_entrada",
  {
    description:
      "Who is waiting for a reply and on which project, across all collected chats (the operator does not need to " +
      "open WhatsApp). Use for 'who messaged me?', 'is any client waiting?', 'what happened today?'. " +
      "Each item carries the chat, the `projeto` (client, repo folder and GitHub, when the chat is linked) and, if " +
      "someone is waiting, `esperando` (who, preview, since when, how long); pending ones come first, whoever has " +
      "waited longest on top. Waiting = the last utterance is from a client (or they mentioned you) and nobody from the " +
      "account replied afterwards; a muted or resolved chat is excluded. Read-only: it marks nothing as " +
      "seen (unlike `novidades`). `todos: true` includes the chats where a client wrote since `desde` " +
      "even if already answered, with `do_cliente_desde`. A conversation the client closed (\"ok\", \"combinado\", " +
      "\"valeu\", sticker) is excluded: only the count comes in `encerrados`. A wait whose last client utterance " +
      "is older than `dias` (default 7) comes summarized in `antigos` (name and time). When answering the operator, group " +
      "by project, say in one line what each one wants and drop what is merely social; cite the " +
      "`antigos` in one line. In a repository linked to a chat (`.claude/whatsapp.json`, wa-link block in " +
      "CLAUDE.md), pass `grupos` with its slug(s) instead of reading the whole inbox; for 'any new message?' " +
      "this tool is enough, and `ler_mensagens` (much more expensive) only comes in if you need the content. If `avisos` " +
      "(AI service failing) comes back, show it BEFORE everything, one line each. Show the Brasília date and time of the last message (`ultima_brt`) with how " +
      "long ago relative to `agora_brt` (e.g. \"28/10 09:34, 2h ago\"). To read the conversation, `ler_mensagens(grupo)`.",
    inputSchema: {
      todos: z.boolean().optional().describe("default false = only who awaits a reply; true = also what moved since `desde`"),
      desde: z.string().optional().describe("ISO (e.g. 2026-10-28T09:00:00-03:00); only in todos mode; default = last 24 h"),
      grupos: z.array(z.string()).optional().describe("slugs to restrict to"),
      dias: z.number().int().positive().optional().describe("default 7: a wait older than this goes to `antigos`"),
    },
  },
  async ({ todos, desde, grupos, dias }) => {
    try {
      if (desde && Number.isNaN(Date.parse(desde))) return fail("desde precisa ser uma data ISO");
      const c = await dsCaixaEntrada({
        todos: todos === true,
        ...(desde ? { desde: new Date(desde).toISOString() } : {}),
        ...(grupos?.length ? { grupos } : {}),
        ...(dias ? { dias } : {}),
      });
      const esperando = c.itens.filter((i) => i.esperando).length;
      // The cloud brings the health of what runs there; posture and video run here in the MCP.
      const avisos = [...new Set([...(await lerAvisosDeSaude()), ...(c.avisos ?? [])])];
      return text({
        ...(avisos.length ? { avisos } : {}),
        ...c,
        esperando,
        ...(c.total === 0 ? { nota: c.modo === "pendentes" ? "Nobody waiting for a reply." : "No client wrote in this period." } : {}),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao montar a caixa de entrada");
    }
  },
);

server.registerTool(
  "estado_triagem",
  {
    description:
      "Returns the whole triage state (resolved/muted/notes/lastSeen/copilot/alertar/autonomo/etiquetas/agente/executor) so the " +
      "AI knows what was already handled, which chats it follows (copilot), which ones alert, and the send mode " +
      "of each (autonomo: true = sends directly; absent = confirm first). `auto_envio_ativo` lists the chats where the " +
      "panel replies by itself (autonomo + copilot on; in a group only when the account is mentioned or quoted). " +
      "Client contract is not returned here: it lives in the dashboard and definir_contrato tools.",
    inputSchema: {},
  },
  async () => {
    try {
      const t = await dsTriage();
      const auto_envio_ativo = Object.keys(t.autonomo ?? {}).filter((slug) => t.autonomo[slug] === true && t.copilot?.[slug] === true);
      return text({ ...t, auto_envio_ativo });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao ler triagem");
    }
  },
);

const AVISO_CONVIDADOS =
  "GUESTS: Google sends the invite email immediately. Only include guests when the operator asks, " +
  "and first show them the event (title, when, who) and wait for the OK. Without guests, nobody receives anything.";

server.registerTool(
  "agenda_ver",
  {
    description:
      "Reads the operator's Google Calendar (all the account's calendars) in a date window; default today through 7 days ahead. " +
      "Each event carries `agenda` and `id` (use in agenda_editar/agenda_apagar) and `hora_brt` in Brasília time; `organizador` = someone else's meeting, which only they can change. " +
      "Disconnected = an error asking to reconnect at /agenda in the panel.",
    inputSchema: {
      de: z.string().optional().describe("start: YYYY-MM-DD or ISO date-time (no timezone = Brasília)"),
      ate: z.string().optional().describe("exclusive end: YYYY-MM-DD or ISO date-time; at most 62 days after `de`"),
      agendas: z.array(z.string()).optional().describe("calendar ids to filter; omitted = all"),
    },
  },
  async ({ de, ate, agendas }) => {
    try {
      const inicio = de ?? diaBrt(Date.now());
      const fim = ate ?? somarDias(inicio.slice(0, 10), 7);
      const [estado, eventos] = await Promise.all([dsAgendaEstado(), dsAgendaEventos(inicio, fim, agendas)]);
      const nomes = new Map(estado.agendas.map((a) => [a.id, a.nome]));
      return text({
        conta: estado.email,
        de: inicio,
        ate: fim,
        total: eventos.length,
        eventos: eventos.map((ev) => resumoParaIa(ev, nomes.get(ev.agenda))),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao ler a agenda");
    }
  },
);

server.registerTool(
  "agenda_marcar",
  {
    description:
      "Creates an event on the operator's Google Calendar. Only schedule what was actually agreed (clear date and time) or what " +
      `the operator asked for. ${AVISO_CONVIDADOS} Returns the created event with \`id\`, \`agenda\`, \`hora_brt\`, \`link\` and the Meet link.`,
    inputSchema: {
      titulo: z.string().describe("event title"),
      inicio: z.string().describe("ISO date-time (no timezone = Brasília) or YYYY-MM-DD with dia_inteiro"),
      fim: z.string().optional().describe("end; without it duracao_min applies"),
      duracao_min: z.number().int().optional().describe("duration in minutes when there is no end; default 30"),
      dia_inteiro: z.boolean().optional().describe("true = all-day event"),
      agenda: z.string().optional().describe("calendar id; default the primary one"),
      descricao: z.string().optional(),
      local: z.string().optional(),
      convidados: z.array(z.string()).optional().describe("emails; Google sends an email invite"),
      meet: z.boolean().optional().describe("true = creates a Google Meet link"),
    },
  },
  async ({ titulo, inicio, fim, duracao_min, dia_inteiro, agenda, descricao, local, convidados, meet }) => {
    try {
      const ev = await dsAgendaCriar({
        titulo,
        inicio,
        fim,
        duracaoMin: duracao_min,
        diaInteiro: dia_inteiro,
        agenda,
        descricao,
        local,
        convidados,
        meet,
      });
      return text({ criado: resumoParaIa(ev) });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao criar o evento");
    }
  },
);

server.registerTool(
  "agenda_editar",
  {
    description:
      "Changes an event (only the fields passed). A start without an end keeps the duration. `convidados` REPLACES the list. " +
      `${AVISO_CONVIDADOS} On a recurring event, changes only this occurrence.`,
    inputSchema: {
      agenda: z.string().describe("calendar id (from agenda_ver)"),
      id: z.string().describe("event id (from agenda_ver)"),
      titulo: z.string().optional(),
      inicio: z.string().optional(),
      fim: z.string().optional(),
      duracao_min: z.number().int().optional(),
      dia_inteiro: z.boolean().optional(),
      descricao: z.string().optional().describe("'' clears"),
      local: z.string().optional().describe("'' clears"),
      convidados: z.array(z.string()).optional().describe("complete new list of emails"),
      meet: z.boolean().optional().describe("true = creates a Meet link if there is none yet"),
    },
  },
  async ({ agenda, id, titulo, inicio, fim, duracao_min, dia_inteiro, descricao, local, convidados, meet }) => {
    try {
      const ev = await dsAgendaEditar(agenda, id, {
        titulo,
        inicio,
        fim,
        duracaoMin: duracao_min,
        diaInteiro: dia_inteiro,
        descricao,
        local,
        convidados,
        meet,
      });
      return text({ editado: resumoParaIa(ev) });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao editar o evento");
    }
  },
);

server.registerTool(
  "agenda_apagar",
  {
    description:
      "Deletes an event from Google Calendar. Only delete what the operator explicitly asked for. If the event has guests, " +
      "Google notifies them of the cancellation by email.",
    inputSchema: {
      agenda: z.string().describe("calendar id (from agenda_ver)"),
      id: z.string().describe("event id (from agenda_ver)"),
    },
  },
  async ({ agenda, id }) => {
    try {
      await dsAgendaApagar(agenda, id);
      return text({ ok: true, apagado: id });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao apagar o evento");
    }
  },
);

server.registerTool(
  "gerar_voz",
  {
    description:
      "Generates the operator's voice skill (how they write on WhatsApp) by measuring the messages they typed themselves in the " +
      "collector history: bubble size, punctuation, abbreviations, form of address, openings, emoji, laughter and " +
      "real examples per situation, split into work and personal mode. What automation sent is left out (`origem` field; " +
      "WhatsApp Web and messages without origem only count before the first automatic send). " +
      "Use when the operator asks to create or update their voice, or when the voice skill is still the template with " +
      "placeholders. Returns `skill` (the full SKILL.md), `resumo` and `triagem` (each chat, score and mode). Show the " +
      "summary and the triage to the operator; if they say a chat is in the wrong mode, call again with `trabalho`/" +
      "`pessoal`. Then save `skill` to ~/.claude/skills/<name>/SKILL.md (and ~/.agents/skills/<name>/ for Codex/" +
      "Qwen; in Antigravity, in a local plugin) and, if the name is not voz-do-operador, set WAC_SKILL_VOZ=<name> in " +
      "this MCP's env. Never publish the skill: the examples are real conversations. Only reads the history.",
    inputSchema: {
      antes: z.string().optional().describe("ISO: account messages WITHOUT origem only count before this date (the date automation started sending). Default: the first recorded automatic send"),
      trabalho: z.array(z.string()).optional().describe("slugs that go to work mode, overriding the score"),
      pessoal: z.array(z.string()).optional().describe("slugs that go to personal mode (friends and family), overriding the score"),
      minimo: z.number().int().positive().optional().describe("minimum messages from the person for a chat to be included (default 25)"),
      nome: z.string().optional().describe("name of the generated skill, kebab-case (default voz-do-operador)"),
    },
  },
  async ({ antes, trabalho, pessoal, minimo, nome }) => {
    try {
      if (antes && Number.isNaN(Date.parse(antes))) return fail("antes precisa ser uma data ISO");
      if (nome && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(nome)) return fail("nome precisa ser kebab-case");
      const r = await dsGerarVoz({
        ...(antes ? { antes: new Date(antes).toISOString() } : {}),
        ...(trabalho?.length ? { trabalho } : {}),
        ...(pessoal?.length ? { pessoal } : {}),
        ...(minimo ? { minimo } : {}),
        ...(nome ? { nome } : {}),
      });
      return text(r);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao gerar a voz");
    }
  },
);

/**
 * HTTP mode (remote MCP, e.g. the claude.ai connector): listens only on 127.0.0.1 and
 * is exposed by the panel at /mcp, which authenticates (OAuth) and forwards the scope in the
 * `x-wac-escopo` header ("envio" = everything; anything else = read-only).
 * Stateless: one server and one transport per request.
 */
async function servirHttp(porta: number) {
  const { createServer } = await import("node:http");
  const { StreamableHTTPServerTransport } = await import(
    "@modelcontextprotocol/sdk/server/streamableHttp.js"
  );
  const erro = (res: import("node:http").ServerResponse, status: number, mensagem: string) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: mensagem }, id: null }));
  };
  createServer(async (req, res) => {
    if ((req.url ?? "").split("?")[0] !== "/mcp") return erro(res, 404, "Not found.");
    if (req.method !== "POST") {
      res.setHeader("allow", "POST");
      return erro(res, 405, "Method not allowed.");
    }
    const s = novoServidor(req.headers["x-wac-escopo"] !== "envio");
    const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void t.close();
      void s.close();
    });
    try {
      await s.connect(t);
      await t.handleRequest(req, res);
    } catch (err) {
      process.stderr.write(`MCP HTTP: ${err instanceof Error ? err.message : err}\n`);
      if (!res.headersSent) erro(res, 500, "Internal server error.");
    }
  }).listen(porta, "127.0.0.1", () => {
    process.stderr.write(`MCP HTTP em 127.0.0.1:${porta}/mcp\n`);
  });
}

async function main() {
  const porta = Number(process.env.WAC_MCP_HTTP_PORT);
  if (Number.isInteger(porta) && porta > 0) return servirHttp(porta);
  startOrcaRemoteRelayLoop();
  await novoServidor().connect(new StdioServerTransport());
}

main().catch((err) => {
  process.stderr.write(`MCP server falhou: ${err instanceof Error ? err.message : err}\n`);
  process.exit(1);
});
