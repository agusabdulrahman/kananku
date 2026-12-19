import { describe, expect, it } from "vitest";
import { ehPergunta, frases, palavrasDeConteudo, primeiraPalavra, radical, tokenizar } from "./texto";

describe("tokenizar", () => {
  it("lowercase and accent preserved", () => {
    expect(tokenizar("Opa, já Ajustei o Módulo!")).toEqual(["opa", "já", "ajustei", "o", "módulo"]);
  });
  it("empty gives an empty list", () => {
    expect(tokenizar("   ")).toEqual([]);
  });
});

describe("radical", () => {
  it("merges forms of the same verb", () => {
    expect(radical("ajustei")).toBe(radical("ajustar"));
    expect(radical("ajustado")).toBe(radical("ajustando"));
  });
  it("does not shrink a short word below 3 letters", () => {
    expect(radical("dás")).toBe("dás");
    expect(radical("sim")).toBe("sim");
  });
});

describe("primeiraPalavra", () => {
  it("ignores punctuation and emoji at the start", () => {
    expect(primeiraPalavra("👍 Opa, tudo bem")).toBe("opa");
    expect(primeiraPalavra("")).toBe("");
  });
});

describe("frases", () => {
  it("cuts at a period/question mark/exclamation followed by a space", () => {
    expect(frases("Subi tudo. Pode testar? Beleza!")).toEqual(["Subi tudo.", "Pode testar?", "Beleza!"]);
  });
  it("does not cut a version or a decimal", () => {
    expect(frases("Versão 2.1.0 saiu com 3.75 de nota")).toEqual(["Versão 2.1.0 saiu com 3.75 de nota"]);
  });
});

describe("ehPergunta", () => {
  it("ends in ? or starts with an interrogative", () => {
    expect(ehPergunta("pode ser hoje?")).toBe(true);
    expect(ehPergunta("Quando vc consegue olhar")).toBe(true);
    expect(ehPergunta("dá pra subir amanhã")).toBe(true);
    expect(ehPergunta("subi tudo")).toBe(false);
  });
});

describe("palavrasDeConteudo", () => {
  it("removes stopwords and short ones, stems and deduplicates", () => {
    expect(palavrasDeConteudo("Eu ajustei o painel e ajustei a conta")).toEqual([radical("ajustei"), radical("painel"), radical("conta")]);
  });
});
