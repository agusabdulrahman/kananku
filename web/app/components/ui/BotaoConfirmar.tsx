"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "./Button";
import { cn } from "./cn";

/**
 * An action that asks for confirmation in place ("Apagar…" becomes "Apagar a conta de Ana?
 * [Apagar conta] [Cancelar]"), without a browser dialog. Focus goes to the
 * confirming button; Esc or Cancelar give up.
 */
export function BotaoConfirmar({
  children,
  pergunta,
  confirmar,
  aoConfirmar,
  variante = "ghost",
  perigo = true,
  size = "sm",
  disabled,
  className,
}: {
  /** Button label before confirming ("Apagar…"). */
  children: ReactNode;
  /** Short question shown in the confirmation. */
  pergunta: ReactNode;
  /** Label of the confirming button ("Apagar conta"). */
  confirmar: string;
  aoConfirmar: () => void | Promise<void>;
  variante?: "subtle" | "ghost" | "danger";
  /** The confirming button is red (destructive action). */
  perigo?: boolean;
  size?: "sm" | "md";
  disabled?: boolean;
  className?: string;
}) {
  const [pedindo, setPedindo] = useState(false);
  const [rodando, setRodando] = useState(false);
  const confirmarRef = useRef<HTMLButtonElement>(null);
  const abrirRef = useRef<HTMLButtonElement>(null);
  const voltarFoco = useRef(false);

  useEffect(() => {
    if (pedindo) confirmarRef.current?.focus();
    else if (voltarFoco.current) {
      voltarFoco.current = false;
      abrirRef.current?.focus();
    }
  }, [pedindo]);

  function desistir() {
    voltarFoco.current = true;
    setPedindo(false);
  }

  async function confirmarAgora() {
    setRodando(true);
    try {
      await aoConfirmar();
    } finally {
      setRodando(false);
      setPedindo(false);
    }
  }

  if (!pedindo) {
    return (
      <Button ref={abrirRef} variant={variante} size={size} disabled={disabled} className={className} onClick={() => setPedindo(true)}>
        {children}
      </Button>
    );
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Esc gives up the confirmation
    <span
      role="group"
      className={cn("inline-flex flex-wrap items-center gap-x-2 gap-y-1.5", className)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          desistir();
        }
      }}
    >
      <span className="text-[12.5px] text-fg-dim">{pergunta}</span>
      <Button ref={confirmarRef} variant={perigo ? "danger" : "primary"} size={size} loading={rodando} onClick={() => void confirmarAgora()}>
        {confirmar}
      </Button>
      <Button variant="ghost" size={size} disabled={rodando} onClick={desistir}>
        Cancelar
      </Button>
    </span>
  );
}
