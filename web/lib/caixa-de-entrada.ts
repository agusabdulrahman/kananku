import { basename } from 'node:path';
import { buildContacts, numberFromJid, roleOf, type Contacts } from './contacts';
import { type GroupSummary, listGroups, readGroupRecords } from './data';
import { horaBRT } from './context';
import { buildInbox, type InboxItem } from './inbox';
import { type LinksMap, readLinks } from './links';
import { relativeLabel } from './sla';
import { lerAvisosDeSaude } from './saude-ia';
import { readTriage } from './triage';

/**
 * Inbox queryable from outside (MCP, Hub, scheduled summary): who is
 * waiting for a reply and for which project, without opening WhatsApp. Read-only: it does not mark
 * seen nor advance anyone's checkpoint. The "who is waiting" is the same as the panel
 * queue (`buildInbox`); here come the `links.json` project and the "everything
 * that moved since X" mode.
 */

export interface ProjetoDoChat {
  cliente: string;
  /** Name of the repository folder (what the project Hub uses). */
  repo: string;
  github: string | null;
}

export interface EsperaDoChat {
  motivo: 'cliente_esperando' | 'mencao';
  de: string;
  previa: string;
  /** Start of the wait (the client's 1st utterance without a reply). */
  desde: string;
  desde_brt: string;
  ha: string;
  /** Last client utterance, in Brasília, and how long ago. */
  ultima_brt: string;
  ultima_ha: string;
  faixa: InboxItem['band'];
}

export interface ItemCaixaEntrada {
  grupo: string;
  nome: string;
  projeto: ProjetoDoChat | null;
  /** null = nobody waiting for a reply in this chat. */
  esperando: EsperaDoChat | null;
  /** Client messages since `desde` (only in all mode). */
  do_cliente_desde: number | null;
  ultima: { previa: string | null; quando: string | null };
}

export interface EsperaAntiga {
  grupo: string;
  nome: string;
  projeto: string | null;
  ha: string;
  ultima_brt: string;
}

export interface CaixaEntrada {
  /** AI service failing (key refused, no balance, down): goes at the top of the response. */
  avisos?: string[];
  /** Now in Brasília, to compare with the item times. */
  agora_brt: string;
  modo: 'pendentes' | 'todos';
  desde: string | null;
  total: number;
  itens: ItemCaixaEntrada[];
  /** Client closed the conversation ("ok", "combinado", "valeu"): had the last word, but is not waiting for anything. */
  encerrados: number;
  /** Waiting, but the client last utterance is older than `dias`: only the essentials, so it does not vanish. */
  antigos: EsperaAntiga[];
}

export interface OpcoesCaixa {
  /** false (default) = only those waiting for a reply; true = also what moved since `desde`. */
  todos?: boolean;
  /** ISO; only applies in all mode. */
  desde?: string;
  /** Restricts to these chats. */
  grupos?: string[];
  /** A wait whose last client utterance is past this goes to `antigos` (default 7). */
  dias?: number;
}

const DIA_MS = 24 * 60 * 60_000;

export function projetoDe(links: LinksMap, slug: string): ProjetoDoChat | null {
  const l = links[slug];
  if (!l) return null;
  return { cliente: l.cliente, repo: basename(l.repoPath), github: l.github || null };
}

function paraEspera(i: InboxItem, agora: number): EsperaDoChat {
  return {
    motivo: i.reason === 'mentioned' ? 'mencao' : 'cliente_esperando',
    de: i.who,
    previa: i.preview,
    desde: i.waitingSince,
    desde_brt: horaBRT(i.waitingSince),
    ha: i.waitingLabel,
    ultima_brt: horaBRT(i.timestamp),
    ultima_ha: relativeLabel(Math.max(0, agora - new Date(i.timestamp).getTime())),
    faixa: i.band,
  };
}

const normalizar = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/** Words of someone who only confirms, thanks or closes the topic. */
const VOCAB_FECHO = new Set(
  (
    'ok okay okey oks blz beleza valeu vlw obrigado obrigada obrigados obg brigado brigada grato grata agradeco ' +
    'agradecida combinado combinados fechado fechou show top perfeito perfeita tranquilo tranquila certo certinho ' +
    'entendi entendido otimo otima maravilha joia massa boa bom legal excelente tmj demais amem de nada pode ser ' +
    'assim mesmo vou vamos testar ver olhar tudo bem e o a muito mt mto sim isso entao aqui ja jaja abraco abracos ' +
    'opa kk kkk kkkk haha ' 
  )
    .trim()
    .split(/\s+/),
);
const AGRADECE = /\b(obrigad|brigad|agradec|valeu|vlw|obg|grat[oa]\b)/;
/** A thank-you that still carries a problem or request closes nothing. */
const AINDA_PEDE = /\b(mas|porem|ainda|nao|erro|problema|bug|preciso|precisa|urgente|quando|cade|consegue|poderia)\b/;

/**
 * true when the client last utterance only closes the topic: a short confirmation,
 * a thank-you without a request or a sticker. A question never closes. A simple rule on
 * purpose: when in doubt, the chat stays on the list.
 */
