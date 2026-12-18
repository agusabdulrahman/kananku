import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/app/components/ui";

/** kananku focus outline for links that are not buttons. */
export const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** Card list row (52 px, border between rows); with href, the row is a link. */
export function Linha({ href, className, children }: { href?: string; className?: string; children: ReactNode }) {
  const cls = cn("flex min-h-[52px] items-center gap-3 border-b border-line text-fg last:border-b-0", className);
  return href ? (
    <Link href={href} className={cn("group", FOCO, cls)}>
      {children}
    </Link>
  ) : (
    <div className={cls}>{children}</div>
  );
}

/** Name in light bold and the support text below, truncating with an ellipsis. */
export function Texto({ titulo, apoio, destaque }: { titulo: ReactNode; apoio?: ReactNode; destaque?: boolean }) {
  return (
    <span className="min-w-0 flex-1">
      <b
        className={cn(
          "flex items-center gap-2 overflow-hidden whitespace-nowrap font-medium group-hover:text-accent",
          destaque ? "text-accent" : "text-fg",
        )}
      >
        {titulo}
      </b>
      {apoio !== undefined && <small className="mt-px block truncate text-[12.5px] text-fg-faint">{apoio}</small>}
    </span>
  );
}

/** Empty state inside the card body: what is happening and the next step. */
export function Vazio({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <div className="flex h-full min-h-[120px] flex-col items-center justify-center gap-1.5 px-4 text-center">
      <p className="text-[13.5px] font-medium text-fg-dim">{titulo}</p>
      {children && <div className="max-w-[44ch] text-[12.5px] leading-relaxed text-fg-faint">{children}</div>}
    </div>
  );
}
