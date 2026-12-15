import { type FSWatcher, watch } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Role } from './contacts';
import { type FiltroEventos, passaFiltro } from './sse-filtro';
import { formatCursor, tailJsonl } from './sse-tail';

/**
 * Core of the new-messages SSE stream: follows the `messages.jsonl` of one
 * or more conversations, emits each new line as an event with `id:` = resume
 * cursor (offset per conversation) and the `slug` key injected into the JSON. With an input cursor
 * (Last-Event-ID), replays only the gap — limited to the last
 * `maxReplay` lines per conversation so as not to flood after hours away.
 * The caller decides the transport (the /api/events route queues the frames).
 */

export interface StreamOpts {
  dataDir: string;
  slugs: string[];
  /** Resume offsets per slug (parseCursor of Last-Event-ID). */
  cursor: Map<string, number>;
  filtro: FiltroEventos;
  papelDe: (sender: string) => Role;
  pollMs?: number;
  heartbeatMs?: number;
  maxReplay?: number;
  /**
   * Also follows `<dataDir>/.entregas.jsonl` (transitions of the humanized
   * delivery queue) and emits `event: entrega` for the conversations of the
   * stream. No `id:` — it does not enter the resume cursor, it starts from the end.
   */
  entregas?: boolean;
}

export interface StreamHandle {
  close(): void;
  /** Waits for initialization and drains all conversations (useful in tests and in replay). */
  drainAll(): Promise<void>;
}

interface Conversa {
  slug: string;
  file: string;
  /** Name of the watched file inside the directory (fs.watch on the directory). */
  arquivo: string;
  tipo: 'mensagem' | 'entrega';
  /** Offset of the first byte not yet consumed as a complete line. */
  base: number;
  carry: Buffer;
  draining: boolean;
  replayPendente: boolean;
  watcher: FSWatcher | null;
}

const ENTREGAS_FILE = '.entregas.jsonl';
const POLL_MS = 5_000; // safety net in case fs.watch misses an event
const HEARTBEAT_MS = 25_000; // keeps the connection alive through the proxy
const MAX_REPLAY = 200;

export function abrirStreamEventos(
  opts: StreamOpts,
  emit: (frame: string) => void,
): StreamHandle {
  const maxReplay = opts.maxReplay ?? MAX_REPLAY;
  const conversas: Conversa[] = opts.slugs.map((slug) => ({
    slug,
    file: join(opts.dataDir, slug, 'messages.jsonl'),
    arquivo: 'messages.jsonl',
    tipo: 'mensagem',
    base: 0,
    carry: Buffer.alloc(0),
    draining: false,
    replayPendente: opts.cursor.has(slug),
    watcher: null,
  }));
  if (opts.entregas) {
    conversas.push({
      slug: '',
      file: join(opts.dataDir, ENTREGAS_FILE),
      arquivo: ENTREGAS_FILE,
      tipo: 'entrega',
      base: 0,
      carry: Buffer.alloc(0),
      draining: false,
      replayPendente: false,
      watcher: null,
    });
  }
  const offsets = new Map<string, number>();
  let closed = false;
  let poll: ReturnType<typeof setInterval> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const tamanho = (c: Conversa) => stat(c.file).then((s) => s.size).catch(() => 0);

  const drain = async (c: Conversa) => {
    if (c.draining || closed) return;
    c.draining = true;
    try {
      const size = await tamanho(c);
      if (size < c.base) {
        // file swapped/truncated (atomic rewrite): no replay of the old one
        c.base = size;
        c.carry = Buffer.alloc(0);
        if (c.tipo === 'mensagem') offsets.set(c.slug, size);
        return;
      }
      const pos = c.base + c.carry.length;
      if (size === pos) return;
      const fh = await open(c.file, 'r');
      let chunk: Buffer;
      try {
        chunk = Buffer.alloc(size - pos);
        const { bytesRead } = await fh.read(chunk, 0, chunk.length, pos);
        chunk = chunk.subarray(0, bytesRead);
      } finally {
        await fh.close();
      }
      const r = tailJsonl(c.carry, chunk, c.base);
      c.base += r.consumed;
      c.carry = r.carry;
      let linhas = r.lines;
      if (c.replayPendente) {
        c.replayPendente = false;
        if (linhas.length > maxReplay) {
          emit(`: replay truncado slug=${c.slug} ignoradas=${linhas.length - maxReplay}\n\n`);
          linhas = linhas.slice(-maxReplay);
        }
      }
      for (const { line, end } of linhas) {
        let obj: Record<string, unknown>;
        try {
          obj = JSON.parse(line) as Record<string, unknown>;
        } catch {
          continue; // corrupted line: useless to the consumer, move on
        }
        if (c.tipo === 'entrega') {
          const slug = typeof obj.slug === 'string' ? obj.slug : '';
          if (opts.slugs.includes(slug)) emit(`event: entrega\ndata: ${JSON.stringify(obj)}\n\n`);
          continue;
        }
        offsets.set(c.slug, end);
        if (!passaFiltro(obj as { fromMe?: boolean; origem?: string; sender?: string; ator?: string }, opts.filtro, opts.papelDe)) {
          continue;
        }
        emit(`id: ${formatCursor(offsets)}\ndata: ${JSON.stringify({ ...obj, slug: c.slug })}\n\n`);
      }
      if (!linhas.length && c.tipo === 'mensagem') offsets.set(c.slug, c.base);
    } catch {
      // the file may not exist yet; the next event/poll tries again
    } finally {
      c.draining = false;
    }
  };

  const drainTodas = async () => {
    for (const c of conversas) await drain(c);
  };

  const iniciar = async () => {
    for (const c of conversas) {
      const size = await tamanho(c);
      const cur = c.tipo === 'mensagem' ? opts.cursor.get(c.slug) : undefined;
      // A valid cursor resumes from there; absent or beyond the file starts from the end.
      if (cur !== undefined && cur <= size) {
        c.base = cur;
      } else {
        c.base = size;
        c.replayPendente = false;
      }
      if (c.tipo === 'mensagem') offsets.set(c.slug, c.base);
      try {
        // On the DIRECTORY: survives the file rename-rewrite.
        c.watcher = watch(dirname(c.file), (_event, name) => {
          if (name === c.arquivo) void drain(c);
        });
      } catch {
        // the conversation directory does not exist yet; the poll covers it
      }
    }
    emit(`: conectado slugs=${opts.slugs.join(',')}\n\n`);
    await drainTodas();
    if (closed) return;
    poll = setInterval(() => void drainTodas(), opts.pollMs ?? POLL_MS);
    heartbeat = setInterval(() => emit(': ping\n\n'), opts.heartbeatMs ?? HEARTBEAT_MS);
  };
  const pronto = iniciar();

  return {
    close() {
      if (closed) return;
      closed = true;
      for (const c of conversas) c.watcher?.close();
      if (poll) clearInterval(poll);
      if (heartbeat) clearInterval(heartbeat);
    },
    async drainAll() {
      await pronto;
      await drainTodas();
    },
  };
}
