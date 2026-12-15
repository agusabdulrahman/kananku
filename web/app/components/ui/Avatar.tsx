"use client";

import { type CSSProperties, useCallback, useState } from "react";
import { corDoMatiz, iniciais, matizDoNome } from "@/lib/aparencia";
import { cn } from "./cn";

type Tamanho = "xs" | "sm" | "md" | "lg";

const TAMANHO: Record<Tamanho, string> = {
  xs: "h-[22px] w-[22px] text-[9.5px]",
  sm: "h-7 w-7 text-[10.5px]",
  md: "h-9 w-9 text-[12.5px]",
  lg: "h-10 w-10 text-[13px]",
};

const RAIO_GRUPO: Record<Tamanho, string> = {
  xs: "rounded-[6px]",
  sm: "rounded-[8px]",
  md: "rounded-[10px]",
  lg: "rounded-[10px]",
};

export interface AvatarProps {
  nome: string;
  /** A group is a rounded square; a direct conversation is a circle. */
  tipo?: "grupo" | "dm";
  /** Already-resolved photo URL (rotas.midia(avatarPath)). Without a photo, or if it fails, shows the initials. */
  fotoUrl?: string | null;
  tamanho?: Tamanho;
  className?: string;
  /** true when the name already appears written beside it (the avatar disappears for the screen reader). */
  decorativo?: boolean;
}

export function Avatar({ nome, tipo = "grupo", fotoUrl, tamanho = "md", className, decorativo = true }: AvatarProps) {
  // Stores WHICH url failed: swapping the photo tries again, with no stuck state.
  const [urlQuebrada, setUrlQuebrada] = useState<string | null>(null);
  const falhou = Boolean(fotoUrl) && urlQuebrada === fotoUrl;
  // The <img> comes from the server; if the error arrives before hydration, onError does not fire.
  const conferir = useCallback(
    (img: HTMLImageElement | null) => {
      if (img && fotoUrl && img.complete && img.naturalWidth === 0) setUrlQuebrada(fotoUrl);
    },
    [fotoUrl],
  );
  const forma = tipo === "dm" ? "rounded-full" : RAIO_GRUPO[tamanho];

  if (fotoUrl && !falhou) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={fotoUrl}
        alt={decorativo ? "" : nome}
        aria-hidden={decorativo || undefined}
        ref={conferir}
        onError={() => setUrlQuebrada(fotoUrl)}
        className={cn(TAMANHO[tamanho], forma, "shrink-0 border border-line object-cover", className)}
      />
    );
  }

  return (
    <span
      aria-hidden={decorativo || undefined}
      aria-label={decorativo ? undefined : nome}
      role={decorativo ? undefined : "img"}
      style={{ "--hue": corDoMatiz(matizDoNome(nome)) } as CSSProperties}
      className={cn("avatar-matiz grid shrink-0 select-none place-items-center font-semibold leading-none", TAMANHO[tamanho], forma, className)}
    >
      {iniciais(nome)}
    </span>
  );
}
