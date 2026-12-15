import type { ReactNode, Ref } from "react";
import { cn } from "./cn";

/**
 * Scrollable body of a work screen, right below the "barra" CabecalhoPagina (which stays
 * fixed): 32 px page margin (24 px below 1020 px, 16 px on mobile), maximum width
 * of 1400 px and 20 px between blocks (14 px on mobile).
 */
export function CorpoPagina({
  children,
  className,
  ref,
}: {
  children: ReactNode;
  className?: string;
  /** The element that scrolls (for section navigation). */
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={ref} className="min-h-0 flex-1 overflow-y-auto">
      <div
        className={cn(
          "mx-auto flex w-full max-w-[1400px] flex-col gap-5 p-8 max-[1020px]:p-6 max-[860px]:gap-3.5 max-[860px]:p-4",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}
