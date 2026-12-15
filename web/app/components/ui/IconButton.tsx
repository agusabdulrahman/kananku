"use client";

import type { ButtonHTMLAttributes } from "react";
import { cn } from "./cn";

type Size = "sm" | "md";

/**
 * Square button for icons, with no frame until hover (gear, attachment, send…).
 *
 * Sizes:
 *   sm — 32×32 px (h-8 w-8)  — icon 14–16 px
 *   md — 36×36 px (h-9 w-9)  — icon 16–18 px  (was h-10 w-10; aligned with Button md h-9)
 *
 * States: default / hover / active (sinks) / focus-ring / disabled.
 * Focus ring via .focus-ring.
 *
 * Optional `active` prop for a persistently active state (e.g.: attachment button open).
 */

const SIZES: Record<Size, string> = {
  sm: "h-8 w-8",
  md: "h-9 w-9",
};

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  size?: Size;
  /** Persistent active state (e.g.: panel open). Gets a highlight background. */
  active?: boolean;
}

export function IconButton({
  size = "md",
  active = false,
  className = "",
  children,
  type = "button",
  ...rest
}: IconButtonProps) {
  return (
    <button
      // biome-ignore lint/a11y/useButtonType: type comes from the prop with a safe default
      type={type}
      className={cn(
        // base
        "focus-ring grid shrink-0 select-none place-items-center rounded-control",
        "border transition-[background-color,border-color,box-shadow,transform,opacity,color]",
        "duration-[120ms] [transition-timing-function:cubic-bezier(0.23,1,0.32,1)]",
        "focus:outline-none",
        "disabled:cursor-not-allowed disabled:opacity-40 disabled:pointer-events-none",
        "motion-reduce:active:translate-y-0",
        // default state: no frame, secondary text color; hover gets a background
        !active && "border-transparent bg-transparent text-fg-dim hover:bg-elevated hover:text-fg",
        // persistent active state (panel open, filter on)
        active && "border-transparent bg-elevated text-fg",
        "active:translate-y-px",
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
