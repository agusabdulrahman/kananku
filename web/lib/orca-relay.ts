import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CloudDestino, cloudDestinoDoEnv, cloudPostTo } from './cloud';
import {
  executeLocalOrcaCommand,
  getOrcaBin,
  type OrcaCommandResult,
  type OrcaPendingCommand,
  type OrcaSnapshot,
  orcaAppAberto,
  readLocalOrcaSnapshot,
  readLocalTerminalScreen,
} from './orca-bridge';
import { intervaloRelay } from './orca-terminal';

const LOCK_STALE_MS = 12_000;

let relayStarted = false;
const screenCache = new Map<string, { ts: number; tail: string[]; draft?: string | null }>();
// Handles with a stream open in the cloud (comes back in the sync_push return), PER DESTINATION: what
// one collector watches does not vanish when the other answers without a watch.
const terminaisAssistidos = new Map<string, string[]>();

export function registrarTerminaisAssistidos(destinoUrl: string, handles: string[]): void {
  if (handles.length === 0) terminaisAssistidos.delete(destinoUrl);
  else terminaisAssistidos.set(destinoUrl, handles);
}

/** Union of the terminals watched across all destinations. */
export function terminaisAssistidosAgora(): string[] {
  return [...new Set([...terminaisAssistidos.values()].flat())];
}

/** A relay destination: the cloud collector that receives the snapshot (and returns commands). */
export type OrcaRelayDestino = CloudDestino & { rotulo?: string };

/**
 * Lock PER DESTINATION: processes that sync with different collectors (business and
 * personal, for example) do not compete for the same file. Name derived from the URL.
 */
export function orcaRelayLockFile(destino: CloudDestino): string {
  const hash = createHash('sha1').update(destino.url.replace(/\/+$/, '')).digest('hex').slice(0, 8);
  return join(tmpdir(), `wac-orca-relay-${hash}.lock`);
}

/**
 * Tries to take the destination lock. A still-fresh lock from another process = refused.
 * A free, stale or already-ours lock = accepted. It only writes when taking over (free/stale):
 * renewal is separate (`renewOrcaRelayLock`) and happens only on a successful cycle,
 * so a stuck owner does not hold the lock beyond LOCK_STALE_MS.
 */
export async function acquireOrcaRelayLock(lockFile: string, pid: number): Promise<boolean> {
  const now = Date.now();
  try {
    const raw = await readFile(lockFile, 'utf8');
    const parsed = JSON.parse(raw) as { pid?: number; ts?: number };
    if (parsed.pid === pid) return true;
    if (parsed.pid && parsed.ts && now - parsed.ts < LOCK_STALE_MS) return false;
  } catch {
    // lock does not exist or is invalid
  }
  try {
    await writeFile(lockFile, JSON.stringify({ pid, ts: now }), 'utf8');
    return true;
  } catch {
    return false;
  }
}

export async function renewOrcaRelayLock(lockFile: string, pid: number): Promise<void> {
  try {
    await writeFile(lockFile, JSON.stringify({ pid, ts: Date.now() }), 'utf8');
  } catch {
    // without a renewed lock, another process takes over after LOCK_STALE_MS — desired behavior
  }
}

/** Attaches screenTail of the active terminals (6 s cache per terminal; a watched terminal always fresh). */
async function anexarTelas(snapshot: OrcaSnapshot): Promise<void> {
  const now = Date.now();
  const assistidos = new Set(terminaisAssistidosAgora());
  const activeSlugs = Object.values(snapshot.bySlug).filter((p) => p.liveTerminalCount > 0);
  await Promise.all(
    activeSlugs.map(async (proj) => {
      for (const ag of proj.agents) {
        if (!ag.terminalHandle) continue;
        const cached = screenCache.get(ag.terminalHandle);
        if (cached && now - cached.ts < 6000 && !assistidos.has(ag.terminalHandle)) {
          ag.screenTail = cached.tail;
          ag.draft = cached.draft;
          continue;
        }
        const screen = await readLocalTerminalScreen(ag.terminalHandle);
        if (screen) {
          ag.screenTail = screen.tail;
          ag.draft = screen.draft;
          screenCache.set(ag.terminalHandle, {
            ts: now,
            tail: screen.tail,
            draft: screen.draft,
          });
        }
      }
    }),
  );
}

/** Fresh CLI snapshot with the screens already attached; throws if the CLI did not respond. */
export async function lerSnapshotParaRelay(): Promise<OrcaSnapshot> {
  const snapshot = await readLocalOrcaSnapshot(true);
  if (!snapshot) throw new Error('CLI do Orca não devolveu snapshot');
  await anexarTelas(snapshot);
  return snapshot;
}

/**
 * One cycle: publishes the snapshot to the destination and executes the commands that came back.
 * Without `destino`, uses the `WAC_CLOUD_*` trio; without `snapshotPronto`, reads the CLI on the spot.
 * Throws when the push fails (the caller decides whether to renew the lock).
 */
export async function runSingleOrcaRelayCycle(
  pendingResults: OrcaCommandResult[] = [],
  destino: CloudDestino | null = cloudDestinoDoEnv(),
  snapshotPronto?: OrcaSnapshot,
): Promise<OrcaCommandResult[]> {
  if (!destino || !getOrcaBin()) return [];

  const snapshot = snapshotPronto ?? (await lerSnapshotParaRelay());

  const res = await cloudPostTo(destino, '/api/escritorio/orca', {
    acao: 'sync_push',
    snapshot,
    commandResults: pendingResults,
  });

  const data = (await res.json()) as {
    ok?: boolean;
    pendingCommands?: OrcaPendingCommand[];
    watch?: string[];
  };
  registrarTerminaisAssistidos(destino.url, Array.isArray(data?.watch) ? data.watch : []);

  const cmds = Array.isArray(data?.pendingCommands) ? data.pendingCommands : [];
  if (cmds.length === 0) return [];

  const results: OrcaCommandResult[] = [];
  for (const cmd of cmds) {
    const r = await executeLocalOrcaCommand(cmd);
    if (r.terminalHandle) {
      screenCache.delete(r.terminalHandle);
    }
    results.push(r);
  }
  return results;
}

