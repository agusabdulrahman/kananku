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

import {
  type Contacts,
  numberFromJid,
  resolveMentions,
  roleOf,
} from "./contacts";
import type { MessageView, Origem } from "./data";

/** Compact version of a message (with role and resolved mentions), ready for the AI to consume. */
export type CompactMsg = {
  /** message id — it is the msgId that `editar_mensagem`/`reagir` expect to receive. */
  id: string;
  timestamp: string;
  /** Local Brasília time (BRT) already formatted — the `timestamp` is UTC (Z suffix),
   * and reading UTC as if it were local was a source of confusion (a 22h BRT msg read
   * as "01h"). This field gives the right time ready-made, with no need for the AI to convert. */
  hora_brt: string;
  de: string;
  papel: ReturnType<typeof roleOf>;
  tipo: MessageView["type"];
  /** Text of a TEXT message. Mutually exclusive with `legenda`. */
  texto?: string;
  /** Text that came TOGETHER with a media (video/image/document caption) — it is the
   * description of THAT media, not a loose message. Distinguishing the two avoids the AI
   * confusing "he sent a video and wrote in the caption" with "sent a video and THEN
   * sent a separate text". */
  legenda?: string;
  citacao?: string;
  citacao_de?: string;
  reacoes?: string;
  transcricao?: string;
  midia?: string;
  /** true when it is media (video/image/audio/doc) but the file is not on the local
   * disk. With the cloud on (WAC_CLOUD_*), this is NORMAL — the file is in the
   * cloud and ver_imagem/transcrever/etc. download on demand; it is NOT an error, you can look at it
   * normally. Only in a 100% local setup does it mean "media not captured". */
  midia_pendente?: true;
  /** Only on a message from the account itself: `coletor` (this agent/MCP/panel sent it),
   * `celular`/`web` (the operator replied by hand) or `ia_meta` (Meta AI on behalf
   * of the account). Says who actually wrote a "Você"; absent = received or old. */
  origem?: Origem;
  /** Send through the panel: `painel` = a person (`usuario` is their login), `ia` = the AI auto-send. */
  ator?: 'painel' | 'ia';
  usuario?: string;
};

/** Formats an ISO UTC timestamp as Brasília local date+time (America/Sao_Paulo).
 * E.g.: "2026-06-26T01:11:00.000Z" → "25/06 22:11" (Thursday night msg, BRT).
 * Uses Intl, which applies the offset (-3h) correctly. Falls back to the raw ISO if the date is invalid. */
export function horaBRT(isoUtc: string): string {
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return isoUtc;
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

/** Resolves a jid to a readable label: "você", the contact name, or the raw number. */
export function label(c: Contacts, jid: string | null | undefined): string | undefined {
  if (!jid) return undefined;
  const num = numberFromJid(jid);
  if (c.ownIds.has(num)) return "você";
  return c.names.get(num) ?? num;
}

/**
 * Compact version of a message for the AI to consume (with role and resolved mentions).
 * Used both by the MCP (`mcp/server.ts`) and by the in-app copilot (`lib/copilot.ts`).
 */
export function compact(m: MessageView, c: Contacts): CompactMsg {
  const reacoes = m.reactions.length
    ? m.reactions.map((r) => `${r.emoji} (${r.fromMe ? "você" : r.by})`).join(", ")
    : undefined;
  // Text that came in a MEDIA message is a caption (describes the media); in a
  // text message it is `texto` (loose message). Baileys already delivers the caption
  // of the video/image/doc in the same `text`, so the distinction is by type only.
  const textoResolvido = m.text ? resolveMentions(m.text, c) : undefined;
  const ehMidia = m.type !== "text";
  return {
    id: m.id,
    timestamp: m.timestamp,
    hora_brt: horaBRT(m.timestamp),
    de: m.origem === "ia_meta" ? "IA da Meta" : m.ator === "painel" ? `${m.usuario ?? "?"} (painel)` : m.senderName,
    papel: roleOf(c, numberFromJid(m.sender)), // 'me' | 'team' | 'client'
    tipo: m.type,
    texto: ehMidia ? undefined : textoResolvido,
    legenda: ehMidia ? textoResolvido : undefined,
    citacao: m.quotedText ? resolveMentions(m.quotedText, c) : undefined,
    citacao_de: label(c, m.quotedSender),
    reacoes,
    transcricao: m.transcript || undefined,
    midia: m.mediaPath || undefined,
    // A type with a file but no local path = pending (in the cloud, downloads on demand).
    ...(TIPOS_COM_ARQUIVO.has(m.type) && !m.mediaPath ? { midia_pendente: true as const } : {}),
    ...(m.origem ? { origem: m.origem } : {}),
    ...(m.ator ? { ator: m.ator } : {}),
    ...(m.usuario ? { usuario: m.usuario } : {}),
  };
}

/** Types whose content is a file on disk (they have a mediaPath when downloaded). */
const TIPOS_COM_ARQUIVO = new Set(["audio", "video", "image", "gif", "sticker", "document"]);
