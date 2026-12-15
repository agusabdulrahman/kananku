"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fracaoAnel, nivelEspera } from "@/lib/aparencia";
import { type AguardandoOk, type DadosFila, type EntregaViva, type SecaoFila, type VistaFila, montarFila } from "@/lib/caixa";
import { checarSessao, useRotas } from "../RotasPainel";
import { Button, Segmentado, cn, Icone } from "../ui";
import { Kbd } from "../ui/Kbd";
import { useListNav } from "../useListNav";
import { InboxItem } from "./InboxItem";

export type DadosCaixa = DadosFila;

const CHAVE_VISTA = "wac-caixa-vista";
const CIRCUNFERENCIA = 2 * Math.PI * 6;
const COR_NIVEL = { neutro: "text-fg-faint", atencao: "text-warn", urgente: "text-danger" } as const;

/** Ring of the "Esperando você" section: the color and fill follow the oldest wait. */
function AnelSecao({ ms }: { ms: number }) {
  const fracao = fracaoAnel(ms);
  return (
    <svg viewBox="0 0 16 16" className={cn("h-3.5 w-3.5 shrink-0 overflow-visible", COR_NIVEL[nivelEspera(ms)])} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="8" cy="8" r="6" opacity="0.22" />
      {fracao < 1 ? (
        <circle cx="8" cy="8" r="6" strokeLinecap="round" strokeDasharray={`${Math.max(2, fracao * CIRCUNFERENCIA).toFixed(1)} 99`} transform="rotate(-90 8 8)" />
      ) : (
        <>
          <circle cx="8" cy="8" r="6" />
          <circle cx="8" cy="8" r="2.6" fill="currentColor" stroke="none" />
        </>
      )}
    </svg>
  );
}

const ICONE_SECAO = { ia: "spark", paradas: "clock", fixadas: "pin", conversas: "chat", arquivadas: "archive" } as const;

function CabecalhoSecao({
  secao,
  agoraMs,
  onAlternar,
}: {
  secao: SecaoFila;
  agoraMs: number;
  onAlternar?: () => void;
}) {
  const desde = secao.linhas.map((l) => (l.esperaDesde ? Date.parse(l.esperaDesde) : Number.NaN)).filter(Number.isFinite);
  const maiorEspera = desde.length ? Math.max(0, agoraMs - Math.min(...desde)) : 0;
  // The wait ruler spelled out, in the section title: how many in each band.
  const faixas = { urgente: 0, atencao: 0, neutro: 0 };
  for (const d of desde) faixas[nivelEspera(agoraMs - d)] += 1;
  const regua =
    secao.id === "esperando" && desde.length > 0
      ? [
          faixas.urgente && `${faixas.urgente} over 4 h`,
          faixas.atencao && `${faixas.atencao} between 30 min and 4 h`,
          faixas.neutro && `${faixas.neutro} under 30 min`,
        ]
          .filter(Boolean)
          .join(", ")
      : undefined;
  const conteudo = (
    <>
      {secao.id === "esperando" ? (
        <AnelSecao ms={maiorEspera} />
      ) : (
        <Icone nome={ICONE_SECAO[secao.id]} tamanho={14} className={secao.id === "ia" ? "text-id-ia" : "text-fg-faint"} />
      )}
      {secao.titulo}
      <span className="font-mono font-medium tabular-nums text-fg-faint">{secao.total}</span>
      {onAlternar && (
        <Icone nome="chev-d" tamanho={14} className={cn("ml-auto text-fg-faint transition-transform motion-reduce:transition-none", secao.recolhida && "-rotate-90")} />
      )}
    </>
  );
  const cls =
    "sticky top-0 z-[1] flex h-8 w-full items-center gap-2 border-b border-line bg-surface-2 px-5 text-left text-[12px] font-semibold text-fg-dim max-[860px]:px-4";
  return onAlternar ? (
    <button type="button" aria-expanded={!secao.recolhida} onClick={onAlternar} className={cn(cls, "hover:text-fg")}>
      {conteudo}
    </button>
  ) : (
    <div className={cls} title={regua}>
      {conteudo}
      {regua && <span className="sr-only">: {regua}</span>}
    </div>
  );
}

function Vazio({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <div className="px-6 py-12 text-center">
      <p className="text-[14px] font-semibold text-fg">{titulo}</p>
      {children && <div className="mx-auto mt-1.5 max-w-[34ch] text-[13px] leading-relaxed text-fg-faint">{children}</div>}
    </div>
  );
}

/**
 * The Inbox queue: the conversation list that came out of the shell. Views Esperando,
 * Com a IA (owner only) and Todas, filter by name or tag, sections and the
 * keyboard (J/K/Enter/U). The wait data comes from the server (updated every
 * 20 s); what the AI is doing comes from the send queue every 10 s.
 */
