/**
 * Among two or three candidates, picks the one that deviates least. Selecting in
 * code works better than forbidding in the prompt: naming the forbidden form
 * to the model increases the chance of it coming out.
 */
import type { EntradaRevisao, Revisao } from "./revisar";
import { revisar } from "./revisar";

export function escolherCandidato(candidatos: string[][], e: Omit<EntradaRevisao, "baloes">): { indice: number; revisao: Revisao | null; todas: Revisao[] } {
  const todas = candidatos.map((baloes) => revisar({ ...e, baloes }));
  let indice = -1;
  for (let i = 0; i < todas.length; i++) {
    const r = todas[i];
    if (!r?.ok) continue;
    const atual = indice >= 0 ? todas[indice] : undefined;
    if (!atual || r.score < atual.score || (r.score === atual.score && r.hits.length < atual.hits.length)) indice = i;
  }
  return { indice, revisao: indice >= 0 ? (todas[indice] ?? null) : null, todas };
}
