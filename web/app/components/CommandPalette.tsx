"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { GroupSummary } from "@/lib/data";
import { Kbd } from "./ui/Kbd";

type Cmd = { id: string; label: string; hint?: string; section: string; run: () => void };

/** Raycast-style command palette (⌘K) — jump between groups / run an action, keyboard-first. */
export function CommandPalette({ groups }: { groups: GroupSummary[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const uid = useId();
  const listboxId = `${uid}-lista`;
  const optionId = (cmdId: string) => `${uid}-op-${cmdId}`;
  // false when a command navigates: in that case focus belongs to wherever the command leads, not to the trigger.
  const devolverFoco = useRef(true);

  const commands = useMemo<Cmd[]>(() => {
    const go = (path: string) => () => {
      devolverFoco.current = false;
      setOpen(false);
      router.push(path);
    };
    return [
      { id: "hoje", label: "Today", section: "Go to", run: go("/") },
      { id: "inbox", label: "Inbox", section: "Go to", run: go("/inbox") },
      { id: "clientes", label: "Clients", section: "Go to", run: go("/clientes") },
      { id: "agenda", label: "Calendar", section: "Go to", run: go("/agenda") },
      { id: "painel", label: "Dashboard", section: "Go to", run: go("/dashboard") },
      { id: "equipe", label: "Team", section: "Go to", run: go("/equipe") },
      { id: "links", label: "Project links", section: "Go to", run: go("/links") },
      { id: "contatos", label: "Contacts", section: "Go to", run: go("/novo?modo=contato") },
      { id: "config", label: "Settings", section: "Go to", run: go("/config") },
      { id: "novo", label: "New conversation", section: "Actions", run: go("/novo") },
      ...groups.map((g) => ({
        id: `g-${g.slug}`,
        label: g.name,
        hint: `${g.messageCount} msg`,
        section: "Go to group",
        run: go(`/g/${g.slug}`),
      })),
    ];
  }, [groups, router]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? commands.filter((c) => c.label.toLowerCase().includes(q)) : commands;
  }, [commands, query]);

  const sections = useMemo(() => [...new Set(filtered.map((c) => c.section))], [filtered]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    // Visible affordance (⌘K button in the sidebar) opens via an event — no prop drilling
    // since the palette is mounted in the layout, separate from the Sidebar.
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("cmdk:open", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("cmdk:open", onOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      // Saves who had focus before opening and returns it on close (Esc, outside click, command).
      const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      devolverFoco.current = true;
      setQuery("");
      setActive(0);
      requestAnimationFrame(() => inputRef.current?.focus());
      return () => {
        if (devolverFoco.current && opener?.isConnected) opener.focus();
      };
    }
  }, [open]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-clamps when the list changes
  useEffect(() => {
    setActive((a) => Math.min(a, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open) return null;

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      filtered[active]?.run();
    }
  }

  return (
    <div
      className="overlay-in fixed inset-0 z-50 flex items-start justify-center bg-scrim p-4 pt-[12vh] backdrop-blur-[2px]"
      onClick={() => setOpen(false)}
      role="presentation"
    >
      <div
        className="pop-in w-full max-w-xl overflow-hidden rounded-[14px] border border-line bg-surface [box-shadow:var(--float)]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
      >
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="shrink-0 text-fg-faint"
            aria-hidden
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            ref={inputRef}
            role="combobox"
            aria-label="Search group or action"
            aria-autocomplete="list"
            aria-expanded={true}
            aria-controls={listboxId}
            aria-activedescendant={
              filtered[active] ? optionId(filtered[active].id) : undefined
            }
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Search group or action…"
            className="w-full bg-transparent py-3.5 text-sm text-fg placeholder:text-fg-faint focus:outline-none"
          />
          <Kbd>esc</Kbd>
        </div>

        <div id={listboxId} role="listbox" aria-label="Commands" className="max-h-[52vh] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <p className="mono px-3 py-8 text-center text-xs text-fg-faint">nothing found</p>
          ) : (
            sections.map((section) => (
              <div key={section} role="group" aria-label={section}>
                <div className="px-2.5 pt-2 pb-1 text-[12px] text-fg-faint font-medium first-letter:uppercase" aria-hidden>
                  {section}
                </div>
                {filtered
                  .filter((c) => c.section === section)
                  .map((c) => {
                    const idx = filtered.indexOf(c);
                    const isActive = idx === active;
                    return (
                      <button
                        key={c.id}
                        id={optionId(c.id)}
                        role="option"
                        aria-selected={isActive}
                        ref={isActive ? activeRef : null}
                        type="button"
                        onMouseMove={() => setActive(idx)}
                        onClick={() => c.run()}
                        className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors ${
                          isActive ? "bg-accent/12" : "hover:bg-surface-2"
                        }`}
                      >
                        <span className={`truncate ${isActive ? "text-accent" : "text-fg/85"}`}>
                          {c.label}
                        </span>
                        {c.hint && (
                          <span className="mono ml-auto shrink-0 text-[10px] text-fg-faint">
                            {c.hint}
                          </span>
                        )}
                      </button>
                    );
                  })}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line px-3 py-2">
          <div className="flex items-center gap-1.5 text-[10px] text-fg-faint">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            <span>navigate</span>
            <Kbd>↵</Kbd>
            <span>open</span>
          </div>
          <span className="mono text-[10px] text-fg-faint">signal·room</span>
        </div>
      </div>
    </div>
  );
}
