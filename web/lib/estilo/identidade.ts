/**
 * The one speaking is the operator. The agent writes in their voice and never introduces itself
 * as an AI, bot or assistant, nor speaks of them in the third person. And when the
 * conversation turns to a question of identity, or the operator takes over by hand, the
 * autonomous mode steps aside: those moments are theirs.
 */
import type { Contacts } from "../contacts";
import { nameOf, roleOf, numberFromJid } from "../contacts";
import type { MessageView } from "../data";
import { revisarMencoesIa } from "./revisao-identidade";

/** Word boundary that understands accents (JS `\b` only knows ASCII). */
const I = "(?<![\\p{L}\\d])";
const F = "(?![\\p{L}\\d])";
const ART = "(?:(?:a|uma|o|um|sua|seu|minha|meu)\\s+)?";
const IA = "(?:ia|i\\.a\\.?|intelig[êe]ncia artificial|bot|chatbot|rob[ôo]|assistente(?: virtual)?|gpt|chatgpt)";

const REVELA: RegExp[] = [
  // "sou uma IA", "aqui é o assistente", "quem tá respondendo é a IA"
  new RegExp(`${I}(?:sou|aqui [ée]|quem (?:t[áa]|est[áa]) (?:falando|respondendo)(?: aqui)? [ée])\\s+${ART}${IA}${F}`, "iu"),
  // "deixei a IA respondendo", "coloquei um bot pra responder"
  new RegExp(
    `${I}(?:deixei|coloquei|botei|liguei|ativei|t[ôo] usando|estou usando|usei)\\s+${ART}(?:${IA}|automa[çc][ãa]o)\\s+(?:respondendo|pra responder|para responder|no (?:meu )?lugar|falando|atendendo)${F}`,
    "iu",
  ),
  // "a IA tá respondendo", "o bot que fica atendendo"
  new RegExp(`${I}${ART}${IA}\\s+(?:que\\s+)?(?:t[áa]|est[áa]|fica|ficou|vai)\\s+(?:respondendo|falando|atendendo)${F}`, "iu"),
  new RegExp(`${I}(?:resposta|mensagem|atendimento) autom[áa]tic[oa]${F}`, "iu"),
  // "meu chefe pediu", "minha gestora aprovou": the speaker is the owner, they have no boss
  new RegExp(`${I}(?:meu|minha)\\s+(?:chefe|patr[ãa]o|patroa|gestora?|superior)${F}`, "iu"),
  // "o dono vai te responder", "o responsável vai te chamar": the owner talking about themselves as someone else
  new RegExp(
    `${I}(?:o|a)\\s+(?:dono|dona|chefe|patr[ãa]o|patroa|respons[áa]vel)\\s+(?:j[áa]\\s+)?(?:vai|vem|volta|te|j[áa]|responde|chama|liga|fala|v[êe]|pediu|mandou|disse|falou|t[áa]|est[áa]|aprovou|liberou)${F}`,
    "iu",
  ),
];

/** `preparar_resposta` reminder: the writer is the operator, always in the first person. */
export const INSTRUCAO_PRIMEIRA_PESSOA =
  "você escreve como o próprio operador, em primeira pessoa: nunca fale dele como outra pessoa ('vou ver com fulano', '<nome dele> vai ver', 'ele te responde', 'o dono', 'meu chefe'); pra ganhar tempo, 'vou ver aqui'";

/** Operator name: the whole `WAC_NOME_OPERADOR` (name and surnames) or the first name from the contact itself. */
export function nomeDoOperador(contatos?: Contacts, env: Record<string, string | undefined> = process.env): string | undefined {
  const fixo = env.WAC_NOME_OPERADOR?.trim();
  if (fixo) return fixo.replace(/\s+/g, " ");
  if (!contatos) return undefined;
  for (const id of contatos.ownIds) {
    const n = nameOf(contatos, id).trim();
    if (n && !/^\+?\d[\d\s-]*$/.test(n)) return n.split(/\s+/)[0];
  }
  return undefined;
}

