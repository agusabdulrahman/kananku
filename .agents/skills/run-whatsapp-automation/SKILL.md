---
name: run-whatsapp-automation
description: Build, run, and drive the WhatsApp group collector — the Baileys collector daemon, the Next.js panel, the MLX transcriber service, and the MCP server. Use to run/start/build/screenshot the project or to call its MCP tools (listar_grupos, ler_mensagens, buscar, resumo_do_dia, ver_imagem, ver_video, ler_documento, transcrever, listar_contatos, preparar_resposta, revisar_texto, responder, responder_midia, status_envio, cancelar_envio, alertar_chat, novidades). ALSO use whenever asked to send, reply, or draft a message in a WhatsApp group: the rule is to run the draft through preparar_resposta and the operator's voice skill, review it with revisar_texto, then confirm the exact text with the user before sending.
---

# Run: WhatsApp Automation

Collects content from WhatsApp groups (audio/video/image/document/text) and exposes
everything to the AI. There are **5 processes**: `wa-collector` (Baileys daemon), `wa-panel`
(Next.js on :3000), `wa-transcriber` (MLX service on :4320), `wa-notifier`
(notification of client messages, see the section below) and the **MCP server**
(stdio, on demand). The MCP is driven by the **driver** below. The write tools
`preparar_resposta` (context before drafting) and `revisar_texto` (reviews without
sending) are part of the send pipeline — see the section "Rule: sending a message to
the group" below.

> **How the first 3 run:** in **local dev** it is `npm run dev` at the
> root, which starts the three through `concurrently` — **not pm2**. In **production** it is pm2
> (`ecosystem.config.cjs`). Both paths exist; see "Run" below. An empty `pm2 ls` does
> NOT mean services are down — always confirm with the `curl` smoke tests
> (:3000 / :4310 / :4320), not with pm2.

> **Platform: macOS Apple Silicon.** Transcription uses `mlx_whisper` (MLX), which
> **only runs on Apple Silicon** — on Linux the collector and the panel start, but the
> transcriber does not. Paths in this file are relative to the repo root.

## More than one account: one MCP per collector

- **`whatsapp-collector`** = the main collector. It is the default.
- A second account (e.g. a personal WhatsApp) runs on its own collector, with a second MCP
  (in the example, `whatsapp-pessoal`): same tools, same code, another `WAC_*` access trio. Use it
  when the operator mentions that account or the chat does not exist on the main one. Different accounts → different
  slugs; `listar_grupos` on each. Standby on it: `PLANTAO_CLOUD=pessoal` in `plantao-stream.sh`.

## ⚠️ Rule: sending a message (group or DM) → ALWAYS humanize

Whenever the user asks to **send, reply to or draft a message** in a
group (via `responder`, `responder_midia` with a caption, through the panel, or through the `:4310` control API):

Send pipeline, in this order: `preparar_resposta(grupo)` → the operator's voice skill
(filled-in `voz-do-operador` (the name comes from `WAC_SKILL_VOZ`)) → `comunicacao-cliente` (conduct) →
in `confirmar` mode, `revisar_texto` and show the operator the already-reviewed text → `responder`
with `candidatos` (2-3 versions) or `baloes`. `humanizer` does not go into a conversation bubble. If the review refuses, rewrite following `sugestoes`; do not use `revisao: 'ignorar'`
without the operator's explicit OK.

1. **Before drafting**, call `preparar_resposta(grupo)` — it returns the chat's recent style
   and what the client left open, with numeric `instrucoes`.
2. **Draft** the message with the operator's voice skill (`voz-do-operador`).
3. **If it is a message to a client/partner**, then apply the skill
   **`comunicacao-cliente`** — the conduct layer: what to answer and what to leave, the three
   modes (factual/delicate/grave), how to communicate an error without belittling yourself, relationship rules and
   which `urgencia` to pass. It does not opine on form (that belongs to the voice) nor repeat the tells
   (`responder` refuses those in code). `humanizer` only for long prose, if the operator asks.
