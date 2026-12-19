import { describe, expect, it } from "vitest";
import { BASELINE_PADRAO } from "./baseline";
import { assinaturaEsqueleto, scoreRepeticao, zBinomial } from "./repeticao";

const base = { baseline: BASELINE_PADRAO, ultimasDoCliente: [] as string[] };
const regras = (r: { hits: { regra: string }[] }) => r.hits.map((h) => h.regra);

describe("abertura", () => {
  it("tolerates 2 and flags from the 3rd in the window", () => {
    const duas = scoreRepeticao({ ...base, baloes: ["opa, subi"], ultimasMinhas: ["opa, vi", "beleza", "vou olhar", "fechou", "amanhã sai"] });
    expect(regras(duas)).not.toContain("abertura");
    const tres = scoreRepeticao({ ...base, baloes: ["opa, subi"], ultimasMinhas: ["opa, vi", "opa, beleza", "vou olhar", "fechou", "amanhã sai"] });
    expect(regras(tres)).toContain("abertura");
    expect(tres.hits.find((h) => h.regra === "abertura")?.peso).toBe(2);
    const quatro = scoreRepeticao({ ...base, baloes: ["opa, subi"], ultimasMinhas: ["opa, vi", "opa, beleza", "opa, olha", "fechou", "amanhã sai"] });
    expect(quatro.hits.find((h) => h.regra === "abertura")?.peso).toBe(3);
  });
});

describe("palavra", () => {
  it("flags my repeated word and exempts the client's vocabulary", () => {
    const r = scoreRepeticao({ ...base, baloes: ["ajustei o filtro"], ultimasMinhas: ["ajustei o painel", "ajustei a conta", "subi", "ok", "vou ver"] });
    expect(regras(r)).toContain("palavra");
    const isento = scoreRepeticao({ ...base, baloes: ["o relatório saiu"], ultimasMinhas: ["o relatório tá quase", "relatório amanhã", "ok", "vou ver", "subi"], ultimasDoCliente: ["e o relatório?"] });
    expect(regras(isento)).not.toContain("palavra");
  });
  it("weight 2 when it appears in 3+ of the last ones (never blocks alone)", () => {
    const r = scoreRepeticao({ ...base, baloes: ["ajustei o filtro"], ultimasMinhas: ["ajustei o painel", "ajustei a conta", "ajustei o total", "ok", "vou ver"] });
    expect(r.hits.find((h) => h.regra === "palavra")?.peso).toBe(2);
  });
});

describe("parafrase", () => {
  it("half of the bigrams already seen in a previous msg", () => {
    const r = scoreRepeticao({ ...base, baloes: ["subi tudo no ar, pode testar de novo quando puder"], ultimasMinhas: ["subi tudo no ar, pode testar de novo quando der", "ok", "boa", "vou ver", "fechou"] });
    expect(regras(r)).toContain("parafrase");
  });
  it("ignores a short draft", () => {
    const r = scoreRepeticao({ ...base, baloes: ["subi tudo"], ultimasMinhas: ["subi tudo", "ok", "boa", "vou ver", "fechou"] });
    expect(regras(r)).not.toContain("parafrase");
  });
});

describe("feature vs baseline", () => {
  it("z-score binomial", () => {
    expect(zBinomial(3, 6, 0.039)).toBeGreaterThan(3);
    expect(zBinomial(0, 6, 0.039)).toBeLessThan(0);
  });
  it("colon in 3 of 6 becomes a hit; 1 of 6 does not", () => {
    const r = scoreRepeticao({ ...base, baloes: ["A segunda: alinhei"], ultimasMinhas: ["A primeira: corrigi", "Assim: fica", "ok", "boa", "vou ver"] });
    expect(regras(r)).toContain("dois_pontos_intro");
    const um = scoreRepeticao({ ...base, baloes: ["A segunda: alinhei"], ultimasMinhas: ["corrigi", "fica", "ok", "boa", "vou ver"] });
    expect(regras(um)).not.toContain("dois_pontos_intro");
  });
  it("a question and emoji never become a hit", () => {
    const r = scoreRepeticao({ ...base, baloes: ["pode ser? 👍"], ultimasMinhas: ["pode? 👍", "vai? 👍", "ok? 👍", "boa? 👍", "sim? 👍"] });
    expect(regras(r)).not.toContain("pergunta");
    expect(regras(r)).not.toContain("emoji");
  });
});

