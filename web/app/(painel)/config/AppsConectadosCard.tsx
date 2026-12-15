"use client";

import { useEffect, useState } from "react";
import { pedirJson, useCarregar } from "@/app/components/pedirJson";
import { haQuanto } from "@/app/components/tempo";
import { BotaoConfirmar, Card, Icone } from "@/app/components/ui";
import { Carregando, FalhaAoCarregar } from "./partes";
import { ANCORA_CARD, type AoResumir } from "./secoes";

interface Conexao {
  id: string;
  app: string;
  escopo: "leitura" | "envio";
  criadaEm: string;
  usadaEm: string | null;
}

/** AI apps connected through the remote MCP (e.g.: the claude.ai connector), with the link to connect another. */
export function AppsConectadosCard({ aoResumir }: { aoResumir: AoResumir }) {
  const { dados, erro, recarregar } = useCarregar<{ url: string; conexoes: Conexao[] }>("/api/oauth/conexoes");
  const [copiado, setCopiado] = useState(false);
  const total = dados?.conexoes.length ?? 0;

  useEffect(() => {
    if (dados) aoResumir("apps", { texto: total ? String(total) : "nenhum", ...(total ? { tom: "accent" as const } : {}) });
  }, [aoResumir, dados, total]);

  async function copiar(url: string) {
    await navigator.clipboard.writeText(url).catch(() => {});
    setCopiado(true);
    setTimeout(() => setCopiado(false), 1500);
  }

  return (
    <Card id="apps" largura="inteiro" className={ANCORA_CARD} titulo="Apps de IA conectados" icone={<Icone nome="link" />}>
      {erro ? (
        <FalhaAoCarregar erro={erro} aoTentar={() => void recarregar()} />
      ) : !dados ? (
        <Carregando linhas={2} />
      ) : (
        <div className="space-y-4">
          <div className="text-[13.5px] leading-relaxed text-fg-dim">
            <p className="max-w-[62ch]">
              Para usar o WACrew no claude.ai (ou em outro app com MCP remoto): Configurações, Conectores, Adicionar
              conector personalizado, cole o endereço abaixo e autorize. Você escolhe se o app só lê ou também envia.
            </p>
            <div className="mt-2.5 flex max-w-[560px] items-center gap-2 rounded-lg border border-line bg-surface-2 py-1.5 pl-3 pr-1.5">
              <code className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-fg">{dados.url}</code>
              <button
                type="button"
                onClick={() => void copiar(dados.url)}
                className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-fg-dim hover:bg-elevated hover:text-fg"
              >
                <Icone nome={copiado ? "check" : "copy"} className="h-3.5 w-3.5" />
                {copiado ? "Copiado" : "Copiar"}
              </button>
            </div>
          </div>
          {total === 0 ? (
            <p className="text-[13px] text-fg-faint">Nenhum app conectado.</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {dados.conexoes.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3.5 py-2.5">
                  <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-fg">{c.app}</span>
                  <span className="text-[12.5px] text-fg-faint">
                    {c.escopo === "envio" ? "Leitura e envio" : "Só leitura"} ·{" "}
                    {c.usadaEm ? `usado ${haQuanto(c.usadaEm)}` : `conectado ${haQuanto(c.criadaEm)}`}
                  </span>
                  <BotaoConfirmar
                    size="sm"
                    variante="danger"
                    pergunta={`Desconectar ${c.app}? O acesso para na hora.`}
                    confirmar="Desconectar"
                    aoConfirmar={async () => {
                      await pedirJson(`/api/oauth/conexoes?id=${encodeURIComponent(c.id)}`, { metodo: "DELETE" });
                      await recarregar();
                    }}
                  >
                    Desconectar
                  </BotaoConfirmar>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
