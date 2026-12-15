import { atividadeDiaria } from './clientes-tabela';
import { type Role, buildContacts, numberFromJid, roleOf } from './contacts';
import { CONTRATO_PADRAO, type Contrato, readContratos } from './contratos';
import { type Sinal, ehDoCliente, montarDashboard } from './dashboard';
import { type GroupSummary, listGroups, readGroupRecords } from './data';
import { lerUsuarios } from './equipe/usuarios';
import { type Feature, listarFeatures } from './features';
import { type GroupVerdict, evaluateGroup } from './inbox';
import { type SlaBand, type SlaInfo, aguardandoValido, buildSlaInfo, relativeLabel } from './sla';
import { readTriage } from './triage';

/** Card of the CRM view (/clientes): a monitored chat with its conversation state. */
export interface ClienteCard {
  slug: string;
  nome: string;
  tipo: 'grupo' | 'dm';
  avatarPath: string | null;
  /** Preview of the last message, already formatted ("Fulano: texto" / "Você: [áudio]"). */
  ultimaPreview: string | null;
  ultimaTimestamp: string | null;
  /** Relative label of the last activity: "há 5min", "há 2 dias". */
  atividadeLabel: string | null;
  mensagens: number;
  /** First line of the triage notes (mini-CRM), if any. */
  nota: string | null;
  silenciado: boolean;
  /** Third-party messages since the last visit (new-conversation badge). */
  naoLidas: number;
  /** true if WhatsApp knows activity newer than the last local msg. */
  desatualizado: boolean;
  /** Chat tags (company/contract), set by the operator or the AI. */
  etiquetas: string[];
  /** true if the last word is the client's (with no reply from you afterwards). */
  aguardando: boolean;
  waitingMs: number;
  band: SlaBand | null;
  /** Wait-time label ("há 26h") when waiting. */
  waitingLabel: string | null;
}

/** What the clients table shows beyond the conversation: activity, contract, deliveries and team. */
export interface NegocioDoChat {
  /** Client messages per Brasília day over the last 30 days, oldest to today. */
  atividade30d: number[];
  /** Client messages in 30 days, the same count as the panel and the "above contract" signal. */
  msgsCliente30d: number;
  contrato: Contrato;
  /** Client messages in 30 days that the contract allows; null = no limit. */
  limite: number | null;
  entregas30d: number;
  entregasTotal: number;
  msgsPorEntrega: number | null;
  valorPorEntrega: number | null;
  sinais: Sinal[];
  /** Who on the team has the chat released (name, or the login when there is no name). */
  equipe: string[];
}

export type ClienteLinha = ClienteCard & NegocioDoChat;

const NOTA_MAX = 80;
const MS_7D = 7 * 24 * 60 * 60 * 1000;

/**
 * Time label for the card: relative while it conveys urgency (up to 7 days),
 * absolute dd/mm/yy date when it is history — "há 27 dias" tells nothing.
 */
export function rotuloTempo(iso: string | null, agoraMs: number): string | null {
  if (!iso) return null;
  const ts = new Date(iso).getTime();
  const delta = Math.max(0, agoraMs - ts);
  if (delta <= MS_7D) return relativeLabel(delta);
  const d = new Date(ts);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const aa = String(d.getUTCFullYear() % 100).padStart(2, '0');
  return `${dd}/${mm}/${aa}`;
}

/** First non-empty line of a note, truncated; null if nothing is left. */
export function primeiraLinha(nota: string | undefined, max = NOTA_MAX): string | null {
  if (!nota) return null;
  const linha = nota
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!linha) return null;
  return linha.length > max ? `${linha.slice(0, max - 1)}…` : linha;
}

/** DMs use the slug `dm-<id>`; any other directory is a group. */
export function tipoDoSlug(slug: string): 'grupo' | 'dm' {
  return slug.startsWith('dm-') ? 'dm' : 'grupo';
}

interface Ordenavel {
  slug: string;
  aguardando: boolean;
  waitingMs: number;
  ultimaTimestamp: string | null;
  silenciado: boolean;
}

/**
 * Sorts the cards for the grid:
 *   1. those awaiting a reply, longest wait first;
 *   2. up to date, most recent activity first;
 *   3. muted last (same internal ordering).
 */
export function ordenarCards<T extends Ordenavel>(cards: T[]): T[] {
  const ts = (c: T) => (c.ultimaTimestamp ? new Date(c.ultimaTimestamp).getTime() : 0);
  return [...cards].sort((a, b) => {
    if (a.silenciado !== b.silenciado) return a.silenciado ? 1 : -1;
    if (a.aguardando !== b.aguardando) return a.aguardando ? -1 : 1;
    if (a.aguardando && b.aguardando) return b.waitingMs - a.waitingMs;
    return ts(b) - ts(a);
  });
}

