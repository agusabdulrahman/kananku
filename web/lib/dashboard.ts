import { diaBrt } from './agenda-semana';
import type { Role } from './contacts';
import type { Contrato } from './contratos';
import type { Feature } from './features';
import type { EntradaMetrica } from './metricas';

/**
 * Crosses activity (30 d), contract and deliveries per client and points out the signals that
 * call for an operator decision. Pure: clock and data come from the caller.
 */

/**
 * Local copy of the default contract (same as CONTRATO_PADRAO in `./contratos`).
 * Imports only the TYPE from `./contratos` at the top of the file, never a value: this module
 * is also consumed by a client component (DashboardView), and `./contratos` loads
 * `node:fs/promises` — importing a value from there would break the browser bundle.
 */
const CONTRATO_PADRAO_LOCAL: Contrato = {
  estado: 'sem',
  inicio: null,
  fim: null,
  valorMensal: null,
  limiteMensagens: null,
  nota: '',
};

export type Sinal =
  | 'encerrado-ativo'
  | 'sem-contrato-ativo'
  | 'pausado-ativo'
  | 'renovacao-30d'
  | 'sem-entrega-30d'
  | 'acima-do-contrato';

export interface LinhaDashboard {
  slug: string;
  nome: string;
  contrato: Contrato;
  msgs30d: number;
  msgsCliente30d: number;
  features30d: number;
  featuresTotal: number;
  ultimaFeatureEm: string | null;
  msgsPorFeature30d: number | null;
  valorPorFeature: number | null;
  sinais: Sinal[];
}

export interface Dashboard {
  geradoEm: string;
  linhas: LinhaDashboard[];
  totais: { clientes: number; ativos: number; encerrados: number; features30d: number; comSinal: number };
}

const D_MS = 24 * 60 * 60_000;
const JANELA_MS = 30 * D_MS;
/** An "active" chat for the signals: at least this number of client messages in 30 d. */
export const ATIVO_MIN_MSGS = 5;

const FRASES: Record<Sinal, string> = {
  'encerrado-ativo': 'contract ended, but the client keeps messaging: ask for renewal or stop serving',
  'sem-contrato-ativo': 'active client with no contract on record: formalize or record the contract',
  'pausado-ativo': 'contract paused, but the chat is active: resume or agree on the pause',
  'renovacao-30d': 'contract ends within 30 days: start a renewal conversation',
  'sem-entrega-30d': 'active, paying client with no delivery recorded in 30 days',
  'acima-do-contrato': 'the client went over the plan message limit in 30 days: discuss a bigger plan',
};

export function explicarSinal(s: Sinal): string {
  return FRASES[s];
}

/**
 * Client demand: a message that is neither mine nor from someone on the team. With no role
 * given, whatever is not mine counts as client (the pre-role reading).
 */
export function ehDoCliente(m: { fromMe?: boolean; papel?: Role }): boolean {
  return !m.fromMe && (m.papel ?? 'client') === 'client';
}

/** A contract whose end date has passed (string comparison YYYY-MM-DD, no timezone). */
function encerradoPorFim(contrato: Contrato, hoje: string): boolean {
  return contrato.fim !== null && contrato.fim < hoje;
}

export function montarDashboard(
  entradas: EntradaMetrica[],
  contratos: Record<string, Contrato>,
  features: Feature[],
  agoraMs: number,
): Dashboard {
  const inicio = agoraMs - JANELA_MS;
  // The day is Brasília: at 22 h on the last day the contract is still valid, as in Clientes.
  const hoje = diaBrt(agoraMs);
  const em30d = diaBrt(agoraMs + JANELA_MS);
  const porSlug = new Map<string, Feature[]>();
  for (const f of features) {
    const lista = porSlug.get(f.slug) ?? [];
    lista.push(f);
    porSlug.set(f.slug, lista);
  }

  const linhas: LinhaDashboard[] = entradas.map((e) => {
    let msgs30d = 0;
    let msgsCliente30d = 0;
    for (const m of e.mensagens) {
      const ts = Date.parse(m.timestamp);
      if (Number.isNaN(ts) || ts < inicio || ts > agoraMs) continue;
      msgs30d++;
      if (ehDoCliente(m)) msgsCliente30d++;
    }
    const contrato = contratos[e.slug] ?? CONTRATO_PADRAO_LOCAL;
    const fs = porSlug.get(e.slug) ?? [];
    const recentes = fs.filter((f) => Date.parse(f.em) >= inicio && Date.parse(f.em) <= agoraMs);
    const ultima = fs.reduce<string | null>((max, f) => (max === null || f.em > max ? f.em : max), null);
    const ativo = msgsCliente30d >= ATIVO_MIN_MSGS;
    // An expired end date only closes a contract that existed: in 'sem' and 'pausado'
    // the date is a leftover, and the right signal is the state itself — combining the two
    // would make the operator chase renewal of a contract that was never in force.
    const encerrado =
      contrato.estado === 'encerrado' || (contrato.estado === 'ativo' && encerradoPorFim(contrato, hoje));
    const sinais: Sinal[] = [];
    if (encerrado && ativo) sinais.push('encerrado-ativo');
    if (contrato.estado === 'sem' && ativo) sinais.push('sem-contrato-ativo');
    if (contrato.estado === 'pausado' && ativo) sinais.push('pausado-ativo');
    if (contrato.estado === 'ativo' && !encerrado && contrato.fim !== null && contrato.fim <= em30d) sinais.push('renovacao-30d');
    if (contrato.estado === 'ativo' && !encerrado && ativo && recentes.length === 0) sinais.push('sem-entrega-30d');
    // The limit counts only what the client sent (their demand), not the replies.
    if (contrato.estado === 'ativo' && !encerrado && contrato.limiteMensagens !== null && msgsCliente30d > contrato.limiteMensagens) {
      sinais.push('acima-do-contrato');
    }
    return {
      slug: e.slug,
      nome: e.nome,
      contrato,
      msgs30d,
      msgsCliente30d,
      features30d: recentes.length,
      featuresTotal: fs.length,
      ultimaFeatureEm: ultima,
      msgsPorFeature30d: recentes.length > 0 ? msgsCliente30d / recentes.length : null,
      valorPorFeature: contrato.valorMensal !== null && recentes.length > 0 ? contrato.valorMensal / recentes.length : null,
      sinais,
    };
  });

  linhas.sort((a, b) => b.sinais.length - a.sinais.length || b.msgsCliente30d - a.msgsCliente30d || a.slug.localeCompare(b.slug));

  return {
    geradoEm: new Date(agoraMs).toISOString(),
    linhas,
    totais: {
      clientes: linhas.length,
      // "active" in the total is the same reading as the signals: active state AND still within
      // the term. An active contract with an expired end counts as closed in both places.
      ativos: linhas.filter((l) => l.contrato.estado === 'ativo' && !encerradoPorFim(l.contrato, hoje)).length,
      encerrados: linhas.filter((l) => l.contrato.estado === 'encerrado' || (l.contrato.estado === 'ativo' && encerradoPorFim(l.contrato, hoje))).length,
      features30d: linhas.reduce((s, l) => s + l.features30d, 0),
      comSinal: linhas.filter((l) => l.sinais.length > 0).length,
    },
  };
}
