import { describe, expect, it } from "vitest";
import { contarDesculpas, detectarCulpa } from "./culpa";

const grupos = (t: string) => detectarCulpa(t).map((c) => c.grupo);

describe("group A — confession of guilt (block)", () => {
  it("matches the confession forms", () => {
    for (const t of ["foi culpa minha", "erro meu, já vi", "vacilei nessa", "foi mal, subo agora", "me perdoa pelo atraso"]) {
      expect(grupos(t)).toContain("A");
    }
  });
  it("A has weight 0 and a positive suggestion", () => {
    const c = detectarCulpa("culpa minha")[0];
    expect(c?.peso).toBe(0);
    expect(c?.sugestao).toMatch(/estado|correção/i);
  });
});

describe("group B — accident/intent", () => {
  it("matches 'acabei + gerund' and variants", () => {
    expect(grupos("acabei derrubando a despesa")).toContain("B");
    expect(grupos("sem querer apaguei o filtro")).toContain("B");
    expect(grupos("esqueci de subir")).toContain("B");
    expect(detectarCulpa("acabei derrubando")[0]?.peso).toBe(2);
  });
  it("'acabei' without a gerund does not match", () => {
    expect(grupos("acabei o ajuste agora")).not.toContain("B");
  });
});

describe("group C — drama", () => {
  it("matches dramatization", () => {
    expect(grupos("a mais séria é o total")).toContain("C");
    expect(grupos("isso ia te pegar lá na frente")).toContain("C");
    expect(grupos("por sorte vi antes")).toContain("C");
  });
});

describe("group D — minimizers", () => {
  it("matches hedges and the diminutive of work", () => {
    expect(grupos("acho que agora vai")).toContain("D");
    expect(grupos("um probleminha no filtro")).toContain("D");
    expect(grupos("só uma coisinha")).toContain("D");
    expect(grupos("vou tentar subir hoje")).toContain("D");
  });
  it("'só' outside a request and an affectionate diminutive do not match", () => {
    expect(grupos("só isso, subi tudo")).not.toContain("D");
    expect(grupos("mandei um carinho pro time")).not.toContain("D");
  });
});

describe("group E — apologies", () => {
  it("counts occurrences", () => {
    expect(contarDesculpas("desculpa, sinto muito")).toBe(2);
    expect(contarDesculpas("subi tudo")).toBe(0);
  });
  it("each occurrence becomes an E item with weight 0", () => {
    const es = detectarCulpa("desculpa pelo atraso, lamento").filter((c) => c.grupo === "E");
    expect(es).toHaveLength(2);
    expect(es[0]?.peso).toBe(0);
  });
});

describe("group F — 'não dá' without an alternative", () => {
  it("matches when there is no alternative in the same message", () => {
    expect(grupos("não dá pra fazer hoje")).toContain("F");
  });
  it("does not match when it says what is possible", () => {
    expect(grupos("não dá hoje, mas amanhã cedo sai")).not.toContain("F");
    expect(grupos("não consigo hoje, o que dá é amanhã")).not.toContain("F");
  });
  it("regression: 'mas' as a substring causes no false positive", () => {
    expect(grupos("não dá pra mastigar isso hoje")).toContain("F");
    expect(grupos("não dá pra fazer o mascaramento")).toContain("F");
    expect(grupos("não consigo, isso é uma tremenda amassada")).toContain("F");
  });
});
