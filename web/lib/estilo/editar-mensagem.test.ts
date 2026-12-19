import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BASELINE_PADRAO } from "./baseline";
import { revisar } from "./revisar";

// O handler de `editar_mensagem` vive dentro de web/mcp/server.ts (um servidor
// MCP that starts on import, so it cannot be called directly). Therefore:
// 1) we confirm that the review, with `agora`, refuses "bom dia" in the afternoon (what the
//    edit needs to block); 2) we confirm that the real registration of
//    `editar_mensagem` calls revisar() with `agora: new Date()`.
const ctx = { ultimasMinhas: [] as string[], ultimasDoCliente: [] as string[], baseline: BASELINE_PADRAO };

/** Excerpt of the real registerTool("editar_mensagem", ...), up to the next registerTool. */
function blocoDoRegistroEditar(src: string): string {
  const m = /server\.registerTool\(\s*"editar_mensagem",/.exec(src);
  if (!m) return "";
  const inicio = m.index + m[0].length - '"editar_mensagem",'.length;
  const fim = src.indexOf("server.registerTool(", inicio);
  return src.slice(inicio, fim === -1 ? src.length : fim);
}

describe("editar_mensagem — review with time of day", () => {
  it("revisar with agora refuses a wrong period greeting (bom dia at 15h BRT)", () => {
    const tarde = new Date("2026-10-13T15:00:00-03:00");
    const r = revisar({ ...ctx, agora: tarde, baloes: ["Bom dia! subiu a correção"] });
    expect(r.ok).toBe(false);
    expect(r.hits.map((h) => h.regra)).toContain("saudacao_horario");
  });

  it("the editar_mensagem handler passes agora: new Date() to revisar()", () => {
    const src = readFileSync(join(__dirname, "../../mcp/server.ts"), "utf8");
    const bloco = blocoDoRegistroEditar(src);
    expect(bloco).not.toBe("");
    expect(bloco).toMatch(/revisar\(\s*\{[^}]*agora:\s*new Date\(\)/);
  });
});
