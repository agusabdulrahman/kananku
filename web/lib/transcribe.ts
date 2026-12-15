import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { BATCH_LIMIT, selectBatch } from "./batch-select";
import { cloudPost, mcpRemote } from "./cloud";
import { ensureLocalMedia, isMediaLocal } from "./cloud-media";
import { readSettings } from "./config";
import { transcriptPathFor } from "./data";
import { binPath } from "./paths";
import { anotarSaude } from "./saude-ia";

const MLX_BIN = process.env.WAC_MLX_WHISPER ?? "mlx_whisper";
const SERVICE_URL = `http://127.0.0.1:${process.env.WAC_TRANSCRIBE_PORT ?? "4320"}`;
const OPENROUTER_STT_URL = "https://openrouter.ai/api/v1/audio/transcriptions";
const OR_MODEL = process.env.TRANSCRIBE_OPENROUTER_MODEL ?? "elevenlabs/scribe-v2";

type Backend = "mlx" | "openrouter" | "whispercpp";

/**
 * Transcription backend. `auto` (default): Apple Silicon (Mac) uses the local MLX;
 * any other OS (Linux/Windows/cloud) falls back to OpenRouter STT. Forced with the env
 * TRANSCRIBE_BACKEND=mlx|openrouter|whispercpp.
 */
function pickBackend(): Backend {
  const forced = process.env.TRANSCRIBE_BACKEND?.toLowerCase();
  if (forced === "mlx" || forced === "openrouter" || forced === "whispercpp") return forced;
  return process.platform === "darwin" && process.arch === "arm64" ? "mlx" : "openrouter";
}

/**
 * Transcription in the cloud via OpenRouter STT (dedicated endpoint). Accepts WhatsApp
 * `.ogg` directly — no conversion. Reuses the copilot OPENROUTER_API_KEY.
 */
async function viaOpenRouter(absPath: string, language: string): Promise<string> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY ausente — necessária p/ transcrição na nuvem.");
  const buf = await readFile(absPath);
  const format = (extname(absPath).slice(1) || "ogg").toLowerCase();
  const res = await fetch(OPENROUTER_STT_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: OR_MODEL,
      input_audio: { data: buf.toString("base64"), format },
      ...(language && language !== "auto" ? { language } : {}),
    }),
  });
  const data = (await res.json()) as { text?: string; error?: { message?: string } };
  if (!res.ok || typeof data.text !== "string") {
    throw new Error(data.error?.message ?? `OpenRouter STT falhou (HTTP ${res.status}).`);
  }
  return data.text.trim();
}

/**
 * Serial queue: one transcription at a time. With the warm service this only avoids
 * overlap; the model already stays hot between calls.
 */
let chain: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task, task);
  chain = run.catch(() => undefined);
  return run;
}

/** Tries the warm service (model already loaded). Throws if it is down. */
async function viaService(absPath: string, model: string, language: string): Promise<string> {
  const res = await fetch(`${SERVICE_URL}/transcribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: absPath, model, language }),
  });
  const data = (await res.json()) as { text?: string; error?: string };
  if (!res.ok || typeof data.text !== "string") {
    throw new Error(data.error ?? "serviço de transcrição falhou");
  }
  return data.text;
}

/** Fallback: runs mlx_whisper as an ephemeral process (reloads the model). */
function viaCli(mediaAbsPath: string, model: string, language: string): Promise<string> {
  return (async () => {
    const tmp = await mkdtemp(join(tmpdir(), "wac-tx-"));
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          MLX_BIN,
          [
            mediaAbsPath,
            "--model", model,
            "--language", language,
            "--task", "transcribe",
            "-f", "txt",
            "-o", tmp,
            "--output-name", "out",
          ],
          { env: { ...process.env, PATH: binPath() }, stdio: ["ignore", "ignore", "pipe"] },
        );
        let stderr = "";
        child.stderr.on("data", (c) => {
          stderr += String(c);
        });
        child.on("error", reject);
        child.on("close", (code) =>
          code === 0
            ? resolve()
            : reject(new Error(`mlx_whisper saiu com código ${code}: ${stderr.slice(-300)}`)),
        );
      });
      return (await readFile(join(tmp, "out.txt"), "utf8")).trim();
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  })();
}

/** Runs a binary to completion; a code != 0 becomes an error with the end of stderr. */
function rodar(cmd: string, args: string[]): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, args, {
      env: { ...process.env, PATH: binPath() },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (c) => {
      stderr += String(c);
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} saiu com código ${code}: ${stderr.slice(-300)}`)),
    );
  });
}

/**
 * Local whisper.cpp (`whisper-cli` binary, ggml model). whisper-cli only reads 16 kHz mono
 * WAV with no built-in ffmpeg, and WhatsApp audio is .ogg: converts first
 * with ffmpeg, writes the output to a temp txt, like the MLX CLI.
 */
