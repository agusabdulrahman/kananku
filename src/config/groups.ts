import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { GroupInfo } from '../core/message.js';
import { logger } from '../logger.js';
import type { ReportGroup } from '../app/relatorio-core.js';
import { slugify } from '../storage/paths.js';

const GroupEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  watch: z.boolean().default(false),
  // Stable directory slug under data/: set when the group is first seen
  // and preserved across renames, so history is not fragmented.
  slug: z.string().optional(),
  // Daily AI report settings, written by the web panel; the collector must preserve it.
  report: z
    .object({
      enabled: z.boolean().default(false),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('17:00'),
      timezone: z.enum(['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura']).default('Asia/Jakarta'),
      days: z.array(z.number().int().min(0).max(6)).default([0, 1, 2, 3, 4, 5, 6]),
      recipients: z.array(z.string()).default([]),
      skipIfEmpty: z.boolean().default(true),
      lastSentDay: z.string().optional(),
    })
    .optional(),
});

const GroupsConfigSchema = z.array(GroupEntrySchema);

export type GroupEntry = z.infer<typeof GroupEntrySchema>;

/**
 * Group list persisted as JSON. Merges the groups discovered on WhatsApp
 * while preserving the `watch` flag the user set. Supports runtime reload.
 */
export class GroupConfig {
  private entries = new Map<string, GroupEntry>();

  constructor(private readonly path: string) {}

  /** Loads from disk. A missing file is treated as an empty list. */
  async load(): Promise<void> {
    try {
      const raw = await readFile(this.path, 'utf8');
      const parsed = GroupsConfigSchema.parse(JSON.parse(raw));
      this.entries = new Map(parsed.map((e) => [e.id, e]));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        this.entries = new Map();
        return;
      }
      throw err;
    }
  }

  /**
   * Merges discovered groups and persists. Preserves `watch` and the already
   * stored `slug`; an entry without a slug (old config) gets the slug of the name
   * that was in the file, so a rename never changes the data directory.
   */
  async sync(groups: GroupInfo[]): Promise<void> {
    // Pick up edits made by the web panel (watch, report settings) before rewriting the file.
    await this.load();
    for (const g of groups) {
      const existing = this.entries.get(g.id);
      const slug = existing?.slug ?? slugify(existing?.name ?? g.name);
      if (existing && existing.name !== g.name) {
        logger.info(
          { de: existing.name, para: g.name, slug },
          '✏️  Grupo renomeado — slug/diretório mantidos.',
        );
      }
      this.entries.set(g.id, {
        id: g.id,
        name: g.name,
        watch: existing?.watch ?? false,
        slug,
        ...(existing?.report ? { report: existing.report } : {}),
      });
    }
    await this.persist();
  }

  /** Groups with daily report settings, read fresh from disk (the web panel edits the file). */
  async reportGroups(): Promise<ReportGroup[]> {
    await this.load();
    return [...this.entries.values()].filter((e) => e.report).map((e) => ({ ...e }));
  }

  /** Records that the report of `day` went out, so it is not sent twice. */
  async markReportSent(jid: string, day: string): Promise<void> {
    await this.load();
    const e = this.entries.get(jid);
    if (!e?.report) return;
    e.report = { ...e.report, lastSentDay: day };
    await this.persist();
  }

  isWatched(jid: string): boolean {
    return this.entries.get(jid)?.watch === true;
  }

  /** Persisted slug of the group (undefined if the jid has not gone through sync yet). */
  slugOf(jid: string): string | undefined {
    return this.entries.get(jid)?.slug;
  }

  /** jid→slug map of all entries with a persisted slug. */
  slugMap(): Map<string, string> {
    const map = new Map<string, string>();
    for (const e of this.entries.values()) {
      if (e.slug) map.set(e.id, e.slug);
    }
    return map;
  }

  /** Entradas monitoradas (jid + slug) — insumo do reconciliador. */
  watchedEntries(): Array<{ id: string; slug: string | undefined }> {
    const out: Array<{ id: string; slug: string | undefined }> = [];
    for (const e of this.entries.values()) {
      if (e.watch) out.push({ id: e.id, slug: e.slug });
    }
    return out;
  }

  watchedCount(): number {
    let count = 0;
    for (const entry of this.entries.values()) {
      if (entry.watch) count++;
    }
    return count;
  }

  private async persist(): Promise<void> {
    const ordered = [...this.entries.values()].sort((a, b) => a.name.localeCompare(b.name));
    await writeFile(this.path, `${JSON.stringify(ordered, null, 2)}\n`, 'utf8');
  }
}
