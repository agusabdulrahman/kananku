/**
 * Orca bridge daemon: keeps the Mac -> cloud relay alive even with no Claude Code
 * session (the MCP also runs the relay, but only while it is open). On each cycle it
 * reads the Orca state through the local CLI, publishes the snapshot to the cloud panel and runs
 * the commands the UI queued there. The tmpdir lock guarantees only one process
 * syncs at a time (MCP or daemon, whichever got it first).
 *
 * Run: `npm run orca-bridge` (loads the root .env). Variables:
 *   WAC_CLOUD_URL/USER/PASS        main destination (without them the daemon exits with code 2)
 *   WAC_PESSOAL_URL/USER/PASS      second destination (personal collector), optional
 *   WAC_DATA_DIR                   data root (default ./data)
 *   WAC_ORCA_BRIDGE_INTERVALO_MS   cycle interval (default 3500: cloud snapshot < 10 s)
 *   WAC_ORCA_BRIDGE_VERBOSE=1      logs every cycle (default: errors only)
 */
import { resolve } from 'node:path';
import type { OrcaRelayDestino } from '../web/lib/orca-relay';

// The panel libs resolve DATA_DIR from env — set it before importing them (dynamic).
const DATA_DIR = process.env.WAC_DATA_DIR ?? resolve(process.cwd(), 'data');
process.env.WAC_DATA_DIR = DATA_DIR;

const INTERVALO_MS = Number(process.env.WAC_ORCA_BRIDGE_INTERVALO_MS ?? '3500');
const VERBOSE = process.env.WAC_ORCA_BRIDGE_VERBOSE === '1';

function log(msg: string): void {
  console.log(`[orca-bridge ${new Date().toISOString()}] ${msg}`);
}

async function main(): Promise<void> {
  const { cloudDestinoDoEnv } = await import('../web/lib/cloud');
  const { getOrcaBin } = await import('../web/lib/orca-bridge');
  const { startOrcaRemoteRelayLoop } = await import('../web/lib/orca-relay');

  const bin = getOrcaBin();
  if (!bin) {
    console.error('[orca-bridge] Orca CLI not found (ORCA_CLI_COMMAND, ~/.local/bin/orca, /Applications/Orca.app).');
    process.exit(2);
  }
  const principal = cloudDestinoDoEnv();
  if (!principal) {
    console.error('[orca-bridge] WAC_CLOUD_URL ausente: nada para sincronizar. Configure o trio WAC_CLOUD_* no .env da raiz.');
    process.exit(2);
  }

  // Principal (business) sempre; o coletor pessoal entra se o trio dele existir.
  const destinos: OrcaRelayDestino[] = [{ ...principal, rotulo: 'principal' }];
  if (process.env.WAC_PESSOAL_URL) {
    destinos.push({
      url: process.env.WAC_PESSOAL_URL,
      user: process.env.WAC_PESSOAL_USER,
      pass: process.env.WAC_PESSOAL_PASS,
      rotulo: 'pessoal',
    });
  }

  log(
    `iniciando · cli=${bin} · destinos=${destinos.map((d) => `${d.rotulo}=${d.url}`).join(' ')} · a cada ${INTERVALO_MS} ms`,
  );

  const ultimoErro = new Map<string, string>();
  startOrcaRemoteRelayLoop(INTERVALO_MS, {
    unref: false,
    destinos,
    onError: (err, destino) => {
      const msg = err instanceof Error ? err.message : String(err);
      // A repeated error (cloud down) becomes a single line, not one per cycle.
      if (msg !== ultimoErro.get(destino.url) || VERBOSE) log(`[${destino.rotulo}] ciclo falhou: ${msg}`);
      ultimoErro.set(destino.url, msg);
    },
    onCycle: ({ destino, lock, executed }) => {
      if (lock && ultimoErro.has(destino.url)) {
        log(`[${destino.rotulo}] ciclo voltou a funcionar`);
        ultimoErro.delete(destino.url);
      }
      if (VERBOSE) {
        log(
          lock
            ? `[${destino.rotulo}] ciclo ok · comandos executados: ${executed}`
            : `[${destino.rotulo}] ciclo pulado: outro processo segura o lock`,
        );
      }
    },
  });

  const parar = (sinal: string) => {
    log(`${sinal} recebido, encerrando`);
    process.exit(0);
  };
  process.on('SIGTERM', () => parar('SIGTERM'));
  process.on('SIGINT', () => parar('SIGINT'));
}

void main();
