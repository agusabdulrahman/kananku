"use client";

import Link from "next/link";
import { type RefObject, useEffect, useRef } from "react";
import { usePromptInstalacao } from "./InstallButton";
import { useTema } from "./ThemeToggle";

const LINKS: Array<{ href: string; rotulo: string }> = [
  { href: "/equipe", rotulo: "Team" },
  { href: "/links", rotulo: "Project links" },
  { href: "/novo?modo=contato", rotulo: "Contacts" },
  { href: "/config", rotulo: "Settings" },
];

const ITEM =
  "flex h-9 w-full items-center gap-2.5 rounded-[8px] px-3 text-left text-[13.5px] text-fg outline-none hover:bg-elevated focus-visible:bg-elevated focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent";

/**
 * Account menu (avatar in the rail, "Mais" in the mobile bar): secondary sections,
 * theme and sign out. Arrows move, Esc closes and returns focus to whoever opened it, an outside click closes.
 */
export function MenuConta({
  usuario,
  aberto,
  onFechar,
  ancora,
  gatilho,
}: {
  usuario: string;
  aberto: boolean;
  onFechar: () => void;
  ancora: "trilho" | "barra";
  /** Button that opens the menu: clicking it with the menu open is "close", not "outside click". */
  gatilho?: RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { escuro, alternar } = useTema();
  const { podeInstalar, instalar } = usePromptInstalacao();

  useEffect(() => {
    if (!aberto) return;
    const itens = () => [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    itens()[0]?.focus();
    const tecla = (e: KeyboardEvent) => {
      const lista = itens();
      const i = lista.indexOf(document.activeElement as HTMLElement);
      if (e.key === "Escape") {
        e.preventDefault();
        onFechar();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const prox = (i + (e.key === "ArrowDown" ? 1 : -1) + lista.length) % lista.length;
        lista[prox]?.focus();
      } else if (e.key === "Tab") {
        onFechar();
      }
    };
    const fora = (e: PointerEvent) => {
      const alvo = e.target as Node;
      if (gatilho?.current?.contains(alvo)) return;
      if (ref.current && !ref.current.contains(alvo)) onFechar();
    };
    document.addEventListener("keydown", tecla);
    document.addEventListener("pointerdown", fora);
    return () => {
      document.removeEventListener("keydown", tecla);
      document.removeEventListener("pointerdown", fora);
    };
  }, [aberto, onFechar, gatilho]);

  if (!aberto) return null;

  const posicao = ancora === "trilho" ? "left-[64px] bottom-2" : "right-2 bottom-[calc(100%+8px)]";

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Account and sections"
      className={`pop-in absolute z-50 w-60 rounded-[12px] border border-line bg-surface p-1.5 [box-shadow:var(--float)] ${posicao}`}
    >
      <div className="px-3 pb-2 pt-1.5 text-[12.5px] text-fg-faint">
        Signed in as <span className="font-medium text-fg">{usuario}</span>
      </div>
      <button
        type="button"
        role="menuitem"
        className={ITEM}
        onClick={() => {
          onFechar();
          window.dispatchEvent(new Event("cmdk:open"));
        }}
      >
        Search or go to
      </button>
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} role="menuitem" className={ITEM} onClick={onFechar}>
          {l.rotulo}
        </Link>
      ))}
      <div className="my-1 h-px bg-line" />
      {podeInstalar && (
        <button
          type="button"
          role="menuitem"
          className={ITEM}
          onClick={() => {
            instalar();
            onFechar();
          }}
        >
          Install app
        </button>
      )}
      <button type="button" role="menuitem" className={ITEM} onClick={alternar}>
        {escuro ? "Light theme" : "Dark theme"}
      </button>
      <button
        type="button"
        role="menuitem"
        className={`${ITEM} text-danger`}
        onClick={async () => {
          await fetch("/api/logout", { method: "POST" }).catch(() => {});
          window.location.assign("/login");
        }}
      >
        Sign out
      </button>
    </div>
  );
}
