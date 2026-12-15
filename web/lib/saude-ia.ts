import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { horaBRT } from './context';
import { DATA_DIR } from './paths';

/**
 * Health of the AI services that fail silently: the posture check lets the message
 * through when the call drops, and video and transcription only show up when someone
 * asks. Each place that calls records success and failure here; the inbox
 * shows the warning at the top, where the operator already looks.
 */

export type ServicoIa = 'postura' | 'video' | 'transcricao';

export interface EstadoServico {
  falhasSeguidas: number;
  /** First failure of the current streak. */
  desde: string | null;
  ultimoErro: string | null;
  ultimoOk: string | null;
}

export type SaudeIa = Partial<Record<ServicoIa, EstadoServico>>;

const NOME: Record<ServicoIa, string> = {
  postura: 'revisão de postura do responder (as mensagens da IA saem sem essa checagem)',
  video: 'assistir_video',
  transcricao: 'transcrição de áudio',
};

/** A refused, out-of-balance or absent key does not improve on its own: warns right at the first failure. */
const ERRO_DE_CONTA = /\b(401|402|403)\b|ausente|recusada|sem saldo/i;
/** A transient error (network, timeout, 5xx) only becomes a warning when it repeats. */
export const FALHAS_PRA_AVISAR = 3;

export function registrar(estado: SaudeIa, servico: ServicoIa, erro: string | null, agora: string): SaudeIa {
  const atual = estado[servico] ?? { falhasSeguidas: 0, desde: null, ultimoErro: null, ultimoOk: null };
  const novo: EstadoServico = erro
    ? { ...atual, falhasSeguidas: atual.falhasSeguidas + 1, desde: atual.desde ?? agora, ultimoErro: erro.slice(0, 200) }
    : { falhasSeguidas: 0, desde: null, ultimoErro: null, ultimoOk: agora };
  return { ...estado, [servico]: novo };
}

export function avisosDeSaude(estado: SaudeIa): string[] {
  const avisos: string[] = [];
  for (const servico of Object.keys(NOME) as ServicoIa[]) {
    const e = estado[servico];
    if (!e || e.falhasSeguidas === 0) continue;
    const deConta = ERRO_DE_CONTA.test(e.ultimoErro ?? '');
    if (!deConta && e.falhasSeguidas < FALHAS_PRA_AVISAR) continue;
    const quando = e.desde ? ` desde ${horaBRT(e.desde)}` : '';
    const vezes = e.falhasSeguidas === 1 ? '1 falha' : `${e.falhasSeguidas} falhas seguidas`;
    avisos.push(`⚠️ ${NOME[servico]}: ${vezes}${quando}. Último erro: ${e.ultimoErro}`);
  }
  return avisos;
}

const arquivo = () => join(DATA_DIR, '.saude-ia.json');

async function ler(): Promise<SaudeIa> {
  try {
    return JSON.parse(await readFile(arquivo(), 'utf8')) as SaudeIa;
  } catch {
    return {};
  }
}

/** Records the result of a call. Never throws: health must not bring down the caller. */
export async function anotarSaude(servico: ServicoIa, erro: string | null): Promise<void> {
  try {
    const estado = await ler();
    // Success with the service already healthy changes nothing: avoids writing on every call.
    if (!erro && !estado[servico]?.falhasSeguidas && estado[servico]?.ultimoOk) return;
    const novo = registrar(estado, servico, erro, new Date().toISOString());
    await mkdir(DATA_DIR, { recursive: true });
    const tmp = `${arquivo()}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(novo, null, 2));
    await rename(tmp, arquivo());
  } catch {
    // full or permissionless disk: carries on without a record
  }
}

export async function lerAvisosDeSaude(): Promise<string[]> {
  return avisosDeSaude(await ler());
}
