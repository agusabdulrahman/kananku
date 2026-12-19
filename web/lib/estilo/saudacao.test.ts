import { describe, expect, it } from "vitest";
import {
  horaBrt,
  instrucaoDeSaudacao,
  saudacaoDoHorario,
  saudacaoDoTexto,
  saudacaoForaDoHorario,
  saudacaoNaEntrega,
  saudacoesAceitas,
} from "./saudacao";

// Brasília is UTC-3 all year: 15h in Brasília = 18h UTC.
const brt = (hhmm: string) => new Date(`2026-10-13T${hhmm}:00-03:00`);

describe("Brasília time-of-day greeting", () => {
  it("day until noon, afternoon until 18h, night until 5h", () => {
    expect(saudacaoDoHorario(brt("09:00"))).toBe("bom dia");
    expect(saudacaoDoHorario(brt("14:00"))).toBe("boa tarde");
    expect(saudacaoDoHorario(brt("20:00"))).toBe("boa noite");
    expect(saudacaoDoHorario(brt("02:00"))).toBe("boa noite");
  });

  it("near the turnover accepts both", () => {
    expect(saudacoesAceitas(brt("12:10")).sort()).toEqual(["boa tarde", "bom dia"]);
    expect(saudacoesAceitas(brt("18:20")).sort()).toEqual(["boa noite", "boa tarde"]);
    expect(saudacoesAceitas(brt("04:45")).sort()).toEqual(["boa noite", "bom dia"]);
    expect(saudacoesAceitas(brt("15:00"))).toEqual(["boa tarde"]);
  });

  it("formats the Brasília time", () => {
    expect(horaBrt(brt("14:32"))).toBe("14:32");
    expect(horaBrt(new Date("2026-10-13T02:05:00Z"))).toBe("23:05");
  });
});

describe("instrucaoDeSaudacao", () => {
  it("says the time-of-day greeting and the Brasília time", () => {
    expect(instrucaoDeSaudacao(brt("14:32"))).toBe("saudação do horário: 'boa tarde' (são 14:32 em Brasília)");
  });
});

describe("saudacaoDoTexto", () => {
  it("finds the period greeting in any bubble and spelling", () => {
    expect(saudacaoDoTexto("Opa, bom dia!")).toBe("bom dia");
    expect(saudacaoDoTexto("Boa tardee")).toBe("boa tarde");
    expect(saudacaoDoTexto("bom diaaa")).toBe("bom dia");
    expect(saudacaoDoTexto("subiu\n\nboa noitinha pra vc")).toBe("boa noite");
  });

  it("ignores text without a period greeting", () => {
    for (const t of ["Opa, subiu", "o bom é que deu certo", "noite boa de deploy", "fala, tudo certo?", "fiz um bom diagnóstico"]) {
      expect(saudacaoDoTexto(t), t).toBeNull();
    }
  });
});

describe("saudacaoForaDoHorario", () => {
  it("says which was used and which fits now", () => {
    expect(saudacaoForaDoHorario("Bom dia! subiu", brt("15:00"))).toEqual({ usada: "bom dia", cabe: "boa tarde" });
    expect(saudacaoForaDoHorario("boa noite, tudo certo?", brt("16:00"))).toEqual({ usada: "boa noite", cabe: "boa tarde" });
    expect(saudacaoForaDoHorario("bom dia", brt("03:00"))).toEqual({ usada: "bom dia", cabe: "boa noite" });
  });

  it("passes the right greeting, the turnover one and text with no greeting", () => {
    expect(saudacaoForaDoHorario("Bom dia! subiu", brt("09:00"))).toBeNull();
    expect(saudacaoForaDoHorario("Bom dia! subiu", brt("12:10"))).toBeNull();
    expect(saudacaoForaDoHorario("boa tarde", brt("18:20"))).toBeNull();
    expect(saudacaoForaDoHorario("Opa, subiu", brt("15:00"))).toBeNull();
  });
});

describe("saudacaoNaEntrega", () => {
  it("warns when the delivery falls in another period, with the time it would go out", () => {
    const aviso = saudacaoNaEntrega("Bom dia! subiu", brt("12:40").toISOString());
    expect(aviso).toMatch(/12:40/);
    expect(aviso).toMatch(/bom dia/);
    expect(aviso).toMatch(/boa tarde/);
  });

  it("does not warn when the delivery stays in the same period or there is no greeting", () => {
    expect(saudacaoNaEntrega("Bom dia! subiu", brt("11:10").toISOString())).toBeNull();
    expect(saudacaoNaEntrega("Opa, subiu", brt("20:00").toISOString())).toBeNull();
    expect(saudacaoNaEntrega("Bom dia! subiu", undefined)).toBeNull();
  });
});
