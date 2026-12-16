/**
 * Minutes field of the Settings (sync interval, radar deadlines).
 * The server only accepts from 1 up and rounds; here the same rule becomes a message
 * on screen, instead of the value being ignored without notice.
 */
export type LeituraMinutos = { ok: true; valor: number } | { ok: false; erro: string };

export function lerMinutos(texto: string, opcoes: { max?: number } = {}): LeituraMinutos {
  const limpo = texto.trim();
  const n = limpo === '' ? Number.NaN : Number(limpo);
  const { max } = opcoes;
  const dentro = Number.isFinite(n) && n >= 1 && (max === undefined || n <= max);
  if (!dentro) {
    return {
      ok: false,
      erro: max === undefined ? 'Enter a number of minutes greater than zero.' : `Use 1 to ${max.toLocaleString('en-US')} minutes.`,
    };
  }
  return { ok: true, valor: Math.round(n) };
}
