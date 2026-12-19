# kananku: Agent Architecture

How the agent works end to end: where it gets context, how it decides, how it writes, how it
"learns", how loops run, and how it connects to MCP and data.

> **Read this first (what is and is not in the code).**
> - kananku does **not** run its own ReAct loop (model calls a tool, observes, repeats) inside the
>   server. The reasoning loop lives in an **external agent** (Claude Code, claude.ai, Codex) that
>   uses kananku's MCP tools. kananku's own AI calls are single-shot (prompt in, text out).
> - "Self-learning" here means **memory files, a measured style baseline and a review log**. There is
>   no model training or fine-tuning.
> - Everything the model writes passes through **deterministic code gates**. The model proposes, the
>   code vetoes.

## Contents

1. [Big picture](#1-big-picture)
2. [Data layer](#2-data-layer)
3. [Three ways an agent acts](#3-three-ways-an-agent-acts)
4. [The reply pipeline](#4-the-reply-pipeline)
5. [Guardrails: the code gates](#5-guardrails-the-code-gates)
6. [Human-paced delivery](#6-human-paced-delivery)
7. [Memory and "self-learning"](#7-memory-and-self-learning)
8. [Loops and scheduled work](#8-loops-and-scheduled-work)
9. [MCP: how external agents connect](#9-mcp-how-external-agents-connect)
10. [Model providers](#10-model-providers)
11. [Failure behavior](#11-failure-behavior)
12. [Known gaps](#12-known-gaps)

---

## 1. Big picture

<p align="center"><img src="diagrams/architecture.png" width="860" alt="Architecture: WhatsApp, collector, data files, panel, MCP server, LLM provider and external agent"></p>
<p align="center"><sub>Editable source: <a href="diagrams/architecture.html">architecture.html</a></sub></p>

| Layer | Responsibility |
|---|---|
| **Collector** (`src/`) | Talks to WhatsApp. Records everything, runs the delivery queue, runs the scheduled loops (radar, report, dispatch, wake-up). |
| **Panel** (`web/`) | UI, copilot, auto-send writer, all reviews (`web/lib/estilo/`). Single owner of "what is allowed to leave". |
| **MCP server** (`web/mcp/`) | 37 tools that let an external agent read, reason and act on the same data. |
| **External agent** | The actual ReAct-style reasoner. Brings its own model and loop. |

Design rule: **the collector is dumb and reliable, the panel is smart and strict, the agent is
flexible and untrusted.** The agent never talks to WhatsApp directly; it asks the panel/collector,
which enforce the rules.

---

## 2. Data layer

Plain files, no database. Easy to inspect, back up and sync.

```
data/<chat>/
  messages.jsonl          one line per message (source of truth)
  reactions.jsonl
  log.md                  readable copy
  audio/ video/ image/ document/ transcripts/
  copilot/memory.md       curated memory of this client (editable in the panel)
data/.triage.json         per-chat state: mode, copilot, notes, tags, agent, ...
data/.revisoes.jsonl      log of every style review (score, hits, sent or not)
data/.estilo-baseline.json  measured writing baseline of the operator
data/despacho/*.json      decision queue produced by the triage agent
```

Key properties:

- **One slug per chat**, stable by JID (renaming a group does not change it).
- **Two collectors can exist** (local Mac and cloud). `scripts/sync-pull.ts` merges the cloud
  `.jsonl` into the local `data/` incrementally and de-duplicates by message id. The cloud is the
  complete source; media is fetched on demand (`midia_pendente` is normal, not an error).
- Each message records **who wrote it** (`origem`/`ator`): client, operator on phone, operator on
  panel, teammate, the AI (`ator: "ia"`), or Meta AI. This is how the agent avoids answering over a
  human.

---

## 3. Three ways an agent acts

### 3.1 Copilot (human in the loop, in the panel)

Single-shot calls with a fixed action: `resumir`, `rascunhar` (draft), `sugerir` (suggest),
`followup`. `lib/copilot.ts` builds a **neutral prompt**:

```
[stable block]  base instruction + PROJECT MEMORY + THIS CLIENT'S MEMORY
[volatile block] the chat window + the action
```

`lib/llm.ts` adapts it to the provider. The operator sees the draft and approves or edits it.

### 3.2 AI auto-send (no human, inside the panel)

Triggered by the collector, not by an external agent. Per-chat `autonomo` flag plus `copilot` flag
both on. Flow (`src/app/auto-resposta*.ts` → `POST /api/copilot/auto-reply` →
`web/lib/auto-resposta.ts`):

<p align="center"><img src="diagrams/auto-send-flow.png" width="760" alt="Auto-send flow: addressed, wait, still needs a reply, model writes, grounded and approved, queued or held"></p>
<p align="center"><sub>Editable source: <a href="diagrams/auto-send-flow.html">auto-send-flow.html</a></sub></p>

The model must start its output with a marker, `[[MEM:ok]]` or `[[MEM:none]]`. `none` means
"nothing in memory to base this on", and the code **holds** the reply. This is the main
anti-hallucination gate: no memory, no auto reply.

### 3.3 External agent over MCP (the real agent loop)

An external agent is woken (by a monitor/on-call mechanism, see [section 8](#8-loops-and-scheduled-work)),
then loops on its own:

<p align="center"><img src="diagrams/agent-loop.png" width="760" alt="Agent loop: wake, observe, think, act and check around shared data"></p>
<p align="center"><sub>Editable source: <a href="diagrams/agent-loop.html">agent-loop.html</a></sub></p>

In tool terms:

```
observe   caixa_de_entrada / ler_mensagens / buscar / transcrever / ver_imagem
think     (the external model; skills define voice and conduct)
act       preparar_resposta → revisar_texto → responder
observe   status_envio, plantão stream ("Entrega interrompida", "Você (celular)")
repeat
```

This is a **ReAct pattern**, but implemented by the client agent, with kananku supplying the tools,
the guardrails and the feedback signals. Per-chat mode decides whether it must ask first:

| Mode | Agent behavior |
|---|---|
| `confirmar` (default) | Show the text to the operator and wait for OK. Convention the agent respects. |
| `autonomo` | Send directly. Still goes through every code gate in section 5. |

---

## 4. The reply pipeline

Whoever writes (panel AI or external agent), the send path is the same:

```
draft  →  review (rules + score)  →  posture review (cheap model)  →  anti-flood  →  ticket  →  human-paced delivery
```

1. **Prepare**: `preparar_resposta(chat)` returns recent account style, what the client left
   open, Brasília time and the right period greeting.
2. **Write**: the agent writes 2 or 3 candidates (`candidatos`).
3. **Pick in code**: `estilo/escolher.ts` scores each and sends the one that deviates least.
   Selecting in code works better than forbidding in the prompt, because naming a forbidden form
   to a model makes it more likely to appear.
4. **Gates**: section 5. Refusal returns `hits` and `sugestoes`; nothing was sent; rewrite.
5. **Ticket**: `responder` returns a ticket, delivery happens later, see section 6.

---

## 5. Guardrails: the code gates

All deterministic unless noted. A **block** never passes; the rest adds into a **score**.

| Gate | File | What it stops |
|---|---|---|
| Review blocks | `estilo/revisar.ts` | Wrong form of address, confessions of guilt ("foi mal"), repeated bubble, receipt-style openings. |
| Style score | `estilo/revisar.ts`, `baseline.ts` | Deviation from **this operator's** measured habits (colon intros, dashes, trailing periods, repeated openings, drama, minimizers...). Score ≥ 4 or a grave hit = refuse. |
| Identity | `estilo/identidade.ts` | Revealing it is an AI, speaking of the operator in third person. Also yields to the operator: if the client asks "are you a bot?" or the operator answered by hand, autonomous mode steps aside. |
| Posture (LLM) | `estilo/postura.ts` | Four history-dependent faults: `entendimento`, `concordancia`, `conserto`, `cobranca`. A cheap model reads the last 60 messages. A failed call never blocks a send. |
| Anti-flood | `src/app/anti-flood-core.ts` | Too many sends per window, per chat and per account. Three refusals in 60 min lock automation on that chat. See `docs/anti-flood.md`. |
| Operator takeover | `src/humano/vigia.ts` | Client wrote again or operator replied by hand: the live ticket is interrupted. |
| Memory grounding | `auto-resposta.ts` | `MEM:none` holds the auto-reply. |

The score threshold is calibrated against the operator's own history: the target is to refuse at
most about 6% of messages the operator wrote themselves.

---

## 6. Human-paced delivery

`responder` does not send immediately. It creates a **ticket** (`src/humano/`):

- **Latency model** (`latencia.ts`): active conversation (median ~30 s) or cold (minutes to hours,
  cap 4 h). Inputs: gap since the client wrote, time of day, business hours, the pace of both
  sides, urgency (`agora` / `normal` / `calma`).
- **Delivery plan** (`plano.ts`): a sequence of steps `pausa`, `digitando`, `enviar`, with jitter
  and log-normal pauses. Read receipt comes first, typing speed follows the operator's measured
  speed. Optional typo + `*correction` bubble.
- **Human work time**: media the client sent (video, long audio, document pages) sets a floor on
  the wait, as if a person had to watch or read it.
- **State machine** (`fila-core.ts`): `agendado → entregando → entregue`, or `cancelado` /
  `interrompido` (reasons: new client message, operator replied, restart, failure, replaced).
  One live ticket per chat; a new `responder` replaces the old one.

`entregando 0/N` mid-way is the human pace, not a hang. After any cancel or interruption the agent
must `ler_mensagens` before sending again, because part may already be out.

---

## 7. Memory and "self-learning"

The system improves through **data it accumulates and re-reads**, not through model updates.

| Mechanism | Where | What changes over time |
|---|---|---|
| **Client memory** | `data/<chat>/copilot/memory.md` | Curated facts, tone, form of address, deadlines. Edited in the panel or by an agent. Most specific, so it wins on conflict. Injected into every prompt. |
| **Project memory** | `~/.claude/projects/<slug>/memory/*.md` (`memory.ts`) | Cross-session knowledge the operator keeps with Claude Code. Linked per chat through `memorySources`. Size-budgeted (`COPILOT_SHARED_MEMORY_BUDGET`), newest first when cut. |
| **Style baseline** | `data/.estilo-baseline.json` | Per-feature frequencies measured on messages the **operator typed** (automation output is excluded so it cannot contaminate it). Recalculated with `npm run estilo-baseline`. A chat with 100+ operator messages gets its own baseline. The guard uses a z-score against it. |
| **Review log** | `data/.revisoes.jsonl` | Every review: score, hits, sent or not. Used to recalibrate thresholds with real data. |
| **Voice skill** | `gerar_voz` | Measures how the operator writes and generates a ready skill file (work vs personal) that agents load before writing. |
| **Notes and contract state** | `anotar`, `definir_contrato`, `registrar_feature` | Mini-CRM facts the next reply and the dashboard can use. |

**Is it automatic?** Mostly no. Memory files and baselines are updated when the operator or an
agent writes them or runs the script. The review log only records; recalibration is a manual step.
A true feedback loop (auto-promote facts from chats into memory, auto-tune thresholds) is a roadmap
item, see section 12.

**Model-agnostic on purpose.** Memory is plain markdown injected into the prompt. Nothing depends
on a provider-specific memory tool, so the model can be swapped by configuration.

---

## 8. Loops and scheduled work

kananku has two kinds of loops. Do not confuse them.

### 8.1 Collector loops (in code, deterministic)

| Loop | File | Job |
|---|---|---|
| **Auto-reply** | `src/app/auto-resposta.ts` | Waits for quiet, asks the panel to write and send. Retries up to 3 times, 60 s apart. |
| **Radar** | `src/app/radar*.ts` | Finds chats waiting too long, sends a digest to the operator's self-chat. Also watches the Baileys upstream once a day. |
| **Daily report** | `src/app/relatorio*.ts` | Sends a per-group report at a set time and weekdays. |
| **Dispatch** | `src/app/despacho*.ts` | Sends the numbered decision queue (`ok 3`, `não 2`, `edita 1: ...`) to the self-chat and executes the replies (label an issue, send a message). |
| **Reconciler** | `src/app/reconciler*.ts` | Detects gaps in history and fills them. |
| **Wake-up** | `src/app/despertador*.ts` | In the cloud, waits for a burst to close and fires a scheduled agent task with the list of chats. |

These are **pure core + thin I/O loop**: the `*-core.ts` files hold the decisions with no clock and
no I/O, which is why they are heavily unit-tested.

### 8.2 Agent loops (external, reasoning)

| Trigger | How | Used for |
|---|---|---|
| **Monitor on messages** | `/plantao` skill runs `scripts/plantao-stream.sh <slug>`: an SSE stream (`/api/events`) with resume (`Last-Event-ID`), a per-chat lock and a filter. Max 30 min, then re-arm. | Wake the agent on each client message. Prints `Name: text`, `Você (celular)`, `Painel (user)`, `IA da Meta`. |
| **Interval** | `/loop` or a cron | "Every X minutes" tasks. |
| **Cloud routine** | wake-up fires a scheduled task | Agent works with no open session. |
| **Daily pass** | `agenda-radar` skill | Follow-up reminders and meetings detected in chats → Google Calendar. |
| **Triage agent** | per-chat `agente` mode (`issue`) | Produces the dispatch queue; a `claude` label on an issue triggers a PR executor in the client's repo. |

**Rules that keep loops safe**

- One monitor per chat. Kill the old one before arming a new one, or the same event fires 2 to 3
  times and the client gets duplicated replies.
- The on-call stream ignores what the system itself sent (`origem: coletor`), so the agent does not
  react to its own messages.
- A human reply on the phone or the panel is **context, not a trigger**: do not answer over it.
- Anti-flood applies to every loop. Never bypass it by calling the collector directly.

---

## 9. MCP: how external agents connect

Two transports, same tools:

| Mode | How it connects | Good for |
|---|---|---|
| **Local (stdio)** | `.mcp.json` launches `web/mcp/server.ts`, reading the local `data/`. With `WAC_MCP_REMOTE=1` it reads the cloud panel instead. | Claude Code on the operator's machine. |
| **Remote (HTTP + OAuth)** | The panel serves `/mcp` (Streamable HTTP, stateless). The process runs inside the container on 127.0.0.1; `/mcp` validates the token and forwards the scope in `x-wac-escopo`. | claude.ai custom connector, mobile, any OAuth client. |

- **Scopes**: `leitura` exposes only the read tools (`TOOLS_DE_LEITURA` in `web/mcp/server.ts`);
  `envio` exposes all. A new read tool must be added to that list or it only appears for send scope.
- **Several accounts**: one MCP can address several panels (`WAC_CONTAS`), each tool taking an
  optional `conta`.
- **npm package** `packages/mcp` lets a client connect to a hosted panel without cloning the repo.

### Tool groups

| Group | Tools |
|---|---|
| Observe | `listar_grupos`, `ler_mensagens`, `buscar`, `caixa_de_entrada`, `novidades`, `resumo_do_dia`, `estado_triagem`, `listar_contatos`, `ler_notas` |
| Perceive media | `transcrever`, `ver_imagem`, `ver_video`, `assistir_video`, `ler_documento` |
| Act | `preparar_resposta`, `revisar_texto`, `responder`, `responder_midia`, `editar_mensagem`, `reagir`, `cancelar_envio`, `status_envio`, `gerar_voz` |
| Manage state | `definir_modo`, `anotar`, `etiquetar`, `marcar_resolvido`, `silenciar_grupo`, `alertar_chat`, `definir_contrato`, `registrar_feature`, `dashboard`, `editar_perfil` |
| Calendar | `agenda_ver`, `agenda_marcar`, `agenda_editar`, `agenda_apagar` |

The tool contract is designed for agent loops: `responder` returns a ticket and `status_envio`
reports progress; refusals return structured `hits` and `sugestoes` so the agent can self-correct
on the next turn instead of retrying blindly.

---

## 10. Model providers

`web/lib/llm.ts` is the only code coupled to a model SDK.

- `COPILOT_PROVIDER`: `openai` (any OpenAI-compatible endpoint, such as OpenRouter or local
  Ollama) or `anthropic`. Without it, OpenAI-compatible is used if its key is set, otherwise
  Anthropic.
- A separate, cheaper model can draft (`COPILOT_OPENAI_MODEL_DRAFT`) versus summarize or reason.
- OpenRouter fallbacks are tried in order (`COPILOT_OPENAI_MODELS_FALLBACK`).
- Other model uses: posture review (`WAC_POSTURA_MODEL`), video watching (`WAC_VIDEO_MODEL`),
  transcription (`TRANSCRIBE_BACKEND`: `mlx`, `openrouter`, `whispercpp`).
- No provider configured: the copilot route answers 503; collection and MCP keep working.

---

## 11. Failure behavior

Design principle: **a failure must never cause a bad send, and a failed assist must never block a
good one.**

| Failure | Result |
|---|---|
| Posture model call fails | Send proceeds with no posture hits (and an `erro` field). |
| Model returns empty or `MEM:none` | Auto-reply is held, operator notified in self-chat. |
| Anti-flood refuses | HTTP 429 with reason; agent merges or picks what matters. Three refusals lock automation for the chat (12 h or `liberar_anti_flood`). |
| Client writes mid-delivery | Ticket interrupted, agent rereads and rewrites. |
| Collector restarts | Live tickets end as `interrompido: reinicio`. |
| Review log write fails | Ignored (best effort). |
| Cloud unreachable | Local data still readable; sync resumes incrementally. |

---

## 12. Known gaps

Tracked here so the architecture is not oversold.

1. **No confidentiality filter on auto-send.** Memory is isolated per chat, but shared project
   memory linked to several chats can leak across them, and nothing blocks sensitive topics.
   See [`Improvemt-ai.md`](Improvemt-ai.md).
2. **No in-process agent loop.** Multi-step reasoning depends on an external agent and its session.
   Option: a server-side agent that runs tool calls with budgets and step limits.
3. **Learning is manual.** No automatic promotion of facts from chats into client memory, and no
   automatic threshold tuning from `.revisoes.jsonl`.
4. **No evaluation harness for reply quality.** The review log measures refusals, not whether the
   reply was good. An offline eval on past conversations would close that loop.
5. **Single-tenant by design.** One operator, one set of files. Selling it as SaaS needs a tenancy
   decision (instance per customer or multi-tenant) before data isolation claims can be made.