export function encerramento(previa: string): boolean {
  if (previa === '[figurinha]') return true;
  // Audio, image, document: we cannot know what it says, so it keeps waiting.
  if (/^\[[^\]]+\]$/.test(previa)) return false;
  if (previa.includes('?') || previa.length > 80) return false;
  const t = normalizar(previa);
  const palavras = t.match(/[a-z]+/g) ?? [];
  if (palavras.length === 0) return /^[\p{Extended_Pictographic}\s\u200d\ufe0f]+$/u.test(previa);
  const desconhecidas = palavras.filter((p) => !VOCAB_FECHO.has(p));
  // A word outside the vocabulary in a short sentence is almost always the name of the recipient ("Ok Tadeu").
  if (desconhecidas.length === 0 || (desconhecidas.length === 1 && previa.length <= 25)) return true;
  return AGRADECE.test(t) && !AINDA_PEDE.test(t);
}

/** Splits the queue into recent, old (by the client last utterance) and closed. */
export function separarEspera(
  inbox: InboxItem[],
  dias: number,
  agora: number,
): { recentes: InboxItem[]; antigos: InboxItem[]; encerrados: number } {
  const limite = agora - dias * DIA_MS;
  const recentes: InboxItem[] = [];
  const antigos: InboxItem[] = [];
  let encerrados = 0;
  for (const i of inbox) {
    if (i.reason === 'client-waiting' && encerramento(i.preview)) encerrados++;
    else if (new Date(i.timestamp).getTime() < limite) antigos.push(i);
    else recentes.push(i);
  }
  return { recentes, antigos, encerrados };
}

/** How many client messages the chat received since an instant. */
export function contarDoCliente(
  msgs: Array<{ timestamp: string; fromMe?: boolean; sender: string }>,
  desde: string,
  contacts: Contacts,
): number {
  let n = 0;
  for (const m of msgs) {
    if (m.timestamp < desde || m.fromMe) continue;
    if (roleOf(contacts, numberFromJid(m.sender)) === 'client') n++;
  }
  return n;
}

/**
 * Joins the wait queue with the chat list. Pending ones come first, in
 * queue order (whoever has waited longest on top); in all mode, chats that
 * only moved follow by last activity.
 */
export function montarCaixa(
  inbox: InboxItem[],
  grupos: GroupSummary[],
  links: LinksMap,
  movimentados: Map<string, number> | null,
  agora: number = Date.now(),
): ItemCaixaEntrada[] {
  const porSlug = new Map(grupos.map((g) => [g.slug, g]));
  const item = (slug: string, nome: string, espera: InboxItem | null): ItemCaixaEntrada => {
    const g = porSlug.get(slug);
    return {
      grupo: slug,
      nome: g?.name ?? nome,
      projeto: projetoDe(links, slug),
      esperando: espera ? paraEspera(espera, agora) : null,
      do_cliente_desde: movimentados ? (movimentados.get(slug) ?? 0) : null,
      ultima: { previa: g?.lastPreview ?? null, quando: g?.lastTimestamp ?? null },
    };
  };

  const itens = inbox.map((i) => item(i.slug, i.groupName, i));
  if (!movimentados) return itens;

  const jaListados = new Set(inbox.map((i) => i.slug));
  const resto = grupos
    .filter((g) => !jaListados.has(g.slug) && (movimentados.get(g.slug) ?? 0) > 0)
    .sort((a, b) => (b.lastTimestamp ?? '').localeCompare(a.lastTimestamp ?? ''))
    .map((g) => item(g.slug, g.name, null));
  return [...itens, ...resto];
}

export async function caixaDeEntrada(opts: OpcoesCaixa = {}): Promise<CaixaEntrada> {
  const filtro = opts.grupos?.length ? new Set(opts.grupos) : null;
  const [todosGrupos, links, triage] = await Promise.all([listGroups(), readLinks(), readTriage()]);
  // Muted disappears from the panel queue; here too, in both modes.
  const grupos = todosGrupos.filter((g) => (!filtro || filtro.has(g.slug)) && !triage.muted[g.slug]);
  const fila = await buildInbox({ grupos, ...(filtro ? { slugs: filtro } : {}) });
  const agora = Date.now();
  const { recentes: inbox, antigos, encerrados } = separarEspera(fila, opts.dias ?? 7, agora);
  const avisos = await lerAvisosDeSaude();
  const extra = {
    ...(avisos.length ? { avisos } : {}),
    agora_brt: horaBRT(new Date(agora).toISOString()),
    encerrados,
    antigos: antigos.map((i) => ({
      grupo: i.slug,
      nome: i.groupName,
      projeto: projetoDe(links, i.slug)?.repo ?? null,
      ha: i.waitingLabel,
      ultima_brt: horaBRT(i.timestamp),
    })),
  };

  if (!opts.todos) {
    const itens = montarCaixa(inbox, grupos, links, null, agora);
    return { modo: 'pendentes', desde: null, total: itens.length, itens, ...extra };
  }

  const desde = opts.desde ?? new Date(Date.now() - DIA_MS).toISOString();
  const contacts = await buildContacts();
  const recentes = grupos.filter((g) => (g.lastTimestamp ?? '') >= desde);
  const contagens = await Promise.all(
    recentes.map(async (g) => [g.slug, contarDoCliente(await readGroupRecords(g.slug), desde, contacts)] as const),
  );
  const itens = montarCaixa(inbox, grupos, links, new Map(contagens), agora);
  return { modo: 'todos', desde, total: itens.length, itens, ...extra };
}
