/**
 * How long to wait before reading and before typing, like a person who works
 * and replies on WhatsApp: active regime (ongoing conversation) or cold (idle
 * message), reciprocity with the client's pace, time of day, business hours.
 * Pure, injectable rng; every number comes from the research cited in the spec.
 */
import type { Regime, Urgencia } from './fila-core.js';

export interface EntradaLatencia {
  /** Seconds since the client's last message; null = none known. */
  gapDesdeCliente_s: number | null;
  /** Local hour (0–23) and weekday (0 = Sunday) in the business-hours timezone. */
  hora: number;
  diaSemana: number;
  latenciaClienteMediana_s: number | null;
  latenciaOperadorMediana_s: number | null;
  foraDoExpediente: boolean;
  /** Seconds until the next business-hours opening (only with `segurarEnvios`). */
  segurarPor_s: number | null;
  urgencia: Urgencia;
  /** Seconds the agent has already spent since reading the message. */
  decorrido_s: number;
  latenciaMaxima_s: number;
  /** Seconds to watch/listen/read what the client sent (see `estimarConsumo`). */
  consumo_s?: number;
  /**
   * How long a person would take between reading and sending THIS reply (agent's estimate:
   * an "ok" is seconds; fixing a bug and shipping it, tens of minutes). Only a fraction
   * becomes wait, and the time the agent already spent is discounted.
   */
  tempoHumano_s?: number | null;
}

/** What counts toward consumption time: each client message not yet answered. */
export interface MsgConsumo {
  type?: string;
  text?: string;
  duracao_s?: number;
  paginas?: number;
}

export interface SaidaLatencia {
  esperaAteLer_s: number;
  esperaAteDigitar_s: number;
  regime: Regime;
}

export const LATENCIA = {
  ativaGapMax_s: 13 * 60,
  ativaMediana_s: 30,
  ativaSigma: 0.9,
  ativaMin_s: 5,
  ativaMax_s: 240,
  /** [from_s, to_s, fraction]: 56 % within 1 min, 12 % up to 5 min, 18 % up to 1 h, 12 % up to 4 h. */
  faixasFrias: [
    [5, 60, 0.56],
    [60, 300, 0.12],
    [300, 3600, 0.18],
    [3600, 14_400, 0.12],
  ] as ReadonlyArray<readonly [number, number, number]>,
  friaResto_s: 14_400,
  janelaCancelamento_s: 5,
  latenciaMaximaPadrao_s: 4 * 3600,
  foraExpedienteFator: 2.5,
  fimDeSemanaFator: 1.5,
  lerFracao: 0.4,
  lerSigma: 0.5,
  lerPisoAtiva_s: 2,
  /** Ceiling of the consumption/human-time floor: slightly slower than today, never 20 min idle. */
  pisoTeto_s: 240,
  /** Human time t becomes ~ pisoBase_s·√(t/60) of wait: 20 min → ~2.2 min; 5 s → ~9 s. */
  pisoBase_s: 30,
  pisoSigma: 0.35,
  /** Video: skips a part or goes back (0.6–1.3×); audio: sometimes sped up (0.5–1.1×). */
  consumoVideo: [0.6, 1.3] as const,
  consumoAudio: [0.5, 1.1] as const,
  consumoVideoPadrao_s: 45,
  consumoAudioPadrao_s: 20,
  consumoPaginaMediana_s: 40,
  consumoDocPaginasPadrao: 2,
  consumoDocTeto_s: 300,
  consumoImagemMediana_s: 4,
  /** Text reading ~200 words/min. */
  leituraCharsPorS: 17,
};

/** Standard normal via Box-Muller (with sine: constant rng 0.5 gives z = 0, the exact median). */
function normal(rng: () => number): number {
  const u1 = Math.min(Math.max(rng(), 1e-12), 1 - 1e-12);
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.sin(2 * Math.PI * u2);
}

export function lognormal(mediana: number, sigma: number, rng: () => number): number {
  return mediana * Math.exp(sigma * normal(rng));
}

export function fatorHora(hora: number, diaSemana: number): number {
  const h = hora < 7 ? 4 : hora < 9 ? 1.5 : hora < 21 ? 1 : 1.8;
  const fds = diaSemana === 0 || diaSemana === 6 ? LATENCIA.fimDeSemanaFator : 1;
  return h * fds;
}

function sortearFria(rng: () => number): number {
  const u = rng();
  let acc = 0;
  for (const [de, ate, frac] of LATENCIA.faixasFrias) {
    acc += frac;
    if (u < acc) {
      // log-uniform within the range: the mass stays near the start, as in real data
      const v = rng();
      return Math.exp(Math.log(de) + v * (Math.log(ate) - Math.log(de)));
    }
  }
  return LATENCIA.friaResto_s;
}

const uniforme = (de: number, ate: number, rng: () => number): number => de + rng() * (ate - de);

