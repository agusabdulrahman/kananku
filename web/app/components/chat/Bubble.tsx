"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";
import { corDoMatiz, matizDoNome } from "@/lib/aparencia";
import { type Autoria, agruparReacoes, horaCurta } from "@/lib/caixa";
import type { MessageView, PollView } from "@/lib/data";
import { instanteLongo } from "@/lib/formatar-data";
import { type ResultadoCopia, copiarTexto, duracaoAvisoMs, textoCopia } from "@/lib/copiar-texto";
import { descricaoImagem } from "@/lib/midia-imagem";
import { reduzirMovimento } from "@/lib/movimento";
import { LiveAudio } from "../LiveAudio";
import { checarSessao, useRotas } from "../RotasPainel";
import { Avatar, Button, cn, ScanShimmer, Icone } from "../ui";
import { baseName, type Contacts, numberFromJid, renderMentions, senderLabel } from "./format";

/* Message bubble and satellites (actions, receipts, poll, media, transcription).
   This file owns everything that draws ONE message of the conversation. */

const QUICK_REACTIONS = ["👍", "❤️", "😂", "🙏", "✅"];

/** Identity color of the sender (border and background of the own bubble, icon and name). */
const EDGE: Record<Autoria["id"], string> = {
  celular: "var(--color-id-celular)",
  web: "var(--color-id-celular)",
  voce: "var(--color-id-celular)",
  painel: "var(--color-id-painel)",
  equipe: "var(--color-id-equipe)",
  ia: "var(--color-id-ia)",
  meta: "var(--color-id-ia)",
};

const ICONE_AUTORIA: Partial<Record<Autoria["id"], "phone" | "monitor" | "spark">> = {
  celular: "phone",
  web: "monitor",
  painel: "monitor",
  ia: "spark",
  meta: "spark",
};

/** Bar that appears on bubble hover: quick react and copy. */
function MessageActions({ slug, m, mine }: { slug: string; m: MessageView; mine: boolean }) {
  const rotas = useRotas();
  const [copia, setCopia] = useState<ResultadoCopia | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function copiar() {
    const r = await copiarTexto(m.text, typeof navigator !== "undefined" ? navigator.clipboard : undefined);
    setCopia(r);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopia(null), duracaoAvisoMs(r));
  }
  async function react(emoji: string) {
    try {
      const p = rotas.reagir(slug, m, emoji);
      checarSessao(
        await fetch(p.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(p.body),
        }),
        rotas,
      );
    } catch {
      /* coletor offline: ignora */
    }
  }

  return (
    <div
      className={cn(
        "absolute -top-3.5 z-10 flex items-center gap-0.5 rounded-full border border-line bg-surface px-1 py-0.5 opacity-0 [box-shadow:var(--shadow-pop)] transition-opacity group-hover:opacity-100 focus-within:opacity-100",
        // On the side opposite the writer name, so as not to cover it.
        mine ? "left-2" : "right-2",
        // With copy feedback, the bar stays visible until the notice disappears, even with the pointer outside.
        copia && "opacity-100",
      )}
    >
      {QUICK_REACTIONS.map((e) => (
        <button
          key={e}
          type="button"
          onClick={() => react(e)}
          title={`Reagir com ${e}`}
          aria-label={`Reagir com ${e}`}
          className="rounded-full px-1 text-sm leading-none transition-transform hover:scale-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 motion-reduce:hover:scale-100"
        >
          {e}
        </button>
      ))}
      {m.text && (
        <button
          type="button"
          onClick={() => void copiar()}
          title={copia === "copiado" ? "Copiado" : "Copiar texto"}
          aria-label={copia === "copiado" ? "Copiado" : "Copiar texto"}
          className={cn(
            "ml-0.5 grid h-6 w-6 place-items-center rounded-full text-fg-dim transition-colors hover:bg-elevated hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
            copia === "copiado" && "text-accent",
          )}
        >
          <Icone nome={copia === "copiado" ? "check" : "copy"} tamanho={13} />
        </button>
      )}
      {copia && (
        <span role="status" className="px-1 text-[11.5px] whitespace-nowrap text-fg-dim">
          {textoCopia(copia)}
        </span>
      )}
    </div>
  );
}

