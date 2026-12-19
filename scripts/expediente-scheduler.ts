/**
 * Business-hours status scheduler. On each tick: reads expediente.json, computes whether
 * we are INSIDE/OUTSIDE business hours and, ONLY on the transition, swaps the profile
 * status/"about" via the collector's control API (POST /profile/status). Standalone
 * process (like scripts/notifier.ts), idempotent: if the collector is
 * offline at that moment, the swap fails and is retried on the next tick.
 *
 * Run: `npm run expediente` (via tsx). Variables:
 *   WAC_DATA_DIR              data root (default ./data)
 *   WAC_CONTROL_PORT          control server port (default 4310)
 *   WAC_EXPEDIENTE_INTERVALO_MS  tick interval (default 300000 = 5min)
 */
import { resolve } from 'node:path';

// The panel libs resolve DATA_DIR/CONTROL from env — set it before importing them.
const DATA_DIR = process.env.WAC_DATA_DIR ?? resolve(process.cwd(), 'data');
process.env.WAC_DATA_DIR = DATA_DIR;

const INTERVALO_MS = Number(process.env.WAC_EXPEDIENTE_INTERVALO_MS ?? '300000');

async function tick(): Promise<void> {
  const { CONTROL_URL } = await import('../web/lib/paths');
  const { lerExpediente, lerEstadoAplicado, gravarEstadoAplicado } = await import(
    './lib/expediente-store'
  );
  const { decidirAcao } = await import('./lib/expediente');

  const cfg = await lerExpediente(DATA_DIR);
  if (!cfg.ativo) return; // desligado: nada a fazer

  const ultimo = await lerEstadoAplicado(DATA_DIR);
  const acao = decidirAcao(new Date(), cfg, ultimo);
  if (!acao.aplicar || acao.recado === null) return;

  try {
    const res = await fetch(`${CONTROL_URL}/profile/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: acao.recado }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      console.error(`[expediente] falha ao aplicar recado (${acao.estado}):`, data.error ?? res.status);
      return; // does NOT persist the state — retries on the next tick
    }
    await gravarEstadoAplicado(DATA_DIR, acao.estado);
    console.log(`[expediente] recado trocado → ${acao.estado}: "${acao.recado}"`);
  } catch (err) {
    console.error('[expediente] collector offline? retrying on the next tick:', err);
  }
}

async function main(): Promise<void> {
  console.log(
    `[expediente] agendador iniciado (DATA_DIR=${DATA_DIR}, intervalo=${INTERVALO_MS}ms). ` +
      `Edite expediente.json e ponha "ativo": true para ligar.`,
  );
  await tick(); // applies the current state at boot (if there is a transition vs the persisted one)
  setInterval(() => {
    void tick();
  }, INTERVALO_MS);
}

void main();
