"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRotas } from "./RotasPainel";
import { useRouter } from "next/navigation";

function ehCampo(el: HTMLElement | null): boolean {
  if (!el?.tagName) return false;
  const tag = el.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
}

/**
 * Blocks single-letter shortcuts when focus is in a field, a dialog is
 * open or the key was already handled by whoever was underneath (the ⌘K palette closes
 * on its own Enter, before the key reaches here).
 */
export function atalhoBloqueado(e?: KeyboardEvent): boolean {
  if (e?.defaultPrevented || ehCampo(e?.target as HTMLElement | null)) return true;
  if (ehCampo(document.activeElement as HTMLElement | null)) return true;
  return Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
}

/**
 * useListNav: keyboard navigation of the Inbox queue.
 *
 * Shortcuts:
 *   j / ↓  next conversation
 *   k / ↑  previous conversation
 *   Enter  opens the cursor conversation
 *   u      jumps to the next conversation with unread (cycles)
 *
 * The cursor starts on the open conversation (`atual`), so J takes to the next one.
 * It does not act with focus in a field or with the ⌘K palette open.
 */
export function useListNav(
  itens: Array<{ slug: string; naoLidas: number }>,
  containerRef: React.RefObject<HTMLElement | null>,
  atual: string | null = null,
) {
  const router = useRouter();
  const rotas = useRotas();
  const [navIndex, setNavIndex] = useState<number>(-1);
  const ultimoAtual = useRef<string | null>(null);

  // Opened another conversation (click, J/K + Enter, rail): the cursor goes to it.
  useEffect(() => {
    if (atual === ultimoAtual.current) return;
    ultimoAtual.current = atual;
    setNavIndex(atual ? itens.findIndex((i) => i.slug === atual) : -1);
  }, [atual, itens]);

  // The list shrank (filter, view): the cursor cannot stay outside it.
  useEffect(() => {
    setNavIndex((idx) => (idx >= itens.length ? itens.length - 1 : idx));
  }, [itens.length]);

  const scrollItemIntoView = useCallback(
    (index: number) => {
      const el = containerRef.current?.querySelectorAll<HTMLElement>("[data-nav-item]")[index];
      if (!el) return;
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ block: "nearest", behavior: reducedMotion ? "instant" : "smooth" });
    },
    [containerRef],
  );

  const mover = useCallback(
    (e: KeyboardEvent, delta: number) => {
      if (atalhoBloqueado(e) || itens.length === 0) return;
      e.preventDefault();
      setNavIndex((i) => {
        const next = i < 0 ? (delta > 0 ? 0 : itens.length - 1) : Math.max(0, Math.min(itens.length - 1, i + delta));
        requestAnimationFrame(() => scrollItemIntoView(next));
        return next;
      });
    },
    [itens.length, scrollItemIntoView],
  );

  const abrir = useCallback(
    (e: KeyboardEvent) => {
      if (atalhoBloqueado(e)) return;
      const alvo = itens[navIndex];
      // Enter on a button or link outside the queue belongs to the element itself; on a queue row, the cursor applies.
      const foco = document.activeElement as HTMLElement | null;
      const livre = !foco || foco === document.body || foco.hasAttribute("data-nav-item");
      if (!alvo || !livre) return;
      e.preventDefault();
      router.push(rotas.chat(alvo.slug));
    },
    [navIndex, itens, router, rotas],
  );

  const proximaNaoLida = useCallback(
    (e: KeyboardEvent) => {
      if (atalhoBloqueado(e) || itens.length === 0) return;
      e.preventDefault();
      for (let i = 1; i <= itens.length; i++) {
        const idx = (navIndex + i) % itens.length;
        if ((itens[idx]?.naoLidas ?? 0) > 0) {
          setNavIndex(idx);
          requestAnimationFrame(() => scrollItemIntoView(idx));
          return;
        }
      }
    },
    [navIndex, itens, scrollItemIntoView],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      switch (e.key) {
        case "j":
        case "J":
        case "ArrowDown":
          mover(e, 1);
          break;
        case "k":
        case "K":
        case "ArrowUp":
          mover(e, -1);
          break;
        case "Enter":
          abrir(e);
          break;
        case "u":
        case "U":
          proximaNaoLida(e);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mover, abrir, proximaNaoLida]);

  return { navIndex, setNavIndex };
}
