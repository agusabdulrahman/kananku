"use client";

import type { ReactNode } from "react";
import { Button } from "@/app/components/ui";

/** Opens the ⌘K palette (which lives in the layout and listens for the `cmdk:open` event). */
export function Buscar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Button
      variant="subtle"
      aria-label="Search or go to, shortcut Command K"
      onClick={() => window.dispatchEvent(new Event("cmdk:open"))}
      className={className}
    >
      {children}
    </Button>
  );
}
