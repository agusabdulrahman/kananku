import Link from "next/link";
import { Fragment } from "react";
import { type EstadoIa, type LinhaFila, quandoCurto } from "@/lib/caixa";
import { AnelEspera, Avatar, Badge, Contador, Etiqueta, cn, Icone } from "../ui";

/** AI state on the row: the label in text and the numbers in mono ("entregando 1/2"). */
export function EstadoDaIa({ ia, className }: { ia: EstadoIa; className?: string }) {
  const partes: Array<[string, boolean]> =
    ia.tipo === "entregando"
      ? [["delivering", false], [`${ia.atual}/${ia.total}`, true]]
      : ia.tipo === "agendado"
        ? [["scheduled", false], [ia.hora, true]]
        : [["awaiting your OK", false]];
  const titulo =
    ia.tipo === "entregando"
      ? `The AI is delivering the reply: ${ia.enviados} of ${ia.total} ${ia.total === 1 ? "bubble sent" : "bubbles sent"}`
      : ia.tipo === "agendado"
        ? `AI reply scheduled: starts typing at ${ia.hora}`
        : `Triage prepared a question for the client; reply "ok ${ia.n}" on your WhatsApp to send it`;
  return (
    <span title={titulo} className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] font-medium leading-none text-id-ia", className)}>
      <Icone nome="spark" tamanho={14} />
      {partes.map(([t, num], i) => (
        <Fragment key={t}>
          {i > 0 && " "}
          <span className={num ? "font-mono tabular-nums" : undefined}>{t}</span>
        </Fragment>
      ))}
    </span>
  );
}

/**
 * One queue row: avatar, name with a tag (or "menção"), wait or
 * AI state, "Fulano: texto" preview and unread. The open conversation gets the
 * accent bar; the keyboard cursor row gets the hover background.
 */
export function InboxItem({
  linha,
  href,
  fotoUrl,
  agoraMs,
  atual = false,
  cursor = false,
  onCursor,
}: {
  linha: LinhaFila;
  href: string;
  fotoUrl: string | null;
  agoraMs: number;
  /** Conversation open now. */
  atual?: boolean;
  /** Row where the J/K cursor is. */
  cursor?: boolean;
  onCursor?: () => void;
}) {
  // Asks for attention (wait, AI or unread): strong name. The rest stays lighter.
  const lida = linha.naoLidas === 0 && !linha.esperaDesde && !linha.ia;
  return (
    <Link
      href={href}
      data-nav-item
      data-slug={linha.slug}
      aria-current={atual ? "page" : undefined}
      onMouseMove={onCursor}
      className={cn(
        "relative grid w-full grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-[3px] border-b border-line px-5 py-3.5 text-left text-[14px] leading-normal text-fg outline-none transition-colors max-[860px]:px-4",
        "focus-visible:shadow-[inset_0_0_0_2px_var(--color-accent)]",
        atual
          ? "bg-selected before:absolute before:inset-y-2.5 before:left-0 before:w-0.5 before:rounded-r-sm before:bg-accent"
          : cursor
            ? "bg-elevated"
            : "hover:bg-surface-2",
      )}
    >
      <Avatar nome={linha.nome} tipo={linha.tipo} fotoUrl={fotoUrl} tamanho="lg" className="row-span-2" />
      <span className="flex min-w-0 items-center gap-1.5">
        <b className={cn("truncate", lida ? "font-medium text-fg-dim" : "font-semibold text-fg")}>{linha.nome}</b>
        {linha.mencao ? (
          <Badge variant="accent" className="h-5 shrink-0 px-1.5 text-[11.5px]">
            mention
          </Badge>
        ) : (
          linha.etiqueta && <Etiqueta nome={linha.etiqueta} tamanho="sm" className="shrink-0" />
        )}
        {linha.aguardaOk !== null && (
          <span
            title={`Triage prepared a question for the client; reply "ok ${linha.aguardaOk}" on your WhatsApp to send it`}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11.5px] font-medium text-id-ia"
          >
            <Icone nome="spark" tamanho={12} />
            awaiting your OK
          </span>
        )}
      </span>
      <span className="flex items-center justify-self-end gap-1.5">
        {linha.ia ? (
          <EstadoDaIa ia={linha.ia} />
        ) : linha.esperaDesde ? (
          <AnelEspera ms={Math.max(0, agoraMs - Date.parse(linha.esperaDesde))} />
        ) : (
          <>
            {linha.silenciada && <Icone nome="mute" tamanho={13} className="text-fg-mute" aria-label="Muted" />}
            <span className="font-mono text-[11.5px] tabular-nums text-fg-faint">{quandoCurto(linha.ultimaEm, agoraMs)}</span>
          </>
        )}
      </span>
      <span className="col-start-2 truncate text-[13px] text-fg-dim">
        {linha.previa ? (
          <>
            {linha.previa.de && <span className="text-fg-faint">{linha.previa.de}: </span>}
            {linha.previa.texto}
          </>
        ) : (
          <span className="text-fg-faint">no messages</span>
        )}
      </span>
      <Contador n={linha.naoLidas} destaque={linha.mencao} className="col-start-3 justify-self-end" />
    </Link>
  );
}
