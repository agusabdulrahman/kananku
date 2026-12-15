/**
 * Text utilities for the send guards: pt-BR tokenization, stopwords,
 * a light stemmer (just enough to join "ajustei/ajustar/ajustado") and
 * sentence splitting that respects versions and decimals.
 */

export const STOPWORDS = new Set(
  (
    "a o e é de da do em um uma pra pro pras pros para que não nao sim ok tb tbm vc você voce eu ele ela " +
    "isso essa esse isto este aqui aí ai lá la já ja só so mais mas com por se ou os as no na nos nas ao à " +
    "te me tem tá ta foi ser vai vou pode dá da fazer faz fez pelo pela pelos pelas como bem tudo muito " +
    "também tambem até ate sobre então entao aí quando onde qual quais quem porque pq pois assim tipo " +
    "hoje amanhã amanha ontem agora depois antes ainda nada algo aquele aquela aquilo meu minha seu sua " +
    "dele dela deles delas nosso nossa está esta estão estao são sao era eram ter tinha tem havia há ha"
  ).split(/\s+/),
);

const TOKEN_RE = /[\p{L}\p{N}]+/gu;

export function tokenizar(t: string): string[] {
  return (t.toLowerCase().match(TOKEN_RE) ?? []).slice();
}

const SUFIXOS = ["ando", "endo", "indo", "amos", "emos", "imos", "ado", "ido", "ei", "ou", "ar", "er", "ir", "s"];

export function radical(w: string): string {
  const p = w.toLowerCase();
  for (const s of SUFIXOS) {
    if (p.length - s.length >= 3 && p.endsWith(s)) return p.slice(0, -s.length);
  }
  return p;
}

export function primeiraPalavra(t: string): string {
  return tokenizar(t)[0] ?? "";
}

// End of sentence = punctuation followed by a space or the end; a glued period (2.1.0, 3.75, URL) is not a boundary.
export function frases(t: string): string[] {
  const out: string[] = [];
  let current = "";
  let i = 0;
  while (i < t.length) {
    current += t[i];
    // Checks whether it reached a period, question mark or exclamation mark
    if (t[i] === "." || t[i] === "!" || t[i] === "?") {
      // If it is a period, checks whether it is a decimal (number before and after)
      if (t[i] === ".") {
        const before = i > 0 && /\d/.test(t[i - 1]);
        const after = i + 1 < t.length && /\d/.test(t[i + 1]);
        if (before && after) {
          // It is a decimal, not the end of a sentence
          i++;
          continue;
        }
      }
      // Checks whether there is a space or the end afterwards
      if (i + 1 >= t.length || t[i + 1] === " ") {
        out.push(current.trim());
        current = "";
      }
    }
    i++;
  }
  if (current.trim()) {
    out.push(current.trim());
  }
  return out.filter(Boolean);
}

const INTERROGATIVO_RE = /^(como|quando|quanto|quanta|quantos|quantas|qual|quais|onde|por ?que|pq|dá pra|da pra|consegue|pode|tem como|será que|sera que)\b/i;

export function ehPergunta(t: string): boolean {
  const s = t.trim();
  if (!s) return false;
  return s.endsWith("?") || INTERROGATIVO_RE.test(s);
}

export function palavrasDeConteudo(t: string): string[] {
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const w of tokenizar(t)) {
    if (w.length < 4 || STOPWORDS.has(w)) continue;
    const r = radical(w);
    if (!vistos.has(r)) {
      vistos.add(r);
      out.push(r);
    }
  }
  return out;
}
