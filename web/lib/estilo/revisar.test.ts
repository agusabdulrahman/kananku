import { describe, expect, it } from "vitest";
import { BASELINE_PADRAO } from "./baseline";
import { detectarCulpa } from "./culpa";
import { bloqueiosDe, LIMIAR, revisar } from "./revisar";

const ctx = { ultimasMinhas: [] as string[], ultimasDoCliente: [] as string[], baseline: BASELINE_PADRAO };

describe("revisar — bloqueios", () => {
  it("'tu' and group A guilt block even without context and even with ignorarScore", () => {
    const tu = revisar({ ...ctx, baloes: ["tu viu isso?"], ignorarScore: true });
    expect(tu.ok).toBe(false);
    expect(tu.bloqueios.map((b) => b.regra)).toContain("tratamento");
    const culpa = revisar({ ...ctx, baloes: ["foi culpa minha, subi de novo"], ignorarScore: true });
    expect(culpa.ok).toBe(false);
    expect(culpa.bloqueios.map((b) => b.regra)).toContain("culpa");
  });

  it("a bubble identical to a recent message of mine blocks, even with ignorarScore, and says which", () => {
    const r = revisar({ ...ctx, minhasRecentes: ["Bom dia irmão", "vi o vídeo"], baloes: ["bom dia irmão!", "novidade"], ignorarScore: true });
    expect(r.ok).toBe(false);
    expect(r.bloqueios.map((b) => b.regra)).toEqual(["repetido"]);
    expect(r.bloqueios[0]?.motivo).toContain("bom dia irmão");
    // only the last 30 min count: the same text outside `minhasRecentes` passes
    const antigo = revisar({ ...ctx, ultimasMinhas: ["bom dia irmão"], baloes: ["bom dia irmão"] });
    expect(antigo.bloqueios).toEqual([]);
  });

  it("the operator's name without an article blocks even with ignorarScore, and the suggestion teaches the comma of the form of address", () => {
    const r = revisar({ ...ctx, nomeOperador: "Fulano Souza", baloes: ["Fulano vai ver isso amanhã"], ignorarScore: true });
    expect(r.ok).toBe(false);
    expect(r.bloqueios.map((b) => b.regra)).toEqual(["revela_ia"]);
    expect(r.bloqueios[0]?.sugestao).toMatch(/vírgula/);
    expect(revisar({ ...ctx, nomeOperador: "Fulano Souza", baloes: ["Fulano, vai ver isso amanhã?"] }).bloqueios).toEqual([]);
  });
});

describe("revisar — time-of-day greeting", () => {
  it("a greeting outside Brasília hours refuses and says which fits; with ignorarScore it passes", () => {
    const tarde = new Date("2026-10-13T15:00:00-03:00");
    const r = revisar({ ...ctx, agora: tarde, baloes: ["Bom dia! subiu a correção"] });
    expect(r.ok).toBe(false);
    expect(r.hits.map((h) => h.regra)).toContain("saudacao_horario");
    expect(r.sugestoes.join(" ")).toMatch(/boa tarde/);
    expect(revisar({ ...ctx, agora: tarde, baloes: ["Bom dia! subiu a correção"], ignorarScore: true }).ok).toBe(true);
  });

  it("without `agora` (editing an old message) does not check the time", () => {
    const r = revisar({ ...ctx, baloes: ["Bom dia! subiu a correção"] });
    expect(r.hits.map((h) => h.regra)).not.toContain("saudacao_horario");
    const manha = revisar({ ...ctx, agora: new Date("2026-10-13T09:00:00-03:00"), baloes: ["Bom dia! subiu a correção"] });
    expect(manha.hits.map((h) => h.regra)).not.toContain("saudacao_horario");
  });
});

