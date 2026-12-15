import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic } from './json-store';
import { DATA_DIR } from './paths';
import { slugify } from './slug';

/**
 * Commercial state of each chat: what the dashboard crosses with activity to
 * point out a client too active for the contract, an upcoming renewal and cost per delivery.
 */
export type EstadoContrato = 'ativo' | 'encerrado' | 'pausado' | 'sem';

export interface Contrato {
  estado: EstadoContrato;
  /** YYYY-MM-DD or null. */
  inicio: string | null;
  fim: string | null;
  /** Monthly amount in reais, or null when not provided. */
  valorMensal: number | null;
  /** Client messages in 30 days that the plan allows; null = no limit. */
  limiteMensagens: number | null;
  nota: string;
}

export const CONTRATO_PADRAO: Contrato = {
  estado: 'sem',
  inicio: null,
  fim: null,
  valorMensal: null,
  limiteMensagens: null,
  nota: '',
};

const ARQUIVO = () => join(DATA_DIR, '.contratos.json');
const ESTADOS: EstadoContrato[] = ['ativo', 'encerrado', 'pausado', 'sem'];
const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;

function dataOuNull(v: unknown, campo: string): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !DATA_RE.test(v)) throw new Error(`${campo} deve ser YYYY-MM-DD ou vazio`);
  return v;
}

/** Validates a partial patch coming from outside (route, MCP). Throws with a pt-BR message. */
export function validarPatch(patch: unknown): Partial<Contrato> {
  if (!patch || typeof patch !== 'object') throw new Error('patch deve ser objeto');
  const p = patch as Record<string, unknown>;
  const out: Partial<Contrato> = {};
  if (p.estado !== undefined) {
    if (!ESTADOS.includes(p.estado as EstadoContrato)) throw new Error(`estado deve ser um de: ${ESTADOS.join(', ')}`);
    out.estado = p.estado as EstadoContrato;
  }
  const inicio = dataOuNull(p.inicio, 'inicio');
  if (inicio !== undefined) out.inicio = inicio;
  const fim = dataOuNull(p.fim, 'fim');
  if (fim !== undefined) out.fim = fim;
  if (p.valorMensal !== undefined) {
    if (p.valorMensal === null || p.valorMensal === '') out.valorMensal = null;
    else {
      const n = Number(p.valorMensal);
      if (!Number.isFinite(n) || n < 0) throw new Error('valorMensal deve ser número maior ou igual a zero');
      out.valorMensal = n;
    }
  }
  if (p.limiteMensagens !== undefined) {
    if (p.limiteMensagens === null || p.limiteMensagens === '') out.limiteMensagens = null;
    else {
      const n = Number(p.limiteMensagens);
      if (!Number.isInteger(n) || n < 1) throw new Error('limiteMensagens deve ser um número inteiro maior que zero');
      out.limiteMensagens = n;
    }
  }
  if (p.nota !== undefined) {
    if (typeof p.nota !== 'string') throw new Error('nota deve ser texto');
    out.nota = p.nota.trim();
  }
  if (out.inicio && out.fim && out.fim < out.inicio) throw new Error('fim não pode ser antes do início');
  return out;
}

function contratoValido(v: unknown): v is Contrato {
  if (!v || typeof v !== 'object') return false;
  const c = v as Record<string, unknown>;
  return (
    ESTADOS.includes(c.estado as EstadoContrato) &&
    (c.inicio === null || (typeof c.inicio === 'string' && DATA_RE.test(c.inicio))) &&
    (c.fim === null || (typeof c.fim === 'string' && DATA_RE.test(c.fim))) &&
    (c.valorMensal === null || typeof c.valorMensal === 'number') &&
    (c.limiteMensagens === undefined || c.limiteMensagens === null || typeof c.limiteMensagens === 'number') &&
    typeof c.nota === 'string'
  );
}

/**
 * Reads all the contracts; invalid entries are ignored, a missing file becomes {}.
 * A contract written before a field existed gets its default (e.g. no limit).
 */
export async function readContratos(): Promise<Record<string, Contrato>> {
  try {
    const parsed = JSON.parse(await readFile(ARQUIVO(), 'utf8')) as Record<string, unknown>;
    const out: Record<string, Contrato> = {};
    for (const [slug, c] of Object.entries(parsed)) if (contratoValido(c)) out[slug] = { ...CONTRATO_PADRAO, ...c };
    return out;
  } catch {
    return {};
  }
}

/** Merges the patch over the current contract (or the default) and persists. */
export async function setContrato(slug: string, patch: Partial<Contrato>): Promise<Contrato> {
  const key = slugify(slug);
  const todos = await readContratos();
  const atual = todos[key] ?? CONTRATO_PADRAO;
  const novo: Contrato = { ...atual, ...validarPatch(patch) };
  if (novo.inicio && novo.fim && novo.fim < novo.inicio) throw new Error('fim não pode ser antes do início');
  todos[key] = novo;
  await writeJsonAtomic(ARQUIVO(), todos);
  return novo;
}