export interface OrcaRelayCycleInfo {
  destino: OrcaRelayDestino;
  /** false = another process is syncing this destination. */
  lock: boolean;
  executed: number;
}

export interface OrcaRelayLoopOptions {
  /** Destinations to feed; default = the `WAC_CLOUD_*` trio (read every cycle). */
  destinos?: OrcaRelayDestino[];
  /** Called on every cycle that failed (the host decides whether to log). */
  onError?: (err: unknown, destino: OrcaRelayDestino) => void;
  /** Called on every completed cycle. */
  onCycle?: (info: OrcaRelayCycleInfo) => void;
  /** `false` keeps the process alive only through the timer (dedicated daemon). */
  unref?: boolean;
}

/**
 * Starts the Mac -> Railway Cloud sync loop in the background.
 * Safe to call in multiple processes (lockfile in tmpdir, one per destination).
 */
export function startOrcaRemoteRelayLoop(
  intervalMs = 4500,
  opts: OrcaRelayLoopOptions = {},
): void {
  if (relayStarted) return;
  // Turns off the bridge in this process, for a machine that does not use Orca.
  if (process.env.WAC_ORCA_RELAY === '0') return;
  if (!getOrcaBin()) return;
  relayStarted = true;

  const myPid = process.pid;
  // Results of executed commands that have not yet gone back to the origin destination.
  const queuedResults = new Map<string, OrcaCommandResult[]>();
  let running = false;

  const destinosDoCiclo = (): OrcaRelayDestino[] => {
    if (opts.destinos && opts.destinos.length > 0) return opts.destinos;
    const env = cloudDestinoDoEnv();
    return env ? [env] : [];
  };

  const guardarResultados = (destino: OrcaRelayDestino, results: OrcaCommandResult[]) => {
    if (results.length === 0) return;
    queuedResults.set(destino.url, [...(queuedResults.get(destino.url) ?? []), ...results]);
  };

  const cicloDoDestino = async (destino: OrcaRelayDestino, snapshot: OrcaSnapshot | null) => {
    const lockFile = orcaRelayLockFile(destino);
    try {
      const hasLock = await acquireOrcaRelayLock(lockFile, myPid);
      if (!hasLock) {
        opts.onCycle?.({ destino, lock: false, executed: 0 });
        return;
      }
      if (!snapshot) throw new Error('CLI do Orca não devolveu snapshot');

      const pendentes = queuedResults.get(destino.url) ?? [];
      queuedResults.set(destino.url, []);
      let newResults: OrcaCommandResult[];
      try {
        newResults = await runSingleOrcaRelayCycle(pendentes, destino, snapshot);
      } catch (err) {
        // The push failed: the results go back to the queue and the lock is NOT renewed.
        guardarResultados(destino, pendentes);
        throw err;
      }
      await renewOrcaRelayLock(lockFile, myPid);

      // If we just executed commands coming from the cloud, we do an immediate push
      // with the results and the updated screen for a < 1s response in the browser!
      // Whatever this second push returns (a command queued in the meantime) goes out in the next cycle.
      if (newResults.length > 0) {
        try {
          guardarResultados(destino, await runSingleOrcaRelayCycle(newResults, destino));
        } catch (err) {
          guardarResultados(destino, newResults);
          throw err;
        }
      }
      opts.onCycle?.({ destino, lock: true, executed: newResults.length });
    } catch (err) {
      // Silent in the background so as never to affect the host process
      opts.onError?.(err, destino);
    }
  };

  const tick = async () => {
    if (running) return;
    const destinos = destinosDoCiclo();
    if (destinos.length === 0) return;
    running = true;
    try {
      // The turn before the CLI: only whoever holds the lock of some destination reads Orca. Before, every
      // process (two MCPs per open session) brought up the CLI on every pass and only then
      // found out another was already syncing; with several sessions that was several CLIs per second.
      const comVez: OrcaRelayDestino[] = [];
      for (const destino of destinos) {
        if (await acquireOrcaRelayLock(orcaRelayLockFile(destino), myPid)) comVez.push(destino);
        else opts.onCycle?.({ destino, lock: false, executed: 0 });
      }
      if (comVez.length === 0) return;
      // With the Orca app closed there is no terminal to mirror: the CLI does not even start.
      if (!(await orcaAppAberto())) return;
      // One CLI read per pass, shared across destinations.
      const snapshot = await lerSnapshotParaRelay().catch(() => null);
      // Destinations in parallel: a slow or down collector does not delay the other.
      await Promise.all(comVez.map((destino) => cicloDoDestino(destino, snapshot)));
    } finally {
      running = false;
    }
  };

  // Reschedules on every pass: the interval shortens while some terminal is
  // being watched by the cloud stream and goes back to normal when nobody is looking.
  // An error in any callback never interrupts the rescheduling.
  const agendar = (ms: number) => {
    const timer = setTimeout(async () => {
      try {
        await tick();
      } catch {
        // host callbacks may throw; the loop continues
      } finally {
        agendar(intervaloRelay(terminaisAssistidosAgora().length, intervalMs));
      }
    }, ms);
    if (opts.unref !== false && typeof timer.unref === 'function') {
      timer.unref();
    }
  };
  agendar(800);
}
