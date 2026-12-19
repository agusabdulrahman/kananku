import { describe, expect, it } from "vitest";
import { skillDeVoz } from "./skill-voz";

describe("skillDeVoz", () => {
  it("without WAC_SKILL_VOZ points to the project's template", () => {
    expect(skillDeVoz({})).toEqual({ nome: "voz-do-operador", preenchida: false });
  });

  it("with WAC_SKILL_VOZ points to the filled-in skill by name", () => {
    expect(skillDeVoz({ WAC_SKILL_VOZ: "voz-do-dono" })).toEqual({ nome: "voz-do-dono", preenchida: true });
  });

  it("a value of only spaces counts as empty", () => {
    expect(skillDeVoz({ WAC_SKILL_VOZ: "   " })).toEqual({ nome: "voz-do-operador", preenchida: false });
  });

  it("trims spaces around the name", () => {
    expect(skillDeVoz({ WAC_SKILL_VOZ: " voz-do-dono \n" }).nome).toBe("voz-do-dono");
  });
});
