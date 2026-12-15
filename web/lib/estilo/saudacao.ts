/**
 * Period greeting ("bom dia", "boa tarde", "boa noite") in
 * Brasília time. Delivery goes out with human latency, sometimes hours later (or only at
 * business opening), so the check applies to when the text is
 * written and again to when it will go out.
 */
export type Saudacao = "bom dia" | "boa tarde" | "boa noite";

const FUSO = "America/Sao_Paulo";
/** Minutes around each turn (5h, 12h, 18h) in which both greetings fit. */
const FOLGA_MIN = 30;
const VIRADAS: Array<{ minuto: number; antes: Saudacao; depois: Saudacao }> = [
  { minuto: 5 * 60, antes: "boa noite", depois: "bom dia" },
  { minuto: 12 * 60, antes: "bom dia", depois: "boa tarde" },
  { minuto: 18 * 60, antes: "boa tarde", depois: "boa noite" },
];

const relogio = new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "14:32" in Brasília time. */
export function horaBrt(d: Date): string {
  return relogio.format(d);
}

function minutoDoDia(d: Date): number {
  const [h = 0, m = 0] = horaBrt(d).split(":").map(Number);
  return h * 60 + m;
}

/** Bom dia from 5h to noon, boa tarde until 18h, boa noite for the rest. */
export function saudacaoDoHorario(d: Date): Saudacao {
  const m = minutoDoDia(d);
  if (m >= 5 * 60 && m < 12 * 60) return "bom dia";
  if (m >= 12 * 60 && m < 18 * 60) return "boa tarde";
  return "boa noite";
}

/** The greeting of the time and, near a turn, the one on the other side of it too. */
export function saudacoesAceitas(d: Date): Saudacao[] {
  const m = minutoDoDia(d);
  const aceitas = new Set<Saudacao>([saudacaoDoHorario(d)]);
  for (const v of VIRADAS) {
    if (Math.abs(m - v.minuto) < FOLGA_MIN) {
      aceitas.add(v.antes);
      aceitas.add(v.depois);
    }
  }
  return [...aceitas];
}

const SAUDACAO_PERIODO = /(?<![\p{L}\d])(?:(bom\s*dia+)|(boa\s*tarde+(?:zinha)?)|(boa\s*noit(?:e+|inha)))(?![\p{L}\d])/iu;

/** The period greeting that appears in the text, in any spelling ("bom diaa", "boa noitinha"). */
export function saudacaoDoTexto(texto: string): Saudacao | null {
  const m = texto.match(SAUDACAO_PERIODO);
  if (!m) return null;
  if (m[1]) return "bom dia";
  return m[2] ? "boa tarde" : "boa noite";
}

/** The greeting used in the text, if it does not fit the time, and the one that would. */
export function saudacaoForaDoHorario(texto: string, d: Date): { usada: Saudacao; cabe: Saudacao } | null {
  const usada = saudacaoDoTexto(texto);
  if (!usada || saudacoesAceitas(d).includes(usada)) return null;
  return { usada, cabe: saudacaoDoHorario(d) };
}

/** `preparar_resposta` line for when the greeting fits. */
export function instrucaoDeSaudacao(d: Date): string {
  return `saudação do horário: '${saudacaoDoHorario(d)}' (são ${horaBrt(d)} em Brasília)`;
}

/**
 * Warning for when the scheduled delivery falls in another period ("bom dia" that would only
 * go out at 12h40); null when the greeting still fits at delivery time.
 */
export function saudacaoNaEntrega(texto: string, entregarEm: string | undefined): string | null {
  if (!entregarEm) return null;
  const quando = new Date(entregarEm);
  if (Number.isNaN(quando.getTime())) return null;
  const fora = saudacaoForaDoHorario(texto, quando);
  if (!fora) return null;
  return `a entrega sairia às ${horaBrt(quando)} e o texto tem '${fora.usada}', que nessa hora já é '${fora.cabe}'; tira a saudação de período ou usa 'opa'`;
}
