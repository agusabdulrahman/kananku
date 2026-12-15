import type { ReactNode } from "react";
import { medidaDoUso } from "@/lib/aparencia";
import { cn } from "./cn";

export interface MedidorUsoProps {
  /** What is being measured ("Mensagens em 30 dias") or the client name. */
  rotulo?: ReactNode;
  /** Avatar before the label, when the row is a client. */
  avatar?: ReactNode;
  valor: number;
  /** No limit (client without a contract), shows only the text "sem limite". */
  limite: number | null;
  /** Text for the screen reader; default: the label as text or "Uso do contrato". */
  rotuloAcessivel?: string;
  /** "compacto": no margin and with the top closer, to fit in a table cell. */
  compacto?: boolean;
  className?: string;
}

/** Usage against a limit: blue up to the limit, amber for what goes past it and the limit mark on the track. */
export function MedidorUso({ rotulo, avatar, valor, limite, rotuloAcessivel, compacto, className }: MedidorUsoProps) {
  if (limite === null || !(limite > 0)) {
    return <span className={cn("text-[12.5px] text-fg-faint", className)}>sem limite</span>;
  }
  const { cheio, excesso, marca } = medidaDoUso(valor, limite);
  const nome = rotuloAcessivel ?? (typeof rotulo === "string" ? rotulo : "Uso do contrato");
  return (
    <div className={cn("min-w-0", className)}>
      <div
        className={cn(
          // With an avatar, centers: the baseline of a photo is the bottom edge of the image.
          "flex justify-between gap-2 text-[12.5px] text-fg-dim",
          avatar ? "items-center" : "items-baseline",
          compacto ? "mb-1" : "mb-[7px]",
        )}
      >
        {rotulo !== undefined &&
          (avatar ? (
            <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-fg">
              {avatar}
              <span className="truncate">{rotulo}</span>
            </span>
          ) : (
            <span className="min-w-0 truncate">{rotulo}</span>
          ))}
        {/* With a label, the number goes to the right; alone (table cell), it stays at the start. */}
        <span className={cn("whitespace-nowrap font-mono tabular-nums text-fg-faint", rotulo !== undefined && "ml-auto")}>
          <b className="font-medium text-fg">{valor}</b> de {limite}
        </span>
      </div>
      <div role="img" aria-label={`${nome}: ${valor} de ${limite}`} className="relative h-1.5 rounded-[3px] bg-elevated">
        <span className="absolute inset-y-0 left-0 rounded-l-[3px] bg-accent" style={{ width: `${cheio}%` }} />
        {excesso > 0 && (
          <span className="absolute inset-y-0 rounded-r-[3px] bg-warn-mark" style={{ left: `${cheio}%`, width: `${excesso}%` }} />
        )}
        <span className="absolute -inset-y-[3px] w-px bg-fg-dim" style={{ left: `${marca}%` }} />
      </div>
    </div>
  );
}
