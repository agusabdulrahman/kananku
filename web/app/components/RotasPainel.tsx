"use client";

import { createContext, type ReactNode, useContext } from "react";
import { destinoSemSessao, type ModoPainel, type RotasPainel, rotasPainel } from "@/lib/rotas-painel";

const Ctx = createContext<RotasPainel>(rotasPainel("dono"));

/** Without a provider, the components use the owner panel routes (the usual behavior). */
export function RotasPainelProvider({ modo, children }: { modo: ModoPainel; children: ReactNode }) {
  return <Ctx.Provider value={rotasPainel(modo)}>{children}</Ctx.Provider>;
}

export function useRotas(): RotasPainel {
  return useContext(Ctx);
}

let saindo = false;

/**
 * Passes every conversation route response through here: in the support area,
 * a 401 (expired session, deactivated account or changed password) leads to login. In the
 * owner panel nothing changes. Returns the response itself so it can be chained.
 */
export function checarSessao(res: Response, rotas: RotasPainel): Response {
  if (saindo || typeof window === "undefined") return res;
  const destino = destinoSemSessao(rotas, res.status, window.location.pathname + window.location.search);
  if (destino) {
    saindo = true;
    window.location.assign(destino);
  }
  return res;
}
