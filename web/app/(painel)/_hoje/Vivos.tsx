"use client";

import { useStatusColetor } from "@/app/components/ConnectionDot";
import { type EstadoColetor, compromissosRestantes, fraseDoDia, resumoDaFila, textoDaFila } from "@/lib/hoje";
import { useHoje } from "./ProvedorHoje";

/** The header sentence: what comes from the cloud enters when it arrives (and stays out if it does not). */
export function FraseDoDia({ esperando }: { esperando: number }) {
  const { agoraMs, fila, agenda } = useHoje();
  return (
    <>
      {fraseDoDia({
        esperando,
        comIa: fila.tipo === "ok" ? resumoDaFila(fila.tickets).total : null,
        compromissos: agenda.tipo === "ok" ? compromissosRestantes(agenda.eventos, agoraMs) : null,
      })}
    </>
  );
}

const ROTULO_COLETOR: Record<EstadoColetor, string> = { conectado: "connected", pareando: "pairing", desconectado: "disconnected" };

const COR_COLETOR: Record<EstadoColetor, string> = {
  conectado: "var(--color-ok)",
  pareando: "var(--color-accent)",
  desconectado: "var(--color-danger)",
};

/**
 * Collector state: starts with the server read and then follows the same
 * 5 s query as the rail connection dot.
 */
export function ValorColetor({ inicial, grupos }: { inicial: EstadoColetor; grupos: number }) {
  const vivo = useStatusColetor();
  const estado: EstadoColetor = !vivo.carregado ? inicial : vivo.open ? "conectado" : vivo.pairing ? "pareando" : "desconectado";
  const cor = COR_COLETOR[estado];
  return (
    <>
      <span
        aria-hidden
        className="h-2 w-2 shrink-0 self-center rounded-full"
        style={{ background: cor, boxShadow: `0 0 0 3px color-mix(in srgb, ${cor} 22%, transparent)` }}
      />
      <span className="font-sans text-[17px] font-semibold leading-[26px] tracking-[-0.01em]">{ROTULO_COLETOR[estado]}</span>
      <small className="truncate font-sans text-[12.5px] font-normal tracking-normal text-fg-faint">
        {grupos} {grupos === 1 ? "group" : "groups"}
      </small>
    </>
  );
}

/** How many conversations the AI has in the queue now and what comes next. */
export function ValorComIa() {
  const { fila } = useHoje();
  if (fila.tipo === "carregando") {
    return <small className="font-sans text-[12.5px] font-normal tracking-normal text-fg-faint">loading queue…</small>;
  }
  const resumo = fila.tipo === "ok" ? resumoDaFila(fila.tickets) : null;
  return (
    <>
      {resumo ? resumo.total : "—"}
      <small className="truncate font-sans text-[12.5px] font-normal tracking-normal text-fg-faint">{textoDaFila(resumo)}</small>
    </>
  );
}