4. **Confirm before sending** (show text + group), EXCEPT when the user already
   released direct sending for that context (e.g. technical support where they authorized
   answering the client on the spot). The exception does NOT cover first contact: a message to someone the
   account has never spoken with always goes through the OK on the text. In `confirmar` mode, run `revisar_texto` first and
   show the operator the already-reviewed text (it is easier to approve knowing it passed).
5. Only then send: `responder` accepts `candidatos` (2-3 versions — the code sends the one that
   deviates least from the chat) or `baloes` (the split already decided). The style review (`web/lib/estilo/`)
   runs inside `responder`/`responder_midia`/`editar_mensagem` before the real send;
   if it refuses, it returns `hits`/`sugestoes` — rewrite and call again, nothing was sent.
   `revisao: 'ignorar'` skips only the score (never the blocks) and only with the operator's explicit OK
   on the text exactly as it is.
6. **Ticket and cancellation:** `responder` returns a `ticket` right away and the delivery goes out later,
   with human latency (seconds in an active conversation, minutes to hours in a cold one). Keep the
   ticket; `status_envio(ticket)` queries it. If the standby prints `Entrega interrompida
   (mensagem nova, …)`, the client spoke before the bubble went out: `ler_mensagens` →
   `preparar_resposta` → `responder` again (the new ticket replaces the previous one). If the
   operator says "cancela", call `cancelar_envio(grupo)` RIGHT AWAY, without confirming. After
   any cancellation or interruption, `ler_mensagens` before resending — part of it may have
   gone out. `urgencia: 'agora'` only when the client is waiting for an immediate ok.

This applies to any send, to a group or a DM (first contact included) — it is a fixed rule, not optional.

## 🚨 Hard rules for sending

The classic case: a send "fails" in transport, the agent works around it by resending through another channel —
and the recipient gets the message twice (the original HAD gone out), plus a loose "test" in the
middle. So that this never happens:

1. **Never send a message without an explicit request from the operator FOR THAT chat** — not a "test",
   nor a diagnostic, nor "confirm the channel is back". Send failed? Report the failure and stop;
   do not work around it by sending through another channel.
2. **A test message goes only to a test chat** (a group dedicated to it) — never to a real chat.
3. **Before retrying a send that "failed":** run `ler_mensagens` on the chat and check whether the
   original message went out (recent `fromMe` with the same text). A transport error does NOT mean
   the message did not arrive. Only resend if it provably did not go out.
4. **`Erro: fetch failed` on `responder`** is usually the session's MCP being out of date (config
   loaded at boot) or the local collector being off. The fix is to reconnect the MCP (`/mcp` → reconnect)
   or restart the session — not to improvise an alternative send channel.

> Optional, only for long prose (proposal, changelog): the `humanizer` skill
> (`git clone https://github.com/blader/humanizer.git ~/.claude/skills/humanizer`).
> Never in a conversation bubble.

## Prerequisites

```bash
# Node 20+ (tested v24), pm2, ffmpeg, and mlx_whisper via uv tool
brew install ffmpeg
npm install -g pm2
uv tool install mlx-whisper        # installs to ~/.local/share/uv/tools/mlx-whisper
```

You need a **WhatsApp account** to pair (QR on the first run).

## Build

```bash
npm install                  # collector deps (root)
npm run build                # collector -> dist/
cd web && npm install && npm run build && cd ..   # panel + MCP (Next.js)
```

## Run

**Local dev:** one command at the root starts the three processes through `concurrently`.

```bash
npm run dev                   # runs `npm run sync` and starts collector + panel + transcriber
```

**Production (24/7):** pm2.

```bash
pm2 start ecosystem.config.cjs && pm2 save
pm2 ls                        # wa-collector / wa-panel / wa-transcriber = online
```

