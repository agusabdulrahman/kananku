import { posix } from 'node:path';

/**
 * What may leave through the media routes: a file inside a chat media folder,
 * or the chat photo. History, panel state, tokens and anything
 * with a segment starting with a dot are left out.
 */
export const PASTAS_DE_MIDIA: ReadonlySet<string> = new Set([
  'audio',
  'video',
  'image',
  'document',
  'sticker',
  'gif',
]);

function segmentoValido(s: string): boolean {
  return s.length > 0 && !s.startsWith('.') && !s.includes('\\');
}

export function ehCaminhoDeMidia(rel: string): boolean {
  const partes = rel.split('/');
  if (!partes.every(segmentoValido)) return false;
  if (partes.length === 2) return partes[1] === 'avatar.jpg';
  if (partes.length !== 3) return false;
  const [, pasta, arquivo] = partes as [string, string, string];
  return PASTAS_DE_MIDIA.has(pasta) && !arquivo.toLowerCase().endsWith('.jsonl');
}

export function slugDoCaminho(rel: string): string {
  return rel.split('/')[0] ?? '';
}

/**
 * Local absolute path: `/x` (POSIX) or `C:\x` (Windows with a drive letter).
 * UNC (`\\servidor\x`) does NOT count: it falls into the DATA_DIR check and is refused, so
 * the server does not open a network share. Relative (mediaPath) does not match.
 */
export function ehCaminhoAbsoluto(p: string): boolean {
  return posix.isAbsolute(p) || /^[A-Za-z]:[\\/]/.test(p);
}