/** Time, drawn on each call, to consume what the client sent since the last reply. */
export function estimarConsumo(msgs: MsgConsumo[], rng: () => number = Math.random): number {
  let total = 0;
  for (const m of msgs) {
    const dur = typeof m.duracao_s === 'number' && m.duracao_s > 0 ? m.duracao_s : null;
    if (m.type === 'video') {
      total += (dur ?? LATENCIA.consumoVideoPadrao_s) * uniforme(...LATENCIA.consumoVideo, rng);
    } else if (m.type === 'audio') {
      total += (dur ?? LATENCIA.consumoAudioPadrao_s) * uniforme(...LATENCIA.consumoAudio, rng);
    } else if (m.type === 'document') {
      const paginas = m.paginas && m.paginas > 0 ? m.paginas : LATENCIA.consumoDocPaginasPadrao;
      let doc = 0;
      for (let i = 0; i < paginas && doc < LATENCIA.consumoDocTeto_s; i++)
        doc += lognormal(LATENCIA.consumoPaginaMediana_s, 0.5, rng);
      total += Math.min(doc, LATENCIA.consumoDocTeto_s);
    } else if (m.type === 'image') {
      total += lognormal(LATENCIA.consumoImagemMediana_s, 0.4, rng);
    }
    total += (m.text ?? '').length / LATENCIA.leituraCharsPorS;
  }
  return total;
}

/** Fraction of human time that becomes wait: grows with the square root, so a long task weighs little. */
function pisoTempoHumano(t: number, rng: () => number): number {
  return lognormal(LATENCIA.pisoBase_s * Math.sqrt(t / 60), LATENCIA.pisoSigma, rng);
}

const mediaGeometrica = (xs: number[]): number =>
  Math.exp(xs.reduce((s, x) => s + Math.log(x), 0) / xs.length);

const round1 = (x: number): number => Math.round(x * 10) / 10;

export function calcularLatencia(
  e: EntradaLatencia,
  rng: () => number = Math.random,
): SaidaLatencia {
  // Consumption starts when the message arrives: what has already elapsed since then does not wait again.
  const pisoConsumo = Math.max(0, (e.consumo_s ?? 0) - Math.max(0, e.gapDesdeCliente_s ?? 0));
  const tetoChat = Math.max(LATENCIA.janelaCancelamento_s, e.latenciaMaxima_s);

  if (e.urgencia === 'agora') {
    // "Client waiting for an ok" does not skip the time to watch the video they sent.
    const piso = Math.min(pisoConsumo, LATENCIA.pisoTeto_s, tetoChat);
    return {
      esperaAteLer_s: 0,
      esperaAteDigitar_s: round1(Math.max(LATENCIA.janelaCancelamento_s, piso)),
      regime: 'agora',
    };
  }
  const ativa =
    e.urgencia !== 'calma' &&
    e.gapDesdeCliente_s !== null &&
    e.gapDesdeCliente_s < LATENCIA.ativaGapMax_s;
  const regime: Regime = ativa ? 'ativa' : 'fria';

  let alvo = ativa
    ? Math.min(
        Math.max(lognormal(LATENCIA.ativaMediana_s, LATENCIA.ativaSigma, rng), LATENCIA.ativaMin_s),
        LATENCIA.ativaMax_s,
      )
    : sortearFria(rng);

  const fatores = [alvo];
  if (e.latenciaClienteMediana_s && e.latenciaClienteMediana_s > 0)
    fatores.push(e.latenciaClienteMediana_s);
  if (e.latenciaOperadorMediana_s && e.latenciaOperadorMediana_s > 0)
    fatores.push(e.latenciaOperadorMediana_s);
  alvo = Math.max(LATENCIA.ativaMin_s, mediaGeometrica(fatores));

  alvo *= fatorHora(e.hora, e.diaSemana);
  const segurando = e.foraDoExpediente && !!e.segurarPor_s && e.segurarPor_s > 0;
  if (e.foraDoExpediente) {
    if (segurando) alvo = Math.max(alvo, e.segurarPor_s as number);
    else alvo *= LATENCIA.foraExpedienteFator;
  }
  if (ativa && !segurando) alvo = Math.min(alvo, LATENCIA.ativaMax_s);

  let espera = Math.max(LATENCIA.janelaCancelamento_s, alvo - Math.max(0, e.decorrido_s));
  const pisoHumano =
    e.tempoHumano_s && e.tempoHumano_s > 0
      ? pisoTempoHumano(e.tempoHumano_s, rng) - Math.max(0, e.decorrido_s)
      : 0;
  const piso = Math.min(Math.max(pisoConsumo, pisoHumano), LATENCIA.pisoTeto_s);
  espera = Math.max(espera, piso);
  espera = Math.min(espera, tetoChat);

  let ler = Math.min(espera, lognormal(LATENCIA.lerFracao * espera, LATENCIA.lerSigma, rng));
  // The read receipt goes out before watching/reading: consumption sits between the receipt and typing.
  if (pisoConsumo > 0) ler = Math.min(ler, Math.max(0, espera - pisoConsumo));
  if (ativa) ler = Math.max(ler, Math.min(espera, LATENCIA.lerPisoAtiva_s));

  return { esperaAteLer_s: round1(ler), esperaAteDigitar_s: round1(espera), regime };
}
