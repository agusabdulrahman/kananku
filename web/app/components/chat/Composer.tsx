"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { ehPonteiroGrosso } from "@/lib/ponteiro-grosso";
import { checarSessao, useRotas } from "../RotasPainel";
import { Button, IconButton, Icone } from "../ui";

/* Conversation composer: AI draft (when there is one), reply field,
   attachments (image/video/audio/doc, also pasting an image) and send. */

function kindOf(file: File): "image" | "video" | "audio" | "document" {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  return "document";
}

const ALTURA_MAX = 160;

export function Composer({
  slug,
  groupJid,
  nome,
  onSent,
  draft,
  rascunho,
  onPedirRascunho,
}: {
  slug: string;
  groupJid: string | null;
  /** Name of the conversation, for the field label. */
  nome: string;
  onSent: () => void;
  /** Text coming from the panel copilot. `nonce` changes on every request to reapply the same text. */
  draft?: { text: string; nonce: number } | null;
  /** "Rascunho da IA" card (receives the "use text" that fills the field). */
  rascunho?: (usar: (texto: string) => void) => ReactNode;
  /** AI button in the composer; when absent, the button does not appear. */
  onPedirRascunho?: () => void;
}) {
  const rotas = useRotas();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingImage, setPendingImage] = useState<{ file: File; url: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const semDestino = !rotas.enviarTexto(slug, groupJid, "x");

  // The field grows with the text up to a cap; past that, it scrolls.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measures again on every text
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ALTURA_MAX, ta.scrollHeight)}px`;
  }, [text]);

  function usar(texto: string) {
    setText(texto);
    requestAnimationFrame(() => taRef.current?.focus());
  }

  // The panel copilot sends a draft: fills the field (never sends) and focuses it for review.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reapplies only when the nonce changes
  useEffect(() => {
    if (draft?.text) usar(draft.text);
  }, [draft?.nonce]);

  function onPaste(e: React.ClipboardEvent) {
    const item = Array.from(e.clipboardData.items).find((it) => it.type.startsWith("image/"));
    const file = item?.getAsFile();
    if (!file) return;
    e.preventDefault();
    setPendingImage((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return { file, url: URL.createObjectURL(file) };
    });
  }

  function clearPending() {
    setPendingImage((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  }

  // Revokes the pasted image ObjectURL on switch or unmount.
  useEffect(() => {
    return () => {
      if (pendingImage) URL.revokeObjectURL(pendingImage.url);
    };
  }, [pendingImage]);

  // Enter or Send: sends the pasted image (caption = text) if any, otherwise the text.
  async function submit() {
    if (pendingImage) {
      const file = pendingImage.file;
      clearPending();
      await sendFile(file);
      return;
    }
    send();
  }

  async function send() {
    const body = text.trim();
    const pedido = body ? rotas.enviarTexto(slug, groupJid, body) : null;
    if (!pedido || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = checarSessao(
        await fetch(pedido.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pedido.body),
        }),
        rotas,
      );
      // A body that is not JSON (proxy, error page) does not become a parse error on screen.
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? "falha no envio");
      setText("");
      // Updates as soon as the collector records the own message.
      setTimeout(onSent, 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "erro");
    } finally {
      setSending(false);
    }
  }

  async function sendFile(file: File) {
    const alvo = rotas.enviarMidia(slug, groupJid);
    if (!alvo || sending) return;
    setSending(true);
    setError(null);
    try {
      const form = new FormData();
      for (const [k, v] of Object.entries(alvo.campos)) form.set(k, v);
      form.set("kind", kindOf(file));
      form.set("file", file);
      if (text.trim()) form.set("caption", text.trim());
      const res = checarSessao(await fetch(alvo.url, { method: "POST", body: form }), rotas);
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? "falha no envio");
      setText("");
      setTimeout(onSent, 1200);
    } catch (e) {
      setError(e instanceof Error ? e.message : "erro");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="shrink-0 bg-bg px-7 pb-5 max-[860px]:px-3 max-[860px]:pb-3">
      <div className="mx-auto max-w-[720px] rounded-[12px] border border-line-2 bg-surface transition-[border-color,box-shadow] focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--color-accent-soft)]">
        {rascunho?.(usar)}
        {pendingImage && (
          <div className="pop-in mx-2.5 mt-2.5 inline-flex items-center gap-2 rounded-control border border-line bg-surface-2 p-1.5 pr-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={pendingImage.url} alt="" className="h-10 w-10 rounded object-cover" />
            <span className="text-[12px] text-fg-dim">Imagem colada, sai com o texto como legenda</span>
            <button
              type="button"
              onClick={clearPending}
              aria-label="Remover imagem"
              className="grid h-6 w-6 place-items-center rounded-[6px] text-fg-faint hover:bg-elevated hover:text-danger"
            >
              <Icone nome="x" tamanho={13} />
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="mx-3.5 mt-2.5 text-[12.5px] text-danger">
            Não saiu: {error}
          </p>
        )}
        <label className="sr-only" htmlFor={`resposta-${slug}`}>
          Mensagem para {nome}
        </label>
        <textarea
          id={`resposta-${slug}`}
          ref={taRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !ehPonteiroGrosso()) {
              e.preventDefault();
              submit();
            }
          }}
          rows={1}
          placeholder={semDestino ? "Ainda não há mensagem nesta conversa para responder" : "Responder como você…"}
          disabled={semDestino || sending}
          className="block max-h-40 min-h-[46px] w-full resize-none bg-transparent px-3.5 pb-1 pt-3 text-[14px] leading-[1.5] text-fg outline-none placeholder:text-fg-mute disabled:opacity-60 max-[860px]:text-[16px]"
        />
        <div className="flex items-center gap-0.5 px-2 pb-2 pt-1">
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) sendFile(f);
              e.target.value = "";
            }}
          />
          <IconButton
            size="sm"
            title="Anexar arquivo (o texto escrito vai como legenda)"
            aria-label="Anexar arquivo"
            onClick={() => fileRef.current?.click()}
            disabled={semDestino || sending}
            className="max-[860px]:h-10 max-[860px]:w-10"
          >
            <Icone nome="clip" />
          </IconButton>
          {onPedirRascunho && (
            <IconButton
              size="sm"
              title="Pedir um rascunho à IA"
              aria-label="Pedir um rascunho à IA"
              onClick={onPedirRascunho}
              className="max-[860px]:h-10 max-[860px]:w-10"
            >
              <Icone nome="spark" />
            </IconButton>
          )}
          <span className="flex-1" />
          <span className="mr-2.5 text-[12px] text-fg-faint max-[860px]:hidden">Enter envia · ⇧ Enter quebra linha</span>
          <Button
            size="sm"
            onClick={submit}
            loading={sending}
            disabled={semDestino || (!text.trim() && !pendingImage)}
            className="max-[860px]:h-10"
          >
            {!sending && <Icone nome="send" tamanho={15} />}
            {sending ? "Enviando…" : "Enviar"}
          </Button>
        </div>
      </div>
    </div>
  );
}
