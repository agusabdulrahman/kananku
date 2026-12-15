"use client";

import { useEffect, useState } from "react";
import { checarSessao, useRotas } from "./RotasPainel";

type Status = { connection?: string; qr?: string | null };

export interface EstadoColetor {
  /** The first response (or failure) has arrived — before that nothing is asserted. */
  carregado: boolean;
  open: boolean;
  pairing: boolean;
}

/** Light polling (5 s) of the collector status through the current area route. */
export function useStatusColetor(): EstadoColetor {
  const rotas = useRotas();
  const [status, setStatus] = useState<Status | null>(null);
  const [reachable, setReachable] = useState(true);
  const [carregado, setCarregado] = useState(false);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const res = checarSessao(await fetch(rotas.status, { cache: "no-store" }), rotas);
        const data = (await res.json()) as Status;
        if (alive) {
          setStatus(data);
          setReachable(true);
        }
      } catch {
        if (alive) setReachable(false);
      } finally {
        if (alive) setCarregado(true);
      }
    };
    tick();
    const id = setInterval(tick, 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [rotas]);

  const open = reachable && status?.connection === "open";
  const pairing = Boolean(reachable && (status?.qr || status?.connection === "connecting"));
  return { carregado, open, pairing };
}

/** Dot from an already-read state (whoever shows more reuses the same polling). */
export function PontoDeConexao({ open, pairing }: Pick<EstadoColetor, "open" | "pairing">) {
  const color = open ? "bg-ok" : pairing ? "bg-accent" : "bg-danger";
  const label = open ? "connected" : pairing ? "pairing" : "offline";

  return (
    <span className="relative inline-flex h-2 w-2" title={`Collector: ${label}`}>
      {(open || pairing) && (
        <span
          className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${color}`}
        />
      )}
      <span className={`relative inline-flex h-2 w-2 rounded-full ${color}`} />
    </span>
  );
}

/** Collector connection status dot (green = open, amber = pairing, red = offline). */
export function ConnectionDot() {
  const { open, pairing } = useStatusColetor();
  return <PontoDeConexao open={open} pairing={pairing} />;
}
