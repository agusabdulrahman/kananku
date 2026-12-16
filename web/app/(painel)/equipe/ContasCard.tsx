"use client";

import { Avatar, Badge, Button, Card, cn, Icone } from "@/app/components/ui";
import type { UsuarioPublico } from "./tipos";

/** List of the team accounts; the chosen one is marked as in the Inbox queue. */
export function ContasCard({
  usuarios,
  selecionado,
  comRascunho,
  aoEscolher,
  aoCriar,
}: {
  usuarios: UsuarioPublico[] | null;
  selecionado: string | null;
  /** Accounts with conversations marked and not yet saved. */
  comRascunho: string[];
  aoEscolher: (login: string) => void;
  aoCriar: () => void;
}) {
  return (
    <Card
      largura="p"
      className="min-[1021px]:sticky min-[1021px]:top-8"
      titulo="Accounts"
      icone={<Icone nome="users" />}
      meta={usuarios && usuarios.length > 0 ? <span className="font-mono tabular-nums">{usuarios.length}</span> : undefined}
      rodape={
        usuarios && usuarios.length > 0 ? (
          <Button variant="ghost" size="sm" className="-ml-2.5" onClick={aoCriar}>
            <Icone nome="plus" tamanho={14} />
            New account
          </Button>
        ) : undefined
      }
    >
      {!usuarios ? (
        <p className="py-2 text-[13px] text-fg-faint">Loading…</p>
      ) : usuarios.length === 0 ? (
        <div className="py-3">
          <p className="text-[13.5px] font-medium text-fg">No accounts yet</p>
          <p className="mt-1 text-[13px] leading-relaxed text-fg-faint">
            Create the first one next to it. The person signs in through the same panel link and only sees the conversations you allow.
          </p>
        </div>
      ) : (
        <ul className="-mx-2 flex flex-col gap-0.5">
          {usuarios.map((u) => {
            const atual = u.login === selecionado;
            const pendente = comRascunho.includes(u.login);
            return (
              <li key={u.login}>
                <button
                  type="button"
                  aria-current={atual ? "true" : undefined}
                  onClick={() => aoEscolher(u.login)}
                  className={cn(
                    "focus-ring relative flex w-full items-center gap-3 rounded-control px-2 py-2.5 text-left transition-colors",
                    atual ? "bg-selected" : "hover:bg-elevated",
                  )}
                >
                  {atual && <span aria-hidden className="absolute top-2.5 bottom-2.5 left-0 w-0.5 rounded-r-full bg-accent" />}
                  <Avatar nome={u.nome} tipo="dm" tamanho="md" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className={cn("truncate text-[13.5px] font-medium", u.ativo ? "text-fg" : "text-fg-dim")}>{u.nome}</span>
                      {!u.ativo && <Badge>disabled</Badge>}
                    </span>
                    <span className="mt-0.5 block truncate text-[12.5px] text-fg-faint">
                      @{u.login} · <span className="font-mono tabular-nums">{u.chats.length}</span>{" "}
                      {u.chats.length === 1 ? "conversation" : "conversations"}
                    </span>
                  </span>
                  {pendente && (
                    <span title="Conversations selected and not saved" className="h-2 w-2 shrink-0 rounded-full bg-warn-mark">
                      <span className="sr-only">Conversations selected and not saved</span>
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
