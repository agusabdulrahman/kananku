import { join } from 'node:path';
import { conversasDaRequisicao } from './caixa-dados';
import { buildContacts, numberFromJid, roleOf } from './contacts';
import { readGroupRecords } from './data';
import { listarFeatures } from './features';
import { cachedByStat } from './file-cache';
import {
  autorDaMensagem,
  type ConversaPainel,
  conversaDeTrabalho,
  janelasDaFila,
  montarPainel,
  type Painel,
  type Periodo,
  type TransicaoDaFila,
} from './painel';
import { DATA_DIR } from './paths';
import { readTriage } from './triage';

const CACHE_MS = 60_000;

let cache: { emMs: number; valor: ConversaPainel[] } | null = null;

function lerTransicoes(raw: string): TransicaoDaFila[] {
  const out: TransicaoDaFila[] = [];
  for (const linha of raw.split('\n')) {
    if (!linha) continue;
    try {
      const l = JSON.parse(linha) as Record<string, unknown>;
      if (typeof l.ts !== 'string' || typeof l.ticket !== 'string' || typeof l.estado !== 'string') continue;
      out.push({
        ts: l.ts,
        ticket: l.ticket,
        estado: l.estado,
        slug: typeof l.slug === 'string' ? l.slug : undefined,
        jid: typeof l.jid === 'string' ? l.jid : undefined,
        iniciadoEm: typeof l.iniciadoEm === 'string' ? l.iniciadoEm : null,
        duracao_s: typeof l.duracao_s === 'number' ? l.duracao_s : undefined,
      });
    } catch {
      // line cut by a concurrent write
    }
  }
  return out;
}

/** Queue deliveries record (only exists where the collector runs); absent, nothing is from the queue. */
async function transicoesDaFila(): Promise<TransicaoDaFila[]> {
  return (await cachedByStat(join(DATA_DIR, '.entregas.jsonl'), lerTransicoes)) ?? [];
}

/**
 * The working conversations with each message already classified (client, you on the
 * phone, you in the panel, team, AI). Scans all chats, so it is kept
 * 60 s in memory; Hoje and Painel read from here, over the conversation list of the
 * request. The owner is `PANEL_USER`: a panel send stamped with another login
 * belongs to the team. Collector output without a stamp is only the AI inside a queue delivery.
 */
export async function conversasDoAtendimento(): Promise<ConversaPainel[]> {
  const agora = Date.now();
  if (cache && agora - cache.emMs < CACHE_MS) return cache.valor;
  const [grupos, triagem, contatos, transicoes] = await Promise.all([
    conversasDaRequisicao(),
    readTriage(),
    buildContacts(),
    transicoesDaFila(),
  ]);
  const dono = process.env.PANEL_USER?.trim() || null;
  const daFila = janelasDaFila(transicoes);
  const valor = await Promise.all(
    grupos
      .filter((g) => conversaDeTrabalho(g, triagem.muted[g.slug] === true, contatos.ownIds))
      .map(async (g): Promise<ConversaPainel> => {
        const msgs = (await readGroupRecords(g.slug))
          .map((r) => {
            const ms = Date.parse(r.timestamp);
            const autor = autorDaMensagem(
              {
                fromMe: r.fromMe,
                papel: roleOf(contatos, numberFromJid(r.sender ?? '')),
                origem: r.origem,
                ator: r.ator,
                usuario: r.usuario,
                daFila: r.fromMe === true && r.origem === 'coletor' && !r.ator && daFila(g.slug, r.groupJid, ms),
              },
              dono,
            );
            return { ms, autor };
          })
          .filter((m) => !Number.isNaN(m.ms))
          .sort((a, b) => a.ms - b.ms);
        return { slug: g.slug, nome: g.name, avatarPath: g.avatarPath, msgs };
      }),
  );
  cache = { emMs: agora, valor };
  return valor;
}

/** The Painel for the period, with the recorded deliveries (the file is read on every request). */
export async function painelAtual(periodo: Periodo): Promise<Painel> {
  const [conversas, features] = await Promise.all([conversasDoAtendimento(), listarFeatures()]);
  return montarPainel(conversas, features, Date.now(), periodo);
}