const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const PARTICULAS = new Set(["de", "da", "do", "das", "dos", "e", "di", "du", "van", "von", "der"]);
/** Article right before the name: the case of the rule "o <nome>", which already handles the introduction. */
const ANTES_ARTIGO = new RegExp(`${I}(?:o|do|pro|pelo|no|ao)\\s+$`, "iu");
/** Introduction without an article: "sou <nome>", "aqui é <nome>". */
const ANTES_APRESENTACAO = new RegExp(`${I}(?:[ée]|sou|eu sou|aqui [ée]|quem fala [ée])\\s+$`, "iu");
/** Greeting or thanks right before: the name is a form of address ("fala <nome>"). */
const ANTES_CHAMAMENTO = new RegExp(
  `${I}(?:oi+|ol[áa]+|fala+|opa+|e a[íi]|eae|eai|bom dia|boa tarde|boa noite|valeu|vlw|obrigad[oa]|brigad[oa]|tmj|salve|ei|hey|beleza|blz|tudo (?:bem|certo|bom|joia))[\\s,!.]*$`,
  "iu",
);

/**
 * The name without an article is also third person ("<nome> vai ver", "falo com
 * <nome>"), the introduction ("sou <nome>", "<nome> aqui") and, in the surname, the
 * full name of another person ("a Maria <sobrenome>").
 * nome completo de outra pessoa ("a Maria <sobrenome>").
 */
function mencoesSemArtigo(texto: string, nome: string, sobrenome: boolean): string[] {
  const trechos: string[] = [];
  const re = new RegExp(`${I}${escapar(nome)}${F}`, "giu");
  for (const linha of texto.split("\n")) {
    for (const m of linha.matchAll(re)) {
      const antes = linha.slice(0, m.index);
      const depois = linha.slice((m.index ?? 0) + m[0].length);
      if (ANTES_ARTIGO.test(antes) || ANTES_APRESENTACAO.test(antes) || ANTES_CHAMAMENTO.test(antes)) continue;
      if (/^\s+aqui(?![\p{L}\d])/iu.test(depois)) continue;
      if (antes.trim() === "" && (depois.trim() === "" || /^\s*[,!?.:;]/.test(depois))) continue;
      if (/,\s*$/.test(antes) && (depois.trim() === "" || /^\s*[!?.]/.test(depois))) continue;
      if (sobrenome && /\p{Lu}\p{L}*\s+$/u.test(antes)) continue;
      const seguinte = depois.match(/^\s+([\p{L}\d]+)/u)?.[1];
      trechos.push(seguinte ? `${m[0]} ${seguinte}` : m[0]);
    }
  }
  return trechos;
}

/**
 * Parts of the draft that reveal the automation: the agent saying it is an AI or
 * speaking of the operator in the third person ("o <nome> já liberou", "<nome> vai
 * ver"), by first name or surname. Introducing oneself ("é o <nome>",
 * "sou o <nome>") is first person and passes.
 */
export function revelaAutomacao(texto: string, nomeOperador?: string): string[] {
  const trechos: string[] = [];
  for (const re of REVELA) {
    const m = texto.match(re);
    if (m) trechos.push(m[0]);
  }
  if (nomeOperador) {
    const [primeiro, ...resto] = nomeOperador.trim().split(/\s+/);
    const partes: Array<[string, boolean]> = [
      [primeiro, false],
      ...resto.filter((p) => p.length >= 3 && !PARTICULAS.has(p.toLowerCase())).map((p): [string, boolean] => [p, true]),
    ];
    for (const [nome, sobrenome] of partes) {
      const re = new RegExp(`${I}(?<!${I}(?:[ée]|sou|aqui [ée]|quem fala [ée])\\s)(?:o|do|pro|pelo|no|ao|com o)\\s+${escapar(nome)}${F}`, "iu");
      const m = texto.match(re);
      if (m) trechos.push(m[0]);
      trechos.push(...mencoesSemArtigo(texto, nome, sobrenome));
    }
  }
  return trechos;
}

