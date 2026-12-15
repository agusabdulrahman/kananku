/**
 * Which voice skill the MCP tells the agent to load before writing on WhatsApp.
 *
 * Without `WAC_SKILL_VOZ`, it is the project template (`voz-do-operador`), which warns when
 * it still has placeholders. With it, it is the filled-in version of this machine, by
 * name: the MCP is global, and an agent opened in another repository does not see this
 * project skills, so "look for the filled-in version" is not enough.
 */
export function skillDeVoz(env: Record<string, string | undefined> = process.env): {
  nome: string;
  preenchida: boolean;
} {
  const nome = env.WAC_SKILL_VOZ?.trim();
  return nome ? { nome, preenchida: true } : { nome: "voz-do-operador", preenchida: false };
}
