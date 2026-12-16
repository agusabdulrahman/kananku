import Anthropic from "@anthropic-ai/sdk";
import type { CopilotAction, NeutralPrompt } from "./copilot";

/**
 * PROVIDER layer of the copilot — the only place coupled to a model SDK/HTTP.
 * Receives the NeutralPrompt (lib/copilot.ts) and adapts it to each provider:
 *  - "openai": any OpenAI-compatible endpoint (OpenRouter, local Ollama, etc.)
 *  - "anthropic": native Anthropic SDK.
 * Switching provider/model is only env — no code.
 *
 * Mixed per action: `rascunhar` may use a different model (more natural drafting) from the one
 * used to summarize/interpret/chat (reasoning). Configurable by env.
 */

export type Provider = "anthropic" | "openai";

export interface CopilotProvider {
  provider: Provider;
  /** Human label for the panel: "OpenRouter", "Anthropic", "modelo local". */
  label: string;
  /** Base URL (openai-compatible only). */
  baseUrl?: string;
  apiKey: string;
  /** OpenRouter fallbacks (tries in order). */
  fallbacks: string[];
  /** Model for an action (draft has an override). */
  modelFor(action?: CopilotAction): string;
}

function rotulo(baseUrl: string): string {
  if (/openrouter\.ai/.test(baseUrl)) return "OpenRouter";
  if (/localhost|127\.0\.0\.1|:11434/.test(baseUrl)) return "modelo local";
  return "OpenAI-compatible";
}

/**
 * Resolves the provider from the environment. `COPILOT_PROVIDER` forces (openai|anthropic);
 * without it, uses openai-compatible if `COPILOT_OPENAI_API_KEY` is set, otherwise Anthropic if
 * `ANTHROPIC_API_KEY` is set. Returns null if nothing is configured (→ 503 on the route).
 */
export function resolveProvider(): CopilotProvider | null {
  const explicit = process.env.COPILOT_PROVIDER?.toLowerCase();
  const orKey = process.env.COPILOT_OPENAI_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;

  const wantOpenai = explicit === "openai" || (explicit !== "anthropic" && !!orKey);
  if (wantOpenai && orKey) {
    const baseUrl = (process.env.COPILOT_OPENAI_BASE_URL || "https://openrouter.ai/api/v1").replace(
      /\/+$/,
      "",
    );
    const model = process.env.COPILOT_OPENAI_MODEL || "openai/gpt-4o-mini";
    const draft = process.env.COPILOT_OPENAI_MODEL_DRAFT || model;
    const fallbacks = (process.env.COPILOT_OPENAI_MODELS_FALLBACK || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      provider: "openai",
      label: rotulo(baseUrl),
      baseUrl,
      apiKey: orKey,
      fallbacks,
      // sugerir = natural drafting (same as rascunhar) → draft model.
      modelFor: (a) =>
        a === "rascunhar" || a === "sugerir" || a === "followup" ? draft : model,
    };
  }

  if ((explicit === "anthropic" || !explicit) && anthropicKey) {
    const model = process.env.COPILOT_ANTHROPIC_MODEL || "claude-haiku-4-5";
    const draft = process.env.COPILOT_ANTHROPIC_MODEL_DRAFT || model;
    return {
      provider: "anthropic",
      label: "Anthropic",
      apiKey: anthropicKey,
      fallbacks: [],
      // sugerir = natural drafting (same as rascunhar) → draft model.
      modelFor: (a) =>
        a === "rascunhar" || a === "sugerir" || a === "followup" ? draft : model,
    };
  }

  return null;
}

export interface StreamArgs {
  prompt: NeutralPrompt;
  action?: CopilotAction;
  maxTokens: number;
  signal?: AbortSignal;
}

/** Streams the copilot response as text deltas (any provider). */
export async function* streamCopilot(
  p: CopilotProvider,
  args: StreamArgs,
): AsyncGenerator<string> {
  if (p.provider === "anthropic") {
    yield* streamAnthropic(p, args);
  } else {
    yield* streamOpenAICompatible(p, args);
  }
}

/* ------------------------------------------------------------------ */
/* Anthropic nativo                                                    */
/* ------------------------------------------------------------------ */

async function* streamAnthropic(
  p: CopilotProvider,
  { prompt, action, maxTokens, signal }: StreamArgs,
): AsyncGenerator<string> {
  const client = new Anthropic({ apiKey: p.apiKey });
  const system: Anthropic.TextBlockParam[] = prompt.system.map((b) =>
    b.cache
      ? { type: "text", text: b.text, cache_control: { type: "ephemeral" } }
      : { type: "text", text: b.text },
  );
  const messages: Anthropic.MessageParam[] = prompt.messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));

  const stream = client.messages.stream(
    { model: p.modelFor(action), max_tokens: maxTokens, system, messages },
    { signal },
  );
  for await (const ev of stream) {
    if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
      yield ev.delta.text;
    }
  }
}

/* ------------------------------------------------------------------ */
/* OpenAI-compatible (OpenRouter / Ollama / etc.)                      */
/* ------------------------------------------------------------------ */

async function* streamOpenAICompatible(
  p: CopilotProvider,
  { prompt, action, maxTokens, signal }: StreamArgs,
): AsyncGenerator<string> {
  // OpenAI-compatible uses ONE system message; joins the neutral blocks.
  const systemText = prompt.system.map((b) => b.text).join("\n\n");
  const model = p.modelFor(action);
  const body: Record<string, unknown> = {
    model,
    max_tokens: maxTokens,
    stream: true,
    messages: [{ role: "system", content: systemText }, ...prompt.messages],
  };
  // OpenRouter: model fallback array (tries in order if the 1st fails).
  if (p.fallbacks.length) body.models = [model, ...p.fallbacks];

  const res = await fetch(`${p.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${p.apiKey}`,
      // Optional app identification (rankings/attribution on OpenRouter).
      "HTTP-Referer": "https://github.com/sumioshi/wacrew",
      "X-Title": "Signal Room Copiloto",
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok || !res.body) {
    const txt = await res.text().catch(() => "");
    throw new Error(`provedor ${res.status}: ${extractError(txt) || res.statusText}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep = buffer.indexOf("\n\n");
    while (sep !== -1) {
      const eventBlock = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      for (const line of eventBlock.split("\n")) {
        const t = line.trimStart();
        // OpenRouter SSE comments (": OPENROUTER PROCESSING") do not start with "data:".
        if (!t.startsWith("data:")) continue;
        const payload = t.slice(5).trim();
        if (payload === "[DONE]") return;
        let obj: {
          error?: { message?: string };
          choices?: { delta?: { content?: string } }[];
        };
        try {
          obj = JSON.parse(payload);
        } catch {
          continue;
        }
        // An OpenRouter mid-stream error comes as a chunk with an `error` field at the top.
        if (obj.error) throw new Error(obj.error.message || "erro no provedor");
        const delta = obj.choices?.[0]?.delta?.content;
        if (delta) yield delta;
      }
      sep = buffer.indexOf("\n\n");
    }
  }
}

/** Extracts the error message from a provider JSON body (pre-stream). */
function extractError(txt: string): string {
  try {
    const j = JSON.parse(txt) as { error?: { message?: string } };
    return j.error?.message ?? "";
  } catch {
    return txt.slice(0, 160);
  }
}
