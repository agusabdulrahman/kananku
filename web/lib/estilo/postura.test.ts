import { describe, expect, it } from "vitest";
import { avaliarPostura, type LinhaHistorico, lerVeredito, precisaAvaliar } from "./postura";

const l = (quem: LinhaHistorico["quem"], texto: string): LinhaHistorico => ({ quem, nome: quem === "cliente" ? "Fulano" : quem, hora: "15/10 15:00", texto });

const respostaOpenRouter = (conteudo: unknown) =>
  (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(conteudo) } }] }), { status: 200 })) as unknown as typeof fetch;

describe("precisaAvaliar", () => {
  it("evaluates when the client spoke after my last", () => {
    expect(precisaAvaliar([l("eu", "subiu"), l("cliente", "ENTENDEU sobre os planos ?")])).toBe(true);
  });
  it("skips a follow-up of mine with no concession or fix", () => {
    expect(precisaAvaliar([l("cliente", "ok"), l("eu", "fechado")], ["te mando a prévia amanhã cedo"])).toBe(false);
  });
  it("evaluates a draft that concedes or apologizes even without a new client message", () => {
    expect(precisaAvaliar([l("cliente", "nada funciona"), l("eu", "vi aqui")], ["verdade, desculpa"])).toBe(true);
    expect(precisaAvaliar([l("cliente", "te passei ontem"), l("eu", "vi aqui")], ["passou sim, já faço"])).toBe(true);
  });
  it("evaluates a draft that announces a fix even without a new client message", () => {
    expect(precisaAvaliar([l("cliente", "erro no relatório"), l("eu", "vi aqui")], ["relatório arrumado, já tá no ar"])).toBe(true);
  });
});

describe("lerVeredito", () => {
  it("with a draft, failure becomes a severe hit with the model's suggestion", () => {
    const r = lerVeredito(
      { entendimento: { falhou: true, trecho: "Esses são os NOSSOS planos", sugestao: "planos só da sua equipe, certo?" }, concordancia: { falhou: false }, conserto: { falhou: false } },
      true,
    );
    expect(r.hits).toHaveLength(1);
    expect(r.hits[0]).toMatchObject({ regra: "entendimento", peso: 4, sugestao: "planos só da sua equipe, certo?" });
    expect(r.alertas).toEqual([]);
  });
  it("without a draft, risk becomes an alert and never a hit", () => {
    const r = lerVeredito({ conserto: { risco: true, trecho: "relatório, 4ª vez", sugestao: "mostra o relatório refeito" } }, false);
    expect(r.hits).toEqual([]);
    expect(r.alertas[0]).toContain("conserto: mostra o relatório refeito");
  });
  it("a charge becomes a hit with the position sentence", () => {
    const r = lerVeredito({ cobranca: { falhou: true, trecho: "te passei o arquivo ontem", sugestao: "o arquivo não chegou não" } }, true);
    expect(r.hits[0]).toMatchObject({ regra: "cobranca", peso: 4, sugestao: "o arquivo não chegou não" });
  });
  it("an empty suggestion falls back to the default text and garbage does not break", () => {
    expect(lerVeredito({ concordancia: { falhou: true, sugestao: "" } }, true).hits[0]?.sugestao).toMatch(/custo ou o impacto/);
    expect(lerVeredito("lixo", true)).toEqual({ hits: [], alertas: [] });
  });
});

describe("avaliarPostura", () => {
  const historico = [l("eu", "subi os 3 no painel"), l("cliente", "ENTENDEU sobre os planos ?")];

  it("returns the model's hits", async () => {
    const r = await avaliarPostura({
      historico,
      baloes: ["entendi sim, já tirei"],
      chave: "x",
      fetchFn: respostaOpenRouter({ entendimento: { falhou: true, trecho: "ENTENDEU", sugestao: "diz o que entendeu" } }),
    });
    expect(r.avaliado).toBe(true);
    expect(r.hits.map((h) => h.regra)).toEqual(["entendimento"]);
  });
  it("an OpenRouter failure does not hold the send", async () => {
    const r = await avaliarPostura({ historico, baloes: ["entendi sim"], chave: "x", fetchFn: (async () => new Response("sem saldo", { status: 402 })) as unknown as typeof fetch });
    expect(r).toMatchObject({ hits: [], avaliado: false });
    expect(r.erro).toContain("402");
  });
  it("without a key calls nothing", async () => {
    const antes = process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    const r = await avaliarPostura({ historico, baloes: ["entendi sim"], chave: "" });
    if (antes !== undefined) process.env.OPENROUTER_API_KEY = antes;
    expect(r.avaliado).toBe(false);
  });
});
