/**
 * Voice note waveform. WhatsApp draws the audio bars from
 * 64 values (0–100) that travel with the message; without them the voice note arrives
 * flat, which does not happen with audio recorded on the phone. Baileys only computes
 * this with an optional dependency (`audio-decode`) and, when it is missing,
 * silently proceeds without the waveform — so the computation lives here, via ffmpeg.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const pexec = promisify(execFile);

export const AMOSTRAS_ONDA = 64;
/** A low sample rate is enough: the wave is the average volume over 64 slices. */
const TAXA_PCM = 8000;

/** Average volume over `amostras` slices, scaled to 0–100 by the peak. */
export function ondasDoAudio(pcm: ArrayLike<number>, amostras = AMOSTRAS_ONDA): Uint8Array {
  const saida = new Uint8Array(amostras);
  const bloco = Math.floor(pcm.length / amostras);
  if (bloco === 0) return saida;
  const medias: number[] = [];
  for (let i = 0; i < amostras; i++) {
    let soma = 0;
    for (let j = 0; j < bloco; j++) soma += Math.abs(pcm[i * bloco + j] ?? 0);
    medias.push(soma / bloco);
  }
  const pico = Math.max(...medias);
  if (pico <= 0) return saida;
  for (let i = 0; i < amostras; i++) saida[i] = Math.round(((medias[i] ?? 0) / pico) * 100);
  return saida;
}

/** Waveform and duration (s) of an audio file; null if ffmpeg fails. */
export async function lerOndas(caminho: string): Promise<{ waveform: Uint8Array; seconds: number } | null> {
  try {
    const { stdout } = await pexec(
      'ffmpeg',
      ['-v', 'error', '-i', caminho, '-ac', '1', '-ar', String(TAXA_PCM), '-f', 'f32le', '-'],
      { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 },
    );
    const buf = stdout as Buffer;
    const pcm = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    if (pcm.length === 0) return null;
    return { waveform: ondasDoAudio(pcm), seconds: Math.max(1, Math.round(pcm.length / TAXA_PCM)) };
  } catch {
    return null;
  }
}