describe("revisar — score", () => {
  it("a clean draft passes with score 0", () => {
    const r = revisar({ ...ctx, baloes: ["subi o ajuste, pode testar quando puder?"] });
    expect(r.ok).toBe(true);
    expect(r.score).toBe(0);
    expect(r.hits).toEqual([]);
  });
  it("adds tells and guilt; refuses from the LIMIAR", () => {
    const r = revisar({ ...ctx, baloes: ["A mais séria: acabei derrubando o total — já voltou."] });
    // dois_pontos_intro (2) + travessao (2) + ponto_final (1) + B acabei (2) + C the most serious (2)
    expect(r.score).toBeGreaterThanOrEqual(LIMIAR);
    expect(r.ok).toBe(false);
    expect(r.sugestoes.length).toBeGreaterThan(0);
    for (const s of r.sugestoes) expect(s).not.toMatch(/não use/i);
  });
  it("a tell and a feature with the same id do not double", () => {
    const r = revisar({ ...ctx, baloes: ["Assim: fica"], ultimasMinhas: ["Um: dois", "Três: quatro", "ok", "boa", "vou"] });
    expect(r.hits.filter((h) => h.regra === "dois_pontos_intro")).toHaveLength(1);
  });
  it("minimizers add up with a cap of 3", () => {
    const r = revisar({ ...ctx, baloes: ["acho que talvez seja só uma coisinha, vou tentar ver rapidinho"] });
    const d = r.hits.filter((h) => h.regra === "minimizador");
    expect(d.reduce((a, h) => a + h.peso, 0)).toBeLessThanOrEqual(3);
  });
  it("apology: one passes; two in the draft, or one with another recent, is weight 3", () => {
    expect(revisar({ ...ctx, baloes: ["desculpa o atraso, subi agora"] }).hits.map((h) => h.regra)).not.toContain("desculpa");
    const duas = revisar({ ...ctx, baloes: ["desculpa, sinto muito"] });
    expect(duas.hits.find((h) => h.regra === "desculpa")?.peso).toBe(3);
    const recente = revisar({ ...ctx, baloes: ["desculpa de novo"], ultimasMinhas: ["desculpa pelo erro"] });
    expect(recente.ok).toBe(false);
  });
  it("ignorarScore skips score hits but not blocks", () => {
    const r = revisar({ ...ctx, baloes: ["A mais séria: acabei derrubando o total — já voltou."], ignorarScore: true });
    expect(r.ok).toBe(true);
  });
  it("the summary is a sentence", () => {
    const r = revisar({ ...ctx, baloes: ["Assim: fica."] });
    expect(r.resumo).toMatch(/score/);
  });
  it("refuses a wall of text (severe balao_longo) even with no other tell", () => {
    const paredao =
      "fiz a conferência completa do módulo de exportação do relatório mensal e também revisei todas as permissões de acesso do painel administrativo para garantir que nenhum dado ficasse de fora na listagem geral que você pediu ontem à tarde durante a nossa conversa sobre o fechamento do mês e já deixei o lote separado no servidor para rodarmos assim que você confirmar";
    expect(paredao.length).toBeGreaterThan(350);
    const r = revisar({ ...ctx, baloes: [paredao] });
    expect(r.ok).toBe(false);
    expect(r.hits.map((h) => h.regra)).toContain("balao_longo");
    expect(r.sugestoes.join(" ")).toMatch(/mediana do operador é 24 chars/);
  });
});

describe("propriedade: janelas humanas variadas passam", () => {
  it("≥ 95% of 200 synthetic windows with score < LIMIAR", () => {
    const aberturas = ["subi", "vou ver", "boa", "fechou", "pode testar?", "amanhã sai", "vi aqui", "tá no ar", "consegue olhar?", "ok", "beleza", "fica pra tarde", "o total bate", "não é isso, é o filtro", "valeu", "deixa comigo", "já olho", "tô vendo", "ficou pronto", "me manda o print?", "qual conta?", "hoje não dá, amanhã cedo", "rodou certo", "faltou o campo", "vou subir agora", "bateu aqui", "testa de novo", "era cache", "chegou", "sim"];
    const meio = ["o ajuste do painel", "a conta de hoje", "o filtro de período", "as datas do alerta", "o relatório", "a tela nova", "o deploy", "a regra da comissão", "o cadastro", "a exportação", "o login", "a soma do mês", "o gráfico", "a notificação", "o backup", "a planilha", "o boleto", "o cupom", "a fila", "o webhook"];
    const quando = ["amanhã", "hoje", "à tarde", "depois do almoço", "na segunda", "mais tarde"];
    let rnd = 7;
    const r = () => (rnd = (rnd * 48271) % 2147483647) / 2147483647;
    const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)] as T;
    const frase = () => {
      const k = r();
      if (k < 0.3) return pick(aberturas);
      if (k < 0.6) return `${pick(aberturas)} ${pick(meio)}`;
      if (k < 0.8) return `${pick(aberturas)}, ${pick(meio)} ${pick(quando)}`;
      return `${pick(aberturas)} ${pick(meio)}, ${pick(aberturas)} ${pick(meio)}`;
    };
    let ok = 0;
    for (let i = 0; i < 200; i++) {
      const ultimas = Array.from({ length: 5 }, frase);
      const rev = revisar({ ...ctx, baloes: [frase()], ultimasMinhas: ultimas });
      if (rev.score < LIMIAR && !rev.hits.some((h) => h.peso >= 3)) ok++;
    }
    expect(ok / 200).toBeGreaterThanOrEqual(0.95);
  });
});

describe('bloqueiosDe with the guilt detection already done', () => {
  it('uses the received list instead of detecting again', () => {
    expect(bloqueiosDe(['foi culpa minha, desculpa']).map((b) => b.regra)).toContain('culpa');
    expect(bloqueiosDe(['foi culpa minha, desculpa'], [], []).map((b) => b.regra)).not.toContain('culpa');
  });
  it('without the list, the result is the same as passing the text\'s detection', () => {
    const baloes = ['foi culpa minha', 'tu viu?'];
    expect(bloqueiosDe(baloes, [])).toEqual(bloqueiosDe(baloes, [], detectarCulpa(baloes.join('\n'))));
  });
});
