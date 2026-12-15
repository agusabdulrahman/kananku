"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { horaCurta } from "@/lib/caixa";

type SaveStatus = "idle" | "saving" | "saved" | "error";

export interface Notas {
  valor: string;
  mudar: (texto: string) => void;
  status: SaveStatus;
  /** ISO of the last save in this session. */
  salvoEm: string | null;
}

/** Free client notes (mini-CRM): loads from /api/triage and saves itself ~600 ms after typing stops. */
export function useNotas(slug: string, ativo = true): Notas {
  const [valor, setValor] = useState("");
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [salvoEm, setSalvoEm] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!ativo) return;
    let alive = true;
    fetch("/api/triage", { cache: "no-store" })
      .then((r) => r.json())
      .then((t: { notes?: Record<string, string> }) => {
        if (alive) setValor(t.notes?.[slug] ?? "");
      })
      .catch(() => {
        /* painel reiniciando: o campo fica vazio */
      });
    return () => {
      alive = false;
    };
  }, [slug, ativo]);

  const salvar = useCallback(
    async (nota: string) => {
      setStatus("saving");
      try {
        const res = await fetch("/api/triage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "note", slug, value: nota }),
        });
        const data = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) throw new Error(data.error ?? "falha ao salvar");
        setStatus("saved");
        setSalvoEm(new Date().toISOString());
      } catch {
        setStatus("error");
      }
    },
    [slug],
  );

  const mudar = useCallback(
    (texto: string) => {
      setValor(texto);
      setStatus("saving");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => salvar(texto), 600);
    },
    [salvar],
  );

  // A timer pending on unmount does not save off screen.
  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return { valor, mudar, status, salvoEm };
}

/** Save state, for the section header ("salvo 14:02"). */
export function EstadoNotas({ notas }: { notas: Notas }) {
  if (notas.status === "idle") return null;
  if (notas.status === "error") return <span className="text-danger">erro ao salvar</span>;
  if (notas.status === "saving") return <span>salvando…</span>;
  return (
    <span>
      salvo <span className="font-mono tabular-nums">{horaCurta(notas.salvoEm)}</span>
    </span>
  );
}

export function NotesPanel({ notas, nome }: { notas: Notas; nome: string }) {
  return (
    <textarea
      value={notas.valor}
      onChange={(e) => notas.mudar(e.target.value)}
      rows={4}
      placeholder="Stack, contato, prazos, o que pesa para este cliente…"
      aria-label={`Notas sobre ${nome}`}
      className="focus-ring block min-h-[84px] w-full resize-y rounded-control border border-line bg-surface px-3 py-2.5 text-[13px] leading-normal text-fg placeholder:text-fg-mute"
    />
  );
}
