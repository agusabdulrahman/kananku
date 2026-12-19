import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { comportamentoDeRolagem, reduzirMovimento } from "./movimento";

function comMatchMedia(matches: boolean) {
  vi.stubGlobal("window", { matchMedia: () => ({ matches }) });
}

describe("movimento reduzido", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("scrolling is smooth with no reduced-motion preference", () => {
    comMatchMedia(false);
    expect(comportamentoDeRolagem()).toBe("smooth");
    expect(reduzirMovimento()).toBe(false);
  });

  it("scrolling is instant with reduced motion", () => {
    comMatchMedia(true);
    expect(comportamentoDeRolagem()).toBe("instant");
    expect(reduzirMovimento()).toBe(true);
  });

  it("outside the browser, smooth scrolling applies", () => {
    expect(comportamentoDeRolagem()).toBe("smooth");
  });
});

// The components are checked in the source code (this repo's vitest runs in node, with no DOM):
// a test of just the helper would pass even with all the call sites reverted.
const lerFonte = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

describe("reduced motion in the components", () => {
  const rolagens = [
    "../app/(painel)/equipe/EquipeView.tsx",
    "../app/(painel)/links/LinksView.tsx",
    "../app/(painel)/novo/NovaConversa.tsx",
    "../app/components/CopilotPanel.tsx",
    "../app/components/Timeline.tsx",
    "../app/components/caixa/PainelCliente.tsx",
  ];

  for (const rel of rolagens) {
    it(`${rel} scrolls through the helper and has no fixed "smooth"`, () => {
      const src = lerFonte(rel);
      expect(src).toContain("comportamentoDeRolagem()");
      expect(src).not.toContain('behavior: "smooth"');
    });
  }

  it("GifVideo starts without autoplay/loop and shows controls until it reads the preference", () => {
    const src = lerFonte("../app/components/chat/Bubble.tsx");
    const gif = src.slice(src.indexOf("function GifVideo"), src.indexOf("function Media"));
    expect(gif).toContain("useState(true)");
    expect(gif).toContain("controls={reduzir}");
    expect(gif).toContain("autoPlay={!reduzir}");
    expect(gif).toContain("loop={!reduzir}");
  });
});
