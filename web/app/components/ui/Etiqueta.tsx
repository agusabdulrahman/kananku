import type { CSSProperties } from "react";
import { corDoMatiz, matizDaEtiqueta } from "@/lib/aparencia";
import { cn } from "./cn";

/** Pill with a fixed-color dot per tag (Bug, Contrato, Proposta…); the others get a color by name. */
export function Etiqueta({ nome, tamanho = "md", className }: { nome: string; tamanho?: "sm" | "md"; className?: string }) {
  return (
    <span
      style={{ "--hue": corDoMatiz(matizDaEtiqueta(nome)) } as CSSProperties}
      className={cn("etiqueta", tamanho === "sm" && "etiqueta-sm", className)}
    >
      {nome}
    </span>
  );
}