export function ListaConversas({ dados, aviso, className }: { dados: DadosCaixa; aviso?: ReactNode; className?: string }) {
  const rotas = useRotas();
  const dono = rotas.modo === "dono";
  const pathname = usePathname();
  const [vista, setVista] = useState<VistaFila>("esperando");
  const [filtro, setFiltro] = useState("");
  const [arquivadasAbertas, setArquivadasAbertas] = useState(false);
  const [paradasAbertas, setParadasAbertas] = useState(false);
  // The data comes from the server on mount (and when the page redoes itself) and afterwards through the light queue route.
  const [atuais, setAtuais] = useState(dados);
  useEffect(() => setAtuais(dados), [dados]);
  const [ia, setIa] = useState({ entregas: dados.entregas, aguardandoOk: dados.aguardandoOk });
  const [agora, setAgora] = useState(dados.geradoEm);
  const listaRef = useRef<HTMLElement>(null);

  useEffect(() => {
    try {
      const salva = window.localStorage.getItem(CHAVE_VISTA);
      if (salva === "esperando" || salva === "todas" || (salva === "ia" && dono)) setVista(salva);
    } catch {
      /* no storage: starts on Esperando */
    }
  }, [dono]);

  const mudarVista = useCallback((v: VistaFila) => {
    setVista(v);
    try {
      window.localStorage.setItem(CHAVE_VISTA, v);
    } catch {
      /* holds only for this tab */
    }
  }, []);

  // The wait ring ticks on its own.
  useEffect(() => {
    setAgora(Date.now());
    const id = setInterval(() => setAgora(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // Who is waiting and the unread: only the queue data, without redoing the open conversation.
  useEffect(() => {
    let vivo = true;
    const buscar = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = checarSessao(await fetch(rotas.fila, { cache: "no-store" }), rotas);
        if (!res.ok) return;
        const d = (await res.json()) as DadosFila;
        if (!vivo) return;
        setAtuais(d);
        if (dono) setIa({ entregas: d.entregas, aguardandoOk: d.aguardandoOk });
      } catch {
        /* panel restarting: keeps the last state */
      }
    };
    const id = setInterval(buscar, 20_000);
    return () => {
      vivo = false;
      clearInterval(id);
    };
  }, [rotas, dono]);

  // What the AI is doing changes in seconds (bubble by bubble): its own query.
  useEffect(() => {
    if (!dono) return;
    let vivo = true;
    const buscar = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/caixa/ia", { cache: "no-store" });
        if (!res.ok) return;
        const d = (await res.json()) as { entregas?: EntregaViva[]; aguardandoOk?: AguardandoOk[] };
        if (vivo) setIa({ entregas: d.entregas ?? [], aguardandoOk: d.aguardandoOk ?? [] });
      } catch {
        /* panel restarting: keeps the last state */
      }
    };
    void buscar();
    const id = setInterval(buscar, 10_000);
    return () => {
      vivo = false;
      clearInterval(id);
    };
  }, [dono]);

  const fila = useMemo(
    () =>
      montarFila(
        { esperando: atuais.esperando, conversas: atuais.conversas, entregas: dono ? ia.entregas : [], aguardandoOk: dono ? ia.aguardandoOk : [] },
        { vista, filtro, arquivadasAbertas, paradasAbertas, agoraMs: agora },
      ),
    [atuais.esperando, atuais.conversas, ia, dono, vista, filtro, arquivadasAbertas, paradasAbertas, agora],
  );

  const atual = useMemo(() => {
    const m = /\/g\/([^/]+)$/.exec(pathname);
    if (!m?.[1]) return null;
    try {
      return decodeURIComponent(m[1]);
    } catch {
      return m[1];
    }
  }, [pathname]);

  const itensNav = useMemo(
    () => fila.secoes.flatMap((s) => s.linhas.map((l) => ({ slug: l.slug, naoLidas: l.naoLidas }))),
    [fila],
  );
  const { navIndex, setNavIndex } = useListNav(itensNav, listaRef, atual);

  const abertas = dono ? fila.abertas : fila.contagens.esperando;
  let posicao = -1;

  return (
    <section aria-label="Inbox" className={cn("flex min-h-0 flex-col border-r border-line bg-surface max-[860px]:border-r-0", className)}>
      <header className="flex flex-col gap-3.5 border-b border-line px-5 pb-3.5 pt-5 max-[860px]:px-4 max-[860px]:pt-4">
        <div className="flex items-baseline gap-2.5">
          <h1 className="whitespace-nowrap font-title text-[24px] font-medium leading-[1.1] tracking-[-0.01em] text-fg">Inbox</h1>
          <span className="whitespace-nowrap font-mono text-[12px] tabular-nums text-fg-faint">
            {abertas === 0 ? "all caught up" : `${abertas} open`}
          </span>
          {dono && (
            <Link
              href="/novo"
              title="New conversation"
              aria-label="New conversation"
              className="-my-1.5 ml-auto grid h-8 w-8 shrink-0 place-items-center self-center rounded-control text-fg-dim transition-colors hover:bg-elevated hover:text-fg max-[860px]:h-10 max-[860px]:w-10"
            >
              <Icone nome="plus" />
            </Link>
          )}
        </div>
        <Segmentado
          rotulo="Show"
          valor={vista}
          aoMudar={mudarVista}
          className="max-[860px]:[&>button]:h-9"
          opcoes={[
            { valor: "esperando" as const, rotulo: "Waiting", num: fila.contagens.esperando },
            ...(dono ? [{ valor: "ia" as const, rotulo: "With AI", num: fila.contagens.ia }] : []),
            { valor: "todas" as const, rotulo: "All" },
          ]}
        />
        <label className="flex h-[34px] items-center gap-2 rounded-control border border-line-2 bg-surface px-2.5 text-fg-faint transition-colors focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--color-accent-soft)] max-[860px]:h-10">
          <Icone nome="search" />
          <span className="sr-only">Filter the queue</span>
          <input
            value={filtro}
            onChange={(e) => setFiltro(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setFiltro("");
                e.currentTarget.blur();
              }
            }}
            placeholder="Filter by client or label…"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-fg-mute max-[860px]:text-[16px]"
          />
          {filtro && (
            <button
              type="button"
              onClick={() => setFiltro("")}
              aria-label="Clear filter"
              className="-mr-1 grid h-6 w-6 place-items-center rounded-[6px] text-fg-faint hover:bg-elevated hover:text-fg"
            >
              <Icone nome="x" tamanho={14} />
            </button>
          )}
        </label>
      </header>

      {aviso}

      <nav ref={listaRef} aria-label="Queue conversations" className="min-h-0 flex-1 overflow-y-auto">
        {fila.ordem.length === 0 && fila.secoes.every((s) => s.id !== "arquivadas" && s.id !== "paradas") ? (
          filtro.trim() ? (
            <Vazio titulo={`Nothing found for “${filtro.trim()}”`}>
              <p>Try another name or label, or look in All.</p>
              <Button variant="ghost" size="sm" className="mt-3" onClick={() => setFiltro("")}>
                Clear filter
              </Button>
            </Vazio>
          ) : vista === "esperando" ? (
            <Vazio titulo="Nobody waiting for you">
              <p>Anyone who writes and gets no reply shows up here, oldest first.</p>
              <Button variant="ghost" size="sm" className="mt-3" onClick={() => mudarVista("todas")}>
                See all conversations
              </Button>
            </Vazio>
          ) : vista === "ia" ? (
            <Vazio titulo="The AI is not handling any conversation">
              <p>Scheduled or outgoing replies and questions awaiting your OK show up here.</p>
            </Vazio>
          ) : dono ? (
            <Vazio titulo="No conversations yet">
              <p>
                Connect WhatsApp in{" "}
                <Link href="/config" className="text-accent underline-offset-2 hover:underline">
                  Settings
                </Link>{" "}
                and turn on capture for the groups you follow.
              </p>
            </Vazio>
          ) : (
            <Vazio titulo="No conversations shared with you">
              <p>Ask the owner to give you access to the chats you handle.</p>
            </Vazio>
          )
        ) : (
          fila.secoes.map((s) => (
            <div key={s.id} role="group" aria-label={s.titulo}>
              <CabecalhoSecao
                secao={s}
                agoraMs={agora}
                onAlternar={
                  filtro.trim()
                    ? undefined
                    : s.id === "arquivadas"
                      ? () => setArquivadasAbertas((v) => !v)
                      : s.id === "paradas"
                        ? () => setParadasAbertas((v) => !v)
                        : undefined
                }
              />
              {s.id === "esperando" && s.total === 0 && !filtro.trim() && (
                <p className="px-5 py-4 text-[13px] text-fg-faint max-[860px]:px-4">
                  Nobody waiting for less than 7 days. Stalled conversations are just below.
                </p>
              )}
              {s.linhas.map((l) => {
                posicao += 1;
                const i = posicao;
                return (
                  <InboxItem
                    key={`${s.id}-${l.slug}`}
                    linha={l}
                    href={rotas.chat(l.slug)}
                    fotoUrl={l.avatarPath ? rotas.midia(l.avatarPath) : null}
                    agoraMs={agora}
                    atual={l.slug === atual}
                    cursor={i === navIndex && l.slug !== atual}
                    onCursor={() => setNavIndex(i)}
                  />
                );
              })}
            </div>
          ))
        )}
      </nav>

      <footer className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 border-t border-line px-5 py-2.5 text-[12px] text-fg-faint max-[860px]:hidden">
        <span className="inline-flex items-center gap-1.5">
          <Kbd>J</Kbd>
          <Kbd>K</Kbd>
          navigate
        </span>
        {dono && (
          <span className="inline-flex items-center gap-1.5">
            <Kbd>E</Kbd>
            resolve
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <Kbd>]</Kbd>
          client panel
        </span>
      </footer>
    </section>
  );
}
