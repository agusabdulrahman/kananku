import { describe, expect, it } from "vitest";
import { copiarTexto, duracaoAvisoMs, textoCopia } from "./copiar-texto";

describe("copiarTexto", () => {
  it("reports copiado when the Clipboard API writes the text", async () => {
    let gravado = "";
    const clipboard = {
      writeText: async (t: string) => {
        gravado = t;
      },
    };
    expect(await copiarTexto("oi", clipboard)).toBe("copiado");
    expect(gravado).toBe("oi");
  });

  it("reports sem-clipboard on an insecure origin (clipboard undefined)", async () => {
    expect(await copiarTexto("oi", undefined)).toBe("sem-clipboard");
  });

  it("reports recusado when the write is rejected", async () => {
    const clipboard = {
      writeText: async () => {
        throw new Error("negado");
      },
    };
    expect(await copiarTexto("oi", clipboard)).toBe("recusado");
  });

  it("keeps the confirmation 2 s and the failure notice 5 s, to give time to read", () => {
    expect(duracaoAvisoMs("copiado")).toBe(2000);
    expect(duracaoAvisoMs("sem-clipboard")).toBe(5000);
    expect(duracaoAvisoMs("recusado")).toBe(5000);
  });

  it("tells the user why it did not copy (http without TLS) and confirms success", () => {
    expect(textoCopia("copiado")).toBe("Copiado");
    expect(textoCopia("sem-clipboard")).toMatch(/sem https/);
    expect(textoCopia("recusado")).toMatch(/recusou/);
  });
});