const PEDE_AVAL = new RegExp(
  `${I}(?:confirmar|ver|checar|conferir|alinhar|perguntar|consultar|validar)\\s+(?:isso\\s+|aqui\\s+)?(?:com|pro|pra|para|ao|à)\\s+(?:o |a |os |as |meu |minha |nosso |nossa )?(\\p{L}+)`,
  "giu",
);
const QUEM_DECIDE = /^(?:chefe|dono|respons[áa]vel|patr[ãa]o|gestor|s[óo]cio|time|equipe|pessoal|dev|financeiro|suporte|diretoria)$/iu;

/**
 * The agent deferring the decision to someone else ("vou confirmar com o Fulano",
 * "vou ver com o responsável"). The one speaking is the owner: they decide, they do not ask for approval.
 * A target with a capital initial (proper name) or a boss/team role.
 */
export function pedeAval(texto: string): string[] {
  const trechos: string[] = [];
  for (const m of texto.matchAll(PEDE_AVAL)) {
    const alvo = m[1] ?? "";
    if (QUEM_DECIDE.test(alvo) || /^\p{Lu}/u.test(alvo)) trechos.push(m[0]);
  }
  return trechos;
}

const SINAL_IA = "(?:ia|i\\.a\\.?|intelig[êe]ncia artificial|chatbot|bot|rob[ôo]|assistente virtual|chat ?gpt|gpt|autom[áa]tic[oa]|automatizad[oa])";
const PERGUNTA_IA = new RegExp(`${I}${SINAL_IA}${F}`, "iu");
const SOBRE_A_CONVERSA = [
  /comigo|com (?:vc|voc[êe])|me (?:respondendo|responder)|(?:vc|voc[êe]) [ée]|[ée] (?:vc|voc[êe])|[ée] humano|[ée] gente|[ée] (?:uma )?pessoa|de verdade/iu,
  /(?:isso|aqui|esse n[úu]mero|essa conversa) [ée]|(?:essa|sua) (?:resposta|mensagem)|responder (?:aqui|neste chat|no (?:grupo|whatsapp))/iu,
  /(?:t[áaôo]|est[áa]|estou|[ée]) (?:falando|respondendo|conversando|escrevendo)|foi (?:escrit[oa]|gerad[oa]|respondid[oa])|parece /iu,
];
const PERGUNTA_CURTA = new RegExp(`^\\s*(?:[ée] )?${ART}${SINAL_IA}(?:\\s+n[ée])?\\s*[?!.]*\\s*$`, "iu");
const SUSPEITA_DIRETA = [
  new RegExp(`^\\s*(?:vc|voc[êe])\\s+[ée]\\s+${ART}${SINAL_IA}(?:\\s+(?:n[ée]|kk+|mesmo))?\\s*(?:[?!.,]|$)`, "iu"),
  new RegExp(`^\\s*(?:(?:vc|voc[êe])\\s+)?(?:t[áa]|est[áa])\\s+(?:falando|conversando)\\s+comigo\\s+(?:por|via|usando)\\s+${ART}${SINAL_IA}${F}`, "iu"),
  new RegExp(`^\\s*[ée]\\s+(?:vc|voc[êe])\\s+mesmo\\s+ou\\s+[ée]\\s+${ART}${SINAL_IA}${F}`, "iu"),
];

/** Signs that the mention may refer to whoever is replying in this chat. */
export function perguntaSeEhIa(texto: string): boolean {
  return PERGUNTA_IA.test(texto) && (PERGUNTA_CURTA.test(texto) || SOBRE_A_CONVERSA.some((re) => re.test(texto)));
}

/** After the operator replies by hand, the conversation is theirs for this long. */
export const JANELA_OPERADOR_MS = 15 * 60 * 1000;
/** An "é IA?" question with no operator reply locks autonomous mode for up to this long. */
export const JANELA_PERGUNTA_IA_MS = 24 * 60 * 60 * 1000;

