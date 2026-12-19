"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { comportamentoDeRolagem } from "@/lib/movimento";
import { ehPonteiroGrosso } from "@/lib/ponteiro-grosso";
import { Badge, Button, Input, ScanShimmer, SectionLabel, Textarea, Toggle, cn } from "./ui";

interface ProjectInfo {
  slug: string;
  dir: string;
  name: string;
  count: number;
}

/** Roles of a copilot chat message (local session, not persisted in v1). */
type Role = "user" | "assistant";
interface ChatMessage {
  role: Role;
  content: string;
}

/** Quick actions (chips) — only the 2 of the MVP. */
type CopilotAction = "resumir" | "rascunhar";

type SaveStatus = "idle" | "saving" | "saved" | "error";

export interface CopilotPanelProps {
  slug: string;
  /**
   * Delivers a draft to the composer (Phase 7 — state lifting done by
   * GroupWorkspace). When absent, the "→ composer" button is not shown.
   * NEVER sends: it only fills the composer for the operator to edit/humanize/confirm.
   */
  onDraft?: (text: string) => void;
}

const ACTION_LABEL: Record<CopilotAction, string> = {
  resumir: "Summarize conversation",
  rascunhar: "Draft reply",
};

const ACTION_ICON: Record<CopilotAction, React.ReactNode> = {
  resumir: (
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
  ),
  rascunhar: (
    <>
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </>
  ),
};

/**
 * Per-group AI copilot (opt-in). Free chat + 2 quick actions (summarize /
 * draft) over the group context, plus the curated "client memory" that
 * the copilot uses. Consumes the /api/copilot/* routes (SSE in the chat) and the opt-in lives
 * in /api/triage (action "copilot"). Mirrors the NotesPanel pattern.
 */
/** State of the AI provider (GET /api/copilot/status). */
interface ProviderStatus {
  ready: boolean;
  label?: string;
  model?: string;
  draftModel?: string;
}

export function CopilotPanel({ slug, onDraft }: CopilotPanelProps) {
  // Opt-in: undefined = the group state is still loading.
  const [enabled, setEnabled] = useState<boolean | undefined>(undefined);
  const [toggling, setToggling] = useState(false);
  const [provider, setProvider] = useState<ProviderStatus | null>(null);

  // Loads the group opt-in on mount (and when switching groups).
  useEffect(() => {
    let alive = true;
    setEnabled(undefined);
    fetch("/api/triage", { cache: "no-store" })
      .then((r) => r.json())
      .then((t: { copilot?: Record<string, boolean> }) => {
        if (alive) setEnabled(Boolean(t.copilot?.[slug]));
      })
      .catch(() => {
        if (alive) setEnabled(false);
      });
    return () => {
      alive = false;
    };
  }, [slug]);

  // Configured AI provider (label + models). Independent of the group.
  useEffect(() => {
    let alive = true;
    fetch("/api/copilot/status", { cache: "no-store" })
      .then((r) => r.json())
      .then((s: ProviderStatus) => {
        if (alive) setProvider(s);
      })
      .catch(() => {
        if (alive) setProvider({ ready: false });
      });
    return () => {
      alive = false;
    };
  }, []);

  const destino = provider?.label ?? "the AI provider";

  // Turns the copilot on/off in the group (persists in .triage.json).
  const toggleCopilot = useCallback(
    async (next: boolean) => {
      setToggling(true);
      // Optimistic update — reverts on error.
      setEnabled(next);
      try {
        const res = await fetch("/api/triage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "copilot", slug, value: next }),
        });
        const data = (await res.json()) as { ok?: boolean };
        if (!res.ok || !data.ok) throw new Error("failed to toggle copilot");
        // The conversation turns the automatic draft on or off without reloading.
        window.dispatchEvent(new Event("copiloto:mudou"));
      } catch {
        setEnabled(!next);
      } finally {
        setToggling(false);
      }
    },
    [slug],
  );

  return (
    <div className="flex min-h-0 flex-col gap-3">
      {/* ── On/off per conversation ───────────────────────────────────── */}
      <section>
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[13px] text-fg">{enabled ? "On in this conversation" : "Off in this conversation"}</span>
            {provider?.ready && provider.label && (
              <ProviderChip label={provider.label} model={provider.model} />
            )}
          </div>

          {/* Toggle: loading skeleton while undefined, real toggle once loaded */}
          {enabled === undefined ? (
            <div className="h-6 w-11 animate-pulse rounded-full bg-line-2 opacity-60" />
          ) : (
            <Toggle
              checked={enabled === true}
              onChange={toggleCopilot}
              disabled={toggling}
              aria-label={enabled ? "Desligar copiloto neste grupo" : "Ligar copiloto neste grupo"}
            />
          )}
        </div>

        {/* Off state: explains what happens when turned on */}
        {enabled === false && (
          <p className="mt-2.5 text-[12.5px] leading-relaxed text-fg-faint">
            Turn on to summarize the conversation and draft replies using its context.{" "}
            <span className="text-fg-dim">
              When turned on, the conversation will be sent to {destino}
              {provider?.model ? ` (${provider.model})` : ""}.
            </span>
          </p>
        )}
      </section>

      {/* ── Chat + memory (only when on) ──────────────────────────────── */}
      {enabled === true && (
        <>
          <AutoSendCard slug={slug} />
          <CopilotChat slug={slug} onDraft={onDraft} provider={provider} />
          <MemoryCard slug={slug} />
          <MemorySourcesCard slug={slug} />
        </>
      )}
    </div>
  );
}

