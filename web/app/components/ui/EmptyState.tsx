import type { ReactNode } from "react";
import { cn } from "./cn";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  /** Next step (button or link) right below the description. */
  acao?: ReactNode;
  className?: string;
}

/** Centered empty state: icon, title, what to do now and, if there is one, the action. */
export function EmptyState({ icon, title, description, acao, className = "" }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center px-4 py-12 text-center", className)}>
      {icon && <div className="mb-3 text-fg-faint">{icon}</div>}
      <p className="text-sm font-medium text-fg-dim">{title}</p>
      {description && (
        <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-fg-faint">{description}</p>
      )}
      {acao && <div className="mt-4 flex flex-wrap justify-center gap-2">{acao}</div>}
    </div>
  );
}
