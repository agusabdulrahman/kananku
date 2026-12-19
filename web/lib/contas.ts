// Several WhatsApp accounts (several panels) in a single MCP server.
//
// The default account is the trio WAC_CLOUD_URL / WAC_CLOUD_USER / WAC_CLOUD_PASS. The others
// come in two ways, which can be combined:
//   - in WAC_CLOUD_URL itself, after the main address, separated by space or
//     comma: "https://painel.exemplo.com pessoal=https://login:senha@outro.exemplo.com";
//   - in WAC_CONTAS, in the same format "name=https://login:senha@address", or in JSON:
//     {"pessoal": {"url": "...", "user": "...", "pass": "..."}}.
// The first format exists because the Antigravity plugins screen only has the three
// panel fields: whoever has more than one WhatsApp adds the others in the address field.
//
// Each tool call runs inside `comConta`, and the cloud access (`cloud.ts`)
// reads the active account from here. Outside a call, the default applies.

import { AsyncLocalStorage } from 'node:async_hooks';

export interface Conta {
  nome: string;
  url: string;
  user?: string;
  pass?: string;
}

const NOME_PADRAO = 'principal';

/** A value that configures nothing: empty, an unreplaced marker ("${X}") or "nenhuma". */
function vazio(v: string | undefined): boolean {
  const t = (v ?? '').trim();
  return !t || /^\$\{[^}]*\}$/.test(t) || /^(-|none|nenhuma|nenhum)$/i.test(t);
}

function semBarraFinal(url: string): string {
  return url.replace(/\/+$/, '');
}

function nomeValido(nome: string): string {
  const n = nome.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(n)) {
    throw new Error(`invalid account name: "${nome}" (use letters, numbers, - or _)`);
  }
  return n;
}

/** "name=https://login:senha@host" -> Conta. Without "name=", uses `nomeSeFaltar`. */
function contaDoToken(token: string, nomeSeFaltar?: string): Conta {
  const m = /^([^=\s]+)=(.+)$/.exec(token);
  const nome = m ? m[1] : nomeSeFaltar;
  const bruto = m ? m[2] : token;
  if (!nome) throw new Error(`account without a name: "${token}" (use name=https://login:password@address)`);
  let u: URL;
  try {
    u = new URL(bruto);
  } catch {
    throw new Error(`invalid address in account "${nome}"`);
  }
  const user = u.username ? decodeURIComponent(u.username) : undefined;
  const pass = u.password ? decodeURIComponent(u.password) : undefined;
  u.username = '';
  u.password = '';
  return { nome: nomeValido(nome), url: semBarraFinal(u.toString()), user, pass };
}

function tokens(texto: string): string[] {
  return texto.split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean);
}

function contasDoJson(texto: string): Conta[] {
  const dado = JSON.parse(texto) as unknown;
  const lista: Array<Record<string, unknown>> = Array.isArray(dado)
    ? (dado as Array<Record<string, unknown>>)
    : Object.entries(dado as Record<string, Record<string, unknown>>).map(([nome, c]) => ({ nome, ...c }));
  return lista.map((c) => {
    if (typeof c.nome !== 'string' || typeof c.url !== 'string') {
      throw new Error('WAC_CONTAS em JSON precisa de "nome" e "url" em cada conta');
    }
    return {
      nome: nomeValido(c.nome),
      url: semBarraFinal(c.url),
      user: typeof c.user === 'string' ? c.user : undefined,
      pass: typeof c.pass === 'string' ? c.pass : undefined,
    };
  });
}

/** Reads the accounts from the environment variables. The first on the list is the default. */
export function lerContas(env: Record<string, string | undefined> = process.env): Conta[] {
  const contas: Conta[] = [];
  const nomePadrao = vazio(env.WAC_CONTA_NOME) ? NOME_PADRAO : (env.WAC_CONTA_NOME as string);

  if (!vazio(env.WAC_CLOUD_URL)) {
    const [principal, ...extras] = tokens(env.WAC_CLOUD_URL as string);
    const p = contaDoToken(principal, nomePadrao);
    contas.push({
      ...p,
      user: p.user ?? (vazio(env.WAC_CLOUD_USER) ? undefined : env.WAC_CLOUD_USER),
      pass: p.pass ?? (vazio(env.WAC_CLOUD_PASS) ? undefined : env.WAC_CLOUD_PASS),
    });
    for (const t of extras) contas.push(contaDoToken(t));
  }

  if (!vazio(env.WAC_CONTAS)) {
    const texto = (env.WAC_CONTAS as string).trim();
    const extras = /^[[{]/.test(texto) ? contasDoJson(texto) : tokens(texto).map((t) => contaDoToken(t));
    contas.push(...extras);
  }

  const vistos = new Set<string>();
  for (const c of contas) {
    if (vistos.has(c.nome)) throw new Error(`conta repetida: "${c.nome}"`);
    vistos.add(c.nome);
  }
  return contas;
}

let memo: { chave: string; contas: Conta[] } | null = null;

/** Accounts configured now (re-reads if the variables change). A format error becomes an empty list
 *  here; whoever wants the message calls `lerContas` directly. */
export function contas(): Conta[] {
  const e = process.env;
  const chave = [e.WAC_CLOUD_URL, e.WAC_CLOUD_USER, e.WAC_CLOUD_PASS, e.WAC_CONTAS, e.WAC_CONTA_NOME].join('\u0000');
  if (memo?.chave !== chave) {
    let lista: Conta[] = [];
    try {
      lista = lerContas(e);
    } catch {
      lista = [];
    }
    memo = { chave, contas: lista };
  }
  return memo.contas;
}

const ativa = new AsyncLocalStorage<Conta>();

/** Account of the call in progress; outside a call, the default. */
export function contaAtiva(): Conta | undefined {
  return ativa.getStore() ?? contas()[0];
}

/** Runs `fn` with the account `nome` active (without a name, the default). An unknown name throws. */
export function comConta<T>(nome: string | undefined, fn: () => T): T {
  const lista = contas();
  const conta = nome ? lista.find((c) => c.nome === nome.trim().toLowerCase()) : lista[0];
  if (!conta) {
    const nomes = lista.map((c) => c.nome).join(', ') || 'nenhuma';
    throw new Error(`account "${nome}" does not exist (configured: ${nomes})`);
  }
  return ativa.run(conta, fn);
}
