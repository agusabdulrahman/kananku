/**
 * Chat activity metrics for the home screen: who sends the most messages,
 * who is most and least active, who fell asleep. Pure — receives records and a clock.
 */
import type { Role } from './contacts';

export type Janela = '24h' | '7d' | '30d';

const H_MS = 60 * 60_000;
const D_MS = 24 * H_MS;
export const JANELAS_MS: Record<Janela, number> = { '24h': D_MS, '7d': 7 * D_MS, '30d': 30 * D_MS };
/** A "live" chat for the least-active contest: some message in the last 90 days. */
const VIVO_MS = 90 * D_MS;
/** Dormant: nothing for more than 14 days (but it has had a message at some point). */
const ADORMECIDO_MS = 14 * D_MS;

export interface EntradaMetrica {
  slug: string;
  nome: string;
  /** `papel` separates the client from whoever is on the team; without it, what is not mine counts as a client. */
  mensagens: Array<{ timestamp: string; fromMe: boolean; papel?: Role }>;
}

export interface MetricaGrupo {
  slug: string;
  nome: string;
  total: number;
  cliente: number;
  operador: number;
  ultimaMs: number | null;
}

export interface Metricas {
  janela: Janela;
  totalMensagens: number;
  ranking: MetricaGrupo[];
  maisAtivo: MetricaGrupo | null;
  menosAtivo: MetricaGrupo | null;
  adormecidos: Array<{ slug: string; nome: string; dias: number }>;
}

export function calcularMetricas(entradas: EntradaMetrica[], agoraMs: number, janela: Janela): Metricas {
  const inicio = agoraMs - JANELAS_MS[janela];
  const grupos: MetricaGrupo[] = entradas.map((e) => {
    let total = 0;
    let cliente = 0;
    let ultimaMs: number | null = null;
    for (const m of e.mensagens) {
      const ts = Date.parse(m.timestamp);
      if (Number.isNaN(ts)) continue;
      if (ultimaMs === null || ts > ultimaMs) ultimaMs = ts;
      if (ts < inicio || ts > agoraMs) continue;
      total++;
      if (!m.fromMe) cliente++;
    }
    return { slug: e.slug, nome: e.nome, total, cliente, operador: total - cliente, ultimaMs };
  });

  // ranking: whoever has a message in the window OR was live in the last 90 days
  const ranking = grupos
    .filter((g) => g.ultimaMs !== null && agoraMs - g.ultimaMs <= VIVO_MS)
    .sort((a, b) => b.total - a.total || (b.ultimaMs ?? 0) - (a.ultimaMs ?? 0) || a.slug.localeCompare(b.slug));

  const comMsg = ranking.filter((g) => g.total > 0);
  const maisAtivo = comMsg[0] ?? null;
  const menosAtivo =
    ranking.length > 0
      ? [...ranking].sort((a, b) => a.total - b.total || (a.ultimaMs ?? 0) - (b.ultimaMs ?? 0))[0] ?? null
      : null;

  const adormecidos = grupos
    .filter((g) => g.ultimaMs !== null && agoraMs - g.ultimaMs > ADORMECIDO_MS)
    .sort((a, b) => (a.ultimaMs ?? 0) - (b.ultimaMs ?? 0))
    .map((g) => ({ slug: g.slug, nome: g.nome, dias: Math.round((agoraMs - (g.ultimaMs ?? agoraMs)) / D_MS) }));

  return {
    janela,
    totalMensagens: grupos.reduce((s, g) => s + g.total, 0),
    ranking,
    maisAtivo,
    menosAtivo,
    adormecidos,
  };
}
