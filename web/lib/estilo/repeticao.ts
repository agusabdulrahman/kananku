/**
 * Windowed repetition: the draft against the account latest messages in the
 * chat, and the whole window against the operator baseline. Corpus metrics
 * do not catch "the same opening three times in a row"; a window does.
 */
import type { Baseline, Feature } from "./baseline";
import { cvTamanho, distinct2, temFeature } from "./baseline";
import { frases, palavrasDeConteudo, primeiraPalavra, tokenizar } from "./texto";
import { SUGESTAO_TELL, temTell } from "./tells";

export interface Hit {
  regra: string;
  peso: number;
  motivo: string;
  sugestao: string;
}

export interface EntradaRepeticao {
  baloes: string[];
  ultimasMinhas: string[];
  ultimasDoCliente: string[];
  baseline: Baseline;
  intervaloDesdeMinhaUltima_s?: number;
}

export const SAUDACAO_RE = /^\s*(opa|oi|olá|ola|bom dia|boa tarde|boa noite|e aí|e ai|fala)\b/i;

/**
 * Calibration knobs. The default values are those calibrated on the operator real corpus
 * (scripts/estilo-baseline.ts prints the table); the script may
 * override them at run time to measure alternatives.
 */
export const AJUSTES = {
  /** fraction of the draft bigrams already seen in a previous message */
  parafraseLimiar: 0.5,
  parafrasePeso: 3,
  parafraseMinBigramas: 5,
  /** rhythm is informational: the threshold is the operator own p10, which by construction fires in ~10% of their windows */
  ritmoPeso: 0,
  /** minimum number of messages in the window with the feature for the z-score to count (with 6 msgs, 2 already gave z ≥ 3 and the per-chat habit blew past it) */
  excessoMinK: 3,
  /** the operator uses exclamation marks MORE than the automation; an excess here is not an AI signal */
  excessoSemExclamacao: true,
  /** a bubble above this size (chars) or a draft above rascunhoLongoChars adds weight 2 (operator median = 24, p75 = 51) */
  balaoLongoChars: 180,
  rascunhoLongoChars: 260,
  /** a wall of text (> 350 chars in a bubble, > 420 in total, or > 240 chars with 3+ sentences) becomes a severe hit (weight 3, refused directly without ignorarScore) */
  balaoGraveChars: 350,
  rascunhoGraveChars: 420,
  /** 3+ consecutive messages in the window with at least this size indicate text inflation (weight 2) */
  janelaLongaChars: 110,
};

/** Features where the signal is excess (the operator uses little). Question/emoji/capital are a deficit, not a hit. */
const FEATURES_EXCESSO: Feature[] = ["dois_pontos_intro", "travessao", "ponto_final", "exclamacao", "triade", "nao_so_mas", "bullets", "negrito", "parenteses"];

export function zBinomial(k: number, n: number, p: number): number {
  const pp = Math.min(Math.max(p, 0.005), 0.995);
  return (k - n * pp) / Math.sqrt(n * pp * (1 - pp));
}

const VERBO_1P_PRET_RE = /^\s*\p{L}+(ei|i|ri|si|zi)\b/u;

export function assinaturaEsqueleto(texto: string): string {
  const fs = frases(texto);
  const pergunta = texto.trim().endsWith("?");
  const verbo = VERBO_1P_PRET_RE.test(texto) && /^\s*(subi|fiz|corrigi|ajustei|alinhei|mandei|deixei|troquei|mudei|arrumei|coloquei|atualizei|resolvi|terminei|finalizei|consegui|vi|olhei|conferi|testei|abri|fechei)/i.test(texto);
  return `${fs.length}|${pergunta ? "?" : "."}|${verbo ? "v1" : "-"}`;
}

function bigramas(t: string): Set<string> {
  const w = tokenizar(t);
  return new Set(w.slice(1).map((x, i) => `${w[i]} ${x}`));
}

