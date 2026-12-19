import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { OrcaSnapshot } from './orca-bridge';

// Each Orca CLI call boots the whole Electron. Whoever does not have the turn (another
// process's lock still fresh) and whoever has the Orca app closed must not call the CLI.
let leiturasDaCli = 0;
let appAberto = false;

vi.mock('./orca-bridge', () => ({
  getOrcaBin: () => '/fake/orca',
  orcaAppAberto: async () => appAberto,
  readLocalOrcaSnapshot: async (): Promise<OrcaSnapshot> => {
    leiturasDaCli++;
    return { available: true, source: 'local-cli', bySlug: {}, updatedAt: new Date().toISOString() } as OrcaSnapshot;
  },
  readLocalTerminalScreen: async () => null,
  executeLocalOrcaCommand: async () => ({ id: 'x', ok: true, completedAt: new Date().toISOString() }),
}));

vi.mock('./cloud', () => ({
  cloudDestinoDoEnv: () => null,
  cloudPostTo: async () => ({ json: async () => ({ ok: true }) }),
}));

let tmp: string;

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-orca-vez-'));
  // Locks do relay moram em tmpdir(): isolado por teste.
  process.env.TMPDIR = tmp;
});

afterAll(async () => {
  delete process.env.WAC_ORCA_RELAY;
  await rm(tmp, { recursive: true, force: true });
});

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('relay\'s turn before the Orca CLI', () => {
  it('without the turn or with the app closed does not read the CLI; with both, it reads', async () => {
    const relay = await import('./orca-relay');
    const destino = { url: 'https://vez.example' };
    const lockFile = relay.orcaRelayLockFile(destino);
    // Another process (a pid that is not ours) just took the turn.
    await writeFile(lockFile, JSON.stringify({ pid: 999_999, ts: Date.now() }), 'utf8');

    const ciclos: Array<{ lock: boolean }> = [];
    relay.startOrcaRemoteRelayLoop(30, {
      destinos: [destino],
      unref: false,
      onCycle: (info) => ciclos.push({ lock: info.lock }),
    });

    // O primeiro ciclo sai em 800 ms; depois, a cada 30 ms.
    await esperar(1200);
    expect(ciclos.some((c) => !c.lock)).toBe(true);
    expect(leiturasDaCli).toBe(0);

    // The other process vanishes: the turn becomes ours, but the Orca app is closed.
    await rm(lockFile, { force: true });
    await esperar(300);
    expect(leiturasDaCli).toBe(0);

    // The app opens: now the cycle reads the CLI and syncs.
    appAberto = true;
    await esperar(300);
    expect(leiturasDaCli).toBeGreaterThan(0);
    expect(ciclos.some((c) => c.lock)).toBe(true);
  });

  it('WAC_ORCA_RELAY=0 does not turn the bridge on', async () => {
    vi.resetModules();
    process.env.WAC_ORCA_RELAY = '0';
    const fresco = await import('./orca-relay');
    const ciclos: unknown[] = [];
    fresco.startOrcaRemoteRelayLoop(30, {
      destinos: [{ url: 'https://desligado.example' }],
      unref: false,
      onCycle: (info) => ciclos.push(info),
    });
    await esperar(1000);
    expect(ciclos).toEqual([]);
  });
});
