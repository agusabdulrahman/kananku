"use client";

import { useRouter } from "next/navigation";
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type AvisoEntrega,
  autoria,
  blocosDaConversa,
  chaveDia,
  type EventoEntrega,
  ligarEntregas,
  rotuloDia,
  ultimoGroupJid,
} from "@/lib/caixa";
import type { MessageView } from "@/lib/data";
import { fundirMensagens } from "@/lib/dm-irmaos";
import { instanteLongo } from "@/lib/formatar-data";
import { Bubble } from "./chat/Bubble";
import { Composer } from "./chat/Composer";
import { type Contacts, numberFromJid } from "./chat/format";
import { liberarSugestao, SuggestionCard } from "./chat/SuggestionCard";
import { PresenceLine } from "./PresenceLine";
import { comportamentoDeRolagem } from "@/lib/movimento";
import { checarSessao, useRotas } from "./RotasPainel";
import { Avatar, Button, IconButton, Segmentado, cn, Icone } from "./ui";

function SeparadorDia({ iso, agora }: { iso: string; agora: number }) {
  return (
    <div className="mb-1 mt-6 flex items-center gap-3 font-mono text-[11px] font-medium leading-none text-fg-faint before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
      {rotuloDia(iso, agora)}
    </div>
  );
}

/** Send queue notice (interrupted or cancelled delivery), as a system line. */
function AvisoLine({ aviso }: { aviso: AvisoEntrega }) {
  return (
    <div
      className="mt-4 inline-flex max-w-full items-center gap-2 self-center rounded-full border border-line bg-surface px-3 py-1.5 text-center text-[12.5px] text-fg-dim"
      title={instanteLongo(aviso.ts)}
    >
      <Icone nome="alert" tamanho={14} className="shrink-0 text-warn" />
      {aviso.texto}
    </div>
  );
}

/** A call becomes a system line in the middle of the conversation, not a bubble. */
function CallLine({ m }: { m: MessageView }) {
  const call = m.call;
  if (!call) return null;
  const kind = call.isVideo ? "Video call" : "Voice call";
  const outcomeLabel: Record<string, string> = {
    missed: "missed",
    accepted: "answered",
    rejected: "declined",
    ongoing: "ongoing",
  };
  const outcome = outcomeLabel[call.outcome] ?? call.outcome;
  const missed = call.outcome === "missed";
  const who = m.senderName && m.senderName !== "desconhecido" ? ` from ${m.senderName}` : "";
  return (
    <div
      className="mt-4 inline-flex items-center gap-2 self-center rounded-full border border-line bg-surface px-3 py-1.5 text-center text-[12.5px] text-fg-dim"
      title={instanteLongo(m.timestamp)}
    >
      <Icone nome={call.isVideo ? "video" : "call"} tamanho={14} className={missed ? "text-danger" : "text-fg-faint"} />
      {kind}
      {who} {outcome}
    </div>
  );
}

// Time that MY last message must stay unanswered to suggest a follow-up.
// (Mirrors COPILOT_FOLLOWUP_AFTER_MIN on the server; the route revalidates.)
const FOLLOWUP_AFTER_MS = 60 * 60_000;

const ROTULO_TIPO: Record<string, string> = {
  audio: "Audio",
  image: "Image",
  video: "Video",
  gif: "GIF",
  document: "Document",
  sticker: "Sticker",
};

export interface CabecalhoConversa {
  avatarPath: string | null;
  tipo: "grupo" | "dm";
  /** How many people (besides the account itself) wrote in the conversation. */
  pessoas: number;
  /** Actions on the right: send mode, mute, resolve, panel. */
  acoes?: ReactNode;
}

