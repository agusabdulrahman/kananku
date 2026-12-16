"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { mensagemDe, pedirJson, useCarregar } from "@/app/components/pedirJson";
import { Avatar, Aviso, CampoBusca, Card, EmptyState, Icone, Segmentado, Toggle } from "@/app/components/ui";
import { casaBusca } from "@/lib/busca";
import { Carregando, FalhaAoCarregar } from "./partes";
import { ANCORA_CARD, type AoResumir } from "./secoes";

interface Contato {
  id: string;
  name: string;
  role: "team" | "client";
}

/** Above this the list asks for a search: a large account has thousands of contacts. */
const LIMITE = 200;

/** Who is on the team in the groups: separates your reply from what the client said in the summaries. */
export function TimeCard({ aoResumir }: { aoResumir: AoResumir }) {
  const { dados, erro, recarregar, definir } = useCarregar<Contato[]>("/api/team");
  const [busca, setBusca] = useState("");
  const [vista, setVista] = useState<"todos" | "time">("todos");
  const [erroAcao, setErroAcao] = useState<string | null>(null);

  const noTime = dados?.filter((c) => c.role === "team").length ?? 0;
  useEffect(() => {
    if (dados) aoResumir("time", { texto: String(noTime) });
  }, [aoResumir, dados, noTime]);

  const filtrados = useMemo(() => {
    return (dados ?? []).filter((c) => (vista === "todos" || c.role === "team") && casaBusca(c.name, busca));
  }, [dados, busca, vista]);
  const mostrados = filtrados.slice(0, LIMITE);

  async function alternar(c: Contato, team: boolean) {
    setErroAcao(null);
    const antes = dados;
    definir((lista) => lista?.map((x) => (x.id === c.id ? { ...x, role: team ? "team" : "client" } : x)) ?? null);
    try {
      definir(await pedirJson<Contato[]>("/api/team", { corpo: { id: c.id, team } }));
    } catch (e) {
      definir(antes);
      setErroAcao(mensagemDe(e));
    }
  }

  return (
    <Card
      id="time"
      largura="inteiro"
      className={ANCORA_CARD}
      titulo="My team"
      icone={<Icone nome="user" />}
      acoes={
        dados && dados.length > 0 ? (
          <Segmentado
            rotulo="Show"
            valor={vista}
            aoMudar={setVista}
            opcoes={[
              { valor: "todos", rotulo: "All", num: dados.length },
              { valor: "time", rotulo: "On the team", num: noTime },
            ]}
          />
        ) : undefined
      }
      rodape={
        <>
          <span>Panel access accounts live in Team.</span>
          <Link href="/equipe" className="focus-ring ml-auto rounded-tag font-medium text-accent hover:underline">
            Open Team
          </Link>
        </>
      }
    >
      {erro ? (
        <FalhaAoCarregar erro={erro} aoTentar={() => void recarregar()} />
      ) : !dados ? (
        <Carregando linhas={4} rotulo="Loading people…" />
      ) : dados.length === 0 ? (
        <EmptyState title="No one yet" description="Anyone who sends a message in the groups shows up here." />
      ) : (
        <>
          <p className="max-w-[72ch] text-[13.5px] leading-relaxed text-fg-dim">
            Mark who is on your team. Summaries use this to separate what the client said from what you replied.
          </p>
          {erroAcao && (
            <Aviso tom="erro" aoFechar={() => setErroAcao(null)} className="mt-3">
              Could not save: {erroAcao}
            </Aviso>
          )}
          <CampoBusca valor={busca} aoMudar={setBusca} placeholder="Search people" rotulo="Search people by name" className="mt-4 w-full max-w-[320px]" />
          {mostrados.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-fg-faint">
              {vista === "time" && !busca ? "No one marked yet." : "No one with that name."}
            </p>
          ) : (
            <ul className="mt-3 -mr-2 max-h-[360px] overflow-y-auto border-t border-line pr-2">
              {mostrados.map((c) => (
                <li key={c.id} className="flex items-center gap-3 border-b border-line py-2 last:border-b-0">
                  <Avatar nome={c.name} tipo="dm" tamanho="sm" />
                  <span className="min-w-0 flex-1 truncate text-[13.5px] text-fg">{c.name}</span>
                  <Toggle checked={c.role === "team"} onChange={(v) => void alternar(c, v)} aria-label={`${c.name} is on the team`} />
                </li>
              ))}
            </ul>
          )}
          {filtrados.length > LIMITE && (
            <p className="mt-2 text-[12.5px] text-fg-faint">
              Showing <span className="font-mono tabular-nums">{LIMITE}</span> of{" "}
              <span className="font-mono tabular-nums">{filtrados.length.toLocaleString("en-US")}</span>. Search by name to find
              who is missing.
            </p>
          )}
        </>
      )}
    </Card>
  );
}
