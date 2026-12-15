import { NextResponse } from 'next/server';
import { conversasDaRequisicao } from '@/lib/caixa-dados';
import { buildContacts, numberFromJid, roleOf } from '@/lib/contacts';
import { DATA_DIR, safeDataPath } from '@/lib/paths';
import { parseFiltro, parseSlugs } from '@/lib/sse-filtro';
import { abrirStreamEventos, type StreamHandle } from '@/lib/sse-stream';
import { parseCursor } from '@/lib/sse-tail';
import { readTriage } from '@/lib/triage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/events?slug=a,b[&alertar=1][&todos=1][&fromMe=0|1][&ocultar=coletor][&papel=client]
 * SSE stream of NEW messages of the conversations (messages.jsonl line + `slug`),
 * from the moment of connection. Each event carries `id:` (cursor per conversation);
 * resending in `Last-Event-ID` resumes from the gap. `alertar=1` includes all
 * conversations with `alertar` on in triage; `todos=1` includes all active
 * (non-muted) conversations. It is the "on-call" channel of the Monitor and of the panel
 * notification bell. It also emits `event: entrega` (transition of a humanized
 * delivery of those conversations: interrupted, delivered…). Behind the same Basic
 * Auth as the panel (proxy.ts covers /api).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const modoAlertar = url.searchParams.get('alertar') === '1';
  const modoTodos = url.searchParams.get('todos') === '1';
  let slugs = parseSlugs(url.searchParams);

  for (const s of slugs) {
    try {
      safeDataPath(s, 'messages.jsonl');
    } catch {
      return NextResponse.json({ error: `slug inválido: ${s}` }, { status: 400 });
    }
  }

  if (modoAlertar || modoTodos) {
    const t = await readTriage();
    if (modoAlertar) {
      for (const s of Object.keys(t.alertar).filter((k) => t.alertar[k])) {
        try {
          safeDataPath(s, 'messages.jsonl');
          slugs.push(s);
        } catch {
          return NextResponse.json({ error: `slug inválido: ${s}` }, { status: 400 });
        }
      }
    }
    if (modoTodos) {
      const grupos = await conversasDaRequisicao();
      for (const g of grupos) {
        if (t.muted[g.slug]) continue;
        try {
          safeDataPath(g.slug, 'messages.jsonl');
          slugs.push(g.slug);
        } catch {
          // Silently ignores any invalid slug when it comes from todos=1
        }
      }
    }
    slugs = [...new Set(slugs)];
  }

  if (!slugs.length && !modoAlertar && !modoTodos) {
    return NextResponse.json({ error: 'slug (ou alertar=1 / todos=1) obrigatório' }, { status: 400 });
  }

  const filtro = parseFiltro(url.searchParams);
  const contatos = filtro.papel.size ? await buildContacts() : null;
  const papelDe = (sender: string) =>
    contatos ? roleOf(contatos, numberFromJid(sender)) : ('client' as const);
  const cursor = parseCursor(req.headers.get('last-event-id'));

  const enc = new TextEncoder();
  let handle: StreamHandle | null = null;
  const stream = new ReadableStream({
    start(controller) {
      let fechado = false;
      const fechar = () => {
        if (fechado) return;
        fechado = true;
        handle?.close();
        try {
          controller.close();
        } catch {
          /* already closed by the runtime */
        }
      };
      handle = abrirStreamEventos({ dataDir: DATA_DIR, slugs, cursor, filtro, papelDe, entregas: true }, (frame) => {
        if (fechado) return;
        try {
          controller.enqueue(enc.encode(frame));
        } catch {
          fechar();
        }
      });
      req.signal.addEventListener('abort', fechar);
    },
    cancel() {
      handle?.close();
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    },
  });
}
