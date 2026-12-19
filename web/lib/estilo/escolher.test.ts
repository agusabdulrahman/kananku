import { describe, expect, it } from "vitest";
import { BASELINE_PADRAO } from "./baseline";
import { escolherCandidato } from "./escolher";

const ctx = { ultimasMinhas: [] as string[], ultimasDoCliente: [] as string[], baseline: BASELINE_PADRAO };

describe("escolherCandidato", () => {
  it("picks the lowest score among those that pass", () => {
    const r = escolherCandidato([["Assim: ficou pronto."], ["ficou pronto, pode testar?"], ["ficou pronto!"]], ctx);
    expect(r.indice).toBe(1);
    expect(r.revisao?.ok).toBe(true);
    expect(r.todas).toHaveLength(3);
  });
  it("a score tie is decided by the fewest hits, then by the first", () => {
    const r = escolherCandidato([["subi tudo"], ["subi tudo hoje"]], ctx);
    expect(r.indice).toBe(0);
  });
  it("none passes → index -1 and all the reviews", () => {
    const r = escolherCandidato([["tu viu?"], ["foi culpa minha"]], ctx);
    expect(r.indice).toBe(-1);
    expect(r.revisao).toBeNull();
    expect(r.todas.every((t) => !t.ok)).toBe(true);
  });
});