export function Timeline({
  slug,
  groupName,
  messages: initial,
  total,
  agoraInicial,
  donoLogin = null,
  cabecalho,
  draft,
  onAbrirCopiloto,
}: {
  slug: string;
  groupName: string;
  messages: MessageView[];
  /** Real total of the chat (the initial list is just the final window, paginated). */
  total?: number;
  /** Server clock, so "hoje"/"ontem" come out the same on the server and in the browser. */
  agoraInicial: number;
  /** Owner login in the panel: separates "you through the panel" from someone on the team. */
  donoLogin?: string | null;
  cabecalho: CabecalhoConversa;
  /** Panel copilot draft for the composer. */
  draft?: { text: string; nonce: number } | null;
  /** The AI button in the composer opens the copilot when it is off in this chat. */
  onAbrirCopiloto?: () => void;
}) {
  const [messages, setMessages] = useState<MessageView[]>(initial);
  const [totalCount, setTotalCount] = useState(total ?? initial.length);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Is there more history above? (disappears when a pagination comes back empty or incomplete)
  const [hasMore, setHasMore] = useState((total ?? initial.length) > initial.length);
  const [teamIds, setTeamIds] = useState<Set<string>>(new Set());
  const [copilotOn, setCopilotOn] = useState(false);
  const [showJump, setShowJump] = useState(false);
  const [mediaFilter, setMediaFilter] = useState("all");
  const [filtroAberto, setFiltroAberto] = useState(false);
  // Explicit draft request (AI button): applies to the message that was last at the click.
  const [pedidoRascunho, setPedidoRascunho] = useState<{ id: string; n: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const rotas = useRotas();

  const filterOptions = useMemo(() => {
    const order = ["audio", "image", "video", "gif", "document", "sticker"] as const;
    const present = new Set(messages.map((m) => m.type));
    return [{ valor: "all", rotulo: "All" }, ...order.filter((t) => present.has(t)).map((t) => ({ valor: t, rotulo: ROTULO_TIPO[t] ?? t }))];
  }, [messages]);

  // One entry per id: the same message can arrive twice (initial load + refresh, merged DMs), and a
  // repeated id would give two React children with the same key.
  const shown = useMemo(() => {
    const vistos = new Set<string>();
    return messages.filter((m) => {
      if (mediaFilter !== "all" && m.type !== mediaFilter) return false;
      if (vistos.has(m.id)) return false;
      vistos.add(m.id);
      return true;
    });
  }, [messages, mediaFilter]);

  // Pinned to the end: while the person does not scroll up, whatever grows (image, audio, new message) keeps the end in view.
  // Only a gesture by the person (wheel, touch, key) releases the end; the scrolling the content
  // itself causes by growing does not count.
  const presoNoFim = useRef(true);
  const ultimoGesto = useRef(0);
  const conteudoRef = useRef<HTMLDivElement>(null);
  const marcarGesto = useCallback(() => {
    ultimoGesto.current = Date.now();
  }, []);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distancia = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distancia < 200) presoNoFim.current = true;
    else if (Date.now() - ultimoGesto.current < 1500) presoNoFim.current = false;
    setShowJump(distancia > 400);
  }, []);

  const jumpToBottom = useCallback(() => {
    presoNoFim.current = true;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: comportamentoDeRolagem() });
  }, []);

  // Paginates the history upward (as on WhatsApp), preserving the position.
  const loadOlder = useCallback(async () => {
    const first = messages.find((m) => m.type !== "call");
    if (!first || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = checarSessao(
        await fetch(rotas.mensagens(slug, { before: first.id, limit: 150 }), { cache: "no-store" }),
        rotas,
      );
      if (!res.ok) return;
      const older = (await res.json()) as MessageView[];
      if (older.length === 0) {
        setHasMore(false);
        return;
      }
      const el = scrollRef.current;
      const prevHeight = el?.scrollHeight ?? 0;
      setMessages((cur) => fundirMensagens([older, cur]));
      if (older.filter((m) => m.type !== "call").length < 150) setHasMore(false);
      // Re-anchors the scroll after the new block paints above.
      requestAnimationFrame(() => {
        if (el) el.scrollTop += el.scrollHeight - prevHeight;
      });
    } catch {
      /* network or restart: tries again on the next click */
    } finally {
      setLoadingOlder(false);
    }
  }, [messages, slug, loadingOlder, rotas]);

  // Ids of the initial load: only animates the entrance of what arrives later.
  const initialIds = useRef(new Set(initial.map((m) => m.id)));

  // Who is on the team (to mark and separate from the client).
  useEffect(() => {
    if (!rotas.recursos.time) return;
    fetch("/api/team", { cache: "no-store" })
      .then((r) => r.json())
      .then((cs: Array<{ id: string; ids?: string[]; role: string }>) =>
        setTeamIds(new Set(cs.filter((c) => c.role === "team").flatMap((c) => c.ids ?? [c.id]))),
      )
      .catch(() => {});
  }, [rotas]);

  // Copilot on in this chat: without it, no draft is requested.
  useEffect(() => {
    let alive = true;
    setCopilotOn(false);
    if (!rotas.recursos.copiloto) return;
    const ler = () =>
      fetch("/api/triage", { cache: "no-store" })
        .then((r) => r.json())
        .then((t: { copilot?: Record<string, boolean> }) => {
          if (alive) setCopilotOn(Boolean(t.copilot?.[slug]));
        })
        .catch(() => {});
    void ler();
    // The client panel turns the copilot on and off: follows without reloading.
    window.addEventListener("copiloto:mudou", ler);
    return () => {
      alive = false;
      window.removeEventListener("copiloto:mudou", ler);
    };
  }, [slug, rotas]);

  // Marks the conversation as seen on open and updates the queue (zeroes the unread).
  useEffect(() => {
    const v = rotas.visto(slug, new Date().toISOString());
    fetch(v.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(v.body),
    })
      .then((r) => {
        checarSessao(r, rotas);
        router.refresh();
      })
      .catch(() => {});
  }, [slug, router, rotas]);

  // Map of id → name (of who already sent a message) and the ids that are "you".
  const contacts = useMemo<Contacts>(() => {
    const names = new Map<string, string>();
    const mine = new Set<string>();
    for (const m of messages) {
      const num = numberFromJid(m.sender);
      if (num && !names.has(num)) names.set(num, m.senderName);
      if (num && m.fromMe) mine.add(num);
    }
    return { names, mine, team: teamIds };
  }, [messages, teamIds]);

  // AI deliveries in this conversation (owner panel only): number the bubbles and warn about what did not go out.
  const [eventos, setEventos] = useState<EventoEntrega[]>([]);
  const primeiraTs = messages[0]?.timestamp ?? "";
  useEffect(() => {
    if (rotas.modo !== "dono") return;
    let vivo = true;
    // One hour before the first loaded message: catches a delivery that started a little earlier.
    const desde = primeiraTs ? new Date(Date.parse(primeiraTs) - 3_600_000).toISOString() : "";
    const ler = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch(`/api/entregas/historico?slug=${encodeURIComponent(slug)}&desde=${encodeURIComponent(desde)}`, { cache: "no-store" });
        if (!res.ok) return;
        const d = (await res.json()) as { eventos?: EventoEntrega[] };
        if (vivo) setEventos(d.eventos ?? []);
      } catch {
        /* panel restarting: keeps what was there */
      }
    };
    void ler();
    const id = setInterval(ler, 10_000);
    return () => {
      vivo = false;
      clearInterval(id);
    };
  }, [slug, rotas, primeiraTs]);

  // Screen clock: starts on the server one (no hydration mismatch) and ticks every minute,
  // so "hoje"/"ontem" roll over and the follow-up matures without reloading.
  const [agora, setAgora] = useState(agoraInicial);
  useEffect(() => {
    setAgora(Date.now());
    const t = setInterval(() => setAgora(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Target of the automatic draft (one per turn; an old message never fires):
  //  - last RECEIVED message → suggest a reply;
  //  - last message MINE stalled for FOLLOWUP_AFTER_MS or more → suggest a follow-up.
  // The AI button asks again for the last message, even outside these rules.
  const suggest = useMemo<{ id: string; followup: boolean } | null>(() => {
    if (!copilotOn) return null;
    const last = messages[messages.length - 1];
    if (!last) return null;
    if (pedidoRascunho?.id === last.id) return { id: last.id, followup: Boolean(last.fromMe) };
    if (!last.fromMe) return { id: last.id, followup: false };
    const ageMs = agora - new Date(last.timestamp).getTime();
    if (ageMs < FOLLOWUP_AFTER_MS) return null;
    return { id: last.id, followup: true };
  }, [messages, copilotOn, agora, pedidoRascunho]);

  const pedirRascunho = useCallback(() => {
    if (!copilotOn) {
      onAbrirCopiloto?.();
      return;
    }
    const last = messages[messages.length - 1];
    if (!last) return;
    liberarSugestao(last.id);
    setPedidoRascunho((p) => ({ id: last.id, n: (p?.n ?? 0) + 1 }));
  }, [copilotOn, messages, onAbrirCopiloto]);

  // Fetches new messages every 3 s (the screen updates on its own). Only touches the state
  // when the response really changes: compares the raw body before parsing.
  const lastBodyRef = useRef<string>("");
  const poll = useCallback(async () => {
    try {
      const res = checarSessao(await fetch(rotas.mensagens(slug), { cache: "no-store" }), rotas);
      if (!res.ok) return;
      const body = await res.text();
      if (body === lastBodyRef.current) return;
      lastBodyRef.current = body;
      const tail = JSON.parse(body) as MessageView[];
      // Preserves the paginated history above and swaps only the tail (what came now, by id).
      setMessages((cur) => {
        const ids = new Set(tail.map((m) => m.id));
        const kept = cur.filter((m) => !ids.has(m.id));
        const firstTailTs = tail[0]?.timestamp ?? "";
        const older = kept.filter((m) => m.timestamp <= firstTailTs);
        const next = fundirMensagens([older, tail]);
        setTotalCount((t) => Math.max(t, next.length));
        return next;
      });
    } catch {
      /* collector or panel restarting */
    }
  }, [slug, rotas]);

  useEffect(() => {
    const id = setInterval(poll, 3000);
    return () => clearInterval(id);
  }, [poll]);

  // On opening or switching conversation, goes straight to the end and follows what grows afterwards.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls on open/switch
  useEffect(() => {
    const el = scrollRef.current;
    const conteudo = conteudoRef.current;
    if (!el || !conteudo) return;
    presoNoFim.current = true;
    el.scrollTop = el.scrollHeight;
    // Observes the content (an image loading, a new message) and the window itself
    // (the composer grows with the AI draft and shrinks the conversation area).
    const obs = new ResizeObserver(() => {
      if (presoNoFim.current) el.scrollTop = el.scrollHeight;
    });
    obs.observe(conteudo);
    obs.observe(el);
    return () => obs.disconnect();
  }, [slug]);

  const nomeDe = useCallback(
    (numero: string) => (cabecalho.tipo === "dm" ? groupName : (contacts.names.get(numero) ?? null)),
    [cabecalho.tipo, groupName, contacts],
  );

  const entregas = useMemo(() => ligarEntregas(messages, eventos, agora), [messages, eventos, agora]);

  // Messages and queue notices on a single line, in time order (the notices only in the full view).
  const itens = useMemo(() => {
    type Item = { tipo: "msg"; m: MessageView } | { tipo: "aviso"; a: AvisoEntrega };
    const lista: Item[] = shown.map((m) => ({ tipo: "msg", m }));
    if (mediaFilter !== "all" || entregas.avisos.length === 0 || shown.length === 0) return lista;
    const inicio = shown[0]?.timestamp ?? "";
    for (const a of entregas.avisos) if (a.ts >= inicio) lista.push({ tipo: "aviso", a });
    const ts = (i: Item) => (i.tipo === "msg" ? i.m.timestamp : i.a.ts);
    return lista.sort((x, y) => ts(x).localeCompare(ts(y)));
  }, [shown, entregas.avisos, mediaFilter]);

  // Who continues the previous message block and the label of each AI block.
  const blocos = useMemo(() => blocosDaConversa(itens, entregas.baloes, donoLogin), [itens, entregas.baloes, donoLogin]);

  const contagem = new Intl.NumberFormat("en-US").format(totalCount);
  const filtroAtivo = mediaFilter !== "all";

  return (
    <>
      <header className="flex min-h-16 shrink-0 items-center gap-3 border-b border-line bg-surface px-5 max-[860px]:gap-2 max-[860px]:px-3">
        <IconButton
          title="Back to the queue"
          aria-label="Back to the queue"
          onClick={() => router.push(rotas.caixa)}
          className="-ml-1 min-[861px]:hidden max-[860px]:h-10 max-[860px]:w-10"
        >
          <Icone nome="chev-l" />
        </IconButton>
        <Avatar
          nome={groupName}
          tipo={cabecalho.tipo}
          fotoUrl={cabecalho.avatarPath ? rotas.midia(cabecalho.avatarPath) : null}
          tamanho="md"
        />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[16px] font-semibold leading-tight tracking-[-0.01em] text-fg">{groupName}</h2>
          <div className="truncate text-[12.5px] text-fg-faint">
            {cabecalho.tipo === "dm"
              ? "direct conversation"
              : `group · ${cabecalho.pessoas} ${cabecalho.pessoas === 1 ? "person" : "people"}`}
            {" · "}
            <PresenceLine
              slug={slug}
              nomeDe={nomeDe}
              fallback={
                <span>
                  <span className="font-mono tabular-nums">{contagem}</span> {totalCount === 1 ? "mensagem" : "mensagens"}
                </span>
              }
            />
          </div>
        </div>
        {filterOptions.length > 1 && (
          <IconButton
            size="sm"
            title="Show only one media type"
            aria-label="Show only one media type"
            aria-pressed={filtroAberto || filtroAtivo}
            active={filtroAberto || filtroAtivo}
            onClick={() => setFiltroAberto((v) => !v)}
            className="max-[860px]:hidden"
          >
            <Icone nome="filter" />
          </IconButton>
        )}
        {cabecalho.acoes}
      </header>

      {(filtroAberto || filtroAtivo) && filterOptions.length > 1 && (
        <div className="flex shrink-0 items-center gap-3 border-b border-line bg-surface px-5 py-2 max-[860px]:px-3">
          <Segmentado rotulo="Message type" valor={mediaFilter} aoMudar={setMediaFilter} opcoes={filterOptions} />
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          onWheel={marcarGesto}
          onTouchMove={marcarGesto}
          onKeyDown={marcarGesto}
          onPointerDown={marcarGesto}
          className="min-h-0 flex-1 overflow-y-auto bg-bg px-7 pb-7 pt-2 [overflow-anchor:none] max-[860px]:px-4 max-[860px]:pb-5 max-[860px]:pt-1"
        >
          <div ref={conteudoRef} className="mx-auto flex max-w-[720px] flex-col">
            {hasMore && mediaFilter === "all" && shown.length > 0 && (
              <div className="mt-4 flex justify-center">
                <Button variant="ghost" size="sm" onClick={loadOlder} disabled={loadingOlder}>
                  {loadingOlder ? "Loading…" : (
                    <>
                      Load earlier
                      <span className="font-mono tabular-nums text-fg-faint">{new Intl.NumberFormat("en-US").format(Math.max(0, totalCount - messages.length))}</span>
                    </>
                  )}
                </Button>
              </div>
            )}
            {shown.length === 0 ? (
              <p className="mt-16 text-center text-[13.5px] text-fg-faint">
                {mediaFilter === "all" ? "No messages captured in this conversation yet." : "Nothing of this type in the loaded messages."}
              </p>
            ) : (
              itens.map((item, i) => {
                const anterior = itens[i - 1];
                const tsAnterior = anterior ? (anterior.tipo === "msg" ? anterior.m.timestamp : anterior.a.ts) : null;
                const ts = item.tipo === "msg" ? item.m.timestamp : item.a.ts;
                const novoDia = !tsAnterior || chaveDia(tsAnterior) !== chaveDia(ts);
                if (item.tipo === "aviso") {
                  return (
                    <Fragment key={`aviso-${item.a.ticket}`}>
                      {novoDia && <SeparadorDia iso={ts} agora={agora} />}
                      <AvisoLine aviso={item.a} />
                    </Fragment>
                  );
                }
                const m = item.m;
                return (
                  <Fragment key={m.id}>
                    {novoDia && <SeparadorDia iso={m.timestamp} agora={agora} />}
                    {m.type === "call" && m.call ? (
                      <CallLine m={m} />
                    ) : (
                      <Bubble
                        slug={slug}
                        m={m}
                        contacts={contacts}
                        autoria={autoria(m, donoLogin, Boolean(entregas.baloes[m.id]))}
                        entrega={blocos.rotulos[m.id]}
                        continua={!novoDia && blocos.continua.has(m.id)}
                        direta={cabecalho.tipo === "dm"}
                        fresh={!initialIds.current.has(m.id)}
                      />
                    )}
                  </Fragment>
                );
              })
            )}
          </div>
        </div>

        {showJump && (
          <button
            type="button"
            onClick={jumpToBottom}
            aria-label="Scroll to the end"
            className={cn(
              "pop-in absolute bottom-4 right-5 grid h-10 w-10 place-items-center rounded-full border border-line bg-surface text-fg-dim [box-shadow:var(--float)] transition-colors hover:text-fg",
            )}
          >
            <Icone nome="download" tamanho={18} />
          </button>
        )}
      </div>

      <Composer
        slug={slug}
        nome={groupName}
        groupJid={ultimoGroupJid(messages)}
        onSent={poll}
        draft={draft}
        onPedirRascunho={rotas.recursos.copiloto ? pedirRascunho : undefined}
        rascunho={
          suggest
            ? (usar) => (
                <SuggestionCard
                  key={`${suggest.id}-${pedidoRascunho?.n ?? 0}`}
                  slug={slug}
                  messageId={suggest.id}
                  followup={suggest.followup}
                  onUseDraft={usar}
                />
              )
            : undefined
        }
      />
    </>
  );
}
