import { open, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { logger } from '../logger.js';
import { writeJsonAtomicNode } from '../storage/atomic.js';
import { fundirConversa } from '../storage/fundir-conversa.js';
import { type Buraco, detectarBuraco, precisaAvatar, proximaExecucaoMs, type RegistroTail } from './reconciler-core.js';

/**
 * Reconciler: from time to time (interval configurable by the panel),
 * checks group names and history gaps, and asks the phone for a backfill
 * when there is an anchor. Lives INSIDE the collector — the Baileys session is single and cannot
 * be shared with another process.
 */

export interface ReconcilerDeps {
  dataDir: string;
  connected(): boolean;
  refreshGroups(): Promise<void>;
  lastActivityOf(slug: string): number | null;
  fetchHistoryBefore(
    jid: string,
    ancora: { id: string; timestampMs: number; fromMe: boolean; sender: string },
  ): Promise<boolean>;
  watchedEntries(): Array<{ id: string; slug: string | undefined }>;
  /** Real phone of a user-part (LID→phone), from the contacts sidecar. */
  phoneOf(userPart: string): string | null;
  /** Profile photo URL of a jid (null if none/error). */
  avatarUrl(jid: string): Promise<string | null>;
  /** Downloads and saves a contact's photo in the slug's directory. */
  saveAvatarDm(slug: string, url: string | null): Promise<boolean>;
}

export interface ReconcilerResumo {
  executadoEm: string;
  conectado: boolean;
  chatsVerificados: number;
  pedidosBackfill: number;
  aguardandoAncora: string[];
  duplicatasFundidas: number;
  avataresAtualizados: number;
}

interface StatusFile {
  ultimaExecucao: string | null;
  proximaExecucao: string | null;
  intervaloMin: number;
  resumo: ReconcilerResumo | null;
  /** slug -> last anchor already requested (does not repeat the request for the same anchor). */
  ancorasTentadas: Record<string, string>;
}

/** Cap of history requests per tick — each request wakes the phone. */
const MAX_PEDIDOS_POR_TICK = 5;
const DEFAULT_INTERVALO_MIN = 15;
/** How many bytes at the end of the jsonl suffice for detection (≈ dozens of msgs). */
const TAIL_BYTES = 64 * 1024;
/**
 * Cap of each external call in the cycle (WhatsApp or download). Without it, a
 * promise that never resolves leaves `rodando` stuck forever, and the cycle stops
 * merging LID×phone DMs.
 */
const TETO_CHAMADA_MS = 90_000;
/** A cycle that exceeds this is considered stuck and does not block the next one. */
const CICLO_TRAVADO_MS = 15 * 60_000;

/** Rejects if `p` does not resolve within `ms` — the original promise is left running. */
export function comTeto<T>(p: Promise<T>, ms: number, rotulo: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const teto = new Promise<never>((_, rejeitar) => {
    timer = setTimeout(() => rejeitar(new Error(`${rotulo}: sem resposta em ${ms} ms`)), ms);
    timer.unref?.();
  });
  return Promise.race([p, teto]).finally(() => clearTimeout(timer));
}

export class Reconciler {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private rodando = false;
  private rodandoDesde = 0;
  private ancorasTentadas: Record<string, string> = {};

  constructor(private readonly deps: ReconcilerDeps) {}

  private configPath(): string {
    return join(this.deps.dataDir, 'reconciler.config.json');
  }
  private statusPath(): string {
    return join(this.deps.dataDir, '.reconciler-status.json');
  }

  async start(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.statusPath(), 'utf8')) as Partial<StatusFile>;
      if (raw.ancorasTentadas) this.ancorasTentadas = raw.ancorasTentadas;
    } catch {
      // first boot — no previous state
    }
    await this.agendar();
  }

  /** Current interval — re-read on every scheduling (panel edits without restart). */
  private async intervaloMin(): Promise<number> {
    try {
      const cfg = JSON.parse(await readFile(this.configPath(), 'utf8')) as {
        intervaloMin?: number;
      };
      if (typeof cfg.intervaloMin === 'number' && cfg.intervaloMin > 0) return cfg.intervaloMin;
    } catch {
      // no config → default
    }
    return DEFAULT_INTERVALO_MIN;
  }

  private async agendar(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    const intervalo = await this.intervaloMin();
    const proxima = proximaExecucaoMs(Date.now(), intervalo);
    this.timer = setTimeout(() => {
      void this.tickNow('auto').catch((err) =>
        logger.error({ err }, 'Reconciliador: tick falhou.'),
      );
    }, proxima - Date.now());
    this.timer.unref?.();
    await this.persistStatus(null, proxima, intervalo);
  }

  /** Runs a cycle now (auto or manual) and schedules the next one. */
  async tickNow(motivo: 'auto' | 'manual'): Promise<ReconcilerResumo> {
    if (this.rodando && Date.now() - this.rodandoDesde > CICLO_TRAVADO_MS) {
      logger.warn(
        { desde: new Date(this.rodandoDesde).toISOString() },
        'Reconciliador: ciclo anterior travado, seguindo com um novo.',
      );
      this.rodando = false;
    }
    if (this.rodando) {
      return {
        executadoEm: new Date().toISOString(),
        conectado: this.deps.connected(),
        chatsVerificados: 0,
        pedidosBackfill: 0,
        aguardandoAncora: [],
        duplicatasFundidas: 0,
        avataresAtualizados: 0,
      };
    }
    this.rodando = true;
    this.rodandoDesde = Date.now();
    const resumo: ReconcilerResumo = {
      executadoEm: new Date().toISOString(),
      conectado: this.deps.connected(),
      chatsVerificados: 0,
      pedidosBackfill: 0,
      aguardandoAncora: [],
      duplicatasFundidas: 0,
      avataresAtualizados: 0,
    };
    try {
      // 1) Duplicate DMs (LID×phone) — local merge, independent of the connection.
      // Comes first: it is not held hostage by the network calls of the following steps.
      await this.fundirDuplicatasDm(resumo);

      if (resumo.conectado) {
        // 2) Names/renames — cheap and idempotent (a stable slug does not fragment).
        await comTeto(this.deps.refreshGroups(), TETO_CHAMADA_MS, 'refreshGroups').catch((err) =>
          logger.warn({ err }, 'Reconciliador: refreshGroups falhou.'),
        );

        // 3) History gaps in the monitored groups.
        for (const { id: jid, slug } of this.deps.watchedEntries()) {
          if (!slug) continue;
          resumo.chatsVerificados++;
          const tail = await this.lerTail(slug);
          const buraco = detectarBuraco(tail, this.deps.lastActivityOf(slug), Date.now());
          if (!buraco) continue;
          if (buraco.tipo === 'sem_ancora') {
            resumo.aguardandoAncora.push(slug);
            continue;
          }
          await this.pedirBackfill(jid, slug, buraco, resumo);
          if (resumo.pedidosBackfill >= MAX_PEDIDOS_POR_TICK) break;
        }
      }
      // 4) Profile photos of active contacts (groups already have their own flow).
      if (resumo.conectado) await this.atualizarAvataresDm(resumo);
      logger.info({ motivo, ...resumo }, '🔄 Reconciliador executado.');
    } finally {
      this.rodando = false;
      await this.agendarComResumo(resumo);
    }
    return resumo;
  }

  private async pedirBackfill(
    jid: string,
    slug: string,
    buraco: Extract<Buraco, { tipo: 'com_ancora' }>,
    resumo: ReconcilerResumo,
  ): Promise<void> {
    // Same anchor as before = the phone had nothing more; do not insist.
    if (this.ancorasTentadas[slug] === buraco.ancora.id) return;
    try {
      const ok = await comTeto(
        this.deps.fetchHistoryBefore(jid, buraco.ancora),
        TETO_CHAMADA_MS,
        'fetchHistoryBefore',
      );
      if (ok) {
        this.ancorasTentadas[slug] = buraco.ancora.id;
        resumo.pedidosBackfill++;
        logger.info({ slug, ancora: buraco.ancora.id }, '🕳️  Backfill pedido ao celular.');
      }
    } catch (err) {
      logger.warn({ err, slug }, 'Reconciliador: fetchMessageHistory falhou.');
    }
  }

  /**
   * Merges `dm-<lid>` directories into `dm-<phone>` when the contacts
   * sidecar knows the mapping (reliable source — never by name). Skips
   * directories with a recent write (the collector may be writing to them).
   */
  private async fundirDuplicatasDm(resumo: ReconcilerResumo): Promise<void> {
    const TETO_POR_TICK = 3;
    const ESCRITA_RECENTE_MS = 10 * 60_000;
    let dirs: string[];
    try {
      dirs = (await readdir(this.deps.dataDir)).filter((d) => d.startsWith('dm-'));
    } catch {
      return;
    }
    for (const dir of dirs) {
      if (resumo.duplicatasFundidas >= TETO_POR_TICK) return;
      const id = dir.slice(3);
      const fone = this.deps.phoneOf(id);
      if (!fone || fone === id) continue;
      const alvo = `dm-${fone}`;
      if (alvo === dir) continue;
      try {
        const s = await stat(join(this.deps.dataDir, dir, 'messages.jsonl'));
        if (Date.now() - s.mtimeMs < ESCRITA_RECENTE_MS) continue;
      } catch {
        // no jsonl — the merge becomes a simple move, carry on
      }
      const r = await fundirConversa(this.deps.dataDir, alvo, dir);
      if (r.ok) {
        resumo.duplicatasFundidas++;
        logger.info({ de: dir, para: alvo }, '🧬 DM duplicada fundida.');
      }
    }
  }

  /**
   * Fetches the profile photo for active DMs without an avatar (or with an old avatar).
   * Cap per tick + pause between calls — profile photos have a rate limit.
   */
  private async atualizarAvataresDm(resumo: ReconcilerResumo): Promise<void> {
    const TETO_POR_TICK = 8;
    let dirs: string[];
    try {
      dirs = (await readdir(this.deps.dataDir)).filter((d) => d.startsWith('dm-'));
    } catch {
      return;
    }
    const agora = Date.now();
    for (const dir of dirs) {
      if (resumo.avataresAtualizados >= TETO_POR_TICK) return;
      let msgsMtime: number;
      try {
        msgsMtime = (await stat(join(this.deps.dataDir, dir, 'messages.jsonl'))).mtimeMs;
      } catch {
        continue;
      }
      let avatarMtime: number | null = null;
      try {
        avatarMtime = (await stat(join(this.deps.dataDir, dir, 'avatar.jpg'))).mtimeMs;
      } catch {
        // no avatar yet
      }
      if (!precisaAvatar(msgsMtime, avatarMtime, agora)) continue;

      const id = dir.slice(3);
      const fone = this.deps.phoneOf(id) ?? (/^\d{10,15}$/.test(id) ? id : null);
      if (!fone) continue; // LID without a known phone — no dialable jid
      try {
        const url = await comTeto(
          this.deps.avatarUrl(`${fone}@s.whatsapp.net`),
          TETO_CHAMADA_MS,
          'avatarUrl',
        );
        const ok = await comTeto(this.deps.saveAvatarDm(dir, url), TETO_CHAMADA_MS, 'saveAvatarDm');
        if (ok) {
          resumo.avataresAtualizados++;
          logger.info({ slug: dir }, '🖼️  Foto do contato atualizada.');
        } else if (avatarMtime === null) {
          // No photo available (privacy/no photo): do not insist on every tick.
          // The jsonl mtime keeps guiding; the cost of retrying is 1 call — fine.
        }
        await new Promise((r) => setTimeout(r, 400));
      } catch (err) {
        logger.warn({ err, slug: dir }, 'Falha ao buscar foto do contato.');
      }
    }
  }

  /** Latest records of messages.jsonl (only the tail — cheap read). */
  private async lerTail(slug: string): Promise<RegistroTail[]> {
    const path = join(this.deps.dataDir, slug, 'messages.jsonl');
    let fh: Awaited<ReturnType<typeof open>> | null = null;
    try {
      fh = await open(path, 'r');
      const { size } = await fh.stat();
      const inicio = Math.max(0, size - TAIL_BYTES);
      const buf = Buffer.alloc(size - inicio);
      await fh.read(buf, 0, buf.length, inicio);
      const linhas = buf.toString('utf8').split('\n');
      // The first line may be cut by the trim — discard it if it does not parse.
      const out: RegistroTail[] = [];
      for (const linha of linhas) {
        if (!linha.trim()) continue;
        try {
          const r = JSON.parse(linha) as {
            id?: string;
            timestamp?: string;
            fromMe?: boolean;
            sender?: string;
          };
          if (!r.id || !r.timestamp) continue;
          out.push({
            id: r.id,
            timestampMs: new Date(r.timestamp).getTime(),
            fromMe: Boolean(r.fromMe),
            sender: r.sender ?? '',
          });
        } catch {
          // cut/corrupted line — ignore
        }
      }
      return out;
    } catch {
      return []; // directory without a jsonl yet
    } finally {
      await fh?.close();
    }
  }

  private async agendarComResumo(resumo: ReconcilerResumo): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    const intervalo = await this.intervaloMin();
    const proximaMs = proximaExecucaoMs(Date.now(), intervalo);
    this.timer = setTimeout(() => {
      void this.tickNow('auto').catch((err) =>
        logger.error({ err }, 'Reconciliador: tick falhou.'),
      );
    }, proximaMs - Date.now());
    this.timer.unref?.();
    await this.persistStatus(resumo, proximaMs, intervalo);
  }

  private async persistStatus(
    resumo: ReconcilerResumo | null,
    proximaMs: number,
    intervaloMin: number,
  ): Promise<void> {
    const status: StatusFile = {
      ultimaExecucao: resumo?.executadoEm ?? null,
      proximaExecucao: new Date(proximaMs).toISOString(),
      intervaloMin,
      resumo,
      ancorasTentadas: this.ancorasTentadas,
    };
    await writeJsonAtomicNode(this.statusPath(), status).catch((err) =>
      logger.warn({ err }, 'Reconciliador: falha ao gravar status.'),
    );
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