/** ✓ sent · ✓✓ delivered · ✓✓ in accent = read (in a group, the popover says by whom). */
function ReceiptMark({
  r,
}: {
  r: { status: string; readBy: number; deliveredBy: number; readByNames?: string[] };
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);

  const read = r.status === "read";
  const names: string[] = r.readByNames ?? [];
  const canOpen = read && r.readBy > 0;

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function onPointer(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const label = read
    ? `lida${r.readBy > 0 ? ` por ${r.readBy}` : ""}`
    : r.status === "delivered"
      ? `entregue${r.deliveredBy > 0 ? ` a ${r.deliveredBy}` : ""}`
      : "enviada";
  const icone = <Icone nome={r.status === "sent" ? "check" : "check2"} tamanho={13} />;

  if (!canOpen) {
    return (
      <span className={cn("inline-flex align-[-3px]", read ? "text-accent" : "text-fg-mute")} title={label} role="img" aria-label={label}>
        {icone}
      </span>
    );
  }

  return (
    <span className="relative inline-flex align-[-3px]">
      <button
        ref={ref}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-0.5 rounded text-accent transition-opacity hover:opacity-75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
      >
        {icone}
        <span className="text-[10px]">{r.readBy}</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Lida por"
          className="absolute bottom-full right-0 z-50 mb-1.5 min-w-[140px] max-w-[220px] rounded-control border border-line bg-surface px-3 py-2 text-left font-sans [box-shadow:var(--float)]"
        >
          <p className="mb-1.5 text-[12px] font-medium text-fg-faint">Lida por</p>
          <ul className="space-y-0.5">
            {names.length > 0 ? (
              names.map((name) => (
                <li key={name} className="truncate text-[12.5px] text-fg">
                  {name}
                </li>
              ))
            ) : (
              <li className="text-[12.5px] text-fg-dim">
                {r.readBy} {r.readBy === 1 ? "pessoa" : "pessoas"}
              </li>
            )}
          </ul>
        </div>
      )}
    </span>
  );
}

