import { describe, expect, it } from "vitest";
import { tratamentoErrado } from "./voz-guard";

describe("tratamentoErrado", () => {
  it("flags the second-person pronoun the operator does not use", () => {
    expect(tratamentoErrado("me passa teu horário")).toEqual(["teu"]);
    expect(tratamentoErrado("tu viu isso?")).toEqual(["tu"]);
    expect(tratamentoErrado("mando pra ti amanhã")).toEqual(["ti"]);
    expect(tratamentoErrado("falo contigo depois")).toEqual(["contigo"]);
  });

  it("collects all the bubble's occurrences, without repeating", () => {
    expect(tratamentoErrado("tu me manda teu email que tu confere")).toEqual(["tu", "teu"]);
  });

  it("does not flag when the form of address is the right one", () => {
    expect(tratamentoErrado("me passa seu horário")).toEqual([]);
    expect(tratamentoErrado("vc viu isso?")).toEqual([]);
    expect(tratamentoErrado("mando pra você amanhã")).toEqual([]);
  });

  it("does not confuse with a word that only CONTAINS the letters", () => {
    // the costly error here is the false positive: blocking a legitimate send.
    for (const frase of [
      "a situação tá controlada",
      "isso atua junto com o resto",
      "o tutorial tá pronto",
      "tudo certo por aqui",
      "estatuto da empresa",
      "o time atual",
      "virtude e cetera",
      "vou intuir pelo padrão",
    ]) {
      expect(tratamentoErrado(frase)).toEqual([]);
    }
  });

  it("catches with punctuation, capital and accent attached", () => {
    expect(tratamentoErrado("Tu!")).toEqual(["tu"]);
    expect(tratamentoErrado("(teu)")).toEqual(["teu"]);
    expect(tratamentoErrado("as tuas ideias")).toEqual(["tuas"]);
  });

  it("empty text or without a pronoun flags nothing", () => {
    expect(tratamentoErrado("")).toEqual([]);
    expect(tratamentoErrado("subi a correção, testa aí")).toEqual([]);
  });
});
