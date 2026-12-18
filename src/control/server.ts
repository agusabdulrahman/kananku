import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import type { AntiFlood } from '../app/anti-flood.js';
import type { Regime } from '../app/anti-flood-core.js';
import { env } from '../config/env.js';
import type { MetaEnvio, OutboundMedia } from '../core/message.js';
import type { WhatsAppGateway } from '../core/ports.js';
import { type FilaEnvio, resumoTicket } from '../humano/fila.js';
import { RecusaEnvio } from '../humano/fila-core.js';
import { logger } from '../logger.js';
import { slugify } from '../storage/paths.js';
import { criarResolvedorDeJid, NumeroInexistente } from '../whatsapp/jid-canonico.js';
import { DownloadError, downloadPublicUrl } from './safe-url.js';

/** Download cap of /send-media-url (16 MB) — avoids blowing up the container's RAM. */
const MAX_MEDIA_URL_BYTES = 16 * 1024 * 1024;

/** `decodeURIComponent` that returns null instead of throwing on a malformed escape (`%E0`). */
function decodificar(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** True if `path` (resolved) is inside any allowed directory. */
function isWithin(path: string, allowedDirs: string[]): boolean {
  const abs = resolve(path);
  return allowedDirs.some((dir) => abs === dir || abs.startsWith(dir + sep));
}

/** Stamp of who sent from the panel (a person, or its AI auto-send); anything else is ignored. */
function metaDoCorpo(b: { ator?: unknown; usuario?: unknown }): MetaEnvio | undefined {
  if (b.ator === 'ia') return { ator: 'ia', usuario: 'ai' };
  return b.ator === 'painel' && typeof b.usuario === 'string' && b.usuario
    ? { ator: 'painel', usuario: b.usuario }
    : undefined;
}

/** Only a PERSON in the panel gets the human anti-flood regime; the AI auto-send is automation. */
function regimeDoCorpo(b: { ator?: unknown; usuario?: unknown }): Regime {
  return metaDoCorpo(b)?.ator === 'painel' ? 'painel' : 'automacao';
}

interface SendBody {
  jid?: string;
  text?: string;
  mentions?: string[];
  humano?: boolean;
  ator?: string;
  usuario?: string;
  slug?: string;
  typos?: boolean;
  umBalao?: boolean;
  /** Explicit bubbles (one item = one bubble); `text` becomes optional. */
  baloes?: string[];
  urgencia?: 'agora' | 'normal' | 'calma';
  /** id of the received message to quote in the 1st bubble. */
  citar?: string;
  /** true = holds the response until delivery finishes (v1 format). */
  aguardar?: boolean;
  decorrido_s?: number;
  latenciaMaxima_s?: number;
  tempoHumano_s?: number;
}

interface EditBody {
  jid?: string;
  msgId?: string;
  text?: string;
}

interface ReactBody {
  jid?: string;
  msgId?: string;
  participant?: string;
  fromMe?: boolean;
  emoji?: string;
}

interface SendMediaBody {
  ator?: string;
  usuario?: string;
  jid?: string;
  kind?: string;
  path?: string;
  caption?: string;
  fileName?: string;
  mimetype?: string;
}

interface CheckNumberBody {
  number?: string;
}

interface ProfileNameBody {
  name?: string;
}
interface ProfileStatusBody {
  status?: string;
}
interface ProfilePictureBody {
  path?: string;
}

const MEDIA_KINDS = new Set(['image', 'document', 'audio', 'video', 'gif']);

/**
 * Validates the /send-media body and builds the OutboundMedia.
 * Returns `{ error }` with the message of the first problem found.
 */
function parseOutboundMedia(
  body: SendMediaBody,
  allowedDirs: string[],
): { media: OutboundMedia } | { error: string } {
  const { jid, kind, path, caption, fileName, mimetype } = body;
  if (!jid || !kind || !path) return { error: 'jid, kind e path são obrigatórios' };
  if (!MEDIA_KINDS.has(kind)) {
    return { error: 'kind deve ser image, document, audio, video ou gif' };
  }
  // Security: the path must be inside an allowed directory (DATA_DIR / tmp).
  // Without this, any local process that reaches :4310 could exfiltrate an arbitrary file.
  if (!isWithin(path, allowedDirs)) return { error: 'path fora do diretório permitido' };
  if (!existsSync(path)) return { error: `arquivo não encontrado: ${path}` };
  switch (kind) {
    case 'image':
      return { media: { kind: 'image', path, caption } };
    case 'video':
      return { media: { kind: 'video', path, caption } };
    case 'gif':
      return { media: { kind: 'gif', path, caption } };
    case 'audio':
      return { media: { kind: 'audio', path } };
    case 'document':
      if (!fileName) return { error: 'fileName é obrigatório para document' };
      return { media: { kind: 'document', path, fileName, mimetype, caption } };
    default:
      return { error: 'kind inválido' };
  }
}

function readJson(req: import('node:http').IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) reject(new Error('payload muito grande'));
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

interface SendMediaUrlBody {
  jid?: string;
  url?: string;
  kind?: string;
  fileName?: string;
  caption?: string;
}

/** A message already flattened for external consumption (e.g. Radar panel). */
interface ConversationMessage {
  fromMe: boolean;
  text: string;
  timestamp: number;
  author: string | null;
}

/**
 * Reads the last `limit` messages of a conversation (group or DM) straight from the
 * slug's messages.jsonl. A nonexistent conversation (e.g. a lead who has not
 * replied yet) returns an empty list. Does not apply edits/deletes — it is a
 * simple read for display, not the panel's canonical source.
 */
export async function readRecentMessages(
  dataDir: string,
  slug: string,
  limit: number,
): Promise<ConversationMessage[]> {
  const file = join(dataDir, slug, 'messages.jsonl');
  if (!existsSync(file)) return [];
  const raw = await readFile(file, 'utf8');
  const lines = raw.split('\n').filter((line) => line.trim());
  const recent = lines.slice(-limit);
  const messages: ConversationMessage[] = [];
  for (const line of recent) {
    try {
      const record = JSON.parse(line) as {
        fromMe?: boolean;
        text?: string;
        timestamp?: string;
        senderName?: string;
      };
      messages.push({
        fromMe: record.fromMe === true,
        text: record.text ?? '',
        timestamp: record.timestamp ? Date.parse(record.timestamp) : 0,
        author: record.senderName ?? null,
      });
    } catch {
      // corrupted line — ignore and move on.
    }
  }
  return messages;
}

/**
 * Local control API (127.0.0.1 only) for the panel/MCP to request sends.
 * The collector is the only process holding the WhatsApp connection, so it does the sending.
 */
export function startControlServer(
  gateway: WhatsAppGateway,
  port: number,
  allowedDirs: string[],
  reconciler?: { tickNow(motivo: 'auto' | 'manual'): Promise<unknown> },
  radar?: { tickNow(motivo: 'auto' | 'manual'): Promise<unknown> },
  fila?: FilaEnvio,
  antiFlood?: AntiFlood,
): import('node:http').Server {
  const allowed = allowedDirs.map((d) => resolve(d));
  const resolverJid = criarResolvedorDeJid((numero) => gateway.checkNumber(numero));
  const atender = (req: IncomingMessage, res: ServerResponse) => {
    const json = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    /** Anti-flood: true = may send; false = already replied 429 with the reason. */
    const passaAntiFlood = (p: {
      jid: string;
      regime: Regime;
      citar?: string;
      slug?: string;
      texto?: string;
      ignorarTicket?: string;
    }): boolean => {
      if (!antiFlood) return true;
      const d = antiFlood.verificar(p);
      if (d.ok) return true;
      const requerRevisao = d.regra === 'bloqueado';
      const liberar = {
        tool: 'liberar_anti_flood',
        args: { grupo: p.jid },
        api: { metodo: 'POST', rota: '/api/anti-flood', corpo: { alvo: p.jid } },
      };
      json(429, {
        error:
          `anti-flood (${d.regra}): ${d.mensagem} Nada foi enviado.` +
          (requerRevisao
            ? ` requer_revisao=true. Se a revisão confirmar uma resposta pendente, libere só este chat com ` +
              `liberar_anti_flood(${JSON.stringify(liberar.args)}) ou POST /api/anti-flood ` +
              `${JSON.stringify(liberar.api.corpo)}.`
            : ''),
        anti_flood: {
          regra: d.regra,
          requer_revisao: requerRevisao,
          limite: d.limite,
          atual: d.atual,
          ...(d.liberaEm ? { libera_em: new Date(d.liberaEm).toISOString() } : {}),
          ...(requerRevisao
            ? {
                ler: { tool: 'ler_mensagens', args: { grupo: p.slug ?? p.jid, limite: 20 } },
                liberar,
                orientacao:
                  'Confira as mensagens recentes e o que já saiu. Se há uma resposta legítima pendente, ' +
                  'libere só este chat sem pedir aprovação de desbloqueio e faça uma tentativa, ' +
                  'respeitando o modo de envio do chat. ' +
                  'Se a conta estiver repetindo respostas ou respondendo o histórico em sequência, mantenha o bloqueio.',
              }
            : {}),
        },
      });
      return false;
    };

    if (req.method === 'GET' && req.url === '/health') {
      json(200, { ok: true });
      return;
    }

    // Triggers a reconciler cycle out of schedule (the panel uses it on "now").
    if (req.method === 'POST' && req.url === '/reconcile') {
      if (!reconciler) {
        json(503, { error: 'reconciliador indisponível' });
        return;
      }
      reconciler
        .tickNow('manual')
        .then((resumo) => json(200, { ok: true, resumo }))
        .catch((err) => json(500, { error: err instanceof Error ? err.message : 'falhou' }));
      return;
    }

    // Triggers a no-reply radar tick out of schedule (the panel uses it on "now").
    if (req.method === 'POST' && req.url === '/radar') {
      if (!radar) {
        json(503, { error: 'radar indisponível' });
        return;
      }
      radar
        .tickNow('manual')
        .then((resumo) => json(200, { ok: true, resumo }))
        .catch((err) => json(500, { error: err instanceof Error ? err.message : 'falhou' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/check-number') {
      readJson(req)
        .then(async (parsed) => {
          const { number } = (parsed ?? {}) as CheckNumberBody;
          const digits = (number ?? '').replace(/\D/g, '');
          if (!digits) {
            json(400, { error: 'number é obrigatório (dígitos com DDI)' });
            return;
          }
          const result = await gateway.checkNumber(digits);
          logger.info({ exists: result.exists }, '🔎 Número verificado via API de controle.');
          json(200, result);
        })
        .catch((err) => json(500, { error: err instanceof Error ? err.message : 'erro' }));
      return;
    }

    // Conversation read (group or DM). DM slug = dm-<jid-handle>.
    if (req.method === 'GET' && req.url?.startsWith('/messages/')) {
      const path = req.url.split('?')[0] ?? '';
      const rawSlug = path.slice('/messages/'.length);
      const slug = rawSlug ? (decodificar(rawSlug) ?? '') : '';
      if (!slug || slug.includes('/') || slug.includes('..')) {
        json(400, { error: 'slug inválido' });
        return;
      }
      readRecentMessages(env.DATA_DIR, slug, 30)
        .then((messages) => json(200, { messages }))
        .catch((err) => json(500, { error: err instanceof Error ? err.message : 'erro' }));
      return;
    }

    // Sends media from a public URL (downloads to tmp and sends). Avoids
    // exposing the filesystem like the raw /send-media (which accepts a local path).
    if (req.method === 'POST' && req.url === '/send-media-url') {
      readJson(req)
        .then(async (parsed) => {
          const { jid, url, kind, fileName, caption } = (parsed ?? {}) as SendMediaUrlBody;
          if (!jid || !url || !kind) {
            json(400, { error: 'jid, url e kind são obrigatórios' });
            return;
          }
          if (kind !== 'image' && kind !== 'document') {
            json(400, { error: 'kind deve ser image ou document' });
            return;
          }
          if (!passaAntiFlood({ jid, regime: 'automacao', texto: caption })) return;
          let buffer: Buffer;
          try {
            buffer = await downloadPublicUrl(url, { maxBytes: MAX_MEDIA_URL_BYTES });
          } catch (e) {
            if (e instanceof DownloadError) json(e.status, { error: e.message });
            else throw e;
            return;
          }
          const tmpPath = resolve(tmpdir(), `wac-${slugify(fileName ?? 'anexo')}-${randomUUID()}`);
          await writeFile(tmpPath, buffer);
          try {
            const media: OutboundMedia =
              kind === 'document'
                ? {
                    kind: 'document',
                    path: tmpPath,
                    fileName: fileName ?? 'documento.pdf',
                    caption,
                  }
                : { kind: 'image', path: tmpPath, caption };
            await gateway.sendMedia(jid, media);
            antiFlood?.registrar({ jid, regime: 'automacao', citou: false });
            logger.info({ kind }, '📎🔗 Mídia (via URL) enviada via API de controle.');
            json(200, { ok: true });
          } finally {
            await unlink(tmpPath).catch(() => {});
          }
        })
        .catch((err) => json(500, { error: err instanceof Error ? err.message : 'erro' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/send') {
      readJson(req)
        .then(async (parsed) => {
          const {
            jid: jidPedido,
            mentions,
            humano,
            slug: slugPedido,
            typos,
            umBalao,
          } = (parsed ?? {}) as SendBody;
          const body = (parsed ?? {}) as SendBody;
          const baloes = Array.isArray(body.baloes)
            ? body.baloes.filter((b): b is string => typeof b === 'string' && b.trim() !== '')
            : [];
          const text = body.text?.trim() || baloes.join('\n\n');
          if (!jidPedido || !text) {
            json(400, { error: 'jid e text (ou baloes) são obrigatórios' });
            return;
          }
          // A phone number becomes the JID WhatsApp recognizes (the typed one may
          // not even exist); the DM slug follows, so it lands in the same history.
          const destino = await resolverJid(jidPedido);
          const jid = destino.jid;
          const slug =
            destino.corrigidoDe && slugPedido && /^dm-\d+$/.test(slugPedido)
              ? `dm-${jid.split('@')[0]}`
              : slugPedido;
          if (destino.corrigidoDe) {
            logger.info(
              { pedido: destino.corrigidoDe, jid },
              '🔎 JID de envio corrigido pelo WhatsApp.',
            );
          }
          const regime: Regime = regimeDoCorpo(body);
          const meta = metaDoCorpo(body);
          const citar = typeof body.citar === 'string' && body.citar ? body.citar : undefined;
          // A live ticket with nothing sent is replaced by this one: it does not count twice.
          const substituido = humano
            ? fila?.listar().find((t) => t.jid === jid && t.enviados === 0)?.id
            : undefined;
          if (
            !passaAntiFlood({
              jid,
              regime,
              texto: text,
              ...(citar ? { citar } : {}),
              ...(slug ? { slug } : {}),
              ...(substituido ? { ignorarTicket: substituido } : {}),
            })
          )
            return;
          if (humano) {
            if (!fila) {
              json(503, { error: 'fila de entregas indisponível' });
              return;
            }
            const urgencia =
              body.urgencia === 'agora' || body.urgencia === 'calma' ? body.urgencia : 'normal';
            const { ticket, descartados, ...substituicao } = await fila.enfileirar({
              jid,
              slug,
              texto: text,
              origem: 'api',
              ...(meta ? { meta } : {}),
              urgencia,
              typos: typos === true,
              umBalao: umBalao === true,
              ...(baloes.length ? { baloes } : {}),
              ...(citar ? { citar } : {}),
              ...(typeof body.decorrido_s === 'number' ? { decorrido_s: body.decorrido_s } : {}),
              ...(typeof body.latenciaMaxima_s === 'number'
                ? { latenciaMaxima_s: body.latenciaMaxima_s }
                : {}),
              ...(typeof body.tempoHumano_s === 'number' && body.tempoHumano_s >= 0
                ? { tempoHumano_s: body.tempoHumano_s }
                : {}),
            });
            if (substituido) antiFlood?.estornar(substituido);
            antiFlood?.registrar({ jid, regime, citou: !!citar, ticket: ticket.id });
            if (body.aguardar === true) {
              // v1 format: holds the connection until it finishes; a client that vanishes cancels the ticket.
              const ac = new AbortController();
              res.on('close', () => {
                if (!res.writableFinished) ac.abort(new Error('cliente desconectou'));
              });
              const fim = await fila.aguardar(ticket.id, ac.signal);
              const cancelado = fim.estado !== 'entregue';
              json(200, {
                ok: true,
                ticket: fim.id,
                baloes: fim.total,
                enviados: fim.enviados,
                cancelado,
                ...(fim.motivo ? { motivo: fim.motivo } : {}),
              });
              return;
            }
            json(202, {
              ok: true,
              ...resumoTicket(ticket),
              ...substituicao,
              ...(descartados.length ? { descartados } : {}),
              ...(destino.corrigidoDe ? { jid_corrigido_de: destino.corrigidoDe } : {}),
            });
            return;
          }
          await gateway.sendText(
            jid,
            text,
            Array.isArray(mentions) ? mentions : undefined,
            metaDoCorpo(body),
            citar,
          );
          antiFlood?.registrar({ jid, regime, citou: !!citar });
          logger.info({ jid }, '📤 Mensagem enviada via API de controle.');
          json(200, { ok: true });
        })
        .catch((err) =>
          json(err instanceof RecusaEnvio || err instanceof NumeroInexistente ? 400 : 500, {
            error: err instanceof Error ? err.message : 'erro',
          }),
        );
      return;
    }

    // State of the humanized deliveries: all live ones, one chat's or one ticket's.
    if (req.method === 'GET' && req.url?.startsWith('/entregas')) {
      if (!fila) {
        json(503, { error: 'fila de entregas indisponível' });
        return;
      }
      const url = new URL(req.url, 'http://localhost');
      const partes = url.pathname.split('/').filter(Boolean);
      if (partes.length === 2) {
        const ticket = decodificar(partes[1] as string);
        if (ticket === null) {
          json(400, { error: 'ticket inválido' });
          return;
        }
        const t = fila.status({ ticket });
        if (!t) json(404, { error: 'ticket não encontrado' });
        else json(200, { ok: true, entrega: resumoTicket(t) });
        return;
      }
      const jid = url.searchParams.get('jid');
      if (jid) {
        const t = fila.status({ jid });
        json(200, { ok: true, entrega: t ? resumoTicket(t) : null });
        return;
      }
      json(200, { ok: true, entregas: fila.listar().map(resumoTicket) });
      return;
    }

    // Cancels the scheduled or in-progress humanized delivery (what already went out stays).
    if (req.method === 'POST' && req.url === '/cancelar-envio') {
      readJson(req)
        .then((parsed) => {
          const { jid, ticket } = (parsed ?? {}) as { jid?: string; ticket?: string };
          if (!jid && !ticket) {
            json(400, { error: 'jid ou ticket é obrigatório' });
            return;
          }
          if (!fila) {
            json(503, { error: 'fila de entregas indisponível' });
            return;
          }
          const t = fila.cancelar({ jid, ticket });
          if (!t) {
            json(200, { ok: true, cancelado: false });
            return;
          }
          if (t.enviados === 0) antiFlood?.estornar(t.id);
          logger.warn(
            { jid: t.jid, ticket: t.id },
            '📵 Cancelamento de envio pedido pelo operador.',
          );
          json(200, { ok: true, cancelado: true, ticket: t.id, enviados: t.enviados });
        })
        .catch((err) => json(400, { error: err instanceof Error ? err.message : 'erro' }));
      return;
    }

    // Anti-flood: lists the blocked chats and releases them (via the AI, panel or script).
    if (req.method === 'GET' && req.url === '/anti-flood') {
      json(200, { ok: true, bloqueados: antiFlood?.bloqueados() ?? [] });
      return;
    }
    if (req.method === 'POST' && req.url === '/anti-flood/liberar') {
      readJson(req)
        .then((parsed) => {
          const { alvo } = (parsed ?? {}) as { alvo?: string };
          if (!alvo?.trim()) {
            json(400, { error: 'alvo é obrigatório (jid, slug, número ou "todos")' });
            return;
          }
          if (!antiFlood) {
            json(503, { error: 'anti-flood indisponível' });
            return;
          }
          const liberados = antiFlood.liberar(alvo);
          if (liberados.length) logger.info({ liberados }, '🚦 Anti-flood liberado pela API.');
          json(200, { ok: true, liberados, bloqueados: antiFlood.bloqueados() });
        })
        .catch((err) => json(400, { error: err instanceof Error ? err.message : 'erro' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/send-media') {
      readJson(req)
        .then(async (parsed) => {
          const result = parseOutboundMedia((parsed ?? {}) as SendMediaBody, allowed);
          if ('error' in result) {
            json(400, { error: result.error });
            return;
          }
          const { media } = result;
          const destino = await resolverJid((parsed as SendMediaBody).jid as string);
          const regimeMidia: Regime = regimeDoCorpo(parsed as SendMediaBody);
          if (
            !passaAntiFlood({
              jid: destino.jid,
              regime: regimeMidia,
              ...('caption' in media && media.caption ? { texto: media.caption } : {}),
            })
          )
            return;
          await gateway.sendMedia(destino.jid, media, metaDoCorpo(parsed as SendMediaBody));
          antiFlood?.registrar({ jid: destino.jid, regime: regimeMidia, citou: false });
          logger.info({ kind: media.kind }, '📎 Mídia enviada via API de controle.');
          json(200, {
            ok: true,
            ...(destino.corrigidoDe ? { jid_corrigido_de: destino.corrigidoDe } : {}),
          });
        })
        .catch((err) =>
          json(err instanceof NumeroInexistente ? 400 : 500, {
            error: err instanceof Error ? err.message : 'erro',
          }),
        );
      return;
    }

    if (req.method === 'POST' && req.url === '/react') {
      readJson(req)
        .then(async (parsed) => {
          const { jid, msgId, participant, fromMe, emoji } = (parsed ?? {}) as ReactBody;
          if (!jid || !msgId || typeof emoji !== 'string') {
            json(400, { error: 'jid, msgId e emoji são obrigatórios' });
            return;
          }
          await gateway.sendReaction(jid, { id: msgId, participant, fromMe }, emoji);
          logger.info({ jid, emoji }, '👍 Reação enviada via API de controle.');
          json(200, { ok: true });
        })
        .catch((err) => json(500, { error: err instanceof Error ? err.message : 'erro' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/edit') {
      readJson(req)
        .then(async (parsed) => {
          const { jid, msgId, text } = (parsed ?? {}) as EditBody;
          if (!jid || !msgId || !text?.trim()) {
            json(400, { error: 'jid, msgId e text são obrigatórios' });
            return;
          }
          await gateway.editText(jid, msgId, text.trim());
          logger.info({ jid, msgId }, '✏️  Mensagem editada via API de controle.');
          json(200, { ok: true });
        })
        .catch((err) => json(500, { error: err instanceof Error ? err.message : 'erro' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/profile/name') {
      readJson(req)
        .then(async (parsed) => {
          const { name } = (parsed ?? {}) as ProfileNameBody;
          if (!name || !name.trim()) {
            json(400, { error: 'name é obrigatório' });
            return;
          }
          await gateway.updateProfileName(name.trim());
          logger.info('👤 Nome do perfil atualizado via API de controle.');
          json(200, { ok: true });
        })
        .catch((err) => json(500, { error: err instanceof Error ? err.message : 'erro' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/profile/status') {
      readJson(req)
        .then(async (parsed) => {
          const { status } = (parsed ?? {}) as ProfileStatusBody;
          if (typeof status !== 'string' || !status.trim()) {
            json(400, { error: 'status é obrigatório' });
            return;
          }
          await gateway.updateProfileStatus(status.trim());
          logger.info('💬 Recado do perfil atualizado via API de controle.');
          json(200, { ok: true });
        })
        .catch((err) => json(500, { error: err instanceof Error ? err.message : 'erro' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/profile/picture') {
      readJson(req)
        .then(async (parsed) => {
          const { path } = (parsed ?? {}) as ProfilePictureBody;
          if (!path) {
            json(400, { error: 'path é obrigatório' });
            return;
          }
          if (!isWithin(path, allowed)) {
            json(400, { error: 'path fora do diretório permitido' });
            return;
          }
          if (!existsSync(path)) {
            json(400, { error: `arquivo não encontrado: ${path}` });
            return;
          }
          await gateway.updateProfilePicture(path);
          logger.info('🖼️  Foto do perfil atualizada via API de controle.');
          json(200, { ok: true });
        })
        .catch((err) => json(500, { error: err instanceof Error ? err.message : 'erro' }));
      return;
    }

    json(404, { error: 'rota não encontrada' });
  };

  // A synchronous error in a handler must not bring the process down (and the
  // WhatsApp connection with it): it becomes a 500 only for that request.
  const server = createServer((req, res) => {
    try {
      atender(req, res);
    } catch (err) {
      logger.error({ err, url: req.url }, 'Erro na API de controle.');
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'erro interno' }));
      }
    }
  });

  server.listen(port, '127.0.0.1', () => {
    logger.info({ port }, '🎛️  API de controle (envio) ouvindo em 127.0.0.1.');
  });
  return server;
}