> Do not rely on `pm2 ls` to know whether it is up — in dev it comes back **empty** even with
> everything running. Use the `curl` smoke tests below.

**First time — pair:** open `http://localhost:3000/config` (the QR appears there). Scan it in
WhatsApp › Linked devices. The session stays in `auth/` and reconnects on its own afterwards.
Mark the groups to monitor in `/config`.

Smoke test of the services (all should answer):

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/   # 200
curl -s http://127.0.0.1:4310/health                              # {"ok":true}  (control/send)
curl -s http://127.0.0.1:4320/health                              # {"ok":true,...} (transcriber)
```

## Drive the MCP (agent path) — primary

The driver starts the MCP server, does the stdio handshake and lists/calls tools:

```bash
# list the tools
node .claude/skills/run-whatsapp-automation/driver.mjs

# call a tool (args as JSON)
node .claude/skills/run-whatsapp-automation/driver.mjs call listar_grupos
node .claude/skills/run-whatsapp-automation/driver.mjs call buscar '{"texto":"MCP"}'
node .claude/skills/run-whatsapp-automation/driver.mjs call resumo_do_dia '{"grupo":"meu-grupo"}'
node .claude/skills/run-whatsapp-automation/driver.mjs call ver_imagem '{"grupo":"meu-grupo","mediaPath":"meu-grupo/image/<file>.jpg"}'
node .claude/skills/run-whatsapp-automation/driver.mjs call ler_documento '{"grupo":"meu-grupo","mediaPath":"meu-grupo/document/<file>.pdf"}'
node .claude/skills/run-whatsapp-automation/driver.mjs call ver_video '{"grupo":"meu-grupo","mediaPath":"meu-grupo/gif/<file>.mp4","frames":3}'  # GIF/video: samples frames (needs ffmpeg)
# responder_midia REALLY SENDS — only after confirming with the user (caption in the operator's voice, reviewed like responder):
node .claude/skills/run-whatsapp-automation/driver.mjs call responder_midia '{"grupo":"Acme Corp","kind":"document","path":"/abs/contrato.pdf","fileName":"contrato.pdf","caption":"segue o contrato"}'
# alertar_chat turns a chat's screen notification on/off; novidades pulls what arrived (see section below):
node .claude/skills/run-whatsapp-automation/driver.mjs call alertar_chat '{"grupo":"dm-<id>","ativar":true}'
node .claude/skills/run-whatsapp-automation/driver.mjs call novidades '{}'
```

The driver resolves the repo root by itself and injects absolute `WAC_DATA_DIR`/`WAC_GROUPS_CONFIG`.
Text output goes to stdout; images become `[image image/jpeg, N bytes]`.

**In Claude Code** the MCP is already registered in `.mcp.json` (project scope) —
approve it on first use; new tools require a session reload.

## Drive the panel (web)

Web app at `http://localhost:3000`. Screens: `/` (groups), `/g/<slug>` (timeline),
`/config` (connection/QR, groups, team, model), `/novo` (new conversation), `/links`
(link project↔conversation, see section below). Verified through the browser (screenshot)
and the `curl` calls above.

## Monitor / follow (groups and DMs)

Three distinct things — do not mix them up (it is where agents get lost most):

