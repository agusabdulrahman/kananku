import { NextResponse } from "next/server";
import { type FilaEntrada, JANELA_INICIAL_MS, selecionarFila } from "@/lib/agente-fila";
import { preflight, respostaOk, rota } from "@/lib/api-v1";
import { readGroupRecords } from "@/lib/data";
import { readLinks } from "@/lib/links";
import { readTriage } from "@/lib/triage";
import { readTriagemSeen } from "@/lib/triagem-seen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Step zero of the triage workflow, with no AI: which chats linked to a repository
 * have a new third-party message since the last checkpoint. `?slug=` forces one chat
 * (manual workflow_dispatch): ignores the checkpoint and treats an absent agent as
 * `issue`, but still requires the link to a repository.
 */
export const GET = rota("read", async ({ req }) => {
  const forcar = new URL(req.url).searchParams.get("slug")?.trim() || null;
  const [links, triagem, seen] = await Promise.all([readLinks(), readTriage(), readTriagemSeen()]);
  const entradas: FilaEntrada[] = [];
  for (const [slug, link] of Object.entries(links)) {
    if (forcar && slug !== forcar) continue;
    const agente = forcar ? (triagem.agente[slug] ?? "issue") : (triagem.agente[slug] ?? "off");
    if (agente === "off" || !link.github) continue;
    const seenDoSlug = forcar ? null : (seen[slug] ?? null);
    const desde = seenDoSlug ?? new Date(Date.now() - JANELA_INICIAL_MS).toISOString();
    const registros = await readGroupRecords(slug);
    // records is the chat entire history (it may be thousands of messages),
    // but selecionarFila only uses what is newer than `desde` — mapping everything
    // on every call wastes work on every workflow poll. Since the
    // file is append-only (chronological order), it is enough to walk from the back to
    // the front until finding something <= desde and stop; the rest (older) would
    // not enter the queue anyway.
    const cauda: Array<{ timestamp: string; fromMe: boolean }> = [];
    for (let i = registros.length - 1; i >= 0; i--) {
      const r = registros[i];
      if (!r || r.timestamp <= desde) break;
      cauda.push({ timestamp: r.timestamp, fromMe: Boolean(r.fromMe) });
    }
    cauda.reverse();
    entradas.push({
      slug,
      cliente: link.cliente || slug,
      github: link.github,
      brainDir: link.brainDir,
      agente,
      executor: triagem.executor[slug] ?? "claude",
      seen: seenDoSlug,
      mensagens: cauda,
    });
  }
  return respostaOk(selecionarFila(entradas, Date.now()));
});

export const OPTIONS = (req: Request): NextResponse => preflight(req);
