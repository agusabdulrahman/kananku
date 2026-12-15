import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic } from '../json-store';
import { DATA_DIR } from '../paths';

/** Support agent account. The owner does not live here: it is PANEL_USER/PANEL_PASS. */
export interface Usuario {
  login: string;
  nome: string;
  /** "scrypt$<sal>$<hash>". */
  senha: string;
  ativo: boolean;
  /** Goes up on deactivating, changing the password or deleting: invalidates open sessions. */
  versao: number;
  /** Released slugs. */
  chats: string[];
  criadoEm: string;
  ultimoAcesso: string | null;
}

export type UsuarioPublico = Omit<Usuario, 'senha'>;

export const LOGIN_RE = /^[a-z0-9._-]{2,32}$/;

export function usuariosFile(): string {
  return join(DATA_DIR, '.equipe', 'usuarios.json');
}

export function publico(u: Usuario): UsuarioPublico {
  const { senha: _senha, ...resto } = u;
  return resto;
}

function valido(x: unknown): x is Usuario {
  const u = x as Usuario;
  return (
    !!u && typeof u === 'object' && typeof u.login === 'string' && typeof u.nome === 'string' &&
    typeof u.senha === 'string' && typeof u.ativo === 'boolean' && typeof u.versao === 'number' &&
    Array.isArray(u.chats) && u.chats.every((c) => typeof c === 'string') &&
    typeof u.criadoEm === 'string'
  );
}

/** Missing or unreadable file → nobody from the team gets in (fail closed). */
export async function lerUsuarios(): Promise<Usuario[]> {
  try {
    const parsed = JSON.parse(await readFile(usuariosFile(), 'utf8')) as unknown;
    return Array.isArray(parsed) ? parsed.filter(valido) : [];
  } catch {
    return [];
  }
}

/**
 * Strict read for changes: ENOENT → []; an error, a non-array or any
 * invalid entry → throw. Discarding the entry here would erase it on write.
 */
async function lerUsuariosStrict(): Promise<Usuario[]> {
  try {
    const parsed = JSON.parse(await readFile(usuariosFile(), 'utf8')) as unknown;
    if (!Array.isArray(parsed)) throw new Error('não é array');
    if (!parsed.every(valido)) throw new Error('entrada inválida');
    return parsed;
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return [];
    throw new Error('arquivo de contas ilegível — corrija antes de alterar');
  }
}

let cache: { chave: string; lista: Usuario[] } | null = null;

/**
 * Hot read for the proxy: re-reads only when the file changes. The key joins mtime,
 * size and inode — mtime alone may repeat (file system resolution,
 * a copy that preserves the date) and the atomic write swaps the inode.
 */
export async function acharUsuario(login: string): Promise<Usuario | null> {
  let chave: string;
  try {
    const s = await stat(usuariosFile());
    chave = `${s.mtimeMs}:${s.size}:${s.ino}`;
  } catch {
    cache = null;
    return null;
  }
  if (!cache || cache.chave !== chave) cache = { chave, lista: await lerUsuarios() };
  return cache.lista.find((u) => u.login === login) ?? null;
}

let fila: Promise<unknown> = Promise.resolve();

/** Reads, applies `fn` to the list and writes — one change at a time. */
export function alterarUsuarios<T>(fn: (lista: Usuario[]) => T | Promise<T>): Promise<T> {
  const passo = fila.then(async () => {
    const lista = await lerUsuariosStrict();
    const r = await fn(lista);
    await writeJsonAtomic(usuariosFile(), lista);
    cache = null;
    return r;
  });
  fila = passo.catch(() => {});
  return passo;
}
