"use client";

import type { Ref, SelectHTMLAttributes } from "react";
import { cn } from "./cn";

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  /** "sm": 28 px and 12.5 px text, for selectors inside list rows. */
  tamanho?: "sm" | "md";
  ref?: Ref<HTMLSelectElement>;
};

/** The width comes with the size: md fills the field; sm fits the text, to fit in the row. */
const TAMANHOS = {
  sm: "h-7 w-auto px-2 py-0 text-[12.5px]",
  md: "w-full px-2.5 py-1.5 text-sm",
};

export function Select({ className = "", tamanho = "md", children, ...rest }: SelectProps) {
  return (
    <select
      className={cn(
        "focus-ring rounded-control border border-line-2 bg-surface text-fg transition-colors disabled:opacity-60 aria-[invalid=true]:border-danger",
        TAMANHOS[tamanho],
        className,
      )}
      {...rest}
    >
      {children}
    </select>
  );
}
