/**
 * Pure core of the no-reply radar: decides who is waiting and when
 * a digest is worth sending. No I/O and no clock of its own — the Radar (loop) injects them.
 */

export interface RadarConfig {
  ativo: boolean;
  /** "YYYY-MM-DD" — a chat whose last activity is EARLIER is left out (dormant). */
  dataCorte: string | null;
  prazoMinimoMin: number;
  intervaloMin: number;
  digestCooldownMin: number;
  /** Baileys upstream watcher (commits on master + npm version) → self-chat. */
  upstreamAtivo: boolean;
  upstreamIntervaloH: number;
}

export const RADAR_DEFAULTS: RadarConfig = {
  ativo: false,
  dataCorte: null,
  prazoMinimoMin: 120,
  intervaloMin: 15,
  digestCooldownMin: 120,
  upstreamAtivo: true,
  upstreamIntervaloH: 24,
};

export interface EntradaRadar {
  slug: string;
  nome: string;
  ultimaMsg: { fromMe: boolean; timestampMs: number } | null;
  lastActivityMs: number | null;
  muted: boolean;
}

export interface Pendencia {
  slug: string;
  nome: string;
  desdeIso: string;
  horas: number;
}

const H_MS = 60 * 60_000;

/** Pending = last message is from the CLIENT, wait ≥ deadline, chat alive and not muted. */
export function calcularPendencias(
  entradas: EntradaRadar[],
  agoraMs: number,
  config: RadarConfig,
): Pendencia[] {
  if (!config.ativo) return [];
  const corteMs = config.dataCorte ? Date.parse(config.dataCorte) : null;
  const out: Pendencia[] = [];
  for (const e of entradas) {
    if (e.muted || !e.ultimaMsg || e.ultimaMsg.fromMe) continue;
    const esperaMs = agoraMs - e.ultimaMsg.timestampMs;
    if (esperaMs < config.prazoMinimoMin * 60_000) continue;
    const atividadeMs = Math.max(e.ultimaMsg.timestampMs, e.lastActivityMs ?? 0);
    if (corteMs !== null && !Number.isNaN(corteMs) && atividadeMs < corteMs) continue;
    out.push({
      slug: e.slug,
      nome: e.nome,
      desdeIso: new Date(e.ultimaMsg.timestampMs).toISOString(),
      horas: Math.floor(esperaMs / H_MS),
    });
  }
  return out.sort((a, b) => b.horas - a.horas);
}

/** Identity of the SET of pending items (the wait growing is not news). */
export function hashPendencias(pendencias: Pendencia[]): string {
  return pendencias
    .map((p) => p.slug)
    .sort()
    .join('|');
}

/** Digest goes out only when the set changes AND the cooldown has passed. Empty never fires. */
export function deveEnviarDigest(
  hashAtual: string,
  ultimoHash: string | null,
  enviadoEmMs: number | null,
  agoraMs: number,
  cooldownMin: number,
): boolean {
  if (hashAtual === '') return false;
  if (hashAtual === ultimoHash) return false;
  if (enviadoEmMs !== null && agoraMs - enviadoEmMs < cooldownMin * 60_000) return false;
  return true;
}

function rotuloEspera(horas: number): string {
  return horas < 24 ? `${horas}h` : `${Math.floor(horas / 24)}d`;
}

/** Readable name = has a letter and is not the capture placeholder ("desconhecido"). */
export function ehNomeLegivel(s: string | null | undefined): boolean {
  if (!s || !/\p{L}/u.test(s)) return false;
  return s.trim().toLowerCase() !== 'desconhecido';
}

/** Formats digits as a phone: BR (55…) becomes +55 DD XXXXX-XXXX; the rest, +digits. */
export function formatarFone(digits: string): string {
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(digits);
  if (m) return `+55 ${m[1]} ${m[2]}-${m[3]}`;
  return `+${digits}`;
}

/** Cap of names in the digest — the rest becomes "… e mais N" (detail stays in the panel). */
const DIGEST_MAX_NOMES = 8;

/** Digest with WhatsApp formatting: title in *bold*, one item per line. */
export function formatarDigest(pendencias: Pendencia[]): string {
  const mostradas = pendencias.slice(0, DIGEST_MAX_NOMES);
  const resto = pendencias.length - mostradas.length;
  const itens = mostradas.map((p) => `• ${p.nome} — _${rotuloEspera(p.horas)}_`).join('\n');
  const sufixo = resto > 0 ? `\n_… e mais ${resto}_` : '';
  return `⏰ *${pendencias.length} aguardando resposta*\n\n${itens}${sufixo}`;
}
