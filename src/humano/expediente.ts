/**
 * Minimal (and independent) version of the business-hours logic of
 * `scripts/lib/expediente.ts`, reimplemented here because `scripts/` sits
 * outside the tsconfig `rootDir`/`include` (src) and importing from there would break
 * `tsc`. Just enough to decide inside/outside; NEVER throws (failure becomes
 * "inside business hours", i.e. without doubling the reading multiplier).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

type DiaSemana = 'dom' | 'seg' | 'ter' | 'qua' | 'qui' | 'sex' | 'sab';

export interface ExpedienteConfig {
  ativo: boolean;
  timezone: string;
  dias: Partial<Record<DiaSemana, [string, string]>>;
  recado_dentro: string;
  recado_fora: string;
  /** Holds deliveries until the next opening (default false = only delays). */
  segurarEnvios?: boolean;
  /** available/unavailable around the delivery (default true). */
  presencaCoerente?: boolean;
}

const DIAS_ORDEM: DiaSemana[] = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];

const DIA_POR_WEEKDAY: Record<string, DiaSemana> = {
  Sun: 'dom',
  Mon: 'seg',
  Tue: 'ter',
  Wed: 'qua',
  Thu: 'qui',
  Fri: 'sex',
  Sat: 'sab',
};

function hhmmEmMin(s: string): number {
  const [h, m] = s.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** True if `agora` (in `cfg`'s timezone) falls OUTSIDE the range configured for the day. */
export function foraDaFaixa(agora: Date, cfg: ExpedienteConfig): boolean {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: cfg.timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(agora);
  const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun';
  let hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  if (hh === 24) hh = 0; // Intl may return '24' at midnight in some environments
  const dia = DIA_POR_WEEKDAY[wd] ?? 'dom';
  const minutos = hh * 60 + mm;

  const faixa = cfg.dias[dia];
  if (!faixa || faixa.length !== 2) return true;
  const abre = hhmmEmMin(faixa[0]);
  const fecha = hhmmEmMin(faixa[1]);
  return !(minutos >= abre && minutos < fecha);
}

function isExpedienteConfig(v: unknown): v is ExpedienteConfig {
  if (!v || typeof v !== 'object') return false;
  const c = v as Record<string, unknown>;
  return (
    typeof c.ativo === 'boolean' &&
    typeof c.timezone === 'string' &&
    typeof c.dias === 'object' &&
    c.dias !== null
  );
}

/** Hour (0–23) and weekday (0 = Sunday) of `agora` in the timezone. Invalid timezone → UTC. */
export function horaLocal(agora: Date, timezone: string): { hora: number; diaSemana: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(agora);
    let hora = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    if (hora === 24) hora = 0;
    const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun';
    return { hora, diaSemana: DIAS_ORDEM.indexOf(DIA_POR_WEEKDAY[wd] ?? 'dom') };
  } catch {
    return { hora: agora.getUTCHours(), diaSemana: agora.getUTCDay() };
  }
}

/** Timezone offset (ms) at `instante`: local − UTC. */
function offsetMs(instante: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(instante);
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
  const h = g('hour') === 24 ? 0 : g('hour');
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), h, g('minute'), g('second'));
  return asUtc - Math.floor(instante.getTime() / 1000) * 1000;
}

/**
 * Next instant when business hours open, or null if `agora` is already inside
 * (or no day configured in the next 7). Walks day by day in the timezone.
 */
export function proximaAbertura(agora: Date, cfg: ExpedienteConfig): Date | null {
  if (!foraDaFaixa(agora, cfg)) return null;
  for (let d = 0; d < 8; d++) {
    const ref = new Date(agora.getTime() + d * 86_400_000);
    const off = offsetMs(ref, cfg.timezone);
    const local = new Date(ref.getTime() + off);
    const dia = DIAS_ORDEM[local.getUTCDay()] ?? 'dom';
    const faixa = cfg.dias[dia];
    if (!faixa) continue;
    const [hh, mm] = faixa[0].split(':').map(Number);
    const abertura = new Date(
      Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hh ?? 0, mm ?? 0) -
        off,
    );
    if (abertura.getTime() > agora.getTime()) return abertura;
  }
  return null;
}

/** Raw (validated) config or null: file missing/invalid. Never throws. */
export async function lerExpediente(dataDir: string): Promise<ExpedienteConfig | null> {
  try {
    const cfg: unknown = JSON.parse(await readFile(join(dataDir, 'expediente.json'), 'utf8'));
    return isExpedienteConfig(cfg) ? cfg : null;
  } catch {
    return null;
  }
}

/**
 * True if, right now, the chat is outside the business hours configured in
 * `<dataDir>/expediente.json`. Missing file, invalid JSON or
 * `ativo !== true` → false (never throws).
 */
export async function foraDoExpediente(
  dataDir: string,
  agora: Date = new Date(),
): Promise<boolean> {
  const cfg = await lerExpediente(dataDir);
  if (!cfg || cfg.ativo !== true) return false;
  return foraDaFaixa(agora, cfg);
}
