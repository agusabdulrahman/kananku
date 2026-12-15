"use client";

import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type MidiaResumo, type PainelCliente as Dados, type Tom, quandoCurto } from "@/lib/caixa";
import { instanteLongo } from "@/lib/formatar-data";
import { ContextoCard } from "../ContextoCard";
import { ContratoForm } from "../ContratoForm";
import { CopilotPanel } from "../CopilotPanel";
import { EstadoNotas, NotesPanel, useNotas } from "../NotesPanel";
import { comportamentoDeRolagem } from "@/lib/movimento";
import { useRotas } from "../RotasPainel";
import { Avatar, Button, IconButton, MedidorUso, Pares, cn, Icone } from "../ui";

type IdSecao = "contrato" | "pessoas" | "notas" | "copiloto" | "midia";

const CHAVE_SECOES = "wac-painel-secoes";
const ABERTAS_PADRAO: Record<IdSecao, boolean> = { contrato: true, pessoas: true, notas: true, copiloto: true, midia: false };
const PESSOAS_VISIVEIS = 6;

const PONTO: Record<Tom, string> = { ok: "bg-ok", neutro: "bg-fg-mute", warn: "bg-warn-mark", danger: "bg-danger" };

function Secao({
  id,
  titulo,
  fim,
  aberta,
  onAlternar,
  children,
}: {
  id: IdSecao;
  titulo: string;
  fim?: ReactNode;
  aberta: boolean;
  onAlternar: (id: IdSecao) => void;
  children: ReactNode;
}) {
  return (
    <section data-secao={id} className="border-b border-line">
      <button
        type="button"
        aria-expanded={aberta}
        onClick={() => onAlternar(id)}
        className="flex h-11 w-full items-center gap-1.5 px-5 text-left text-[12.5px] font-semibold text-fg-dim transition-colors hover:text-fg"
      >
        <Icone nome="chev-d" tamanho={14} className={cn("text-fg-faint transition-transform motion-reduce:transition-none", !aberta && "-rotate-90")} />
        {titulo}
        {fim !== undefined && <span className="ml-auto font-normal text-fg-faint">{fim}</span>}
      </button>
      {aberta && <div className="px-5 pb-5">{children}</div>}
    </section>
  );
}

const ROTULO_MIDIA: Record<string, string> = {
  audio: "audio",
  video: "video",
  gif: "gif",
  sticker: "sticker",
  image: "image",
};

function Miniatura({ m }: { m: MidiaResumo }) {
  const rotas = useRotas();
  const [falhou, setFalhou] = useState(false);
  const src = rotas.midia(m.mediaPath);
  const ext = m.mediaPath.split(".").pop()?.toLowerCase();
  const rotulo = m.tipo === "document" ? (ext && ext.length <= 4 ? ext : "doc") : (ROTULO_MIDIA[m.tipo] ?? m.tipo);
  return (
    <a
      href={src}
      target="_blank"
      rel="noreferrer"
      title={`${rotulo}, ${instanteLongo(m.timestamp)}`}
      className="relative grid aspect-square place-items-end justify-start overflow-hidden rounded-[6px] border border-line bg-elevated p-[5px] font-mono text-[10px] leading-none text-fg-faint transition-colors hover:border-line-2"
    >
      {m.tipo === "image" && !falhou && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" onError={() => setFalhou(true)} className="absolute inset-0 h-full w-full object-cover" />
      )}
      <span className={cn("relative", m.tipo === "image" && !falhou && "sr-only")}>{rotulo}</span>
    </a>
  );
}

/**
 * Client panel, to the right of the conversation: who they are, contract, people, notes,
 * copilot and media, in collapsible sections. Opens and closes with "]" and with the
 * header button; below 1360 px it opens on top of the conversation. In the team area
 * only people and media appear.
 */
