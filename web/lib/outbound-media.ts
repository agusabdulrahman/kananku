import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, isAbsolute, relative, sep } from "node:path";
import { ehCaminhoDeMidia } from "./caminho-midia";
import { DATA_DIR, safeDataPath } from "./paths";

export interface OutboundMediaInput {
  /** Path of a file already resident in the container DATA_DIR (resend of cloud media). */
  path?: string;
  /** File bytes — used when the operator sends a new file from their disk (via multipart). */
  bytes?: Uint8Array;
}

export interface ResolvedOutbound {
  /** Absolute path the control server can read to send. */
  abs: string;
  /** Temporary file to delete after sending; null if an existing path was reused. */
  tmp: string | null;
}

/**
 * Resolves the outbound bytes into an absolute file the control server can read.
 *
 * - `bytes` present → writes to a temp inside DATA_DIR (under `.tmp-outbound/`)
 *   and returns that path as disposable. It is the case of the operator NEW file in
 *   remote mode: the cloud does not see their local disk, so the bytes travel in the body.
 * - only `path` → requires chat media inside DATA_DIR, validates existence and reuses it (resend of media already synced to the cloud).
 */
export async function resolveOutboundMedia(input: OutboundMediaInput): Promise<ResolvedOutbound> {
  if (input.bytes) {
    const abs = safeDataPath(".tmp-outbound", randomUUID());
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, input.bytes);
    return { abs, tmp: abs };
  }
  if (!input.path) {
    throw new Error("path ou bytes é obrigatório");
  }
  // Only chat media already resident in DATA_DIR can be resent by path.
  const rel = isAbsolute(input.path) ? relative(DATA_DIR, input.path).split(sep).join("/") : input.path;
  if (rel.startsWith("..") || !ehCaminhoDeMidia(rel)) {
    throw new Error(`caminho não é mídia de um chat: ${input.path}`);
  }
  const abs = safeDataPath(rel);
  if (!existsSync(abs)) {
    throw new Error(`arquivo não encontrado: ${input.path}`);
  }
  return { abs, tmp: null };
}
