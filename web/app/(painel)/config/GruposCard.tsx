"use client";

import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { mensagemDe, pedirJson, useCarregar } from "@/app/components/pedirJson";
import { Avatar, Aviso, BotaoConfirmar, Button, CampoBusca, Card, EmptyState, Icone, Toggle } from "@/app/components/ui";
import { corDoMatiz, matizDaEtiqueta } from "@/lib/aparencia";
import { casaBusca } from "@/lib/busca";
import type { GroupWithTags } from "@/lib/config";
import type { GroupReport, ReportTimezone } from "@/lib/report-config";
import { Chip } from "./Chip";
import { ReportPanel } from "./ReportPanel";
import { Carregando, FalhaAoCarregar } from "./partes";
import { ANCORA_CARD, type AoResumir } from "./secoes";

/** Groups the collector captures: search, filter by tag, turn on/off one by one or the visible ones at once, and tags. */
export function GruposCard({ aoResumir }: { aoResumir: AoResumir }) {
  const { dados: grupos, erro, recarregar, definir } = useCarregar<GroupWithTags[]>("/api/groups");
  const [busca, setBusca] = useState("");
  const [tagsAtivas, setTagsAtivas] = useState<string[]>([]);
  const [soMonitorados, setSoMonitorados] = useState(false);
  const [erroAcao, setErroAcao] = useState<string | null>(null);

  const monitorados = grupos?.filter((g) => g.watch).length ?? 0;
  useEffect(() => {
    if (grupos) aoResumir("grupos", { texto: `${monitorados}/${grupos.length}` });
  }, [aoResumir, grupos, monitorados]);

  const todasTags = useMemo(() => [...new Set((grupos ?? []).flatMap((g) => g.tags))].sort(), [grupos]);

  const filtrados = useMemo(() => {
    return (grupos ?? []).filter((g) => {
      if (soMonitorados && !g.watch) return false;
      if (tagsAtivas.length && !tagsAtivas.some((t) => g.tags.includes(t))) return false;
      return casaBusca([g.name, ...g.tags], busca);
    });
  }, [grupos, busca, tagsAtivas, soMonitorados]);

  async function enviar(corpo: object) {
    setErroAcao(null);
    try {
      definir(await pedirJson<GroupWithTags[]>("/api/groups", { corpo }));
    } catch (e) {
      setErroAcao(mensagemDe(e));
      void recarregar();
    }
  }

  function monitorar(g: GroupWithTags, watch: boolean) {
    // Optimistic: the key changes right away; the server response (or the reload, if it fails) confirms.
    definir((lista) => lista?.map((x) => (x.id === g.id ? { ...x, watch } : x)) ?? null);
    void enviar({ id: g.id, watch });
  }

  function limparFiltros() {
    setBusca("");
    setTagsAtivas([]);
    setSoMonitorados(false);
  }

  const total = grupos?.length ?? 0;
  const n = filtrados.length;
  const todos = n === total;
  const filtrando = Boolean(busca.trim() || tagsAtivas.length || soMonitorados);

  return (
    <Card
      id="grupos"
      largura="inteiro"
      className={ANCORA_CARD}
      titulo="Monitored groups"
      icone={<Icone nome="users" />}
      meta={
        grupos && grupos.length > 0 ? (
          <span>
            <span className="font-mono tabular-nums">{monitorados}</span> of <span className="font-mono tabular-nums">{total}</span> monitored
          </span>
        ) : undefined
      }
      rodape={grupos && grupos.length > 0 ? <span>Monitoring turns on message capture for the group. New groups start off.</span> : undefined}
    >
      {erro ? (
        <FalhaAoCarregar erro={erro} aoTentar={() => void recarregar()} />
      ) : !grupos ? (
        <Carregando linhas={4} rotulo="Loading groups…" />
      ) : grupos.length === 0 ? (
        <EmptyState
          title="No groups yet"
          description="Connect WhatsApp in the Connection section. Groups show up here on their own."
        />
      ) : (
        <>
          {erroAcao && (
            <Aviso tom="erro" aoFechar={() => setErroAcao(null)} className="mb-3">
              Could not save: {erroAcao}
            </Aviso>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <CampoBusca valor={busca} aoMudar={setBusca} placeholder="Search by name or tag" rotulo="Search groups by name or tag" className="w-full max-w-[320px]" />
            <label className="flex cursor-pointer items-center gap-2.5 text-[12.5px] text-fg-dim">
              <Toggle size="sm" checked={soMonitorados} onChange={setSoMonitorados} aria-label="Show only monitored" />
              Monitored only
            </label>
            {filtrando && (
              <span className="text-[12.5px] text-fg-faint">
                <span className="font-mono tabular-nums">{n}</span> in filter
              </span>
            )}
            {n > 0 && (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Button size="sm" variant="subtle" onClick={() => void enviar({ ids: filtrados.map((g) => g.id), watch: true })}>
                  {todos ? "Monitor all" : `Monitor ${n}`}
                </Button>
                <BotaoConfirmar
                  variante="ghost"
                  pergunta={`Stop monitoring ${n} ${n === 1 ? "group" : "groups"}?`}
                  confirmar="Stop"
                  aoConfirmar={() => enviar({ ids: filtrados.map((g) => g.id), watch: false })}
                >
                  {todos ? "Stop all" : `Stop ${n}`}
                </BotaoConfirmar>
              </div>
            )}
          </div>

          {todasTags.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {todasTags.map((t) => {
                const ligada = tagsAtivas.includes(t);
                return (
                  <Chip
                    key={t}
                    matiz={t}
                    active={ligada}
                    onClick={() => setTagsAtivas((prev) => (ligada ? prev.filter((x) => x !== t) : [...prev, t]))}
                  >
                    #{t}
                  </Chip>
                );
              })}
            </div>
          )}

          {n === 0 ? (
            <EmptyState
              title="No groups match this filter"
              description="Change the search or unselect the tags."
              acao={
                <Button size="sm" variant="subtle" onClick={limparFiltros}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <ul className="mt-4 -mr-2 max-h-[480px] overflow-y-auto border-t border-line pr-2">
              {filtrados.map((g) => (
                <GrupoLinha
                  key={g.id}
                  grupo={g}
                  aoMonitorar={(w) => monitorar(g, w)}
                  aoMudarTags={(tags) => void enviar({ id: g.id, tags })}
                  aoSalvarRelatorio={(report) => enviar({ id: g.id, report })}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}

const ZONE_SHORT: Record<ReportTimezone, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };

function GrupoLinha({
  grupo,
  aoMonitorar,
  aoMudarTags,
  aoSalvarRelatorio,
}: {
  grupo: GroupWithTags;
  aoMonitorar: (watch: boolean) => void;
  aoMudarTags: (tags: string[]) => void;
  aoSalvarRelatorio: (report: GroupReport) => Promise<void>;
}) {
  const [aberto, setAberto] = useState(false);
  const r = grupo.report;
  const resumo = r?.enabled
    ? `Daily report · ${r.time} ${ZONE_SHORT[r.timezone]} · ${r.recipients.length} recipient${r.recipients.length === 1 ? "" : "s"}`
    : "Daily report · off";
  return (
    <li className="border-b border-line last:border-b-0">
    <div className="flex min-h-12 items-center gap-3 py-2">
      <Avatar nome={grupo.name} tipo="grupo" tamanho="sm" />
      {/* Name and tags on the same line; the tags drop down when the name leaves no room. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 max-w-full truncate text-[13.5px] font-medium text-fg">{grupo.name}</span>
        {grupo.tags.map((t) => (
          <TagRemovivel key={t} nome={t} aoRemover={() => aoMudarTags(grupo.tags.filter((x) => x !== t))} />
        ))}
        <AdicionarTag
          grupo={grupo.name}
          aoAdicionar={(t) => {
            if (!grupo.tags.includes(t)) aoMudarTags([...grupo.tags, t]);
          }}
        />
      </div>
      <Toggle checked={grupo.watch} onChange={aoMonitorar} aria-label={`Monitor ${grupo.name}`} />
    </div>
    {grupo.watch && (
      <div className="mb-2 ml-10">
        <button
          type="button"
          onClick={() => setAberto(!aberto)}
          aria-expanded={aberto}
          className="focus-ring flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12.5px] text-fg-faint transition-colors hover:bg-elevated hover:text-fg"
        >
          <span className={`inline-block transition-transform ${aberto ? "rotate-180" : ""}`}>
            <Icone nome="chev-d" tamanho={12} />
          </span>
          <span className={r?.enabled ? "text-fg" : ""}>{resumo}</span>
        </button>
        {/* Stays mounted while collapsed, so unsaved edits are not lost. */}
        <div hidden={!aberto}>
          <ReportPanel groupId={grupo.id} report={grupo.report} onSave={aoSalvarRelatorio} />
        </div>
      </div>
    )}
    </li>
  );
}

function TagRemovivel({ nome, aoRemover }: { nome: string; aoRemover: () => void }) {
  return (
    <span
      className="etiqueta etiqueta-sm"
      style={{ "--hue": corDoMatiz(matizDaEtiqueta(nome)), paddingRight: 3 } as CSSProperties}
    >
      #{nome}
      <button
        type="button"
        onClick={aoRemover}
        aria-label={`Remove tag ${nome}`}
        className="focus-ring -ml-1 grid h-4 w-4 place-items-center rounded-full text-fg-faint transition-colors hover:bg-elevated hover:text-danger"
      >
        <Icone nome="x" tamanho={10} />
      </button>
    </span>
  );
}

/** "+ tag" that becomes a field: Enter or leaving the field adds, Esc gives up. */
function AdicionarTag({ grupo, aoAdicionar }: { grupo: string; aoAdicionar: (tag: string) => void }) {
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState("");

  function concluir(adicionar: boolean) {
    const t = texto.trim().toLowerCase();
    setTexto("");
    setAberto(false);
    if (adicionar && t) aoAdicionar(t);
  }

  if (!aberto) {
    return (
      <button
        type="button"
        onClick={() => setAberto(true)}
        aria-label={`Add tag to ${grupo}`}
        className="focus-ring inline-flex h-5 items-center gap-0.5 rounded-full px-1.5 text-[11.5px] font-medium text-fg-faint transition-colors hover:bg-elevated hover:text-fg"
      >
        <Icone nome="plus" tamanho={11} />
        tag
      </button>
    );
  }
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: the field only appears after the click on "+ tag"
      autoFocus
      value={texto}
      onChange={(e) => setTexto(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          concluir(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          concluir(false);
        }
      }}
      onBlur={() => concluir(true)}
      placeholder="new tag"
      aria-label={`New tag on ${grupo}`}
      className="focus-ring h-5 w-28 rounded-full border border-line-2 bg-surface px-2 text-[11.5px] text-fg placeholder:text-fg-faint"
    />
  );
}
