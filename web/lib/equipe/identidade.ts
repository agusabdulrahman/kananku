import { readdir, stat } from 'node:fs/promises';
import { type Contacts, readContactSidecar } from '../contacts';
import { CONTACTS_FILE, DATA_DIR } from '../paths';

/** Lifetime cap of any cached read, even with an equal key. */
const TTL_MS = 15_000;

/**
 * Module cache for reads that every request in the area repeats. Re-reads
 * when the key changes (file mtime/size) or when the TTL expires — the
 * mtime may repeat, so the TTL is the cap. Simultaneous calls share the
 * same query (key + read), registered before any wait;
 * a read that failed is not stored.
 */
export function cacheComChave<T>(o: {
  chave: () => Promise<string | null>;
  ler: () => Promise<T>;
  ttlMs: number;
  agora?: () => number;
}): () => Promise<T> {
  const agora = o.agora ?? Date.now;
  let atual: { chave: string | null; em: number; valor: Promise<T> } | null = null;
  let pendente: Promise<T> | null = null;
  const consultar = async (): Promise<T> => {
    const chave = await o.chave();
    const t = agora();
    if (atual && atual.chave === chave && t - atual.em < o.ttlMs) return atual.valor;
    const valor = o.ler();
    const entrada = { chave, em: t, valor };
    atual = entrada;
    valor.catch(() => {
      if (atual === entrada) atual = null;
    });
    return valor;
  };
  return () => {
    if (pendente) return pendente;
    const p = consultar();
    pendente = p;
    const solta = () => {
      if (pendente === p) pendente = null;
    };
    p.then(solta, solta);
    return p;
  };
}

async function chaveDeStat(caminho: string): Promise<string | null> {
  try {
    const s = await stat(caminho);
    return `${s.mtimeMs}:${s.size}:${s.ino}`;
  } catch {
    return null;
  }
}

/**
 * Contacts the authorization uses: only the LID ↔ phone map from the
 * collector sidecar (it is what decides the DM siblings and the destination). It does not scan the
 * messages of all chats, unlike the full `buildContacts`.
 */
export const contatosDeIdentidade: () => Promise<Contacts> = cacheComChave({
  chave: () => chaveDeStat(CONTACTS_FILE),
  ler: async () => {
    const s = await readContactSidecar();
    return { names: s.names, ownIds: new Set(), teamIds: new Set(), phones: s.phones, lids: s.lids, hasSidecar: s.hasSidecar };
  },
  ttlMs: TTL_MS,
});

/** Collector chat directories; the key is the folder mtime (changes when a chat is born). */
export const slugsExistentes: () => Promise<ReadonlySet<string>> = cacheComChave({
  chave: () => chaveDeStat(DATA_DIR),
  ler: async () => {
    try {
      const entries = await readdir(DATA_DIR, { withFileTypes: true });
      return new Set(entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name));
    } catch {
      return new Set<string>();
    }
  },
  ttlMs: TTL_MS,
});
