import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mergeDedupLines, mergeMessagesById } from './jsonl-merge.js';

/**
 * Merges a duplicate conversation's directory into the canonical one: .jsonl with merge
 * by id (dedup), mediaPath rewritten to the canonical slug, media moved without
 * overwriting, and the duplicate removed. It is the core of the classic duplicate DM
 * case (same contact seen by LID and by phone), used by the
 * reconciler and reusable by scripts.
 */
export async function fundirConversa(
  dataDir: string,
  canonico: string,
  duplicado: string,
): Promise<{ ok: boolean; motivo?: string }> {
  const canonDir = join(dataDir, canonico);
  const dupDir = join(dataDir, duplicado);
  if (canonico === duplicado) return { ok: false, motivo: 'slugs iguais' };
  if (!existsSync(dupDir)) return { ok: false, motivo: 'duplicate does not exist' };
  await mkdir(canonDir, { recursive: true });

  for (const entry of await readdir(dupDir, { withFileTypes: true })) {
    const src = join(dupDir, entry.name);
    if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      const conteudo = (await readFile(src, 'utf8')).replaceAll(
        `${duplicado}/`,
        `${canonico}/`,
      );
      const dest = join(canonDir, entry.name);
      const atual = existsSync(dest) ? await readFile(dest, 'utf8') : '';
      const merged =
        entry.name === 'messages.jsonl'
          ? mergeMessagesById(atual, conteudo)
          : mergeDedupLines(atual, conteudo);
      await writeFile(dest, merged, 'utf8');
      continue;
    }
    if (entry.isDirectory()) {
      // Media directories: moves file by file, without overwriting existing ones.
      const destDir = join(canonDir, entry.name);
      await mkdir(destDir, { recursive: true });
      for (const arquivo of await readdir(src)) {
        const destino = join(destDir, arquivo);
        if (!existsSync(destino)) await rename(join(src, arquivo), destino);
      }
      continue;
    }
    // Loose files (avatar.jpg, non-jsonl sidecars): only copies if absent.
    const destino = join(canonDir, entry.name);
    if (!existsSync(destino)) await rename(src, destino);
  }

  await rm(dupDir, { recursive: true, force: true });
  return { ok: true };
}
