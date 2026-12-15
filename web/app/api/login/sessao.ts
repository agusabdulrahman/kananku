import type { NextResponse } from "next/server";
import { assinarSessao, SESSION_COOKIE, type Sessao, VALIDADE_S } from "@/lib/equipe/sessao";

/** Writes the session cookie with the same options in every way of signing in (password, Google, code). */
export function comCookieDeSessao<T extends NextResponse>(res: T, sessao: Sessao, chave: string): T {
  res.cookies.set(SESSION_COOKIE, assinarSessao(sessao, chave), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: VALIDADE_S[sessao.p],
  });
  return res;
}

/** Pause on failure: discourages brute force and equalizes the time of those who have access and those who do not. */
export function pausa(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
