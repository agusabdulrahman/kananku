"use client";

import { Avatar, Card, cn, Icone } from "@/app/components/ui";
import { hhmm, minutosBrt } from "@/lib/agenda-semana";
import { tipoPeloSlug } from "@/lib/aparencia";
import type { DadosHoje } from "@/lib/hoje-atual";
import { agendaDoDia, ordenarTickets } from "@/lib/hoje";
import { rotasPainel } from "@/lib/rotas-painel";
import { LinkBotao, LinkRodape } from "./LinkBotao";
import { Linha, Texto, Vazio } from "./pecas";
import { useHoje } from "./ProvedorHoje";

const rotas = rotasPainel("dono");
/** Agenda rows that fit in the card, below the day strip. */
const ITENS_AGENDA = 4;
const TICKETS_VISIVEIS = 3;

function hora(ms: number): string {
  return hhmm(minutosBrt(ms));
}

/** The day from 8 to 20 h with the appointments and the now marker, and the day list. */
export function CardAgenda() {
  const { agoraMs, agenda } = useHoje();
  const dia = agenda.tipo === "ok" ? agendaDoDia(agenda.eventos, agoraMs, ITENS_AGENDA) : null;
  return (
    <Card
      largura="p"
      altura="padrao"
      icone={<Icone nome="cal" />}
      titulo="Today's calendar"
      meta={<span className="font-mono tabular-nums">now {hora(agoraMs)}</span>}
      rodape={
        <>
          <span>
            Google Calendar
            {dia && dia.restantes > 0 && <span className="font-mono tabular-nums"> · {dia.restantes} more</span>}
          </span>
          <LinkRodape href="/agenda">Open calendar</LinkRodape>
        </>
      }
    >
      {agenda.tipo === "carregando" && <Vazio titulo="Loading calendar…" />}
      {agenda.tipo === "nao-configurada" && (
        <Vazio titulo="Calendar not configured">The server is missing Google credentials to enable the calendar.</Vazio>
      )}
      {agenda.tipo === "desconectada" && (
        <Vazio titulo="Google Calendar disconnected">
          <p className="mb-3">Connect your account to see today's events here.</p>
          <LinkBotao href="/agenda" tamanho="sm">
            Connect calendar
          </LinkBotao>
        </Vazio>
      )}
      {agenda.tipo === "erro" && <Vazio titulo="Calendar unavailable">{agenda.mensagem}</Vazio>}
      {dia && (
        <>
          <div
            role="img"
            aria-label={`Day from ${dia.inicioH} to ${dia.fimH} with ${dia.blocos.length} ${dia.blocos.length === 1 ? "event" : "events"}; it is now ${hora(agoraMs)}`}
            className="relative mb-2.5 mt-0.5 h-[30px] rounded-[6px] bg-surface-2 shadow-[inset_0_0_0_1px_var(--color-line)]"
          >
            {dia.blocos.map((b) => (
              <span
                key={b.chave}
                className="absolute inset-y-[5px] rounded-[3px]"
                style={{
                  left: `${b.esquerda}%`,
                  width: `${b.largura}%`,
                  background: `color-mix(in srgb, ${b.cor} ${b.passado ? 22 : 55}%, var(--color-surface))`,
                }}
              />
            ))}
            {dia.agora !== null && (
              <span className="absolute -inset-y-[3px] -ml-px w-0.5 rounded-[1px] bg-danger" style={{ left: `${dia.agora}%` }} />
            )}
          </div>
          <div aria-hidden className="-mt-1 flex justify-between font-mono text-[10.5px] leading-none text-fg-faint">
            {dia.marcas.map((h) => (
              <span key={h}>{String(h).padStart(2, "0")}</span>
            ))}
          </div>
          {dia.itens.length === 0 ? (
            <p className="pt-10 text-center text-[12.5px] text-fg-faint">No events today.</p>
          ) : (
            dia.itens.map((i) => {
              const destaque = i.estado === "agora" || i.estado === "proximo";
              return (
                <Linha key={i.chave} className={i.estado === "passado" ? "opacity-50" : undefined}>
                  <span
                    className={cn(
                      "w-11 shrink-0 leading-none",
                      i.quando === "all day" ? "text-[11px]" : "font-mono text-[12.5px] font-medium tabular-nums",
                      destaque ? "text-accent" : "text-fg-dim",
                    )}
                  >
                    {i.quando}
                  </span>
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: i.cor }} />
                  <Texto titulo={<span className="truncate">{i.titulo}</span>} apoio={i.detalhe} destaque={destaque} />
                </Linha>
              );
            })
          )}
        </>
      )}
    </Card>
  );
}

