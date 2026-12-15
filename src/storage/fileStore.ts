import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type {
  CallRecord,
  DeleteRecord,
  EditRecord,
  MediaKind,
  MessageRecord,
  PollRecord,
  PollVoteRecord,
  ReactionRecord,
  ReceiptRecord,
} from '../core/message.js';
import type { MessageStore } from '../core/ports.js';
import { logger } from '../logger.js';

/**
 * receipts.jsonl grows fast in a large group: each read by each participant
 * writes a line with the whole list of who has read. Past this size, the
 * file is compacted to the last line of each message (which is what the reader uses).
 */
const RECEIPTS_COMPACTAR_BYTES = 64 * 1024 * 1024;
/** How much to append before checking the size again. */
const RECEIPTS_CONFERIR_A_CADA = 8 * 1024 * 1024;

/**
 * Writes the stream to `destino` via a `.part` file in the same folder and only renames
 * when the pipeline finishes. Failure midway: deletes the `.part` and rethrows the error,
 * so a truncated file never remains at the final path (`hasMedia` would give
 * por feito numa re-entrega).
 */
async function gravarAtomico(destino: string, data: Readable): Promise<void> {
  const part = `${destino}.${randomUUID()}.part`;
  try {
    await pipeline(data, createWriteStream(part));
    await rename(part, destino);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}

/** Rewrites the file with only the last line of each targetId, in order of last appearance. */
export async function compactarReceipts(path: string): Promise<{ antes: number; depois: number }> {
  const ultima = new Map<string, string>();
  const entrada = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
  for await (const linha of entrada) {
    const t = linha.trim();
    if (!t) continue;
    try {
      const id = (JSON.parse(t) as { targetId?: string }).targetId;
      if (!id) continue;
      ultima.delete(id);
      ultima.set(id, t);
    } catch {
      // linha corrompida: descarta
    }
  }
  const antes = (await stat(path)).size;
  const tmp = `${path}.${process.pid}-${Date.now()}.tmp`;
  const saida = createWriteStream(tmp, 'utf8');
  for (const linha of ultima.values()) {
    if (!saida.write(`${linha}\n`)) await new Promise((r) => saida.once('drain', r));
  }
  await new Promise<void>((resolve, reject) =>
    saida.end((err?: Error | null) => (err ? reject(err) : resolve())),
  );
  await rename(tmp, path);
  return { antes, depois: (await stat(path)).size };
}

/** Persists content to disk, organized by group. */
export class FileStore implements MessageStore {
  /** Bytes appended to receipts.jsonl since the last size check, per slug. */
  private readonly receiptsAnexados = new Map<string, number>();
  /** Queue per slug: compacting and appending must not interleave. */
  private readonly receiptsFila = new Map<string, Promise<void>>();

  constructor(private readonly dataDir: string) {}

  private groupDir(slug: string): string {
    return join(this.dataDir, slug);
  }

  async hasMedia(groupSlug: string, kind: MediaKind, fileName: string): Promise<boolean> {
    try {
      await access(join(this.groupDir(groupSlug), kind, fileName));
      return true;
    } catch {
      return false;
    }
  }

  async saveMedia(
    groupSlug: string,
    kind: MediaKind,
    fileName: string,
    data: Readable,
  ): Promise<string> {
    const dir = join(this.groupDir(groupSlug), kind);
    await mkdir(dir, { recursive: true });
    const fullPath = join(dir, fileName);
    await gravarAtomico(fullPath, data);
    // Path relative to DATA_DIR (with '/' separator to be portable in the jsonl).
    return `${groupSlug}/${kind}/${fileName}`;
  }

  async saveRecord(groupSlug: string, record: MessageRecord): Promise<void> {
    const dir = this.groupDir(groupSlug);
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, 'messages.jsonl'), `${JSON.stringify(record)}\n`, 'utf8');
    await appendFile(join(dir, 'log.md'), this.renderMarkdown(record), 'utf8');
  }

  async saveReaction(groupSlug: string, reaction: ReactionRecord): Promise<void> {
    const dir = this.groupDir(groupSlug);
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, 'reactions.jsonl'), `${JSON.stringify(reaction)}\n`, 'utf8');
  }

  async saveReceipt(groupSlug: string, receipt: ReceiptRecord): Promise<void> {
    const anterior = this.receiptsFila.get(groupSlug) ?? Promise.resolve();
    const atual = anterior.then(() => this.anexarReceipt(groupSlug, receipt));
    this.receiptsFila.set(
      groupSlug,
      atual.catch(() => {}),
    );
    await atual;
  }

  private async anexarReceipt(groupSlug: string, receipt: ReceiptRecord): Promise<void> {
    const dir = this.groupDir(groupSlug);
    await mkdir(dir, { recursive: true });
    const path = join(dir, 'receipts.jsonl');
    const linha = `${JSON.stringify(receipt)}\n`;
    await appendFile(path, linha, 'utf8');
    // The first write of a slug in this process checks right away (large inherited file).
    const anexados =
      (this.receiptsAnexados.get(groupSlug) ?? RECEIPTS_CONFERIR_A_CADA) + linha.length;
    if (anexados < RECEIPTS_CONFERIR_A_CADA) {
      this.receiptsAnexados.set(groupSlug, anexados);
      return;
    }
    this.receiptsAnexados.set(groupSlug, 0);
    if ((await stat(path)).size < RECEIPTS_COMPACTAR_BYTES) return;
    try {
      const r = await compactarReceipts(path);
      logger.info({ group: groupSlug, ...r }, '🗜️  receipts.jsonl compactado.');
    } catch (err) {
      logger.warn({ err, group: groupSlug }, 'Falha ao compactar receipts.jsonl.');
    }
  }

  async savePoll(groupSlug: string, poll: PollRecord): Promise<void> {
    const dir = this.groupDir(groupSlug);
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, 'polls.jsonl'), `${JSON.stringify(poll)}\n`, 'utf8');
  }

  async savePollVote(groupSlug: string, vote: PollVoteRecord): Promise<void> {
    const dir = this.groupDir(groupSlug);
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, 'poll-votes.jsonl'), `${JSON.stringify(vote)}\n`, 'utf8');
  }

  async saveCall(groupSlug: string, call: CallRecord): Promise<void> {
    const dir = this.groupDir(groupSlug);
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, 'calls.jsonl'), `${JSON.stringify(call)}\n`, 'utf8');
  }

  async saveEdit(groupSlug: string, edit: EditRecord): Promise<void> {
    const dir = this.groupDir(groupSlug);
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, 'edits.jsonl'), `${JSON.stringify(edit)}\n`, 'utf8');
  }

  async saveDelete(groupSlug: string, del: DeleteRecord): Promise<void> {
    const dir = this.groupDir(groupSlug);
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, 'deletes.jsonl'), `${JSON.stringify(del)}\n`, 'utf8');
  }

  /** Group picture: cache overwritten on each refresh at <slug>/avatar.jpg. */
  async saveAvatar(groupSlug: string, data: Readable): Promise<void> {
    const dir = this.groupDir(groupSlug);
    await mkdir(dir, { recursive: true });
    await gravarAtomico(join(dir, 'avatar.jpg'), data);
  }

  /** Human/AI-readable block for the chronological log.md. */
  private renderMarkdown(r: MessageRecord): string {
    const head = `- **${r.timestamp}** · _${r.senderName}_ · \`${r.type}\``;
    const quoted = r.quotedText ? `\n  > ${r.quotedText.replace(/\n/g, '\n  > ')}` : '';
    const body = r.text ? `\n  ${r.text.replace(/\n/g, '\n  ')}` : '';
    const media = r.mediaPath ? `\n  📎 \`${r.mediaPath}\`` : '';
    return `${head}${quoted}${body}${media}\n`;
  }
}