/* ── Auto-send: the AI replies by itself, no draft ──────────────────── */

/**
 * Per-chat switch of the AI auto-send. It is the same `autonomo` flag the MCP's `definir_modo`
 * writes, so panel and MCP always agree. Needs the copilot on (this card only shows then).
 * Turning it ON asks for a confirmation; turning it OFF is immediate.
 */
function AutoSendCard({ slug }: { slug: string }) {
  const router = useRouter();
  const [on, setOn] = useState<boolean | undefined>(undefined);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setOn(undefined);
    setAsking(false);
    fetch("/api/triage", { cache: "no-store" })
      .then((r) => r.json())
      .then((t: { autonomo?: Record<string, boolean> }) => {
        if (alive) setOn(Boolean(t.autonomo?.[slug]));
      })
      .catch(() => {
        if (alive) setOn(false);
      });
    return () => {
      alive = false;
    };
  }, [slug]);

  const save = useCallback(
    async (next: boolean) => {
      setBusy(true);
      setFailed(false);
      try {
        const res = await fetch("/api/triage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "autonomo", slug, value: next }),
        });
        const data = (await res.json()) as { ok?: boolean };
        if (!res.ok || !data.ok) throw new Error("failed to save");
        setOn(next);
        setAsking(false);
        // The header badge ("autonomous" / "confirm first") reads the saved state.
        router.refresh();
      } catch {
        setFailed(true);
      } finally {
        setBusy(false);
      }
    },
    [slug, router],
  );

  const isDm = slug.startsWith("dm-");

  return (
    <section className="rounded-control border border-line-2 p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[13px] text-fg">Auto-send</span>
          <span className="text-[12px] leading-snug text-fg-faint">
            {on
              ? isDm
                ? "On: the AI replies to every message here by itself."
                : "On: the AI replies by itself when someone tags or quotes the account."
              : "Off: the AI only drafts, you send."}
          </span>
        </div>
        {on === undefined ? (
          <div className="h-6 w-11 animate-pulse rounded-full bg-line-2 opacity-60" />
        ) : (
          <Toggle
            checked={on || asking}
            onChange={(next) => (next ? setAsking(true) : asking ? setAsking(false) : void save(false))}
            disabled={busy}
            aria-label={on ? "Turn off auto-send" : "Turn on auto-send"}
          />
        )}
      </div>

      {asking && !on && (
        <div className="mt-2.5 rounded-control bg-elevated p-2.5">
          <p className="text-[12.5px] leading-relaxed text-fg">The AI will reply to this client without your approval.</p>
          <p className="mt-1 text-[12px] leading-relaxed text-fg-faint">
            It stays quiet when you answer by hand (for 15 min), when the client asks if it is a bot, or when the
            client memory has nothing to base the reply on. Those cases are sent to your self-chat instead.
          </p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="subtle" loading={busy} disabled={busy} onClick={() => void save(true)}>
              Turn on
            </Button>
            <Button size="sm" variant="subtle" disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {failed && <p className="mt-2 text-[12px] text-danger">Could not save. Try again.</p>}
    </section>
  );
}

/* ── Discreet provider chip ─────────────────────────────────────────── */

function ProviderChip({ label, model }: { label: string; model?: string }) {
  return (
    <span className="truncate text-[11.5px] leading-snug text-fg-faint">
      {label}
      {model && (
        <>
          {" · "}
          <span className="font-mono">{model}</span>
        </>
      )}
    </span>
  );
}

/* ── Chat + quick actions (SSE streaming) ───────────────────────────── */

function CopilotChat({
  slug,
  onDraft,
  provider,
}: CopilotPanelProps & { provider: ProviderStatus | null }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [noApiKey, setNoApiKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Marks the last reply as coming from the "rascunhar" action (enables "→ composer").
  const [lastWasDraft, setLastWasDraft] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);

  // Keeps the end of the conversation visible while streaming.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: comportamentoDeRolagem() });
  }, [messages]);

  // Cancels an in-progress stream on unmount/group switch.
  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const busy = streaming;

  /**
   * Fires a call to the copilot. `userMessage` enters as a user turn
   * in the history; `action` (resumir/rascunhar) goes in the body for the route to build the
   * prompt. Consumes the SSE and writes the response token by token.
   */
  const send = useCallback(
    async (userMessage: string, action?: CopilotAction) => {
      if (busy) return;
      setError(null);
      setLastWasDraft(action === "rascunhar");

      const history = [...messages, { role: "user" as const, content: userMessage }];
      setMessages([...history, { role: "assistant", content: "" }]);
      setStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await fetch("/api/copilot/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug, action, messages: history }),
          signal: controller.signal,
        });

        if (res.status === 503) {
          setNoApiKey(true);
          setMessages(messages); // descarta o turno otimista
          return;
        }
        if (!res.ok || !res.body) {
          throw new Error(`response failed (${res.status})`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        // text/event-stream parser: accumulates up to "\n\n", reads "data:" lines.
        const pump = async (): Promise<void> => {
          const { done, value } = await reader.read();
          if (done) return;
          buffer += decoder.decode(value, { stream: true });

          let sep: number = buffer.indexOf("\n\n");
          while (sep !== -1) {
            const rawEvent = buffer.slice(0, sep);
            buffer = buffer.slice(sep + 2);
            handleEvent(rawEvent);
            sep = buffer.indexOf("\n\n");
          }
          return pump();
        };

        const handleEvent = (rawEvent: string) => {
          for (const line of rawEvent.split("\n")) {
            const trimmed = line.trimStart();
            if (!trimmed.startsWith("data:")) continue;
            const payload = trimmed.slice(5).trimStart();
            if (payload === "[DONE]") return;

            let delta = payload;
            // The route may send JSON ({text} or {error}) or raw text.
            try {
              const parsed = JSON.parse(payload) as { text?: string; error?: string };
              if (parsed.error === "no_api_key") {
                setNoApiKey(true);
                return;
              }
              if (typeof parsed.text === "string") delta = parsed.text;
              else if (parsed.error) {
                setError(parsed.error);
                return;
              }
            } catch {
              // non-JSON payload → raw text, uses it as it came
            }

            setMessages((prev) => {
              const next = [...prev];
              const last = next[next.length - 1];
              if (last?.role === "assistant") {
                next[next.length - 1] = { ...last, content: last.content + delta };
              }
              return next;
            });
          }
        };

        await pump();
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setError("Could not reach the copilot. Try again.");
        // Removes the empty reply bubble left hanging.
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          if (last?.role === "assistant" && last.content === "") return prev.slice(0, -1);
          return prev;
        });
      } finally {
        setStreaming(false);
        abortRef.current = null;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy, messages, slug],
  );

  function onSubmit() {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    // Refocuses the textarea after sending
    setTimeout(() => {
      composerRef.current?.querySelector("textarea")?.focus();
    }, 0);
    void send(text);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !ehPonteiroGrosso()) {
      e.preventDefault();
      onSubmit();
    }
  }

  const lastAssistant =
    messages.length && messages[messages.length - 1].role === "assistant"
      ? messages[messages.length - 1].content
      : "";
  const showDraftToComposer =
    Boolean(onDraft) && lastWasDraft && !streaming && lastAssistant.trim().length > 0;

  const hasMessages = messages.length > 0;

  return (
    <section className="flex min-h-0 flex-col">
      {/* ── Quick actions ─────────────────────────────────────────────── */}
      <div>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(ACTION_LABEL) as CopilotAction[]).map((action) => (
            <ActionChip
              key={action}
              action={action}
              disabled={busy || noApiKey}
              onClick={() => send(ACTION_LABEL[action], action)}
            />
          ))}
        </div>
      </div>

      {/* ── Banner: no API key ────────────────────────────────────────── */}
      {noApiKey && (
        <div className="mt-3 rounded-control bg-danger-bg px-3 py-2.5">
          <p className="text-[12px] leading-relaxed text-danger">
            No AI provider configured.{" "}
            <span>
              Set the provider in the panel variables (OpenRouter,
              Anthropic or local) to use the copilot.
            </span>
          </p>
        </div>
      )}

      {/* ── Conversa ──────────────────────────────────────────────────── */}
      <div
        ref={scrollRef}
        className={cn(
          "flex flex-col gap-2 overflow-y-auto",
          hasMessages ? "py-3" : "py-0",
          "max-h-72",
        )}
      >
        {!hasMessages && !streaming ? (
          /* Empty state — only appears with no messages AND no streaming */
          <p className="pt-2.5 text-[12.5px] leading-relaxed text-fg-faint">
            Ask for a summary, a draft, or ask anything about this conversation.
          </p>
        ) : (
          messages.map((m, i) => (
            <ChatBubble
              // biome-ignore lint/suspicious/noArrayIndexKey: append-only history, no reordering
              key={i}
              role={m.role}
              content={m.content}
              pending={
                m.role === "assistant" &&
                i === messages.length - 1 &&
                streaming &&
                m.content === ""
              }
            />
          ))
        )}
      </div>

      {/* ── Inline error feedback ──────────────────────────────────────── */}
      {error && <p className="mt-1 text-[12px] text-danger">{error}</p>}

      {/* ── "→ composer" button (after a draft) ───────────────────────── */}
      {showDraftToComposer && (
        <div className="flex justify-end pt-1">
          <Button variant="subtle" size="sm" onClick={() => onDraft?.(lastAssistant)}>
            Use in composer
          </Button>
        </div>
      )}

      {/* ── Composer ──────────────────────────────────────────────────── */}
      <div className="mt-3">
        <div ref={composerRef} className="flex items-end gap-2">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            rows={2}
            disabled={noApiKey}
            placeholder="Ask about this conversation…"
            aria-label="Question for the copilot"
            className="text-[13px]"
          />
          <Button
            size="sm"
            variant="subtle"
            loading={busy}
            disabled={busy || noApiKey || !input.trim()}
            onClick={onSubmit}
            aria-label="Ask the copilot"
          >
            {busy ? null : (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="m22 2-7 20-4-9-9-4Z" />
                <path d="M22 2 11 13" />
              </svg>
            )}
          </Button>
        </div>
        <p className="mt-1.5 text-[11.5px] text-fg-faint">Enter asks · ⇧ Enter new line</p>
      </div>
    </section>
  );
}

