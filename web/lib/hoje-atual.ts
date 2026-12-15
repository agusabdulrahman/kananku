import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { readStatus } from './config';
import { montarDashboardAtual } from './dashboard-atual';
import { conversasDaRequisicao } from './caixa-dados';
import { listarFeatures } from './features';
import {
  type ContratoNoLimite,
  contratosNoLimite,
  dataPorExtenso,
  type EstadoColetor,
  estadoDoColetor,
  interrompidasHoje,
  ESPERA_PARADA_MS,
  resumoEsperando,
  type SinalDoDia,
  sinaisDoDia,
} from './hoje';
import { buildInbox } from './inbox';
import { entregasPorMes, resumoDeHoje } from './painel';
import { conversasDoAtendimento } from './painel-atual';
import { DATA_DIR } from './paths';
import { readTriage } from './triage';

/** How many rows each Hoje card shows (they fit the standard card height). */
const LINHAS_POR_CARD = 5;
/** A day of queue transitions fits comfortably at the end of the deliveries record. */
const FIM_DO_REGISTRO = 256 * 1024;

export interface ChatHoje {
  nome: string;
  avatarPath: string | null;
}

export interface LinhaEsperando {
  slug: string;
  nome: string;
  avatarPath: string | null;
  etiqueta: string | null;
  mencao: boolean;
  quem: string;
  previa: string;
  waitingMs: number;
  naoLidas: number;
}

export interface DadosHoje {
  agoraMs: number;
  /** "Segunda, 12 de outubro". */
  data: string;
  coletor: { estado: EstadoColetor; grupos: number };
  esperando: { total: number; acimaDe4h: number; paradas: number; linhas: LinhaEsperando[] };
  primeiraResposta: { medianaMs: number | null; respostas: number };
  entregas: { atual: number; anterior: number; nomeMes: string; nomeMesAnterior: string };
  ia: { enviadasHoje: number; interrompidasHoje: number; autonomo: number };
  sinais: { total: number; itens: Array<SinalDoDia & ChatHoje> };
  limites: { total: number; itens: Array<ContratoNoLimite & ChatHoje> };
  /** Name and photo by slug, for the AI queue (which only brings the slug) to find the chat. */
  chats: Record<string, ChatHoje>;
}

/** The end of a large file (without the first line, which may come cut). */
async function fimDoArquivo(caminho: string, bytes: number): Promise<string> {
  let arquivo: Awaited<ReturnType<typeof open>>;
  try {
    arquivo = await open(caminho, 'r');
  } catch {
    return '';
  }
  try {
    const { size } = await arquivo.stat();
    const inicio = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - inicio);
    await arquivo.read(buf, 0, buf.length, inicio);
    const texto = buf.toString('utf8');
    return inicio > 0 ? texto.slice(texto.indexOf('\n') + 1) : texto;
  } finally {
    await arquivo.close();
  }
}

/** Recent send-queue transitions that the collector records (only exists where it runs). */
async function transicoesRecentes(): Promise<Array<{ ts: string; ticket: string; estado: string }>> {
  const linhas: Array<{ ts: string; ticket: string; estado: string }> = [];
  for (const linha of (await fimDoArquivo(join(DATA_DIR, '.entregas.jsonl'), FIM_DO_REGISTRO)).split('\n')) {
    try {
      const l = JSON.parse(linha) as { ts?: unknown; ticket?: unknown; estado?: unknown };
      if (typeof l.ts === 'string' && typeof l.ticket === 'string' && typeof l.estado === 'string') {
        linhas.push({ ts: l.ts, ticket: l.ticket, estado: l.estado });
      }
    } catch {
      // empty or cut line
    }
  }
  return linhas;
}

/** Everything the Hoje screen shows that lives on the panel disk (agenda and queue come from the browser). */
export async function montarHojeAtual(): Promise<DadosHoje> {
  const agoraMs = Date.now();
  // One read of the conversation list per request: the shell, the inbox and the computations share the same one.
  const grupos = await conversasDaRequisicao();
  const [inbox, status, dashboard, features, triagem, conversas, transicoes] = await Promise.all([
    buildInbox({ grupos }),
    readStatus(),
    montarDashboardAtual(),
    listarFeatures(),
    readTriage(),
    conversasDoAtendimento(),
    transicoesRecentes(),
  ]);

  const chats: Record<string, ChatHoje> = {};
  for (const g of grupos) chats[g.slug] = { nome: g.name, avatarPath: g.avatarPath };
  const porSlug = new Map(grupos.map((g) => [g.slug, g]));
  const chat = (slug: string, nome?: string): ChatHoje => chats[slug] ?? { nome: nome ?? slug, avatarPath: null };

  const sinais = sinaisDoDia(dashboard.linhas, inbox, agoraMs, {
    sinaisIgnorados: triagem.sinaisIgnorados,
    muted: triagem.muted,
  });
  const limites = contratosNoLimite(dashboard.linhas, agoraMs);
  const hoje = resumoDeHoje(conversas, agoraMs);
  const entregas = entregasPorMes(features, agoraMs);

  return {
    agoraMs,
    data: dataPorExtenso(agoraMs),
    coletor: { estado: estadoDoColetor(status), grupos: status.watchedCount },
    esperando: {
      ...resumoEsperando(inbox),
      linhas: inbox.filter((i) => i.waitingMs <= ESPERA_PARADA_MS).slice(0, LINHAS_POR_CARD).map((i) => {
        const g = porSlug.get(i.slug);
        return {
          slug: i.slug,
          nome: i.groupName,
          avatarPath: g?.avatarPath ?? null,
          etiqueta: g?.etiquetas?.[0] ?? null,
          mencao: i.reason === 'mentioned',
          quem: i.who,
          previa: i.preview,
          waitingMs: i.waitingMs,
          naoLidas: g?.unread ?? 0,
        };
      }),
    },
    primeiraResposta: { medianaMs: hoje.medianaMs, respostas: hoje.respostas },
    entregas: {
      atual: entregas.atual,
      anterior: entregas.anterior,
      nomeMes: entregas.nomeMes,
      nomeMesAnterior: entregas.nomeMesAnterior,
    },
    ia: {
      enviadasHoje: hoje.iaEnviadas,
      interrompidasHoje: interrompidasHoje(transicoes, agoraMs),
      autonomo: Object.values(triagem.autonomo).filter(Boolean).length,
    },
    sinais: {
      total: sinais.length,
      itens: sinais.slice(0, LINHAS_POR_CARD).map((s) => ({ ...s, ...chat(s.slug, s.nome), nome: s.nome })),
    },
    limites: {
      total: limites.length,
      itens: limites.slice(0, LINHAS_POR_CARD).map((l) => ({ ...l, avatarPath: chat(l.slug).avatarPath })),
    },
    chats,
  };
}