- **Collection** (`watch`): the `watch` flag in `groups.config.json` (or in the panel's `/config`)
  turns capture on/off — and **it only applies to groups**. **A DM is ALWAYS collected,
  automatically**, from the 1st message; there is no flag (and none is needed) to turn it on. A DM's
  slug is `dm-<id>` (e.g. `dm-<id>`).
- **Panel copilot** (`copilot` in `.triage.json`): turns on reply suggestions
  **inside the web interface** (it sends nothing). It is an AI embedded in the panel, **opt-in
  per conversation, turned on only through the panel**. It is NOT the agent that consumes this MCP — if you
  are Claude/Codex using the MCP, the panel copilot is not your concern.
- **Alert / wake-on-message** (`alertar` in `.triage.json`): opt-in per conversation to **be
  notified when a client message arrives**. Turn it on with `alertar_chat {grupo, ativar}` (or in the
  panel). A separate `wa-notifier` process watches the marked chats and fires a
  **screen notification** (macOS) when the client writes. When notified, call `novidades` to pull
  what arrived since the last time (it advances its own checkpoint; `marcar:false` only peeks).
- **Triage**: `marcar_resolvido` / `silenciar_grupo` / `anotar` / `ler_notas` /
  `estado_triagem` — all by slug, applies to a DM too.

> Typical request: "follow/monitor so-and-so's contact". The DM **is already collected**
> (look for the `dm-<id>` folder in `data/`, use `listar_grupos`/`ler_mensagens`). **Do not go
> looking for a watch flag for a DM — it does not exist.** For "be notified when they
> write", turn on `alertar_chat`; the `wa-notifier` notifies you and you pull with `novidades`.
> (Technical reminder: there is no push that wakes an idle Claude session — the notification is for the
> human, who then calls you; then you call `novidades`.)

> Typical request: "message so-and-so, the number is X" and the account has NEVER spoken with that number.
> **It works, and needs nothing beforehand**: do not search `listar_contatos`, do not look for a `dm-<id>`
> folder (it is only born after the 1st message), do not conclude "it cannot be done". Call
> `responder { grupo: "dm-<55DDDnumber>" }`: digits only, prefix `55` + area code if the operator gave it
> without ("11 99999-9999" becomes `dm-5511999999999`), and leave the ninth digit AS IT CAME, without trying
> variations. `preparar_resposta`, `revisar_texto` and `estado_triagem` work on that slug even
> with the chat still empty (`confirmar` mode, cold conversation), so the drafting flow is the usual one.
> The collector asks WhatsApp which account that number belongs to before sending:
> in Brazil many accounts are registered WITHOUT the ninth digit, and sending to the typed number gives one tick
> and never delivers. Three outcomes:
> - **delivered to the same number** → proceed as normal.
> - **return with `jid_corrigido_de`** → the account is another spelling of the number; start using the
>   return's `slug_correto` to read and reply (that is where the person's reply will land).
> - **refusal "not on WhatsApp"** → nothing went out; check the number with the operator.
>
> Latency: a chat with no history falls into the COLD regime (the message can take minutes to hours to
> go out). If the person just asked for contact and is waiting, pass `urgencia: "agora"`.
>
> First-contact conduct (who, what, how much): `comunicacao-cliente` skill.

## Link a project to a conversation

Ties a client repository to a group/DM, so any Claude opened in that repo
already knows which conversation to consult. Two sides:

- **In the client repo:** `.claude/whatsapp.json` (`{ grupo, cliente, tipo, notas }`,
  `grupo` = slug) + a line between `<!-- wa-link:start -->` / `<!-- wa-link:end -->` in
  `CLAUDE.md` (that is what makes Claude discover the link on its own at boot). Versioning it is up to
  the repo owner.
- **Here:** `data/links.json` (central slug→repo index the panel uses). Gitignored.

**Create** (do not improvise another path): the `/link-whatsapp` slash command run inside
the client repo, **or** the panel's `/links` screen. Both write both sides.

**Consume** (Claude in the client repo): read `.claude/whatsapp.json`, take the `grupo`,
and use that slug in calls to the `whatsapp-collector` MCP (`resumo_do_dia`, `ler_mensagens`,
`buscar`, etc.). If the central index and the repo diverge (e.g. the repo moved), **re-run the link** instead of
hunting for the right path.

## Human path

`cd web && npm run dev` starts only the panel on :3000 (useful for working on the front end without the collector).
The root's `npm run dev` starts all three together (see "Run").

## Cloud→local sync (optional)