/* ── Quick action chip ──────────────────────────────────────────────── */

function ActionChip({
  action,
  disabled,
  onClick,
}: {
  action: CopilotAction;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-control border border-line-2 bg-surface px-2.5",
        "text-[12.5px] font-medium text-fg transition-colors hover:border-fg-mute hover:bg-elevated",
        "disabled:cursor-not-allowed disabled:opacity-40",
      )}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        {ACTION_ICON[action]}
      </svg>
      {ACTION_LABEL[action]}
    </button>
  );
}

/* ── Message bubble ─────────────────────────────────────────────────── */

function ChatBubble({
  role,
  content,
  pending,
}: {
  role: Role;
  content: string;
  pending: boolean;
}) {
  if (pending) {
    return (
      <div className="mr-auto w-full max-w-[92%] rounded-control border border-line bg-surface">
        <ScanShimmer lines={3} />
      </div>
    );
  }

  if (role === "user") {
    return (
      <div className="ml-auto max-w-[92%] whitespace-pre-wrap rounded-control bg-accent-soft px-3 py-2 text-[13px] leading-relaxed text-fg">
        {content}
      </div>
    );
  }

  return (
    <div className="mr-auto max-w-[92%] whitespace-pre-wrap rounded-control border border-line bg-surface px-3 py-2 text-[13px] leading-relaxed text-fg-dim">
      {content}
    </div>
  );
}

