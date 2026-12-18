# kananku

> An AI that answers WhatsApp in the operator's own voice, so clients talk to a person, not a bot.

<p>
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-20+-339933?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="Next.js" src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black">
  <img alt="WhatsApp" src="https://img.shields.io/badge/WhatsApp-Baileys-25D366?style=flat-square&logo=whatsapp&logoColor=white">
  <img alt="MCP" src="https://img.shields.io/badge/MCP-37%20tools-6366F1?style=flat-square&logo=modelcontextprotocol&logoColor=white">
  <img alt="Docker" src="https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker&logoColor=white">
  <img alt="Vitest" src="https://img.shields.io/badge/Vitest-6E9F18?style=flat-square&logo=vitest&logoColor=white">
</p>

| | |
|---|---|
| **Status** | In development (solo project) |
| **Model** | SaaS (commercial, closed source) |
| **Owner** | Agus |
| **Last updated** | 2026-12-18 |

## Contents

1. [Overview](#1-overview)
2. [Features](#2-features)
3. [Architecture](#3-architecture)
4. [Getting started](#4-getting-started)
5. [Deployment](#5-deployment)
6. [MCP server](#6-mcp-server)
7. [Configuration](#7-configuration)
8. [Data storage](#8-data-storage)
9. [Risks and limits](#9-risks-and-limits)
10. [Development](#10-development)
11. [Roadmap](#11-roadmap)
12. [License and ownership](#12-license-and-ownership)

---

## 1. Overview

### Problem

Anyone who sells or delivers work over WhatsApp knows the scene: dozens of client groups, a four-minute voice note in the middle of a thread, a bug screenshot lost in the scroll, and a client who wrote three days ago that nobody saw.

A chatbot does not fix this. Canned answers read like a robot, clients notice, and the relationship cools down.

### Solution

kananku puts every chat into one queue and writes replies that sound like the operator.

- **Nobody waits.** Every group and chat goes into one queue, longest wait first, with voice notes already transcribed.
- **Sounds like the operator.** Replies follow the operator's punctuation, openings and rhythm, measured on their own messages, and pass a review that blocks robotic tells before they leave.
- **Moves like a person.** Read receipt, typing indicator and pauses between bubbles. Delivery stops if the client writes again or the operator answers from their phone.
- **The operator stays in charge.** Confirm mode is the default: nothing goes out without approval. If a client asks whether it is an AI, the system does not lie. It stops and hands the chat back.

### Key numbers

| 2 | 25+ | 60 | ~30 s |
|:---:|:---:|:---:|:---:|
| writing skills (voice and client conduct) | code rules that block robot tells | history messages read before replying | median until typing starts in a live chat |

### Target customer

Freelancers, agencies and small teams that run client work over WhatsApp groups and DMs.

> TODO: define the ideal customer profile, pricing and plans (see [Roadmap](#11-roadmap)).

---

## 2. Features

### Inbox and triage

Every group and direct chat lands in one queue sorted by waiting time. A client's group and private chats show up together, back-to-back messages collapse into one block, and voice notes arrive transcribed.

### Writing and delivery

The AI reads the history and writes with the operator's punctuation, openings and rhythm. Before anything leaves, a deterministic review blocks robot clichés, repeated apologies and duplicate bubbles. Delivery comes with a read receipt, typing indicator and pauses.

### Send modes

| Mode | Behavior |
|---|---|
| **Confirm** (default) | Nothing is sent without the operator's OK. |
| **Autonomous** | Turned on per chat. The panel writes and sends by itself (see [AI auto-send](#ai-auto-send)). |

Every message records who wrote it: the operator on the phone, the operator on the panel, a teammate, or the AI.

### AI auto-send

Needs the chat's **Auto-send** flag and the **copilot** both on.

- **When it fires:** in a DM, every text message. In a group, only a message that tags the account or quotes one of its messages.
- **Flow:** the collector waits about 15 s of quiet, then asks the panel to write and send. The reply goes through the same style review, posture review, anti-flood and human latency as any other send.
- **Held (nothing sent, note in the operator's self-chat):** the client asked if it is a bot, the client memory has nothing to base the reply on, a review refused it, or the model returned nothing.
- **Skipped silently:** the operator answered by hand in the last 15 min, someone already answered, or the message is older than 30 min.

### Panel screens

| Screen | Purpose |
|---|---|
| Today | Who is waiting and for how long, AI activity, signals, today's agenda. |
| Inbox and conversation | The queue and the chat view, with contract, people and notes on the side. |
| Clients | Table and board views with contract, deliveries and waiting time. |
| Dashboard | Volume, first-reply time, who answered, busiest clients, deliveries per month. |
| 2D office (`/escritorio`) | One desk per project. The desk turns red right away when a client writes. |
| Calendar (`/agenda`) | The operator's Google Calendar, editable by the operator or the AI. |
| Team (`/equipe`) | Attendant accounts with per-chat access. |
| Settings (`/config`) | QR pairing, groups to follow, connected AI apps. |

Screenshots are in [`docs/screenshots/`](docs/screenshots).

### Optional integrations

- **Google Calendar** for the agenda screen and the `agenda_*` MCP tools.
- **Orca bridge** to show and command the coding agent working on a client's repository.
- **Gemini via OpenRouter** for watching videos and for the posture check.

---

## 3. Architecture

```
                          ┌────────────────────────────┐
  WhatsApp ─► collector ─►│  data/<chat>/              │◄─► web panel (Next.js, :3000)
  (Baileys)   (daemon)    │  messages.jsonl + media    │
                          │  transcripts, notes, state │◄─► MCP server (AI agents)
                          └─────────────┬──────────────┘
                     transcriber (MLX on Apple Silicon, or an API)
```

| Component | Path | Description |
|---|---|---|
| Collector | `src/` | Baileys daemon (WhatsApp Web multi-device, no browser). Baileys is isolated behind ports and adapters in `src/whatsapp/`. Writes every message, reaction and media file to `data/<chat>/` and runs the delivery queue. |
| Panel | `web/` | Next.js 16 and React 19. Inbox, conversation, clients, dashboard, calendar, team, 2D office, settings. Live updates over SSE. |
| MCP server | `web/mcp/server.ts` | 37 tools over the same data, for Claude Code, Codex and other MCP clients. |
| Transcriber | `transcriber/` | Whisper large-v3 via MLX, loaded on demand and released when idle. Off a Mac, use `TRANSCRIBE_BACKEND=openrouter`. |
| Shared logic | `web/lib/` | Used by both the panel and the MCP server. |

**Local or cloud.** Everything can run on one machine, or the collector and panel can run 24/7 from the included `Dockerfile` (`railway.json` is provided). The local MCP can read straight from the cloud panel (`WAC_MCP_REMOTE=1`), downloading media on demand.

---

## 4. Getting started

### Requirements

- Node.js 20+
- `ffmpeg`
- A WhatsApp account to pair
- For local transcription: Apple Silicon (`uv tool install mlx-whisper`)

### Run locally

```bash
git clone <repository-url> wacrew && cd wacrew
npm install && npm --prefix web install
cp .mcp.json.example .mcp.json
npm run dev          # collector + panel + transcriber + notifier
```

1. Open `http://localhost:3000/config`.
2. Scan the QR code (WhatsApp › Linked devices › Link a device).
3. Pick the groups to follow and mark who is on the team.

The session is saved in `auth/` and reconnects on its own.

---

## 5. Deployment

kananku only records what arrives while it is running. If the machine is off, messages from that period never reach the history or the queue, so production needs an always-on host.

### Docker Compose

```bash
cp .env.example .env   # set PANEL_USER and PANEL_PASS
docker compose up -d
```

The compose file keeps a persistent volume for the WhatsApp session and data.

### Plain Docker

```bash
docker run -d --name wacrew --restart unless-stopped \
  -p 3000:3000 \
  -v wacrew-data:/data \
  -e NODE_ENV=production -e PORT=3000 \
  -e AUTH_DIR=/data/auth -e DATA_DIR=/data/data \
  -e WAC_DATA_DIR=/data/data \
  -e GROUPS_CONFIG=/data/groups.config.json \
  -e WAC_GROUPS_CONFIG=/data/groups.config.json \
  -e PANEL_USER=admin -e PANEL_PASS='change-this-password' \
  <image>
```

Then open `http://localhost:3000/config` to scan the QR code.

### Other hosts

Run the image or build the `Dockerfile` on any host with a volume at `/data`. Set `PANEL_USER` and `PANEL_PASS` to protect the panel. Without them the panel is open, which is only acceptable on localhost.

> TODO: decide the production setup for SaaS (one instance per customer or multi-tenant), the image registry, and the domain.

---

## 6. MCP server

Registered through `.mcp.json` (project scope). It exposes 37 tools over the same data as the panel.

### Connecting a client

| Client | How |
|---|---|
| claude.ai | Settings › Connectors › Add custom connector, URL `https://<panel-host>/mcp`, sign in with the panel login. Choose read-only or read and send. Connected apps are listed in Settings › AI apps. Details in [`docs/mcp-remoto.md`](docs/mcp-remoto.md). |
| Any MCP client | `wacrew-mcp` package in [`packages/mcp`](./packages/mcp) pointed at the panel. |

```bash
claude mcp add wacrew -e WAC_CLOUD_URL=https://<panel-host> \
  -e WAC_CLOUD_USER=admin -e WAC_CLOUD_PASS=change-me -- npx -y wacrew-mcp
```

### Several WhatsApp accounts

One server can talk to several panels. Add the others in `WAC_CONTAS` as `name=https://login:password@address`, separated by spaces. Every tool then takes an optional `conta` parameter. `WAC_CONTA_NOME` names the default account.

### Tools

Tool names are in Portuguese because the project started in Brazil.

| Area | Tools |
|---|---|
| Read | `listar_grupos`, `ler_mensagens`, `buscar`, `listar_contatos`, `caixa_de_entrada`, `novidades`, `resumo_do_dia`, `ler_notas`, `estado_triagem` |
| Media | `transcrever`, `ver_imagem`, `ver_video`, `assistir_video`, `ler_documento` |
| Reply | `preparar_resposta`, `revisar_texto`, `responder`, `responder_midia`, `editar_mensagem`, `reagir`, `status_envio`, `cancelar_envio`, `gerar_voz` |
| Triage and CRM | `marcar_resolvido`, `silenciar_grupo`, `anotar`, `etiquetar`, `alertar_chat`, `definir_modo`, `definir_contrato`, `registrar_feature`, `dashboard`, `editar_perfil` |
| Calendar | `agenda_ver`, `agenda_marcar`, `agenda_editar`, `agenda_apagar` |

Behavior worth knowing:

- `buscar` also searches inside transcripts.
- `responder` returns a **ticket**. The message leaves later at a human pace (seconds in a live chat, minutes to hours in a cold one) and is interrupted if the client writes or the operator answers by hand. Use `status_envio` to track it and `cancelar_envio` to cancel.
- `preparar_resposta` returns the recent style and what the client left open. Passing 2 or 3 `candidatos` to `responder` sends the least out-of-character one.
- `gerar_voz` measures how the operator writes from messages they typed themselves and returns a ready voice skill.

<details>
<summary>All 37 tools, with the English meaning</summary>

| Tool | English | When to use it |
|---|---|---|
| `listar_grupos` | list groups | Start here: every collected chat and the `slug` the other tools take. |
| `ler_mensagens` | read messages | One chat's history, text plus transcripts; filter by date and limit. |
| `buscar` | search | Find a term in messages and transcripts. |
| `transcrever` | transcribe | Transcribe one audio/video by `mediaPath` or `id`, or a batch of up to 8 pending ones. |
| `resumo_do_dia` | summary of the day | Every message of one chat on a given day. |
| `ver_imagem` | see image | Hand a real image to the model. |
| `ver_video` | see video | A few still frames from a video or GIF, no audio, no cost. |
| `assistir_video` | watch video | Gemini watches the whole video with audio and reports what is shown and said. |
| `ler_documento` | read document | Text of a document a client sent (PDF, .docx, .txt, .csv). |
| `listar_contatos` | list contacts | Who is who: name, role, DM jid and DM slug. Always pass `busca`. |
| `preparar_resposta` | prepare reply | Call before writing: recent style and open items. |
| `revisar_texto` | review text | Review a draft without sending it. |
| `responder` | reply | Send text to a group or DM; returns a ticket. |
| `responder_midia` | reply with media | Send an image with caption, document, voice note or video. |
| `cancelar_envio` | cancel send | Cancel a scheduled or in-flight delivery. |
| `status_envio` | send status | State of a delivery, by chat or ticket. |
| `editar_mensagem` | edit message | Edit a message already sent. |
| `reagir` | react | React with an emoji. |
| `editar_perfil` | edit profile | Change the operator's WhatsApp name, about or photo. |
| `marcar_resolvido` | mark resolved | Take a chat out of the queue until a later client message. |
| `silenciar_grupo` | mute group | Keep collecting but leave the queue and stop alerting. |
| `anotar` | annotate | Write the chat's note, replacing the previous one. |
| `ler_notas` | read notes | Read notes saved with `anotar`. |
| `alertar_chat` | alert chat | Screen notification for the human when a client writes. |
| `definir_modo` | set mode | Autonomous or confirm for a chat. |
| `novidades` | what's new | New messages from alert-marked chats since the last check. |
| `etiquetar` | tag | Set the tags of a chat. |
| `definir_contrato` | set contract | State, dates, monthly value and note. |
| `registrar_feature` | register feature | Record a feature delivered to a client. |
| `dashboard` | dashboard | Business view per client. |
| `caixa_de_entrada` | inbox | Who is waiting for a reply, and in which project. |
| `estado_triagem` | triage state | Full triage state of the chats. |
| `agenda_ver` | view calendar | Read Google Calendar over a date window. |
| `agenda_marcar` | create event | Create an event. |
| `agenda_editar` | edit event | Change an event. |
| `agenda_apagar` | delete event | Delete an event. |
| `gerar_voz` | generate voice | Measure writing style and return a voice skill. |

</details>

A public REST API is documented in [`docs/api-v1.md`](docs/api-v1.md).

---

## 7. Configuration

Every variable has a default. Copy `.env.example` to `.env` and adjust what you need. The full list is in [`.env.example`](.env.example).

| Variable | Purpose |
|---|---|
| `PANEL_USER`, `PANEL_PASS` | Panel login. Required when the panel is reachable from the internet. |
| `OPENROUTER_API_KEY` | Posture check before sending, video watching and API transcription. |
| `COPILOT_PROVIDER`, `ANTHROPIC_API_KEY`, `COPILOT_OPENAI_API_KEY` | The in-panel copilot (Anthropic or any OpenAI-compatible API). |
| `TRANSCRIBE_BACKEND` | `mlx` (local, default on a Mac), `openrouter`, or `whispercpp`. |
| `WAC_WHISPERCPP_BIN`, `WAC_WHISPERCPP_MODEL` | With `whispercpp`: the `whisper-cli` binary and the ggml model file. |
| `WAC_MCP_REMOTE`, `WAC_CLOUD_URL`, `WAC_CLOUD_USER`, `WAC_CLOUD_PASS` | Point the local MCP and sync at the cloud panel. |
| `WAC_NOME_OPERADOR`, `WAC_SKILL_VOZ` | Operator first name and the voice skill the AI loads before writing. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Calendar and Google sign-in. |
| `CONTROL_TOKEN` | Bearer token for the external control API. |
| `DATA_DIR`, `AUTH_DIR`, `LOG_LEVEL` | Where data and the session live, and log verbosity. |

---

## 8. Data storage

```
data/<chat>/
  messages.jsonl     one line per message
  reactions.jsonl    emoji reactions
  log.md             the same conversation, human-readable
  audio/ video/ image/ document/ transcripts/
```

`data/`, `auth/`, `.env` and `groups.config.json` are git-ignored. Never commit them. The `auth.bak-*` folders are session backups and hold the same credentials as `auth/`.

---

## 9. Risks and limits

- **Not the official WhatsApp API.** kananku links to an account as one more device, through Baileys. It is meant to answer people who already talk to the operator. Bulk messaging and cold outreach can get the number banned.
- **No old history.** Capture starts when the number is paired.
- **Sending is real.** The panel and the control API send messages as the operator. Keep them on localhost or behind login.
- **Auto-send has no confidentiality filter yet.** Memory is isolated per chat, but shared project memory linked to several chats can leak between them, and nothing blocks sensitive topics. Tracked in [`docs/Improvemt-ai.md`](docs/Improvemt-ai.md). Until it is fixed, enable auto-send only on chats whose memory is clean.
- **Third-party risk for SaaS.** Selling a product built on an unofficial WhatsApp client puts customers' numbers at risk. Decide how to communicate and limit this before selling.
- Not affiliated with WhatsApp or Meta.

---

## 10. Development

```bash
npm test            # Vitest
npx tsc --noEmit    # typecheck
```

- The panel lives in `web/`, shared logic in `web/lib/`, the MCP server in `web/mcp/server.ts`.
- Start everything with `npm run dev` from the repo root.
- Data lives in `WAC_DATA_DIR`, config comes from the root `.env`.
- npm is the only supported package manager. Do not use yarn, pnpm or bun.
- Every new route or page needs a line in `web/lib/classificacao-rotas.ts`, or the test fails.

Related docs: [`CLAUDE.md`](CLAUDE.md) (agent instructions and operating rules), [`docs/anti-flood.md`](docs/anti-flood.md), [`docs/mcp-remoto.md`](docs/mcp-remoto.md), [`docs/api-v1.md`](docs/api-v1.md), [`docs/plantao-nuvem.md`](docs/plantao-nuvem.md), [`docs/Improvemt-ai.md`](docs/Improvemt-ai.md).

---

## 11. Roadmap

- [ ] Confidentiality filter and per-chat memory isolation for auto-send ([`docs/Improvemt-ai.md`](docs/Improvemt-ai.md))
- [ ] SaaS architecture: single-tenant per customer or multi-tenant
- [ ] Customer onboarding flow (signup, QR pairing, first chats)
- [ ] Pricing and plans (see [`docs/FREEMIUM.md`](docs/FREEMIUM.md))
- [ ] Billing and subscription management
- [ ] Terms of service, privacy policy and a notice about the unofficial WhatsApp client
- [ ] Production hosting, monitoring and backups of customer sessions

---

## 12. License and ownership

This project was previously published as open source under Apache 2.0 and is moving to a private, commercial SaaS. The [`LICENSE`](./LICENSE) and [`NOTICE`](./NOTICE) files still carry the original terms and the original author's attribution.

> TODO: review the license situation before selling. Code already released under Apache 2.0 stays available under those terms, and the attribution in `NOTICE` must be kept for derived work. Decide with a lawyer what changes for new code, and update `LICENSE`, `NOTICE` and the `package.json` license field accordingly.