When the collector runs 24/7 in the cloud (captures even with the local machine off), the local machine pulls
what it missed during the off period via `WAC_CLOUD_URL`/`WAC_CLOUD_USER`/`WAC_CLOUD_PASS` in the
`.env` (cloud panel URL + Basic Auth). With that:
- `npm run dev` runs `npm run sync` **before** starting the local collector (safe
  window) — it merges by `id` the cloud's `messages.jsonl` (+ sidecars) into the local
  `data/`, without losing what the local collector already wrote. `npm run sync` runs the pull by hand.
- **Media on demand:** when transcribing/viewing a media that only arrived in the cloud during
  the off period (`ensureLocalMedia`), the local machine downloads the file and caches it. Without `WAC_CLOUD_URL`,
  everything behaves as before (sync and fallback off).
- The local collector keeps running (redundancy); the cloud is the backup that fills the gaps.
- **Scope** (`WAC_SYNC_SCOPE`): `local` (default) only syncs groups the local machine already has; `all` brings everything (the cloud usually has ten times more groups/DMs from history sync than the ones being followed). Parallelism via `WAC_SYNC_CONCURRENCY` (default 8). The text goes **gzipped** (the userspace `tailscale serve` hangs with payloads >~1.5MB).

## Gotchas (scars)

- **MLX is Apple-Silicon only.** `mlx_whisper` does not import in the default python (installed via `uv tool`); `ecosystem.config.cjs` points the `interpreter` at `~/.local/share/uv/tools/mlx-whisper/bin/python`. On Linux, swap in whisper.cpp.
- **The transcriber is lazy/warm:** ~2.4MB idle, loads the model on first use (~3.8s), reuses it warm (~1.3s), and **frees the RAM after 180s idle**. If the service is down, Node falls back to the `mlx_whisper` CLI (slower).
- **Own messages sent through the API come as `type:'append'`** in Baileys (not `'notify'`) — that is why `gateway.sendText` maps and emits the own message; otherwise the "Você" bubble does not appear. Ones sent from the phone in real time are `'notify'`.
- **MCP via tsx:** `tsx` is in `web/node_modules` (not at the root). The driver uses `web/node_modules/.bin/tsx`. `web` is not `type:module` → the server uses `main()` (top-level await would break in CJS).
- **Sending is real and local:** control (:4310) and the panel send messages as you — only on `127.0.0.1`, never expose. pm2 boot needs `pm2 startup` (sudo, once).
- **`data/`, `auth/`, `groups.config.json`** are gitignored (content + session). Do not version.
- **A renamed group does NOT change the slug.** The slug is stable per jid (persisted in
  `groups.config.json` the first time the group is seen); renaming only changes the `name`.
  `listar_grupos` brings a `renomeados` block when the current name ≠ slug, and
  `ler_mensagens`/`responder` accept the new name and translate it to the stable slug on their own.
  If a chat seems "mute"/frozen, suspect a rename BEFORE concluding the sync broke.
  A duplicate directory from an old rename (before the feature): merge with
  `npm run migrar-slug -- <canonical-slug> <duplicate-slug>` (in the cloud: via `railway ssh`,
  `cd /app && npx tsx scripts/migrar-slug.ts ...`).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `ModuleNotFoundError: mlx_whisper` | Use the uv tool's python (the ecosystem already sets `interpreter`). |
| driver: `spawn .../tsx ENOENT` | `cd web && npm install -D tsx` |
| `Top-level await ... cjs` in the MCP | the server needs the `main()` wrapper (already applied). |
| "Você" bubble does not appear after sending | the collector needs the `gateway.sendText` that auto-emits (rebuild `npm run build` + `pm2 restart wa-collector`). |
| `connection: qr` does not go away | pair the QR in `/config`; session logged out → delete `auth/` and pair again. |
| A chat "stopped receiving" but other chats stay alive | Likely a group rename: check `renomeados` in `listar_grupos` and keep using the stable slug; old split → `npm run migrar-slug`. |
