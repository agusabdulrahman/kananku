"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * fetch + JSON of the panel screens. A network failure and a non-2xx response become an Error with the
 * server message (`{ error }`), so the screen says what happened instead of swallowing the failure.
 */
export async function pedirJson<T>(url: string, opcoes: { metodo?: "GET" | "POST" | "DELETE"; corpo?: unknown } = {}): Promise<T> {
  const temCorpo = opcoes.corpo !== undefined;
  let res: Response;
  try {
    res = await fetch(url, {
      method: opcoes.metodo ?? (temCorpo ? "POST" : "GET"),
      cache: "no-store",
      headers: temCorpo ? { "Content-Type": "application/json" } : undefined,
      body: temCorpo ? JSON.stringify(opcoes.corpo) : undefined,
    });
  } catch {
    throw new Error("No connection to the panel. Try again.");
  }
  const corpo = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const msg =
      corpo && typeof corpo === "object" && "error" in corpo && typeof corpo.error === "string" ? corpo.error : null;
    throw new Error(msg ?? `O painel respondeu ${res.status}.`);
  }
  return corpo as T;
}

export function mensagemDe(e: unknown): string {
  return e instanceof Error ? e.message : "Something went wrong.";
}

/**
 * Loads on mount, with error and reload; `definir` swaps the data after an action. The source is
 * a JSON URL or a stable function (defined outside the component) that joins more than one route.
 */
export function useCarregar<T>(fonte: string | (() => Promise<T>)) {
  const [dados, setDados] = useState<T | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const recarregar = useCallback(async () => {
    setErro(null);
    try {
      setDados(await (typeof fonte === "string" ? pedirJson<T>(fonte) : fonte()));
    } catch (e) {
      setErro(mensagemDe(e));
    }
  }, [fonte]);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  return { dados, erro, recarregar, definir: setDados };
}
