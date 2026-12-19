import { NextResponse } from "next/server";
import { buildContacts, numberFromJid, roleOf } from "@/lib/contacts";
import {
  buildContext,
  buildPrompt,
  COPILOT_MAX_TOKENS,
  isCopilotEnabled,
} from "@/lib/copilot";
import { readGroupMessages } from "@/lib/data";
import { resolveProvider, streamCopilot } from "@/lib/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface SuggestPost {
  slug?: string;
  messageId?: string;
  /** Forces a new call ignoring the process cache ("regenerar" button). */
  refresh?: boolean;
}

interface SuggestMeta {
  groundedInMemory: boolean;
}

interface CacheEntry {
  text: string;
  meta: SuggestMeta;
  signature: string;
}

// PROCESS cache (no disk): key = slug:messageId. Resets on restart — acceptable.
// `signature` = context signature (ids of the msgs up to the target + memory size);
// if it changes (memory edited / new context arrived before the target), it invalidates and regenerates.
const CACHE = new Map<string, CacheEntry>();

function frame(data: string): Uint8Array {
  return new TextEncoder().encode(`data: ${data}\n\n`);
}

// Memory origin marker that the model emits on the 1st line: [[MEM:ok]] / [[MEM:none]].
const MEM_MARKER = /^\s*\[\[MEM:(ok|none)\]\]\s*\n?/i;

// A follow-up is only suggested when MY last message has stood still for this long.
const FOLLOWUP_AFTER_MS = Number(process.env.COPILOT_FOLLOWUP_AFTER_MIN ?? 60) * 60_000;

export async function POST(req: Request) {
  let body: SuggestPost;
  try {
    body = (await req.json()) as SuggestPost;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { slug, messageId, refresh } = body;
  if (typeof slug !== "string" || !slug) {
    return NextResponse.json({ error: "invalid slug" }, { status: 400 });
  }
  if (typeof messageId !== "string" || !messageId) {
    return NextResponse.json({ error: "invalid messageId" }, { status: 400 });
  }

  // Opt-in: a group without the copilot on never calls the provider.
  if (!(await isCopilotEnabled(slug))) {
    return NextResponse.json({ error: "copilot_disabled" }, { status: 403 });
  }

  const provider = resolveProvider();
  if (!provider) {
    return NextResponse.json({ error: "no_provider" }, { status: 503 });
  }

  // Resolves the target bubble: it must exist, be RECEIVED (not mine) and have no reply from me afterwards.
  const [all, contacts] = await Promise.all([readGroupMessages(slug), buildContacts()]);
  const idx = all.findIndex((m) => m.id === messageId);
  if (idx === -1) {
    return NextResponse.json({ error: "alvo not found" }, { status: 404 });
  }
  const target = all[idx];
  // Mode: RECEIVED target (not mine) → suggest a reply; my STALLED target → follow-up.
  const isFollowup = target.fromMe === true;
  if (isFollowup) {
    // It must be the last message (nobody replied afterwards)…
    if (idx !== all.length - 1) {
      return NextResponse.json({ error: "target already answered" }, { status: 409 });
    }
    // …and have stood still long enough (avoids a follow-up right after sending).
    const ageMs = Date.now() - new Date(target.timestamp).getTime();
    if (ageMs < FOLLOWUP_AFTER_MS) {
      return NextResponse.json({ error: "muito cedo para follow-up" }, { status: 409 });
    }
  } else {
    // Did I already reply after the target? (a message of mine after it) → does not suggest.
    const respondedAfter = all
      .slice(idx + 1)
      .some((m) => m.fromMe || roleOf(contacts, numberFromJid(m.sender)) === "me");
    if (respondedAfter) {
      return NextResponse.json({ error: "target already answered" }, { status: 409 });
    }
  }
  const action = isFollowup ? "followup" : "sugerir";

  const { groupMemory, sharedMemory, messages } = await buildContext(slug);

  // Context signature: what invalidates the suggestion if it changes.
  const cacheKey = `${slug}:${messageId}`;
  const signature = `${groupMemory.length}:${sharedMemory.length}:${all
    .slice(0, idx + 1)
    .map((m) => m.id)
    .join(",")}`;

  const cached = CACHE.get(cacheKey);
  if (!refresh && cached && cached.signature === signature) {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(frame(JSON.stringify({ meta: cached.meta })));
        controller.enqueue(frame(JSON.stringify({ text: cached.text })));
        controller.enqueue(frame("[DONE]"));
        controller.close();
      },
    });
    return new Response(stream, { headers: sseHeaders() });
  }

  const prompt = buildPrompt({
    groupMemory,
    sharedMemory,
    messages,
    action,
    chat: [],
    targetTimestamp: target.timestamp,
  });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let raw = "";
      let metaSent = false;
      let grounded = false;
      // Holds the start until the marker is decided; then streams the clean body.
      let pending = "";
      let bodyStarted = false;

      const emitMeta = (g: boolean) => {
        grounded = g;
        metaSent = true;
        controller.enqueue(frame(JSON.stringify({ meta: { groundedInMemory: g } })));
      };

      try {
        for await (const delta of streamCopilot(provider, {
          prompt,
          action,
          maxTokens: COPILOT_MAX_TOKENS,
          signal: req.signal,
        })) {
          raw += delta;

          if (!bodyStarted) {
            // Accumulates until it can decide the marker (1st line) without leaking into the body.
            pending += delta;
            const match = MEM_MARKER.exec(pending);
            if (match) {
              emitMeta(match[1].toLowerCase() === "ok");
              const rest = pending.slice(match[0].length);
              bodyStarted = true;
              pending = "";
              if (rest) controller.enqueue(frame(JSON.stringify({ text: rest })));
            } else if (pending.includes("\n") || pending.length > 64) {
              // No marker on the 1st line: assumes no-basis and treats everything as body.
              emitMeta(false);
              bodyStarted = true;
              const rest = pending;
              pending = "";
              if (rest) controller.enqueue(frame(JSON.stringify({ text: rest })));
            }
            continue;
          }

          controller.enqueue(frame(JSON.stringify({ text: delta })));
        }

        // The stream ended still within the initial buffer (a very short reply with no \n).
        if (!bodyStarted && pending) {
          const match = MEM_MARKER.exec(pending);
          if (match) {
            emitMeta(match[1].toLowerCase() === "ok");
            const rest = pending.slice(match[0].length);
            if (rest) controller.enqueue(frame(JSON.stringify({ text: rest })));
          } else {
            if (!metaSent) emitMeta(false);
            controller.enqueue(frame(JSON.stringify({ text: pending })));
          }
        }
        if (!metaSent) emitMeta(false);

        // Stores the clean body (without the marker) in the process cache.
        const cleanBody = raw.replace(MEM_MARKER, "").trim();
        if (cleanBody) {
          CACHE.set(cacheKey, {
            text: cleanBody,
            meta: { groundedInMemory: grounded },
            signature,
          });
        }

        controller.enqueue(frame("[DONE]"));
      } catch (err) {
        if ((err as Error)?.name === "AbortError") {
          controller.close();
          return;
        }
        const message = err instanceof Error ? err.message : "suggestion failed";
        controller.enqueue(frame(JSON.stringify({ error: message })));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, { headers: sseHeaders() });
}

function sseHeaders(): HeadersInit {
  return {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  };
}