/**
 * Client wait with the Inbox ruler: the chat asks for attention (client waiting or
 * mention), was not resolved in the Inbox after the trigger message and the wait is not
 * dead history. null = up to date.
 */
export function esperaDoChat(
  verdict: Pick<GroupVerdict, 'reason' | 'waitingSince' | 'timestamp'> | null,
  resolvidoEm: string | undefined,
  agoraMs: number,
): SlaInfo | null {
  if (!verdict || (verdict.reason !== 'client-waiting' && verdict.reason !== 'mentioned')) return null;
  if (resolvidoEm && resolvidoEm >= verdict.timestamp) return null;
  const sla = buildSlaInfo(verdict.waitingSince, agoraMs);
  return aguardandoValido(sla.waitingMs) ? sla : null;
}

/**
 * Contract, deliveries, team and activity of a chat. The signals and the per-delivery
 * computations come from the same calculation as the panel, so both screens say the same thing.
 * Activity counts only what the client sent (without the team): it is the limit ruler.
 */
export function negocioDoChat(
  chat: { slug: string; nome: string; mensagens: ReadonlyArray<{ timestamp: string; fromMe?: boolean; papel?: Role }> },
  contratos: Record<string, Contrato>,
  features: Feature[],
  equipe: ReadonlyArray<{ login: string; nome: string; ativo: boolean; chats: string[] }>,
  agoraMs: number,
): NegocioDoChat {
  const atividade30d = atividadeDiaria(chat.mensagens.filter(ehDoCliente), agoraMs);
  const doChat = features.filter((f) => f.slug === chat.slug);
  const [linha] = montarDashboard(
    [
      {
        slug: chat.slug,
        nome: chat.nome,
        mensagens: chat.mensagens.map((m) => ({ timestamp: m.timestamp, fromMe: Boolean(m.fromMe), papel: m.papel })),
      },
    ],
    contratos,
    doChat,
    agoraMs,
  ).linhas;
  const contrato = contratos[chat.slug] ?? CONTRATO_PADRAO;
  return {
    atividade30d,
    msgsCliente30d: linha?.msgsCliente30d ?? 0,
    contrato,
    limite: contrato.limiteMensagens ?? null,
    entregas30d: linha?.features30d ?? 0,
    entregasTotal: doChat.length,
    msgsPorEntrega: linha?.msgsPorFeature30d ?? null,
    valorPorEntrega: linha?.valorPorFeature ?? null,
    sinais: linha?.sinais ?? [],
    equipe: equipe.filter((u) => u.ativo && u.chats.includes(chat.slug)).map((u) => u.nome.trim() || u.login),
  };
}

/** Builds the cards of all monitored chats, already sorted for the grid. */
export async function buildClientes(): Promise<ClienteLinha[]> {
  const now = Date.now();
  const [groups, contacts, triage, contratos, features, equipe] = await Promise.all([
    listGroups(),
    buildContacts(),
    readTriage(),
    readContratos(),
    listarFeatures(),
    lerUsuarios(),
  ]);

  const cards = await Promise.all(
    groups.map(async (g: GroupSummary): Promise<ClienteLinha> => {
      const messages = await readGroupRecords(g.slug);
      const sla = esperaDoChat(evaluateGroup(messages, contacts), triage.resolved[g.slug], now);
      const aguardando = sla !== null;
      // Role of the sender: the team talking in the group is not client demand.
      const comPapel = messages.map((m) => ({
        timestamp: m.timestamp,
        fromMe: Boolean(m.fromMe),
        papel: roleOf(contacts, numberFromJid(m.sender ?? '')),
      }));
      const ultimaTimestamp = g.lastTimestamp;

      return {
        slug: g.slug,
        nome: g.name,
        tipo: tipoDoSlug(g.slug),
        avatarPath: g.avatarPath,
        ultimaPreview: g.lastPreview,
        ultimaTimestamp,
        atividadeLabel: rotuloTempo(ultimaTimestamp, now),
        mensagens: g.messageCount,
        nota: primeiraLinha(triage.notes[g.slug]),
        naoLidas: g.unread,
        desatualizado:
          g.lastActivity != null &&
          g.lastActivity * 1000 - (ultimaTimestamp ? new Date(ultimaTimestamp).getTime() : 0) >
            5 * 60_000,
        etiquetas: triage.etiquetas[g.slug] ?? [],
        silenciado: Boolean(triage.muted[g.slug]),
        aguardando,
        waitingMs: sla?.waitingMs ?? 0,
        band: sla?.band ?? null,
        waitingLabel: sla?.label ?? null,
        ...negocioDoChat({ slug: g.slug, nome: g.name, mensagens: comPapel }, contratos, features, equipe, now),
      };
    }),
  );

  return ordenarCards(cards);
}
