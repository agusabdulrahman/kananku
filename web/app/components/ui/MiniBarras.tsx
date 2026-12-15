import { barrasDaAtividade } from "@/lib/aparencia";
import { cn } from "./cn";

export interface MiniBarrasProps {
  /** One value per day, from oldest to most recent. */
  valores: number[];
  /** Messages per day that the contract allows; a day 15% above it turns amber. */
  limiteDiario?: number;
  /** Description for the screen reader ("Atividade nos últimos 30 dias: 412 mensagens"). */
  rotulo: string;
  className?: string;
}

/** Daily activity in 3 px bars, to fit in a table row. */
export function MiniBarras({ valores, limiteDiario, rotulo, className }: MiniBarrasProps) {
  return (
    <span role="img" aria-label={rotulo} className={cn("flex h-5 items-end gap-px", className)}>
      {barrasDaAtividade(valores, { altura: 20, limiteDiario }).map((b, i) => (
        <i
          // The position is the identity of the bar: the day does not change place.
          key={i}
          className={cn(
            "w-[3px] rounded-t-[1px]",
            b.acima ? "bg-warn-mark" : "bg-[color-mix(in_srgb,var(--color-accent)_55%,var(--color-surface))]",
          )}
          style={{ height: `${b.altura}px` }}
        />
      ))}
    </span>
  );
}
