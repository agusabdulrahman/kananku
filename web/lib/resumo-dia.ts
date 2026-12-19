import { diaBrt } from './agenda-semana';

/**
 * Validates the `data` of `resumo_do_dia`: YYYY-MM-DD of a date that actually exists.
 * Returns the value itself, or throws an error with the message to show the MCP client.
 */
export function validarDataDia(data: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
  const valida = m !== null && (() => {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
  })();
  if (!valida) throw new Error(`invalid date "${data}": use YYYY-MM-DD (e.g. 2026-12-07)`);
  return data;
}

/** Day (YYYY-MM-DD) in Brasília of a message, from the ISO timestamp in UTC. */
export function diaBrtDaMensagem(timestamp: string): string {
  return diaBrt(Date.parse(timestamp));
}

/** Messages whose Brasília day is `dia`. */
export function mensagensDoDiaBrt<T extends { timestamp: string }>(msgs: T[], dia: string): T[] {
  return msgs.filter((m) => diaBrtDaMensagem(m.timestamp) === dia);
}
