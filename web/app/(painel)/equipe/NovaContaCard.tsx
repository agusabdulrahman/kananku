"use client";

import { useState } from "react";
import { Button, Card, Field, Icone, Input } from "@/app/components/ui";
import type { RodarComando } from "./tipos";

/** New account form. An empty password makes the server generate one; it shows up once, at the top of the screen. */
export function NovaContaCard({
  carregando,
  podeCancelar,
  rodar,
  aoCancelar,
  aoCriar,
}: {
  carregando: boolean;
  podeCancelar: boolean;
  rodar: RodarComando;
  aoCancelar: () => void;
  aoCriar: (login: string, senhaGerada?: string) => void;
}) {
  const [login, setLogin] = useState("");
  const [nome, setNome] = useState("");
  const [senha, setSenha] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function criar(e: React.FormEvent) {
    e.preventDefault();
    if (enviando) return;
    setEnviando(true);
    const r = await rodar({ acao: "criar", login: login.trim(), nome: nome.trim(), senha });
    setEnviando(false);
    if (!r) return;
    const criado = login.trim();
    setLogin("");
    setNome("");
    setSenha("");
    aoCriar(criado, r.senhaGerada);
  }

  const pronto = login.trim() !== "" && nome.trim() !== "";

  return (
    <form onSubmit={(e) => void criar(e)} aria-labelledby="nova-conta-titulo">
      <Card
        id="nova-conta"
        titulo="New account"
        icone={<Icone nome="user-plus" />}
        rodape={
          <>
            <span className="min-w-0 truncate">A pessoa entra pelo mesmo link e cai no atendimento.</span>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {podeCancelar && (
                <Button variant="ghost" size="sm" onClick={aoCancelar}>
                  Cancel
                </Button>
              )}
              <Button type="submit" size="sm" variant={pronto ? "primary" : "subtle"} loading={enviando} disabled={carregando}>
                Create account
              </Button>
            </div>
          </>
        }
      >
        <p className="max-w-[64ch] text-[13.5px] leading-relaxed text-fg-dim">
          Each team member has their own login and password and only sees the conversations you allow, with no notes, contract or
          copilot. What they send goes out as you, passing through the same text checks.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-4 max-[860px]:grid-cols-1">
          <Field label="Login" htmlFor="nova-login" hint="2 to 32 lowercase letters, numbers, dot, hyphen or _.">
            <Input
              id="nova-login"
              value={login}
              onChange={(e) => setLogin(e.target.value.toLowerCase())}
              placeholder="ana"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
              className="font-mono"
            />
          </Field>
          <Field label="Name" htmlFor="nova-nome" hint="How it appears on the messages this person sends.">
            <Input id="nova-nome" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ana Souza" autoComplete="off" required />
          </Field>
          <Field label="Password" htmlFor="nova-senha" hint="Leave empty to generate a strong password. If you type one, use at least 8 characters.">
            <Input id="nova-senha" type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" />
          </Field>
        </div>
      </Card>
    </form>
  );
}