describe("rhythm, skeleton, greeting, round reply", () => {
  it("rhythm: all with the same size", () => {
    const iguais = Array(5).fill("subi o ajuste do painel hoje cedo");
    const r = scoreRepeticao({ ...base, baloes: ["subi o ajuste do filtro hoje cedo"], ultimasMinhas: iguais });
    expect(regras(r)).toContain("ritmo");
  });
  it("skeleton: same signature in 3 in a row", () => {
    expect(assinaturaEsqueleto("Subi o ajuste. Pode testar?")).toBe(assinaturaEsqueleto("Corrigi o total. Consegue olhar?"));
    const r = scoreRepeticao({ ...base, baloes: ["Alinhei a coluna. Dá pra conferir?"], ultimasMinhas: ["ok", "boa", "vou ver", "Subi o ajuste. Pode testar?", "Corrigi o total. Consegue olhar?"] });
    expect(regras(r)).toContain("esqueleto");
  });
  it("greeting less than 1 h after my last", () => {
    const r = scoreRepeticao({ ...base, baloes: ["opa, subi"], ultimasMinhas: ["vou ver"], intervaloDesdeMinhaUltima_s: 600 });
    expect(regras(r)).toContain("saudacao");
    const fria = scoreRepeticao({ ...base, baloes: ["opa, subi"], ultimasMinhas: ["vou ver"], intervaloDesdeMinhaUltima_s: 90_000 });
    expect(regras(fria)).not.toContain("saudacao");
  });
  it("round reply: long, no question, validation in the opening", () => {
    const longo = "Ótimo ponto, fiz a conferência geral e encontrei três itens que já foram corrigidos e conferidos um por um no painel";
    const r = scoreRepeticao({ ...base, baloes: [longo, `${longo} de novo`], ultimasMinhas: [] });
    expect(regras(r)).toContain("resposta_redonda");
  });
  it("empty window and clean draft give score 0", () => {
    expect(scoreRepeticao({ ...base, baloes: ["subi, pode testar?"], ultimasMinhas: [] }).score).toBe(0);
  });
});

describe("calibration on the real corpus (2026-09-14)", () => {
  it("excess exclamation does not become a hit: the operator uses more '!' than the automation", () => {
    const r = scoreRepeticao({ ...base, baloes: ["fechou!"], ultimasMinhas: ["boa!", "show!", "top!", "vai!", "sim!"] });
    expect(regras(r)).not.toContain("exclamacao");
  });
  it("rhythm is informative: appears with weight 0", () => {
    const iguais = Array(5).fill("subi o ajuste do painel hoje cedo");
    const r = scoreRepeticao({ ...base, baloes: ["subi o ajuste do filtro hoje cedo"], ultimasMinhas: iguais });
    expect(r.hits.find((h) => h.regra === "ritmo")?.peso).toBe(0);
  });
  it("a feature in excess only counts with 3+ messages in the window", () => {
    const r = scoreRepeticao({ ...base, baloes: ["Assim: fica"], ultimasMinhas: ["Um: dois", "ok", "boa", "vou", "sim"] });
    expect(regras(r)).not.toContain("dois_pontos_intro");
  });
});

describe("size (balao_longo and janela_longa vs the operator's median)", () => {
  it("flags balao_longo (weight 2) when a bubble passes 180 chars or the total passes 260 chars", () => {
    const longo190 = "fiz a conferência completa do módulo de exportação do relatório mensal e já subi o ajuste na fila de processamento para você testar assim que puder hoje à tarde com calma na sua conta principal";
    expect(longo190.length).toBeGreaterThan(180);
    const r = scoreRepeticao({ ...base, baloes: [longo190], ultimasMinhas: [] });
    expect(regras(r)).toContain("balao_longo");
    expect(r.hits.find((h) => h.regra === "balao_longo")?.peso).toBe(2);
  });

  it("flags a severe balao_longo (weight 3) when a bubble is a wall (> 350 chars, > 240 chars with 3+ sentences, or 2+ bubbles > 300 chars)", () => {
    const paredao =
      "Fiz a conferência completa do módulo de exportação do relatório mensal. Também revisei todas as permissões de acesso do painel administrativo para garantir que nenhum dado ficasse de fora na listagem geral. Já deixei tudo pronto no ambiente de homologação para você validar hoje à tarde";
    expect(paredao.length).toBeGreaterThan(240);
    const r = scoreRepeticao({ ...base, baloes: [paredao], ultimasMinhas: [] });
    expect(regras(r)).toContain("balao_longo");
    expect(r.hits.find((h) => h.regra === "balao_longo")?.peso).toBe(3);
  });

  it("flags janela_longa (weight 2) when 3 messages in a row have ≥ 110 chars", () => {
    const msg120 = "verifiquei o cálculo da listagem de ontem e já deixei separado o lote que precisava ser reprocessado hoje cedo no servidor";
    expect(msg120.length).toBeGreaterThanOrEqual(110);
    const r = scoreRepeticao({
      ...base,
      baloes: ["conferi também a segunda parte do arquivo que faltava validar e deixei pronto para rodarmos na janela da tarde sem impacto"],
      ultimasMinhas: ["ok", msg120, "atualizei a regra de filtragem do relatório para considerar apenas os registros confirmados na semana passada pelo financeiro"],
    });
    expect(regras(r)).toContain("janela_longa");
    expect(r.hits.find((h) => h.regra === "janela_longa")?.peso).toBe(2);
  });
});