export function scoreRepeticao(e: EntradaRepeticao): { score: number; hits: Hit[] } {
  const hits: Hit[] = [];
  const rascunho = e.baloes.join("\n");
  const janela = [...e.ultimasMinhas, ...e.baloes];
  const n = janela.length;
  const topico = new Set(e.ultimasDoCliente.flatMap(palavrasDeConteudo));

  // 1. abertura
  const ab = primeiraPalavra(e.baloes[0] ?? "");
  if (ab) {
    const rep = e.ultimasMinhas.filter((m) => primeiraPalavra(m) === ab).length;
    if (rep >= 2) hits.push({ regra: "abertura", peso: rep >= 3 ? 3 : 2, motivo: `"${ab}" abre ${rep + 1} das últimas ${n} mensagens`, sugestao: "começa pelo fato ou pela resposta, sem a palavra de abertura" });
  }

  // 2. word introduced by me and repeated
  const minhas = e.ultimasMinhas.map((m) => new Set(palavrasDeConteudo(m)));
  for (const w of palavrasDeConteudo(rascunho)) {
    if (topico.has(w)) continue;
    const k = minhas.filter((s) => s.has(w)).length;
    if (k >= 2) hits.push({ regra: "palavra", peso: k >= 3 ? 2 : 1, motivo: `"${w}…" já apareceu em ${k} das últimas ${e.ultimasMinhas.length} mensagens`, sugestao: "troca por sinônimo ou reestrutura a frase" });
  }

  // 3. near-paraphrase
  const bd = bigramas(rascunho);
  if (bd.size >= AJUSTES.parafraseMinBigramas) {
    for (const m of e.ultimasMinhas) {
      const bm = bigramas(m);
      if (bm.size < 5) continue;
      const inter = [...bd].filter((x) => bm.has(x)).length / bd.size;
      if (inter >= AJUSTES.parafraseLimiar) {
        hits.push({ regra: "parafrase", peso: AJUSTES.parafrasePeso, motivo: `${Math.round(inter * 100)}% dos pares de palavras já estavam numa mensagem anterior`, sugestao: "diz só o que é novo, ou reage em vez de repetir" });
        break;
      }
    }
  }

  // 4. feature vs baseline (excesso)
  for (const f of FEATURES_EXCESSO) {
    if (f === "exclamacao" && AJUSTES.excessoSemExclamacao) continue;
    const k = janela.filter((t) => temFeature(f, t)).length;
    if (k >= AJUSTES.excessoMinK && zBinomial(k, n, e.baseline.p[f]) >= 3) {
      const sug = f in SUGESTAO_TELL ? SUGESTAO_TELL[f as keyof typeof SUGESTAO_TELL] : "usa como ele usa: quase nunca";
      hits.push({ regra: f, peso: 2, motivo: `${k} de ${n} mensagens com ${f}; o operador usa em ${(e.baseline.p[f] * 100).toFixed(1)}%`, sugestao: sug });
    }
  }

  // 5. ritmo
  const toks = janela.flatMap(tokenizar);
  if (toks.length >= 30 && n >= 3) {
    const d2 = distinct2(toks);
    const cv = cvTamanho(janela);
    if (d2 < e.baseline.distinct2p10) hits.push({ regra: "ritmo", peso: AJUSTES.ritmoPeso, motivo: `diversidade de pares ${d2.toFixed(2)} abaixo do piso dele ${e.baseline.distinct2p10}`, sugestao: "varia vocabulário e estrutura" });
    else if (cv < e.baseline.cvP10) hits.push({ regra: "ritmo", peso: AJUSTES.ritmoPeso, motivo: `todas as mensagens com tamanho parecido (CV ${cv.toFixed(2)})`, sugestao: "varia: uma curta, uma de duas frases" });
  }

  // 6. esqueleto
  const ult2 = e.ultimasMinhas.slice(-2);
  if (ult2.length === 2 && e.baloes[0]) {
    const a = assinaturaEsqueleto(e.baloes[0]);
    if (ult2.every((m) => assinaturaEsqueleto(m) === a) && a.endsWith("v1")) {
      hits.push({ regra: "esqueleto", peso: 2, motivo: "mesma estrutura (afirmação com verbo em 1ª pessoa + pergunta) três vezes seguidas", sugestao: "muda a forma: só o fato, ou só a pergunta, ou uma reação" });
    }
  }

  // 7. reflex greeting
  if (e.intervaloDesdeMinhaUltima_s !== undefined && e.intervaloDesdeMinhaUltima_s < 3600 && SAUDACAO_RE.test(e.baloes[0] ?? "")) {
    hits.push({ regra: "saudacao", peso: 2, motivo: `saudação com ${Math.round(e.intervaloDesdeMinhaUltima_s / 60)} min desde a sua última mensagem`, sugestao: "entra direto no assunto" });
  }

  // 8. resposta redonda (sinal fraco)
  const longos = e.baloes.every((b) => tokenizar(b).length >= 15);
  const semPergunta = !e.baloes.some((b) => b.trim().endsWith("?"));
  if (e.baloes.length && longos && semPergunta && temTell("validacao_abertura", e.baloes[0] ?? "")) {
    hits.push({ regra: "resposta_redonda", peso: 1, motivo: "tudo longo, sem pergunta e abrindo com validação", sugestao: "responde uma parte e devolve uma pergunta" });
  }

  // 9. bubble / draft size vs the operator median (24 chars, p75 = 51, p95 = 270)
  const mediana = e.baseline.tamanhoMediana || 24;
  const maxBalao = e.baloes.reduce((m, b) => Math.max(m, b.trim().length), 0);
  const totalChars = e.baloes.reduce((s, b) => s + b.trim().length, 0);
  const numFrases = frases(rascunho).length;
  const paredao =
    maxBalao > AJUSTES.balaoGraveChars ||
    totalChars > AJUSTES.rascunhoGraveChars ||
    (maxBalao > 240 && numFrases >= 3) ||
    (e.baloes.length >= 2 && totalChars > 300);
  if (paredao) {
    hits.push({
      regra: "balao_longo",
      peso: 3,
      motivo: `texto longo demais (${maxBalao} chars no maior balão, ${totalChars} no total; mediana do operador é ${mediana} chars)`,
      sugestao: `enxuga pra 1–2 frases curtas (mediana do operador é ${mediana} chars); responde só o essencial e deixa o resto pro próximo turno`,
    });
  } else if (maxBalao > AJUSTES.balaoLongoChars || totalChars > AJUSTES.rascunhoLongoChars) {
    hits.push({
      regra: "balao_longo",
      peso: 2,
      motivo: `mensagem longa (${maxBalao} chars no maior balão, ${totalChars} no total; mediana do operador é ${mediana} chars)`,
      sugestao: `corta pela metade ou quebra em balões curtos (mediana do operador: ${mediana} chars)`,
    });
  }

  // 10. window of consecutive long messages (text inflation)
  if (ult2.length === 2 && totalChars >= AJUSTES.janelaLongaChars && ult2.every((m) => m.trim().length >= AJUSTES.janelaLongaChars)) {
    hits.push({
      regra: "janela_longa",
      peso: 2,
      motivo: `3 mensagens longas seguidas (≥ ${AJUSTES.janelaLongaChars} chars cada; mediana do operador é ${mediana} chars)`,
      sugestao: "últimas mensagens todas longas; manda uma curta de 1 linha",
    });
  }

  return { score: hits.reduce((a, h) => a + h.peso, 0), hits };
}
