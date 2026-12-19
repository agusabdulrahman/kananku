import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname } from 'node:path';
import { ensureLocalMedia } from './cloud-media';
import { safeDataPath } from './paths';

/** Above this we truncate so as not to blow up the AI context. */
const MAX_CHARS = 100_000;

/** Result of extracting the text of a document. */
export interface DocumentText {
  /** Extracted text (already truncated if needed). Empty if there is no text layer. */
  text: string;
  /** Number of pages, when the extraction knows it (PDF). */
  pages?: number;
  /** true if the text was cut at MAX_CHARS. */
  truncated?: boolean;
  /** Warning when there is no extractable text (e.g. a scanned PDF). */
  note?: string;
}

/** Extensions we read as plain text (UTF-8). */
const PLAIN_EXTS = new Set(['.txt', '.csv', '.md', '.json', '.log', '.tsv']);

/** Reads the already-extracted text sidecar, if it exists (dedup). */
async function cached(sidecar: string): Promise<string | null> {
  try {
    await access(sidecar);
    return await readFile(sidecar, 'utf8');
  } catch {
    return null;
  }
}

/** Cuts at MAX_CHARS and flags it. */
function clamp(text: string): { text: string; truncated: boolean } {
  if (text.length <= MAX_CHARS) return { text, truncated: false };
  return { text: text.slice(0, MAX_CHARS), truncated: true };
}

/** Extracts text from a PDF via unpdf (embedded serverless PDF.js, ESM). */
async function extractPdf(absPath: string): Promise<DocumentText> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const buf = await readFile(absPath);
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text, totalPages } = await extractText(pdf, { mergePages: true });
  const merged = (text ?? '').trim();

  if (!merged) {
    return {
      text: '',
      pages: totalPages,
      truncated: false,
      note: 'PDF with no extractable text (probably scanned) — use ver_imagem if applicable',
    };
  }

  const { text: clamped, truncated } = clamp(merged);
  return { text: clamped, pages: totalPages, truncated };
}

/** Extracts text from a .docx via mammoth (if installed). */
async function extractDocx(absPath: string): Promise<DocumentText> {
  let mammoth: typeof import('mammoth');
  try {
    mammoth = await import('mammoth');
  } catch {
    return {
      text: '',
      truncated: false,
      note: '.docx not supported in this environment (mammoth not installed)',
    };
  }
  const { value } = await mammoth.extractRawText({ path: absPath });
  const { text, truncated } = clamp((value ?? '').trim());
  return { text, truncated };
}

/**
 * Extracts the text of a document already downloaded by the collector and caches the result
 * in a `<file>.extracted.txt` sidecar next to the original. On subsequent
 * calls the sidecar is reused (no reprocessing).
 *
 * `relPath` is relative to DATA_DIR, e.g.: "acme/document/2026-..._contrato.pdf".
 * Supports .pdf, .docx and plain text (.txt/.csv/.md/.json/...).
 */
export async function extractDocumentText(relPath: string): Promise<DocumentText> {
  const absPath = await ensureLocalMedia(relPath);
  const ext = extname(absPath).toLowerCase();
  const sidecar = safeDataPath(`${relPath}.extracted.txt`);

  const hit = await cached(sidecar);
  if (hit !== null) {
    const { text, truncated } = clamp(hit);
    return { text, truncated };
  }

  let result: DocumentText;
  if (ext === '.pdf') {
    result = await extractPdf(absPath);
  } else if (ext === '.docx') {
    result = await extractDocx(absPath);
  } else if (PLAIN_EXTS.has(ext)) {
    const raw = await readFile(absPath, 'utf8');
    const { text, truncated } = clamp(raw);
    result = { text, truncated };
  } else {
    throw new Error(`unsupported type: ${ext || '(no extension)'}`);
  }

  // Caches even empty text: avoids reprocessing a scanned PDF on every call.
  await mkdir(dirname(sidecar), { recursive: true });
  await writeFile(sidecar, result.text, 'utf8');
  return result;
}
