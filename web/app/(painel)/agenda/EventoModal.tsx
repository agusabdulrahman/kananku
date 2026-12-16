"use client";

import { useEffect, useState } from "react";
import { Button, Field, Input, Select, Textarea } from "@/app/components/ui";
import { entradaDoRascunho, type Rascunho } from "@/lib/agenda-semana";
import type { Agenda } from "@/lib/google/evento";

interface Props {
  rascunho: Rascunho;
  agendas: Agenda[];
  aoFechar: () => void;
  aoSalvar: () => void;
  /** Reloads the grid without closing (the event changed or vanished on Google). */
  aoRecarregar: () => void;
}

/** Create, edit or delete an event. A read-only agenda opens just to view. */
export function EventoModal({ rascunho, agendas, aoFechar, aoSalvar, aoRecarregar }: Props) {
  const [r, setR] = useState(rascunho);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const novo = !r.id;
  const leitura = !r.editavel;
  const gravaveis = agendas.filter((a) => a.gravavel);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") aoFechar();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [aoFechar]);

  function mudar<K extends keyof Rascunho>(campo: K, valor: Rascunho[K]) {
    setR((atual) => ({ ...atual, [campo]: valor }));
  }

  async function enviar(metodo: "POST" | "PATCH" | "DELETE") {
    setOcupado(true);
    setErro(null);
    try {
      const res =
        metodo === "DELETE"
          ? await fetch(`/api/agenda/eventos?${new URLSearchParams({ agenda: r.agenda, id: r.id ?? "" })}`, {
              method: "DELETE",
            })
          : await fetch("/api/agenda/eventos", {
              method: metodo,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(metodo === "PATCH" ? { ...entradaDoRascunho(r), id: r.id } : entradaDoRascunho(r)),
            });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 404) aoRecarregar();
      if (!res.ok) throw new Error(data.error ?? "failed to save");
      aoSalvar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "error");
      setOcupado(false);
    }
  }

  return (
    <div
      className="overlay-in fixed inset-0 z-50 grid place-items-center bg-scrim p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) aoFechar();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="ev-modal-titulo"
        className="pop-in flex max-h-full w-full max-w-md flex-col gap-3.5 overflow-y-auto rounded-[14px] bg-surface p-6 [box-shadow:var(--float)] max-[860px]:p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!leitura) void enviar(novo ? "POST" : "PATCH");
        }}
      >
        <h2 id="ev-modal-titulo" className="text-[16px] font-semibold tracking-[-0.01em] text-fg">
          {novo ? "New event" : leitura ? "Event" : "Edit event"}
        </h2>
        {leitura && (
          <p className="text-[12.5px] text-fg-dim">
            {r.organizador
              ? `The organizer (${r.organizador}) is the one who can change this event.`
              : "This calendar is read-only."}
          </p>
        )}
        {r.recorrente && !leitura && (
          <p className="text-[12.5px] text-fg-dim">Recurring event: the change applies to this day only.</p>
        )}
        <fieldset disabled={leitura || ocupado} className="flex flex-col gap-3">
          <Field label="Title" htmlFor="ev-titulo">
            <Input id="ev-titulo" autoFocus value={r.titulo} onChange={(e) => mudar("titulo", e.target.value)} />
          </Field>
          <label className="flex min-h-8 items-center gap-2 text-[13px] text-fg">
            <input
              type="checkbox"
              className="h-4 w-4 accent-accent"
              checked={r.diaInteiro}
              onChange={(e) => mudar("diaInteiro", e.target.checked)}
            />
            All day
          </label>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Start" htmlFor="ev-dia">
              <Input id="ev-dia" type="date" value={r.dia} onChange={(e) => mudar("dia", e.target.value)} />
            </Field>
            {!r.diaInteiro && (
              <Field label="Time" htmlFor="ev-hi">
                <Input id="ev-hi" type="time" value={r.horaInicio} onChange={(e) => mudar("horaInicio", e.target.value)} />
              </Field>
            )}
            <Field label="End" htmlFor="ev-diafim">
              <Input id="ev-diafim" type="date" value={r.diaFim} onChange={(e) => mudar("diaFim", e.target.value)} />
            </Field>
            {!r.diaInteiro && (
              <Field label="Time" htmlFor="ev-hf">
                <Input id="ev-hf" type="time" value={r.horaFim} onChange={(e) => mudar("horaFim", e.target.value)} />
              </Field>
            )}
          </div>
          {novo && (
            <Field label="Calendar" htmlFor="ev-agenda">
              <Select id="ev-agenda" value={r.agenda} onChange={(e) => mudar("agenda", e.target.value)}>
                {gravaveis.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nome}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Location" htmlFor="ev-local">
            <Input id="ev-local" value={r.local} onChange={(e) => mudar("local", e.target.value)} />
          </Field>
          <Field label="Description" htmlFor="ev-desc">
            <Textarea id="ev-desc" rows={3} value={r.descricao} onChange={(e) => mudar("descricao", e.target.value)} />
          </Field>
          <Field label="Guests" htmlFor="ev-conv" hint="Emails separated by commas. Google sends them an invite.">
            <Input id="ev-conv" value={r.convidados} onChange={(e) => mudar("convidados", e.target.value)} />
          </Field>
          {r.linkMeet ? (
            <a href={r.linkMeet} target="_blank" rel="noreferrer" className="self-start text-[13px] font-medium text-accent hover:underline">
              Join Meet
            </a>
          ) : (
            <label className="flex min-h-8 items-center gap-2 text-[13px] text-fg">
              <input type="checkbox" className="h-4 w-4 accent-accent" checked={r.meet} onChange={(e) => mudar("meet", e.target.checked)} />
              Create Google Meet link
            </label>
          )}
        </fieldset>
        {r.link && (
          <a href={r.link} target="_blank" rel="noreferrer" className="self-start text-[12.5px] text-fg-faint underline-offset-2 hover:text-fg hover:underline">
            Open in Google Calendar
          </a>
        )}
        {erro && (
          <p role="alert" className="text-[12.5px] text-danger">
            {erro}
          </p>
        )}
        <div className="mt-1 flex items-center gap-2">
          {!novo &&
            !leitura &&
            (confirmando ? (
              <Button type="button" variant="danger" size="sm" disabled={ocupado} onClick={() => void enviar("DELETE")}>
                Confirm deletion
              </Button>
            ) : (
              <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmando(true)}>
                Delete
              </Button>
            ))}
          <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={aoFechar}>
            {leitura ? "Close" : "Cancel"}
          </Button>
          {!leitura && (
            <Button type="submit" size="sm" disabled={ocupado || !r.titulo.trim()}>
              {ocupado ? "Saving…" : "Save"}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