/** Poll: question, one bar per option with the count and the total below. */
function PollCard({ poll }: { poll: PollView }) {
  const max = Math.max(1, ...poll.options.map((o) => o.votes));
  const leadIdx = poll.options.reduce((best, o, i) => (o.votes > (poll.options[best]?.votes ?? -1) ? i : best), 0);
  return (
    <div className="w-[clamp(240px,60vw,360px)] max-w-full">
      <div className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-fg-faint">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="text-accent" aria-hidden>
          <path d="M18 20V10M12 20V4M6 20v-6" />
        </svg>
        Enquete{poll.multiSelect ? ", várias respostas" : ""}
      </div>
      <p className="mb-2.5 font-medium leading-snug text-fg">{poll.question}</p>
      <ul className="space-y-1.5">
        {poll.options.map((o, i) => {
          const pct = poll.totalVotes > 0 ? Math.round((o.votes / poll.totalVotes) * 100) : 0;
          const lead = o.votes > 0 && i === leadIdx;
          return (
            <li
              key={o.text}
              title={o.voters.length ? `Votos: ${o.voters.join(", ")}` : undefined}
              className="relative overflow-hidden rounded-control border border-line bg-surface-2"
            >
              <span
                aria-hidden
                className={cn("absolute inset-y-0 left-0 transition-[width] duration-500 motion-reduce:transition-none", lead ? "bg-accent-soft" : "bg-elevated")}
                style={{ width: `${(o.votes / max) * 100}%` }}
              />
              <div className="relative flex items-center justify-between gap-2 px-2.5 py-1.5">
                <span className="truncate text-[13px] text-fg">{o.text}</span>
                <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-fg-dim">
                  {o.votes}
                  {poll.totalVotes > 0 && <span className="ml-1 text-fg-faint">{pct}%</span>}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex items-center gap-2 text-[12px] text-fg-faint">
        <span>
          <span className="font-mono tabular-nums">{poll.totalVotes}</span> {poll.totalVotes === 1 ? "voto" : "votos"}
        </span>
        {poll.youVoted && <span className="rounded-tag bg-accent-soft px-1.5 text-accent">você votou</span>}
      </div>
    </div>
  );
}

/** Line of who wrote it, above the bubble. */
function QuemEscreveu({
  m,
  mine,
  autoria,
  entrega,
  contacts,
}: {
  m: MessageView;
  mine: boolean;
  autoria: Autoria | null;
  entrega?: { texto: string; ticket: string };
  contacts: Contacts;
}) {
  if (mine && autoria) {
    const icone = ICONE_AUTORIA[autoria.id];
    const via = entrega && autoria.id === "ia" ? entrega.texto : autoria.via;
    return (
      <div className="mx-0.5 mb-1.5 flex items-center gap-1.5 text-[12.5px] text-fg-faint">
        <span className="inline-flex items-center gap-[5px] font-semibold" style={{ color: EDGE[autoria.id] }}>
          {autoria.id === "equipe" ? (
            <Avatar nome={autoria.quem} tipo="dm" tamanho="xs" />
          ) : (
            icone && <Icone nome={icone} tamanho={13} />
          )}
          {autoria.quem}
        </span>
        {via && <span title={entrega ? `Entrega ${entrega.ticket}` : undefined}>{via}</span>}
      </div>
    );
  }
  const time = contacts.team.has(numberFromJid(m.sender));
  return (
    <div className="mx-0.5 mb-1.5 flex items-center gap-1.5 text-[12.5px] text-fg-faint">
      <b
        className="font-semibold"
        style={{ color: `color-mix(in srgb, ${corDoMatiz(matizDoNome(m.senderName))} var(--ink-mix), var(--color-fg))` }}
      >
        {m.senderName}
      </b>
      {time && <span>do time</span>}
    </div>
  );
}

export function Bubble({
  slug,
  m,
  contacts,
  autoria,
  entrega,
  continua = false,
  direta = false,
  fresh = false,
}: {
  slug: string;
  m: MessageView;
  contacts: Contacts;
  /** Who wrote it, when the message is from the account itself. */
  autoria: Autoria | null;
  /** Block of bubbles of an AI delivery ("1–3 de 3 balões"), at the start of the block. */
  entrega?: { texto: string; ticket: string };
  /** Same author as the previous one a moment ago: no avatar or name, tucked against it. */
  continua?: boolean;
  /** Direct conversation: whoever writes on the other side is always the same person, no avatar or name. */
  direta?: boolean;
  fresh?: boolean;
}) {
  const mine = m.fromMe === true;
  const edge = autoria ? EDGE[autoria.id] : undefined;
  const reacoes = agruparReacoes(m.reactions);
  const celular = autoria?.id === "celular" || autoria?.id === "web" || autoria?.id === "voce";

  const corpo = (
    <div
      style={edge ? ({ "--edge": edge } as CSSProperties) : undefined}
      className={cn(
        "group relative min-w-0 max-w-full rounded-[12px] border px-3.5 py-2.5 text-[14px] leading-[1.55] text-fg",
        mine
          ? cn(
              "border-[color-mix(in_srgb,var(--edge)_26%,var(--color-surface))]",
              celular
                ? "bg-[color-mix(in_srgb,var(--edge)_9%,var(--color-surface))]"
                : "bg-[color-mix(in_srgb,var(--edge)_13%,var(--color-surface))]",
              !continua && "rounded-tr-[4px]",
            )
          : cn("border-line bg-bubble-their", !continua && "rounded-tl-[4px]"),
      )}
    >
      <MessageActions slug={slug} m={m} mine={mine} />
      {m.deleted ? (
        <p className="italic text-fg-faint">Mensagem apagada</p>
      ) : (
        <>
          {m.quotedText && (
            <div className="mb-2 line-clamp-4 break-words rounded-[6px] bg-[color-mix(in_srgb,var(--color-fg)_4%,transparent)] px-2.5 py-1.5 text-[13px] text-fg-dim shadow-[inset_2px_0_0_var(--color-line-2)]">
              {senderLabel(m.quotedSender, contacts) && (
                <b className="block text-[12px] font-semibold text-fg">{senderLabel(m.quotedSender, contacts)}</b>
              )}
              {renderMentions(m.quotedText, contacts)}
            </div>
          )}
          <Media slug={slug} m={m} />
          {m.type === "poll" && m.poll ? (
            <PollCard poll={m.poll} />
          ) : (
            m.text && <span className="whitespace-pre-wrap break-words">{renderMentions(m.text, contacts)}</span>
          )}
        </>
      )}
      <span
        className="float-right ml-3 mt-2 inline-flex items-center gap-1 font-mono text-[11px] leading-none tabular-nums text-fg-faint"
        title={instanteLongo(m.timestamp)}
      >
        {m.edited && !m.deleted && <span className="font-sans">editada</span>}
        {horaCurta(m.timestamp)}
        {mine && m.receipt && !m.deleted && <ReceiptMark r={m.receipt} />}
      </span>
    </div>
  );

  const rodape = reacoes.length > 0 && (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {reacoes.map((r) => (
        <span
          key={r.emoji}
          title={r.quem.join(", ")}
          className="inline-flex h-[22px] items-center gap-1 rounded-full border border-line bg-surface px-2 text-[12px]"
        >
          {r.emoji}
          {r.n > 1 && <span className="font-mono text-[11px] tabular-nums text-fg-dim">{r.n}</span>}
        </span>
      ))}
    </div>
  );

  if (mine) {
    return (
      <div className={cn("flex max-w-[76%] flex-col items-end self-end max-[860px]:max-w-[92%]", continua ? "mt-1" : "mt-4", fresh && "msg-in")}>
        {!continua && <QuemEscreveu m={m} mine autoria={autoria} entrega={entrega} contacts={contacts} />}
        {corpo}
        {rodape}
      </div>
    );
  }
  if (direta) {
    return (
      <div className={cn("flex max-w-[76%] flex-col items-start self-start max-[860px]:max-w-[92%]", continua ? "mt-1" : "mt-4", fresh && "msg-in")}>
        {corpo}
        {rodape}
      </div>
    );
  }
  return (
    <div className={cn("flex max-w-[76%] items-start gap-2.5 self-start max-[860px]:max-w-[92%]", continua ? "mt-1" : "mt-4", fresh && "msg-in")}>
      {continua ? <span className="w-7 shrink-0" aria-hidden /> : <Avatar nome={m.senderName} tipo="dm" tamanho="sm" className="mt-px" />}
      <div className="flex min-w-0 flex-col items-start">
        {!continua && <QuemEscreveu m={m} mine={false} autoria={null} contacts={contacts} />}
        {corpo}
        {rodape}
      </div>
    </div>
  );
}

/** An image that did not reach this panel becomes a notice in place of the broken frame. */
function Imagem({ src, alt, className }: { src: string; alt: string; className: string }) {
  const [falhou, setFalhou] = useState(false);
  if (falhou) {
    return (
      <div className="mb-2 flex aspect-video w-[320px] max-w-full items-end rounded-[8px] border border-line bg-elevated px-2 py-1.5 font-mono text-[11px] text-fg-faint">
        imagem indisponível neste painel
      </div>
    );
  }
  return (
    <a
      href={src}
      target="_blank"
      rel="noreferrer"
      aria-label={`Abrir em tamanho original (nova aba): ${alt}`}
      className="block w-fit max-w-full rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        // The error may arrive before hydration, when onError does not exist yet.
        ref={(img) => {
          if (img?.complete && img.naturalWidth === 0 && img.currentSrc) setFalhou(true);
        }}
        onError={() => setFalhou(true)}
        className={className}
      />
    </a>
  );
}

const MIDIA_SEM_ARQUIVO: Record<string, string> = {
  audio: "áudio",
  image: "imagem",
  video: "vídeo",
  gif: "GIF",
  sticker: "figurinha",
  document: "documento",
};

/**
 * Looping GIF; with reduced motion it does not play on its own and shows the controls.
 * Starts "reduced" (same HTML on the server and in the 1st render) and only releases autoplay
 * after mount, when the preference has been read: whoever does not reduce sees the GIF play
 * right after loading; whoever reduces never sees the GIF play.
 */
function GifVideo({ src }: { src: string }) {
  const [reduzir, setReduzir] = useState(true);
  useEffect(() => setReduzir(reduzirMovimento()), []);
  // biome-ignore lint/a11y/useMediaCaption: a GIF has no caption or audio
  return <video src={src} controls={reduzir} autoPlay={!reduzir} loop={!reduzir} muted playsInline className="mb-2 w-[280px] max-w-full rounded-[8px] border border-line" />;
}

function Media({ slug, m }: { slug: string; m: MessageView }) {
  const rotas = useRotas();
  if (!m.mediaPath) {
    // Media that did not reach this panel and came without a caption: says what it was, instead of an empty bubble.
    const tipo = MIDIA_SEM_ARQUIVO[m.type];
    return tipo && !m.text ? <span className="italic text-fg-faint">{tipo} indisponível</span> : null;
  }
  const src = rotas.midia(m.mediaPath);

  switch (m.type) {
    case "audio":
      return (
        <div className="mb-1">
          <LiveAudio src={src} />
          <Transcribe slug={slug} mediaPath={m.mediaPath} initial={m.transcript} />
        </div>
      );
    case "video":
      return (
        <div className="mb-2">
          {/* biome-ignore lint/a11y/useMediaCaption: a client video has no caption */}
          <video controls preload="none" src={src} className="w-[320px] max-w-full rounded-[8px] border border-line" />
          <Transcribe slug={slug} mediaPath={m.mediaPath} initial={m.transcript} />
        </div>
      );
    case "gif":
      return (
        <GifVideo src={src} />
      );
    case "image":
      return <Imagem src={src} alt={descricaoImagem(m.type, m.text, m.senderName)} className="mb-2 w-[320px] max-w-full rounded-[8px] border border-line" />;
    case "sticker":
      return <Imagem src={src} alt={descricaoImagem(m.type, m.text, m.senderName)} className="h-28 w-28 object-contain" />;
    case "document":
      return (
        <div className="mb-2 space-y-1.5">
          <a
            href={src}
            target="_blank"
            rel="noreferrer"
            className="flex max-w-[320px] items-center gap-2 rounded-control border border-line bg-surface px-2.5 py-2 text-[13px] transition-colors hover:border-line-2"
          >
            <Icone nome="doc" className="shrink-0 text-fg-faint" />
            <span className="truncate text-info">{baseName(m.mediaPath)}</span>
          </a>
          <ReadDoc slug={slug} mediaPath={m.mediaPath} />
        </div>
      );
    default:
      return null;
  }
}

function ReadDoc({ slug, mediaPath }: { slug: string; mediaPath: string }) {
  const rotas = useRotas();
  const [doc, setDoc] = useState<{ text: string; pages?: number; note?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setLoading(true);
    setError(null);
    try {
      const p = rotas.documento(slug, mediaPath);
      const res = checarSessao(
        await fetch(p.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(p.body),
        }),
        rotas,
      );
      const data = (await res.json()) as { text?: string; pages?: number; note?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? "falha ao ler documento");
      setDoc({ text: data.text ?? "", pages: data.pages, note: data.note });
    } catch (e) {
      setError(e instanceof Error ? e.message : "erro");
    } finally {
      setLoading(false);
    }
  }

  if (doc) {
    return (
      <div className="reveal mt-2 border-t border-dashed border-line-2 pt-2.5 text-[13px] text-fg-dim">
        <div className="mb-1 text-[12px] font-medium text-fg-faint">
          Conteúdo do documento{doc.pages ? `, ${doc.pages} pág.` : ""}
        </div>
        {doc.note && <p className="mb-1 text-[12px] text-accent">{doc.note}</p>}
        {doc.text && <p className="max-h-72 overflow-y-auto whitespace-pre-wrap">{doc.text}</p>}
      </div>
    );
  }
  if (loading) return <ScanShimmer lines={2} className="w-full max-w-sm" />;
  return (
    <div className="flex items-center gap-2">
      <Button variant="ghost" size="sm" onClick={run}>
        Ler conteúdo
      </Button>
      {error && <span className="text-[12px] text-danger">{error}</span>}
    </div>
  );
}

const TRANSCRICAO_CURTA = 220;

function Transcribe({
  slug,
  mediaPath,
  initial,
}: {
  slug: string;
  mediaPath: string;
  initial: string | null;
}) {
  const rotas = useRotas();
  const [transcript, setTranscript] = useState<string | null>(initial);
  const [inteira, setInteira] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setLoading(true);
    setError(null);
    try {
      const p = rotas.transcrever(slug, mediaPath);
      const res = checarSessao(
        await fetch(p.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(p.body),
        }),
        rotas,
      );
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? "falha na transcrição");
      setTranscript(data.text ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "erro");
    } finally {
      setLoading(false);
    }
  }

  const base = "mt-2.5 border-t border-dashed border-line-2 pt-2.5 text-[13px] leading-relaxed text-fg-dim";
  if (transcript) {
    const longa = transcript.length > TRANSCRICAO_CURTA;
    return (
      <div className={cn(base, "reveal")}>
        <p className="whitespace-pre-wrap">
          {longa && !inteira ? `${transcript.slice(0, TRANSCRICAO_CURTA).trimEnd()}… ` : `${transcript} `}
          {longa && (
            <button type="button" onClick={() => setInteira((v) => !v)} className="text-[12.5px] font-medium text-accent hover:underline">
              {inteira ? "ver menos" : "ver tudo"}
            </button>
          )}
        </p>
      </div>
    );
  }
  if (loading) return <ScanShimmer lines={2} className="mt-2.5 w-full max-w-sm" />;
  return (
    <div className={base}>
      <button type="button" onClick={run} className="text-[12.5px] font-medium text-accent hover:underline">
        Transcrever
      </button>
      {error && <span className="ml-2 text-[12px] text-danger">{error}</span>}
    </div>
  );
}
