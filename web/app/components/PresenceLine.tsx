"use client";

import { type ReactNode, useEffect, useState } from "react";
import { checarSessao, useRotas } from "./RotasPainel";

type Status = "typing" | "recording" | "online" | "offline";
interface Presence {
  status: Status;
  lastSeen: number | null;
  /** Number of whoever is typing (in a group, the participant). */
  participante?: string | null;
}

/** "last seen X ago": human, short granularity. */
function lastSeenLabel(ms: number): string {
  const diff = Date.now() - ms;
  if (diff < 60_000) return "last seen just now";
  const min = Math.floor(diff / 60_000);
  if (min < 60) return `last seen ${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `last seen ${h} h ago`;
  return `last seen ${Math.floor(h / 24)} d ago`;
}

/**
 * Presence in the conversation header ("Dr. Paulo digitando…", "online", "visto
 * há 3 min"). Light query every 5 s, independent of the messages. With no useful
 * signal, it shows the `fallback`. `nomeDe` translates the participant number.
 */
export function PresenceLine({
  slug,
  fallback = null,
  nomeDe,
}: {
  slug: string;
  fallback?: ReactNode;
  nomeDe?: (numero: string) => string | null;
}) {
  const [presence, setPresence] = useState<Presence | null>(null);
  const rotas = useRotas();

  useEffect(() => {
    let alive = true;
    setPresence(null); // clears when switching conversation
    async function poll() {
      try {
        const res = checarSessao(await fetch(rotas.presenca(slug), { cache: "no-store" }), rotas);
        if (!res.ok) return;
        const data = (await res.json()) as { presence: Presence | null };
        if (alive) setPresence(data.presence);
      } catch {
        /* collector or panel restarting: keeps the last state */
      }
    }
    void poll();
    const id = setInterval(poll, 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [slug, rotas]);

  if (!presence) return <>{fallback}</>;

  if (presence.status === "typing" || presence.status === "recording") {
    const quem = presence.participante ? nomeDe?.(presence.participante) : null;
    const acao = presence.status === "recording" ? "recording audio" : "typing";
    return (
      <span className="text-id-ia" aria-live="polite">
        {quem ? `${quem} ${acao}…` : `${acao.charAt(0).toUpperCase()}${acao.slice(1)}…`}
      </span>
    );
  }

  if (presence.status === "online") return <span>online now</span>;
  if (presence.lastSeen) return <span>{lastSeenLabel(presence.lastSeen)}</span>;
  return <>{fallback}</>;
}
