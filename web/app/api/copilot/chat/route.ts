import { NextResponse } from "next/server";
import {
  buildContext,
  buildPrompt,
  type ChatMessage,
  COPILOT_MAX_TOKENS,
  type CopilotAction,
  isCopilotEnabled,
} from "@/lib/copilot";
import { resolveProvider, streamCopilot } from "@/lib/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ChatPost {
  slug?: string;
  action?: CopilotAction;
  messages?: ChatMessage[];
}

// SSE frame with only a `data:` line — the CopilotPanel parser reads `data:` lines and
// accepts JSON {text}/{error} or the literal [DONE]. Named events or JSON outside
// that shape (e.g.: {contextSize}) would be appended as raw text to the bubble, so
// we keep the minimal contract that the UI already implements.
function frame(data: string): Uint8Array {
  return new TextEncoder().encode(`data: ${data}\n\n`);
}

export async function POST(req: Request) {
  let body: ChatPost;
  try {
    body = (await req.json()) as ChatPost;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const { slug, action } = body;
  if (typeof slug !== "string" || !slug) {
    return NextResponse.json({ error: "slug inválido" }, { status: 400 });
  }
  if (action && action !== "resumir" && action !== "rascunhar") {
    return NextResponse.json({ error: "action inválida" }, { status: 400 });
  }
  const chat: ChatMessage[] = Array.isArray(body.messages)
    ? body.messages.filter(
        (m): m is ChatMessage =>
          !!m &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string",
      )
    : [];

  // Isolates by opt-in: a group without the copilot on never calls the AI provider.
  if (!(await isCopilotEnabled(slug))) {
    return NextResponse.json({ error: "copilot_disabled" }, { status: 403 });
  }

  // Provider resolved by env (OpenRouter/Anthropic/local). The key stays server-side.
  const provider = resolveProvider();
  if (!provider) {
    return NextResponse.json({ error: "no_provider" }, { status: 503 });
  }

  const { groupMemory, sharedMemory, messages } = await buildContext(slug);
  const prompt = buildPrompt({ groupMemory, sharedMemory, messages, action, chat });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const text of streamCopilot(provider, {
          prompt,
          action,
          maxTokens: COPILOT_MAX_TOKENS,
          signal: req.signal,
        })) {
          controller.enqueue(frame(JSON.stringify({ text })));
        }
        controller.enqueue(frame("[DONE]"));
      } catch (err) {
        // Handles the error INSIDE start — an uncaught exception would bring the stream down with no feedback.
        // A client abort (group switch/unmount) is not an error — it ends quietly.
        if ((err as Error)?.name === "AbortError") {
          controller.close();
          return;
        }
        const message = err instanceof Error ? err.message : "falha no copiloto";
        controller.enqueue(frame(JSON.stringify({ error: message })));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