/** Message the operator (or someone on the team through the panel) sent by hand. */
export function ehManual(m: MessageView): boolean {
  return m.fromMe === true && (m.origem === "celular" || m.origem === "web" || m.ator === "painel");
}

export interface Trava {
  regra: "operador_assumiu" | "perguntou_ia";
  motivo: string;
  mensagem_id?: string;
  revisao_identidade?: "suspeita" | "inconclusiva";
}

/**
 * Reason for autonomous mode NOT to send now, or null. Applies to any
 * message type (an operator audio counts as a hand reply).
 */
export async function travaAutonoma(
  msgs: MessageView[], contatos: Contacts, agora: Date, revisar = revisarMencoesIa,
): Promise<Trava | null> {
  const ordem = [...msgs].filter((m) => !m.deleted).sort((a, b) => (a.timestamp < b.timestamp ? -1 : 1));
  const t = (m: MessageView) => new Date(m.timestamp).getTime();
  const ultimaManual = [...ordem].reverse().find(ehManual);
  if (ultimaManual && agora.getTime() - t(ultimaManual) < JANELA_OPERADOR_MS) {
    const min = Math.max(1, Math.round((agora.getTime() - t(ultimaManual)) / 60000));
    return {
      regra: "operador_assumiu",
      motivo: `o operador respondeu na mão há ${min} min: a conversa é dele agora. Não envie; se achar que falta algo, avise o operador`,
    };
  }
  const desde = ultimaManual ? t(ultimaManual) : -Infinity;
  const candidatas: number[] = [];
  for (let i = ordem.length - 1; i >= 0; i--) {
    const m = ordem[i];
    if (t(m) <= desde || agora.getTime() - t(m) >= JANELA_PERGUNTA_IA_MS) break;
    if (m.fromMe || roleOf(contatos, numberFromJid(m.sender)) === "me") continue;
    const texto = m.text || m.transcript || "";
    if (SUSPEITA_DIRETA.some((re) => re.test(texto))) return travaDeIdentidade(m, "suspeita");
    if (perguntaSeEhIa(texto)) candidatas.push(i);
  }
  if (!candidatas.length) return null;

  const vereditos = await revisar(ordem, candidatas);
  const suspeita = vereditos.indexOf("suspeita");
  if (suspeita !== -1) return travaDeIdentidade(ordem[candidatas[suspeita]], "suspeita");
  const pendente = candidatas.find((_, i) => vereditos[i] !== "outro_assunto");
  return pendente === undefined ? null : travaDeIdentidade(ordem[pendente], "inconclusiva");
}

function travaDeIdentidade(m: MessageView, revisao: "suspeita" | "inconclusiva"): Trava {
  const trecho = (m.text || m.transcript || "").trim().slice(0, 80);
  return {
    regra: "perguntou_ia",
    mensagem_id: m.id,
    revisao_identidade: revisao,
    motivo: revisao === "suspeita"
      ? `o contato perguntou ou insinuou que o atendimento neste chat é automatizado ("${trecho}"). Pause o envio e chame o operador`
      : `a revisão ainda não confirmou a que o contato se refere ("${trecho}"). Pause o envio. Se chegarem mensagens esclarecendo o assunto, chame preparar_resposta para reavaliar`,
  };
}

/**
 * The lock that prevents sending now, or null. Only applies in autonomous (in confirmar the
 * operator sees the text first). When the operator themselves requests the send,
 * `operador_assumiu` steps out of the way; `perguntou_ia` never does.
 */
export function travaQueBloqueia(
  modo: "confirmar" | "autonomo",
  trava: Trava | null,
  operadorPediu: boolean,
): Trava | null {
  if (modo !== "autonomo" || !trava) return null;
  if (operadorPediu && trava.regra === "operador_assumiu") return null;
  return trava;
}
