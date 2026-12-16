"use client";

import { useEffect, useState } from "react";
import type { Contrato, EstadoContrato } from "@/lib/contratos";
import { Field, Input, Select } from "./ui";

const ESTADOS: Array<{ id: EstadoContrato; rotulo: string }> = [
  { id: "sem", rotulo: "No contract" },
  { id: "ativo", rotulo: "Active" },
  { id: "pausado", rotulo: "Paused" },
  { id: "encerrado", rotulo: "Ended" },
];

const VAZIO: Contrato = { estado: "sem", inicio: null, fim: null, valorMensal: null, limiteMensagens: null, nota: "" };

/** Commercial state of the chat, saved in /api/contratos. Empty fields become null. */
export function ContratoForm({ slug, aoSalvar }: { slug: string; aoSalvar?: () => void }) {
  const [c, setC] = useState<Contrato | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    let vivo = true;
    fetch("/api/contratos", { cache: "no-store" })
      .then((r) => r.json())
      .then((todos: Record<string, Contrato>) => {
        if (vivo) setC(todos[slug] ?? VAZIO);
      })
      .catch(() => {
        if (vivo) setC(VAZIO);
      });
    return () => {
      vivo = false;
    };
  }, [slug]);

  /**
   * Saves the patch. Text fields save on blur, and leaving the field without having
   * typed anything is the common case: comparing with the current value avoids a POST
   * (and a file rewrite) on every focus pass.
   */
  async function salvar(patch: Partial<Contrato>) {
    if (!c) return;
    const mudou = (Object.keys(patch) as Array<keyof Contrato>).some((k) => patch[k] !== c[k]);
    if (!mudou) return;
    setSalvando(true);
    setErro(null);
    try {
      const res = await fetch("/api/contratos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, patch }),
      });
      const body = (await res.json()) as { contrato?: Contrato; error?: string };
      if (!res.ok || !body.contrato) throw new Error(body.error ?? "failed to save");
      setC(body.contrato);
      aoSalvar?.();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "error");
    } finally {
      setSalvando(false);
    }
  }

  if (!c) return <p className="mt-3 text-[12.5px] text-fg-faint">Loading contract…</p>;
  // Fields stay editable during saving: disabling takes focus away from
  // whoever is typing in the next field. The "salvando…" notice is enough.
  return (
    <section className="mt-3 space-y-3 rounded-control border border-line bg-surface p-3" aria-label="Edit contract">
      <Field label="Status" htmlFor={`contrato-estado-${slug}`}>
        <Select
          id={`contrato-estado-${slug}`}
          value={c.estado}
          onChange={(e) => salvar({ estado: e.target.value as EstadoContrato })}
        >
          {ESTADOS.map((e) => (
            <option key={e.id} value={e.id}>
              {e.rotulo}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Start" htmlFor={`contrato-inicio-${slug}`}>
          <Input
            id={`contrato-inicio-${slug}`}
            type="date"
              value={c.inicio ?? ""}
            onChange={(e) => salvar({ inicio: e.target.value || null })}
          />
        </Field>
        <Field label="End" htmlFor={`contrato-fim-${slug}`}>
          <Input
            id={`contrato-fim-${slug}`}
            type="date"
              value={c.fim ?? ""}
            onChange={(e) => salvar({ fim: e.target.value || null })}
          />
        </Field>
      </div>
      <Field label="Monthly value (R$)" htmlFor={`contrato-valor-${slug}`}>
        <Input
          id={`contrato-valor-${slug}`}
          type="number"
          min={0}
          step="0.01"
          className="font-mono tabular-nums"
          defaultValue={c.valorMensal ?? ""}
          onBlur={(e) => salvar({ valorMensal: e.target.value === "" ? null : Number(e.target.value) })}
        />
      </Field>
      <Field label="Message limit (30 days)" htmlFor={`contrato-limite-${slug}`}>
        <Input
          id={`contrato-limite-${slug}`}
          type="number"
          min={1}
          step={1}
          className="font-mono tabular-nums"
          defaultValue={c.limiteMensagens ?? ""}
          placeholder="no limit"
          onBlur={(e) => salvar({ limiteMensagens: e.target.value === "" ? null : Number(e.target.value) })}
        />
      </Field>
      <Field label="Note" htmlFor={`contrato-nota-${slug}`}>
        <Input
          id={`contrato-nota-${slug}`}
          type="text"
          defaultValue={c.nota}
          onBlur={(e) => salvar({ nota: e.target.value })}
          placeholder="E.g. annual renewal in December"
        />
      </Field>
      <p className="min-h-[1lh] text-[12px]" aria-live="polite">
        {erro ? <span className="text-danger">{erro}</span> : salvando ? <span className="text-fg-faint">Saving…</span> : null}
      </p>
    </section>
  );
}