/* ── Client memory (debounced autosave, same as NotesPanel) ─────────── */

function MemoryCard({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [status, setStatus] = useState<SaveStatus>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loaded = useRef(false);

  const load = useCallback(() => {
    let alive = true;
    fetch(`/api/copilot/memory?slug=${encodeURIComponent(slug)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { content?: string }) => {
        if (alive) {
          setValue(d.content ?? "");
          loaded.current = true;
        }
      })
      .catch(() => {
        /* the route may not exist yet — leaves it empty */
      });
    return () => {
      alive = false;
    };
  }, [slug]);

  // Loads the memory only the first time the expandable opens.
  useEffect(() => {
    if (open && !loaded.current) load();
  }, [open, load]);

  // Reloads when switching groups (if it was already open). Only reacts to the slug:
  // `open`/`load` are read via ref/current state, must not re-arm the effect.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-arm only on group switch
  useEffect(() => {
    loaded.current = false;
    if (open) load();
  }, [slug]);

  const save = useCallback(
    async (content: string) => {
      setStatus("saving");
      try {
        const res = await fetch("/api/copilot/memory", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug, content }),
        });
        const data = (await res.json()) as { ok?: boolean };
        if (!res.ok || !data.ok) throw new Error("failed to save");
        setStatus("saved");
      } catch {
        setStatus("error");
      }
    },
    [slug],
  );

  function onChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const next = e.target.value;
    setValue(next);
    setStatus("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => save(next), 600);
  }

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return (
    <section className="border-t border-line">
      {/* Clickable header */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 py-3 text-left focus-visible:outline-2 focus-visible:outline-accent"
      >
        <div className="flex items-center gap-2">
          {/* Memory / database icon */}
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-fg-faint"
            aria-hidden
          >
            <ellipse cx="12" cy="5" rx="9" ry="3" />
            <path d="M3 5v14a9 3 0 0 0 18 0V5" />
            <path d="M3 12a9 3 0 0 0 18 0" />
          </svg>
          <SectionLabel>Client memory</SectionLabel>
        </div>

        <span className="flex items-center gap-2">
          {open && <StatusHint status={status} />}
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
            className={cn(
              "text-fg-faint transition-transform duration-150",
              open && "rotate-180",
            )}
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>

      {/* Expandable content */}
      {open && (
        <div className="pb-1">
          <Textarea
            value={value}
            onChange={onChange}
            rows={6}
            placeholder="Facts about the client the copilot should remember: stack, tone, deadlines, preferences…"
            aria-label="Client memory"
            className="text-[13px]"
          />
        </div>
      )}
    </section>
  );
}

/* ── Memory source per group ────────────────────────────────────────── */

function MemorySourcesCard({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false);
  const [available, setAvailable] = useState<ProjectInfo[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [customPath, setCustomPath] = useState("");
  const loaded = useRef(false);

  const load = useCallback(() => {
    let alive = true;
    setLoading(true);
    setLoadError(false);
    fetch(`/api/copilot/memory-sources?slug=${encodeURIComponent(slug)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { available?: ProjectInfo[]; selected?: string[] }) => {
        if (!alive) return;
        setAvailable(d.available ?? []);
        setSelected(d.selected ?? []);
        loaded.current = true;
      })
      .catch(() => {
        if (alive) setLoadError(true);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [slug]);

  useEffect(() => {
    if (open && !loaded.current) load();
  }, [open, load]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only reloads when switching groups
  useEffect(() => {
    loaded.current = false;
    if (open) load();
  }, [slug]);

  const save = useCallback(
    async (dirs: string[]) => {
      setStatus("saving");
      try {
        const res = await fetch("/api/copilot/memory-sources", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug, dirs }),
        });
        const data = (await res.json()) as { ok?: boolean };
        if (!res.ok || !data.ok) throw new Error("failed to save");
        setStatus("saved");
      } catch {
        setStatus("error");
      }
    },
    [slug],
  );

  function toggleDir(dir: string) {
    const next = selected.includes(dir)
      ? selected.filter((d) => d !== dir)
      : [...selected, dir];
    setSelected(next);
    void save(next);
  }

  function addCustomPath() {
    const p = customPath.trim();
    if (!p || selected.includes(p)) {
      setCustomPath("");
      return;
    }
    const next = [...selected, p];
    setSelected(next);
    setCustomPath("");
    void save(next);
  }

  function removeCustom(dir: string) {
    const next = selected.filter((d) => d !== dir);
    setSelected(next);
    void save(next);
  }

  // Selected dirs that do not appear among the detected projects (custom paths)
  const knownDirs = new Set(available.map((p) => p.dir));
  const customSelected = selected.filter((d) => !knownDirs.has(d));

  return (
    <section className="border-t border-line">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 py-3 text-left focus-visible:outline-2 focus-visible:outline-accent"
      >
        <div className="flex items-center gap-2">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-fg-faint"
            aria-hidden
          >
            <path d="M4 20h16" />
            <path d="M4 16h16" />
            <path d="M4 12h16" />
            <path d="M4 8h16" />
            <path d="M4 4h16" />
          </svg>
          <SectionLabel>Memory source</SectionLabel>
          {selected.length > 0 && (
            <Badge variant="accent">{selected.length}</Badge>
          )}
        </div>
        <span className="flex items-center gap-2">
          {open && <StatusHint status={status} />}
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
            className={cn(
              "text-fg-faint transition-transform duration-150",
              open && "rotate-180",
            )}
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>

      {open && (
        <div className="flex flex-col gap-3 pb-1">
          {loading && (
            <div className="rounded-control border border-line bg-surface-2">
              <ScanShimmer lines={3} />
            </div>
          )}

          {!loading && loadError && (
            <p className="text-[12px] text-danger">
              Could not load the projects.{" "}
              <button
                type="button"
                onClick={load}
                className="underline hover:no-underline"
              >
                try again
              </button>
            </p>
          )}

          {!loading && !loadError && available.length === 0 && customSelected.length === 0 && (
            <p className="text-[12px] leading-relaxed text-fg-faint">
              No project with memory found in{" "}
              <span className="font-mono">~/.claude/projects/</span>.
            </p>
          )}

          {!loading && !loadError && available.length > 0 && (
            <div className="flex flex-col gap-1">
              {available.map((proj) => {
                const active = selected.includes(proj.dir);
                return (
                  <button
                    key={proj.slug}
                    type="button"
                    onClick={() => toggleDir(proj.dir)}
                    className={cn(
                      "pressable flex items-center justify-between gap-3",
                      "rounded-control border px-3 py-2 text-left",
                      "transition-colors duration-100",
                      active
                        ? "border-accent/35 bg-accent/8 text-fg"
                        : "border-line bg-surface-2 text-fg-dim hover:border-line-2 hover:text-fg",
                    )}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className={cn(
                          "h-2 w-2 shrink-0 rounded-full border",
                          active
                            ? "border-accent bg-accent"
                            : "border-line-2 bg-transparent",
                        )}
                        aria-hidden
                      />
                      <span className="truncate text-[12.5px]">{proj.name}</span>
                    </span>
                    <Badge variant={active ? "accent" : "neutral"}>
                      {proj.count}
                    </Badge>
                  </button>
                );
              })}
            </div>
          )}

          {/* Selected custom paths (outside ~/.claude) */}
          {!loading && customSelected.length > 0 && (
            <div className="flex flex-col gap-1">
              {customSelected.map((dir) => (
                <div
                  key={dir}
                  className="flex items-center justify-between gap-2 rounded-control border border-accent/35 bg-accent/8 px-3 py-2"
                >
                  <span className="flex-1 truncate font-mono text-[11px] text-fg">{dir}</span>
                  <button
                    type="button"
                    onClick={() => removeCustom(dir)}
                    className="shrink-0 text-fg-faint hover:text-danger transition-colors"
                    aria-label="Remove"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Field to add a custom path */}
          <div className="flex gap-2">
            <Input
              value={customPath}
              onChange={(e) => setCustomPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") addCustomPath();
              }}
              placeholder="/absolute/path/to/memory"
              className="font-mono text-[12px]"
            />
            <Button
              size="sm"
              variant="subtle"
              onClick={addCustomPath}
              disabled={!customPath.trim()}
            >
              Add
            </Button>
          </div>
          <p className="-mt-1 text-[11.5px] text-fg-faint">
            Memory folder outside <span className="font-mono">~/.claude/projects/</span>
          </p>
        </div>
      )}
    </section>
  );
}

/** Discreet indicator of the autosave, like the notes one. */
function StatusHint({ status }: { status: SaveStatus }) {
  if (status === "idle") return null;
  const text =
    status === "saving" ? "saving…" : status === "saved" ? "saved" : "error saving";
  return (
    <span className={cn("text-[11.5px] font-normal", status === "error" ? "text-danger" : "text-fg-faint")}>
      {text}
    </span>
  );
}
