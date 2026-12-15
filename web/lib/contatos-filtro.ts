import type { Role } from "./contacts";

/**
 * Filter of `listar_contatos`. An account with history sync has thousands of
 * contacts — listing everything blows up the caller context. Here: search by
 * name or number, collapse of phone+LID of the same person into one row (with the
 * DM slug ready for `ler_mensagens`) and a cap with a truncated warning.
 */

export interface ContatoLinha {
  id: string;
  nome: string;
  papel: Role;
  dmJid: string | null;
}

export interface ContatoAgrupado {
  nome: string;
  papel: Role;
  dmJid: string | null;
  /** DM slug (`dm-<phone>`) to read directly; null when there is no phone. */
  slug: string | null;
  /** All the ids (phone and/or LID) that point to this person. */
  ids: string[];
}

export interface ContatosFiltrados {
  /** How many people matched the search (before the cap). */
  total: number;
  mostrados: ContatoAgrupado[];
  truncado: boolean;
}

const LIMITE_PADRAO = 100;

function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function soDigitos(s: string): string {
  return s.replace(/\D/g, "");
}

/**
 * Equivalent forms of a BR number: WhatsApp stores old mobiles WITHOUT the
 * ninth digit (55 + area code + 8), and the operator types WITH it (55 + area code + 9 + 8). Matching
 * both avoids a "not found" because of a 9.
 */
function variantesBr(digitos: string): string[] {
  const out = new Set([digitos]);
  const comNove = /^55(\d{2})9(\d{8})$/.exec(digitos);
  if (comNove) out.add(`55${comNove[1]}${comNove[2]}`);
  const semNove = /^55(\d{2})(\d{8})$/.exec(digitos);
  if (semNove) out.add(`55${semNove[1]}9${semNove[2]}`);
  return [...out];
}

export function filtrarContatos(
  lista: ContatoLinha[],
  busca?: string,
  limite: number = LIMITE_PADRAO,
): ContatosFiltrados {
  // Groups by dmJid (phone and LID of the same person); without a dmJid, each id is a row.
  const grupos = new Map<string, ContatoAgrupado>();
  for (const c of lista) {
    const chave = c.dmJid ?? `id:${c.id}`;
    const atual = grupos.get(chave);
    if (atual) {
      if (!atual.ids.includes(c.id)) atual.ids.push(c.id);
      if (!atual.nome && c.nome) atual.nome = c.nome;
      continue;
    }
    const telefone = c.dmJid?.endsWith("@s.whatsapp.net") ? c.dmJid.split("@")[0] : null;
    grupos.set(chave, {
      nome: c.nome,
      papel: c.papel,
      dmJid: c.dmJid,
      slug: telefone ? `dm-${telefone}` : null,
      ids: [c.id],
    });
  }

  let pessoas = [...grupos.values()];
  const termo = normalizar(busca ?? "");
  const digitos = soDigitos(busca ?? "");
  if (termo) {
    pessoas = pessoas.filter((p) => {
      if (normalizar(p.nome).includes(termo)) return true;
      if (digitos.length >= 6) {
        const formas = variantesBr(digitos);
        if (p.ids.some((id) => formas.some((f) => id.includes(f)))) return true;
        if (p.dmJid && formas.some((f) => soDigitos(p.dmJid ?? "").includes(f))) return true;
      }
      return false;
    });
  }
  pessoas.sort((a, b) => a.papel.localeCompare(b.papel) || a.nome.localeCompare(b.nome));
  const teto = Math.max(1, limite);
  return { total: pessoas.length, mostrados: pessoas.slice(0, teto), truncado: pessoas.length > teto };
}
