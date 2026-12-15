"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useRotas } from "../RotasPainel";
import { cn } from "../ui";
import { type DadosCaixa, ListaConversas } from "./ListaConversas";

/**
 * Inbox desk: queue on the left and, beside it, whatever the route opens (the empty
 * center or the conversation with the client panel). The queue lives in the layout, so
 * filter, view and scroll survive switching conversations. On mobile it is
 * one thing at a time: the full-screen queue or the conversation with the back button.
 */
export function Caixa({ dados, aviso, children }: { dados: DadosCaixa; aviso?: ReactNode; children: ReactNode }) {
  const rotas = useRotas();
  const lendo = usePathname() !== rotas.caixa;
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[360px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] max-[1360px]:grid-cols-[320px_minmax(0,1fr)] max-[860px]:grid-cols-[minmax(0,1fr)]">
      <ListaConversas dados={dados} aviso={aviso} className={cn(lendo && "max-[860px]:hidden")} />
      <div className={cn("flex min-h-0 min-w-0 flex-col", !lendo && "max-[860px]:hidden")}>{children}</div>
    </div>
  );
}