async function viaWhisperCpp(absPath: string, language: string): Promise<string> {
  const bin = process.env.WAC_WHISPERCPP_BIN ?? "whisper-cli";
  const modelo = process.env.WAC_WHISPERCPP_MODEL;
  if (!modelo) throw new Error("WAC_WHISPERCPP_MODEL ausente — caminho do modelo ggml do whisper.cpp.");
  const tmp = await mkdtemp(join(tmpdir(), "wac-wcpp-"));
  try {
    const wav = join(tmp, "in.wav");
    await rodar("ffmpeg", ["-y", "-loglevel", "error", "-i", absPath, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav]);
    await rodar(bin, [
      "-m", modelo,
      "-f", wav,
      "-l", language || "auto",
      "-otxt",
      "-of", join(tmp, "out"),
      "-np",
    ]);
    return (await readFile(join(tmp, "out.txt"), "utf8")).trim();
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

async function runTranscription(absPath: string, model: string, language: string): Promise<string> {
  if (pickBackend() === "whispercpp") return viaWhisperCpp(absPath, language);
  if (pickBackend() === "openrouter") {
    try {
      const texto = await viaOpenRouter(absPath, language);
      await anotarSaude("transcricao", null);
      return texto;
    } catch (err) {
      await anotarSaude("transcricao", err instanceof Error ? err.message : String(err));
      throw err;
    }
  }
  try {
    return await viaService(absPath, model, language);
  } catch {
    // MLX service down? Falls back to the CLI (slower, but works).
    return viaCli(absPath, model, language);
  }
}

/** Reads the sidecar if it already exists (dedup). */
async function cached(sidecar: string): Promise<string | null> {
  try {
    await access(sidecar);
    return (await readFile(sidecar, "utf8")).trim();
  } catch {
    return null;
  }
}

/** Does a transcription of this media ALREADY exist ON THIS disk? */
export async function temTranscricaoLocal(slug: string, mediaPath: string): Promise<boolean> {
  return (await cached(transcriptPathFor(slug, mediaPath))) !== null;
}

/**
 * In remote mode, uploads the text to the CLOUD sidecar. The transcription runs here
 * (MLX), but whoever answers `ler_mensagens`/pending ones is the cloud: without this it
 * would keep listing the media as untranscribed and the batch would never advance.
 * Best-effort: a failure does not bring down the transcription (the local cache already exists).
 */
export async function publicarTranscricao(slug: string, mediaPath: string, text: string): Promise<void> {
  if (!mcpRemote()) return;
  try {
    await cloudPost("/api/transcripts", { slug, mediaPath, text });
  } catch {
    // the cloud stays stale until the next attempt; the text is already saved here
  }
}

/**
 * Resolves the mediaPath from the message id (the `id` field of ler_mensagens) —
 * the AI usually has the id at hand, not the mediaPath.
 */
export function mediaPathPorId(
  msgs: ReadonlyArray<{ id: string; type: string; mediaPath: string | null }>,
  id: string,
): { ok: true; mediaPath: string } | { ok: false; motivo: string } {
  const m = msgs.find((x) => x.id === id);
  if (!m) return { ok: false, motivo: `mensagem ${id} não encontrada neste chat` };
  if (!m.mediaPath || !["audio", "video", "gif"].includes(m.type)) {
    return { ok: false, motivo: `mensagem ${id} é do tipo ${m.type}, sem áudio/vídeo pra transcrever` };
  }
  return { ok: true, mediaPath: m.mediaPath };
}

/**
 * Transcribes a media file (or returns it from the cache) and writes the sidecar. Serialized.
 */
export function transcribe(slug: string, mediaPath: string): Promise<string> {
  return enqueue(async () => {
    const sidecar = transcriptPathFor(slug, mediaPath);
    const hit = await cached(sidecar);
    if (hit !== null) return hit;

    const { model, language } = await readSettings();
    const text = await runTranscription(await ensureLocalMedia(mediaPath), model, language);
    await mkdir(dirname(sidecar), { recursive: true });
    await writeFile(sidecar, `${text}\n`, "utf8");
    await publicarTranscricao(slug, mediaPath, text);
    return text;
  });
}

export interface BatchResult {
  /** [mediaPath, text] of those transcribed in this call. */
  textos: Array<[string, string]>;
  /** How many pending ones were left over beyond the cap (call again to continue). */
  restantes: number;
  /** Media that already had a local transcription: they take no slot in the batch; in
   *  remote mode the text is (re)published to the cloud so it stops listing them. */
  emCache: string[];
}

/**
 * Transcribes a batch of the pending ones, WITH PROTECTION against hanging:
 *  - at most `limite` per call (default BATCH_LIMIT), so as not to get stuck
 *    processing dozens at once;
 *  - those that are only in the cloud are DOWNLOADED IN PARALLEL (not in series, which is what
 *    hung the call until the timeouts of each cloudFetch added up);
 *  - the transcription itself runs in series, but the service already serializes via a lock (1
 *    MLX model), so parallelizing the transcription would not help anyway.
 * Returns the texts + how much was left out, so the caller can warn.
 */
export async function transcribeBatch(
  slug: string,
  mediaPaths: string[],
  limite: number = BATCH_LIMIT,
): Promise<BatchResult> {
  // Those already transcribed here stay out of the batch (otherwise the cache always returned the
  // same ones and the others never got their turn); it only (re)publishes to the cloud.
  const cacheFlags = await Promise.all(mediaPaths.map((mp) => temTranscricaoLocal(slug, mp)));
  const emCache = mediaPaths.filter((_, i) => cacheFlags[i]);
  await Promise.allSettled(
    emCache.map(async (mp) => publicarTranscricao(slug, mp, await transcribe(slug, mp))),
  );
  const pendentes = mediaPaths.filter((_, i) => !cacheFlags[i]);

  const localFlags = await Promise.all(pendentes.map((mp) => isMediaLocal(mp)));
  const locais = new Set(pendentes.filter((_, i) => localFlags[i]));
  const { processar, restantes } = selectBatch(pendentes, locais, limite);

  // Downloads IN PARALLEL those that are in the cloud (caches to disk). The
  // cloudFetch timeout protects each one; in parallel the total time is ~that of the slowest, not
  // the sum. A download failure of one item does not bring down the others.
  await Promise.allSettled(processar.filter((mp) => !locais.has(mp)).map((mp) => ensureLocalMedia(mp)));

  const textos: Array<[string, string]> = [];
  for (const mp of processar) {
    try {
      textos.push([mp, await transcribe(slug, mp)]);
    } catch {
      // ignores the failure of one item; carries on with the rest
    }
  }
  return { textos, restantes, emCache };
}
