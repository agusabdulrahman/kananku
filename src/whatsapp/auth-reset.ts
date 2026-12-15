import { rename, stat } from 'node:fs/promises';

/**
 * Archives the credentials directory by moving it to a sibling `<dir>.bak-<ts>`.
 * Moving (instead of deleting) keeps the old session for forensics/rollback and
 * frees the path for Baileys to create new credentials (pairing mode).
 * Returns the backup path, or null if the directory does not exist.
 */
export async function archiveAuthDir(authDir: string): Promise<string | null> {
  try {
    await stat(authDir);
  } catch {
    return null;
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (let i = 0; i < 100; i++) {
    const candidate = i === 0 ? `${authDir}.bak-${stamp}` : `${authDir}.bak-${stamp}-${i}`;
    try {
      await stat(candidate);
    } catch {
      await rename(authDir, candidate);
      return candidate;
    }
  }
  throw new Error(`Sem nome livre para arquivar ${authDir}`);
}