export function PainelCliente({
  dados,
  aberto,
  sobreposto,
  agora,
  onFechar,
  onDraft,
  onSalvo,
  pedidoCopiloto = 0,
}: {
  dados: Dados;
  /** Open beside the conversation (wide screens). */
  aberto: boolean;
  /** Open on top of the conversation (narrow screens). */
  sobreposto: boolean;
  agora: number;
  onFechar: () => void;
  onDraft?: (texto: string) => void;
  /** Something changed on the server (tag, contract): updates the queue and the panel. */
  onSalvo?: () => void;
  /** Changes when the composer asks for the copilot: opens and shows the section. */
  pedidoCopiloto?: number;
}) {
  const dono = dados.dono;
  const ref = useRef<HTMLElement>(null);
  const [abertas, setAbertas] = useState(ABERTAS_PADRAO);
  const [editandoContrato, setEditandoContrato] = useState(false);
  const notas = useNotas(dados.slug, dono !== null);

  useEffect(() => {
    try {
      const salvas = JSON.parse(window.localStorage.getItem(CHAVE_SECOES) ?? "null") as Partial<Record<IdSecao, boolean>> | null;
      if (salvas) setAbertas((a) => ({ ...a, ...salvas }));
    } catch {
      /* no storage: sections at the default */
    }
  }, []);

  const alternar = useCallback((id: IdSecao) => {
    setAbertas((a) => {
      const prox = { ...a, [id]: !a[id] };
      try {
        window.localStorage.setItem(CHAVE_SECOES, JSON.stringify(prox));
      } catch {
        /* holds only for this tab */
      }
      return prox;
    });
  }, []);

  // The AI button asked for the copilot: opens the section and scrolls to it.
  useEffect(() => {
    if (!pedidoCopiloto) return;
    setAbertas((a) => ({ ...a, copiloto: true }));
    requestAnimationFrame(() => ref.current?.querySelector('[data-secao="copiloto"]')?.scrollIntoView({ block: "start", behavior: comportamentoDeRolagem() }));
  }, [pedidoCopiloto]);

  // On top of the conversation: Esc and an outside click close.
  useEffect(() => {
    if (!sobreposto) return;
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") onFechar();
    };
    const fora = (e: PointerEvent) => {
      const alvo = e.target as HTMLElement;
      if (ref.current?.contains(alvo) || alvo.closest("[data-alterna-painel]")) return;
      onFechar();
    };
    document.addEventListener("keydown", tecla);
    document.addEventListener("pointerdown", fora);
    return () => {
      document.removeEventListener("keydown", tecla);
      document.removeEventListener("pointerdown", fora);
    };
  }, [sobreposto, onFechar]);

  const pessoas = dados.pessoas.slice(0, PESSOAS_VISIVEIS);
  const outras = dados.pessoas.length - pessoas.length;

  return (
    <aside
      ref={ref}
      aria-label="Client panel"
      className={cn(
        "w-[328px] shrink-0 flex-col overflow-y-auto border-l border-line bg-surface-2",
        aberto ? "min-[1361px]:flex" : "min-[1361px]:hidden",
        sobreposto
          ? "max-[1360px]:fixed max-[1360px]:inset-y-0 max-[1360px]:right-0 max-[1360px]:z-30 max-[1360px]:flex max-[1360px]:w-[min(340px,92vw)] max-[1360px]:[box-shadow:var(--float)]"
          : "max-[1360px]:hidden",
      )}
    >
      {sobreposto && (
        <IconButton
          size="sm"
          title="Close the client panel"
          aria-label="Close the client panel"
          onClick={onFechar}
          className="absolute right-3 top-3 z-[1] min-[1361px]:hidden max-[860px]:h-10 max-[860px]:w-10"
        >
          <Icone nome="x" />
        </IconButton>
      )}

      <ContextoCard dados={dados} onEtiquetas={onSalvo} />

      {dono && (
        <Secao id="contrato" titulo="Contract" aberta={abertas.contrato} onAlternar={alternar}>
          <Pares
            itens={[
              {
                rotulo: "Status",
                valor: (
                  <span className="inline-flex items-center gap-1.5">
                    <span className={cn("h-2 w-2 rounded-full", PONTO[dono.resumo.estado.tom])} aria-hidden />
                    {dono.resumo.estado.rotulo}
                  </span>
                ),
              },
              ...(dono.resumo.valor
                ? [
                    {
                      rotulo: "Plan",
                      valor: (() => {
                        const [periodo, preco] = (dono.resumo.valor as string).split(" · ");
                        return (
                          <>
                            {periodo} · <span className="font-mono tabular-nums">{preco}</span>
                          </>
                        );
                      })(),
                    },
                  ]
                : []),
              ...(dono.resumo.inicio ? [{ rotulo: "Start", valor: dono.resumo.inicio }] : []),
              ...(dono.resumo.renova ? [{ rotulo: "Renews", valor: dono.resumo.renova }] : []),
              {
                rotulo: "Deliveries",
                valor: (
                  <>
                    <span className="font-mono tabular-nums">{dono.entregas.d30}</span> in 30 days,{" "}
                    <span className="font-mono tabular-nums">{dono.entregas.total}</span> total
                  </>
                ),
              },
            ]}
          />
          {/* Client messages in 30 days against the plan limit; with no limit, the count and the notice on the same line. */}
          {dono.limiteMensagens !== null ? (
            <MedidorUso
              className="mt-4"
              rotulo="Messages in 30 days"
              rotuloAcessivel="Client messages in 30 days"
              valor={dono.mensagensCliente30d}
              limite={dono.limiteMensagens}
            />
          ) : (
            <div className="mt-4 flex items-baseline justify-between gap-2 text-[12.5px] text-fg-dim">
              <span className="min-w-0 truncate">Messages in 30 days</span>
              <span className="whitespace-nowrap">
                <b className="font-mono font-medium tabular-nums text-fg">{new Intl.NumberFormat("en-US").format(dono.mensagensCliente30d)}</b>
                {" · "}
                <MedidorUso valor={dono.mensagensCliente30d} limite={null} />
              </span>
            </div>
          )}
          {dono.contrato?.nota && <p className="mt-3 text-[12.5px] leading-relaxed text-fg-dim">{dono.contrato.nota}</p>}
          <Button variant="ghost" size="sm" className="-ml-2.5 mt-2" aria-expanded={editandoContrato} onClick={() => setEditandoContrato((v) => !v)}>
            {editandoContrato ? "Close editing" : "Edit contract"}
          </Button>
          {editandoContrato && <ContratoForm slug={dados.slug} aoSalvar={onSalvo} />}
        </Secao>
      )}

      <Secao
        id="pessoas"
        titulo="People"
        fim={<span className="font-mono tabular-nums">{dados.pessoas.length}</span>}
        aberta={abertas.pessoas}
        onAlternar={alternar}
      >
        {pessoas.length === 0 ? (
          <p className="text-[13px] text-fg-faint">Nobody on the other side has written yet.</p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {pessoas.map((p) => (
              <li
                key={p.id}
                className="flex items-center gap-2 text-[13px]"
                title={`${p.mensagens} ${p.mensagens === 1 ? "message" : "messages"}, last ${quandoCurto(p.ultimaEm, agora)}`}
              >
                <Avatar nome={p.nome} tipo="dm" tamanho="xs" />
                <span className="min-w-0 flex-1 truncate text-fg">{p.nome}</span>
                {dono && p.papel === "team" && <span className="text-[12px] text-fg-faint">team</span>}
                <span className="font-mono text-[12px] tabular-nums text-fg-faint">{p.mensagens}</span>
              </li>
            ))}
          </ul>
        )}
        {outras > 0 && (
          <p className="mt-2.5 text-[12.5px] text-fg-faint">
            and <span className="font-mono tabular-nums">{outras}</span> more {outras === 1 ? "person" : "people"}
          </p>
        )}
        {dono && (
          <Pares
            className="mt-4"
            itens={[
              {
                rotulo: "Team",
                valor:
                  dono.equipe.length > 0 ? (
                    <span className="flex flex-col gap-1.5">
                      {dono.equipe.map((u) => (
                        <span key={u.login} className="flex items-center gap-2">
                          <Avatar nome={u.nome} tipo="dm" tamanho="xs" />
                          <span className="min-w-0 truncate">{u.nome} handles this chat</span>
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="text-fg-faint">
                      nobody,{" "}
                      <Link href="/equipe" className="text-accent hover:underline">
                        grant access in Team
                      </Link>
                    </span>
                  ),
              },
              { rotulo: "AI sending", valor: dono.autonomo ? "autonomous" : "with confirmation" },
            ]}
          />
        )}
      </Secao>

      {dono && (
        <Secao id="notas" titulo="Notes" fim={<EstadoNotas notas={notas} />} aberta={abertas.notas} onAlternar={alternar}>
          <NotesPanel notas={notas} nome={dados.nome} />
        </Secao>
      )}

      {dono && (
        <Secao id="copiloto" titulo="Copilot" aberta={abertas.copiloto} onAlternar={alternar}>
          <CopilotPanel slug={dados.slug} onDraft={onDraft} />
        </Secao>
      )}

      <Secao
        id="midia"
        titulo="Media and files"
        fim={<span className="font-mono tabular-nums">{dados.midia.total}</span>}
        aberta={abertas.midia}
        onAlternar={alternar}
      >
        {dados.midia.total === 0 ? (
          <p className="text-[13px] text-fg-faint">No photos, audio or files in this conversation.</p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-1.5">
              {dados.midia.recentes.map((m) => (
                <Miniatura key={m.id} m={m} />
              ))}
            </div>
            {dados.midia.total > dados.midia.recentes.length && (
              <p className="mt-2.5 text-[12.5px] text-fg-faint">
                The <span className="font-mono tabular-nums">{dados.midia.recentes.length}</span> most recent of{" "}
                <span className="font-mono tabular-nums">{dados.midia.total}</span>.
              </p>
            )}
          </>
        )}
      </Secao>
    </aside>
  );
}
