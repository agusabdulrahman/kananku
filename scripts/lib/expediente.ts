export type DiaSemana = 'dom' | 'seg' | 'ter' | 'qua' | 'qui' | 'sex' | 'sab';

/** Config of the automatic business-hours status. Lives in `<DATA_DIR>/expediente.json`. */
export interface ExpedienteConfig {
  /** Liga/desliga o agendador. */
  ativo: boolean;
  /** Timezone used to interpret the hours (e.g. 'America/Sao_Paulo'). */
  timezone: string;
  /**
   * [opens, closes) range per weekday, in 'HH:MM' format. A missing day or
   * undefined range = closed all day (e.g. Sat/Sun with no entry = always closed).
   */
  dias: Partial<Record<DiaSemana, [string, string]>>;
  /** Recado aplicado quando DENTRO do expediente. */
  recado_dentro: string;
  /** Recado aplicado quando FORA do expediente. */
  recado_fora: string;
}

/** Extrai {dia, minutos-desde-meia-noite} de um instante NO fuso pedido. */
function noFuso(agora: Date, timezone: string): { dia: DiaSemana; minutos: number } {
  // 'en-US' with weekday short gives 'Mon'/'Tue'/...; do we map via getUTCDay over a
  // reconstructed instant? More robust: use Intl with the parts and the weekday.
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(agora);
  const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun';
  let hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  // Intl may return '24' at midnight in some environments; normalize.
  if (hh === 24) hh = 0;
  const mapa: Record<string, DiaSemana> = {
    Sun: 'dom',
    Mon: 'seg',
    Tue: 'ter',
    Wed: 'qua',
    Thu: 'qui',
    Fri: 'sex',
    Sat: 'sab',
  };
  return { dia: mapa[wd] ?? 'dom', minutos: hh * 60 + mm };
}

/** Converte 'HH:MM' em minutos desde a meia-noite. */
function hhmmEmMin(s: string): number {
  const [h, m] = s.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * 'dentro' if `agora` (in the config's timezone) falls in the [opens, closes) range of the
 * matching day; otherwise 'fora'. A missing day or undefined range = 'fora'.
 */
export function estadoExpediente(agora: Date, cfg: ExpedienteConfig): 'dentro' | 'fora' {
  const { dia, minutos } = noFuso(agora, cfg.timezone);
  const faixa = cfg.dias[dia];
  if (!faixa || faixa.length !== 2) return 'fora';
  const abre = hhmmEmMin(faixa[0]);
  const fecha = hhmmEmMin(faixa[1]);
  return minutos >= abre && minutos < fecha ? 'dentro' : 'fora';
}

/** O recado correspondente ao estado. */
export function recadoPara(estado: 'dentro' | 'fora', cfg: ExpedienteConfig): string {
  return estado === 'dentro' ? cfg.recado_dentro : cfg.recado_fora;
}

export interface AcaoExpediente {
  /** Se deve chamar o control server para trocar o recado agora. */
  aplicar: boolean;
  /** Estado calculado para `agora`. */
  estado: 'dentro' | 'fora';
  /** Status to apply (only when `aplicar` is true), otherwise null. */
  recado: string | null;
}

/**
 * Scheduler rule: swap the status ONLY on the transition. Does not apply if business hours
 * are off (`ativo:false`) or if the new state equals the last applied one
 * (anti-spam). On the first boot (`ultimoAplicado === null`) it applies the current state.
 */
export function decidirAcao(
  agora: Date,
  cfg: ExpedienteConfig,
  ultimoAplicado: 'dentro' | 'fora' | null,
): AcaoExpediente {
  const estado = estadoExpediente(agora, cfg);
  if (!cfg.ativo || estado === ultimoAplicado) {
    return { aplicar: false, estado, recado: null };
  }
  return { aplicar: true, estado, recado: recadoPara(estado, cfg) };
}