/** One segment per ticket bubble: the ones that went out, the one being typed and the ones left. */
function Baloes({ enviados, total }: { enviados: number; total: number }) {
  return (
    <span role="img" aria-label={`${enviados} of ${total} bubbles sent`} className="mt-[7px] flex gap-[3px]">
      {Array.from({ length: total }, (_, k) => (
        <i
          // The position is the identity of the bubble.
          key={k}
          className={cn(
            "h-1 max-w-14 flex-1 rounded-[2px]",
            k < enviados
              ? "bg-id-ia"
              : k === enviados
                ? "bg-[linear-gradient(90deg,var(--color-id-ia)_50%,color-mix(in_srgb,var(--color-id-ia)_30%,var(--color-elevated))_50%)]"
                : "bg-elevated",
          )}
        />
      ))}
    </span>
  );
}

function Par({ n, rotulo, primeiro }: { n: number; rotulo: string; primeiro?: boolean }) {
  return (
    <div className={cn("min-w-0 px-3 py-2.5", !primeiro && "border-l border-line")}>
      <b className="block font-mono text-[18px] font-medium leading-none tracking-[-0.02em] tabular-nums">{n}</b>
      <span className="mt-1.5 block truncate text-[11.5px] text-fg-faint">{rotulo}</span>
    </div>
  );
}

/** What the AI is delivering now (collector queue) and what it did today. */
export function CardIa({ ia, chats }: { ia: DadosHoje["ia"]; chats: DadosHoje["chats"] }) {
  const { fila } = useHoje();
  const tickets = fila.tipo === "ok" ? ordenarTickets(fila.tickets) : [];
  return (
    <Card
      largura="p"
      altura="padrao"
      icone={<Icone nome="spark" />}
      titulo="AI at work"
      meta={fila.tipo === "ok" ? <span className="font-mono tabular-nums">{tickets.length}</span> : undefined}
      rodape={<span>{ia.autonomo > 0 ? "other chats send with confirmation" : "all chats send with confirmation"}</span>}
    >
      <div className="flex h-full flex-col">
        <div className="min-h-0 flex-1">
          {fila.tipo === "carregando" && <Vazio titulo="Loading send queue…" />}
          {fila.tipo === "indisponivel" && (
            <Vazio titulo="Send queue unreachable">
              It lives in the collector. Once it responds, AI deliveries show up here.
            </Vazio>
          )}
          {fila.tipo === "ok" && tickets.length === 0 && (
            <Vazio titulo="The AI is not sending anything right now">
              When it replies to a client, the delivery shows up here at a human pace.
            </Vazio>
          )}
          {tickets.slice(0, TICKETS_VISIVEIS).map((t) => {
            const chat = chats[t.slug] ?? { nome: t.slug, avatarPath: null };
            const entregando = t.estado === "entregando";
            return (
              <Linha key={t.ticket}>
                <Avatar
                  nome={chat.nome}
                  tipo={tipoPeloSlug(t.slug)}
                  fotoUrl={chat.avatarPath ? rotas.midia(chat.avatarPath) : null}
                  tamanho="sm"
                />
                <span className="min-w-0 flex-1">
                  <b className="block truncate font-medium text-fg">{chat.nome}</b>
                  <small className="mt-px block truncate text-[12.5px] text-fg-faint">
                    {entregando ? "delivering at a human pace" : `starts at ${hora(Date.parse(t.entregarEm))}`}
                  </small>
                  {entregando && <Baloes enviados={t.enviados} total={t.total} />}
                </span>
                {entregando ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-[12.5px] font-medium text-id-ia">
                    <Icone nome="spark" />
                    <span className="font-mono tabular-nums">
                      {t.enviados} of {t.total}
                    </span>
                  </span>
                ) : (
                  <LinkBotao href={rotas.chat(t.slug)} tamanho="sm">
                    Open
                  </LinkBotao>
                )}
              </Linha>
            );
          })}
        </div>
        <div className="mt-3 grid shrink-0 grid-cols-3 rounded-[8px] bg-surface-2 shadow-[inset_0_0_0_1px_var(--color-line)]">
          <Par primeiro n={ia.enviadasHoje} rotulo="sent today" />
          <Par n={ia.interrompidasHoje} rotulo="interrupted" />
          <Par n={ia.autonomo} rotulo="autonomous" />
        </div>
      </div>
    </Card>
  );
}
