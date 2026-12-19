# Project instructions (Codex and other agents)

This project's WhatsApp: `<group-slug>` (<chat name>). Query the history through the MCP
`whatsapp-collector` using that slug (e.g. resumo_do_dia, ler_mensagens, buscar).
Details in `.claude/whatsapp.json`. The project skills are in `.agents/skills/`
(same Agent Skills pattern; source in `.claude/skills/`).

This file is the mirror of `CLAUDE.md` for agents outside Claude Code. The `plantao` skill
has an adapter in `.agents/skills/plantao/`: it uses the persistent monitoring mechanism
available in the runtime. If the current runtime cannot wake the agent when an event arrives,
do not claim the standby was armed; offer to check `novidades` on demand or to turn on
`alertar_chat` (Mac notification).

## Project memory = Claude Code memory (read before starting)

"Project memory" and "Claude's memories" are the SAME thing: `.memoria/` is a local link to
`~/.claude/projects/<this project>/memory`, the memory Claude Code writes (kept out of git because
it holds client data). Decisions, incidents and operator preferences that are not in the code
live there. If the link exists, read `.memoria/MEMORY.md` at the start: it is the index, each line is a fact
with a hook, and the file it points to has the detail. Open only the ones that touch the task (the index is
~6k tokens, the whole memory ~60k); if the operator asks you to read everything, do. What is
there counts as context, but check the code before asserting that a function, flag or file
mentioned still exists.

To record something new (operator correction, project decision, incident), create one file
per fact in the same format as the ones already there (frontmatter with `name`, `description` and
`metadata.type`; body with the fact, **Why:** and **How to apply:**), first check that there is not already
one on the subject, and add a line to `MEMORY.md`. Do not record what git or the code already
tell.

## Per-runtime config

Each agent reads its own folder, but the expected behavior is the same across all three:

| Runtime | MCP | Hooks | Project skills | Context |
|---|---|---|---|---|
| Claude Code | `.mcp.json` (root) or user scope | `.claude/settings.json` + `.claude/hooks/` | `.claude/skills/` | `CLAUDE.md` |
| Codex | same | `.codex/hooks.json` + `.codex/hooks/` | `.agents/skills/` | `AGENTS.md` |
| Qwen Code | `.mcp.json` (root) or `.qwen/settings.json` | `.qwen/settings.json` + `.qwen/hooks/` | `.agents/skills/` | `AGENTS.md` |

- **`.mcp.json` is gitignored** (it may carry secrets): start from `.mcp.json.example` (local mode)
  or `.mcp.json.remote.example` (remote mode). Good secrets live in the root `.env` — the MCP server
  loads that file at boot, so the registration does not need to repeat the cloud trio.
- **Qwen Code** reads the root `.mcp.json` natively, but a server declared by a workspace file
  is born *gated*: approve once with `qwen mcp approve <name>` (or via `/mcp`).
  The approval is keyed by the config hash — editing `.mcp.json` asks for approval again.
  `qwen mcp list` shows each one's state.
- **Voice lock** (all three): `responder`/`responder_midia`/`editar_mensagem` are denied when
  the operator's voice skill was not loaded in the session. The `exigir-voz.sh` script lives in each
  runtime's hooks folder and `WAC_SKILLS_VOZ` lists the names that count. It fails open if no voice
  skill is installed, if there is no readable transcript, and after 2 warnings in the same session —
  it is a reminder, not a wall. On receiving the denial, load the skill and rewrite; do not work around it.

## HARD send RULES (non-negotiable)

1. **NEVER send a message without an explicit request from the operator FOR THAT chat** — not even a
   "test", not even a diagnostic. Did it fail? Report the failure, do not work around it by sending.
2. **Send tests happen ONLY in the "Teste" group** (slug `teste`) — never in a real client chat/DM.
3. **Before retrying a send that "failed" (through ANY channel):** `ler_mensagens` on the chat
   and check whether the original message went out (recent fromMe with the same text). Only resend if
   provably it did NOT go out — and even then confirming with the operator. Blind retry has already
   duplicated messages in front of a client.
4. **`editar_mensagem`: never choose the msgId by position ("the last one").** A message the
   operator sends from their phone is also `fromMe` (same account). Always check the TEXT of the target
   message in `ler_mensagens` before editing.
5. A connection error in `responder` = an MCP transport/config problem. Do NOT improvise
   a send via curl on the API.

## Writing messages for clients

Before sending any message to a client/partner: draft → `humanizer` skill
(user level) → `comunicacao-cliente` skill (from this repo) → show the text to the
operator and wait for OK (see mode below).

## Send mode per chat (confirm vs autonomous)

Each chat has a mode, persisted (tool `definir_modo`, read by `responder`):

- **`confirmar` (DEFAULT)** — before sending to that chat, SHOW the text and wait for the
  operator's OK. No real client gets a message without the operator seeing it.
- **`autonomo`** — may send directly, without confirming.

`responder`'s return includes the chat's `modo`. It is a **convention the AI respects**, not a code
lock — do NOT bypass `confirmar`. To learn the mode without sending, use `estado_triagem`.

`responder` delivers in a humanized way (seen → typing → bubbles; takes ~10-40s, that is normal).
By default it slices into up to 3 bubbles; `um_balao: true` sends the whole text in a single bubble —
use it for cohesive/technical text or when the operator asks.

## Cloud media (`midia_pendente`) — NOT an error

With the cloud on (`WAC_CLOUD_*` in `.env`), a media message with `midia_pendente: true`
is normal: the file is in the cloud and `ver_imagem`/`ver_video`/`transcrever`/`ler_documento`
download it on demand. Call the media tool normally. Only in a 100% local setup does it
mean "not captured here".

## Renamed group ≠ dead chat (the slug is stable)

The slug is stable per jid (persisted in `groups.config.json`); renaming the group changes only the
displayed name. `listar_grupos` returns `renomeados` when current name ≠ slug, and `ler_mensagens`/`responder`
translate the new name to the stable slug. A "silent" chat with the others alive → suspect a rename.
Legacy split: `npm run migrar-slug -- <canonical> <duplicate>`.

## How message info is organized

`ler_mensagens` separates: **`legenda`** (text that came WITH the media) vs **`texto`** (loose
message); **`rajada`** (id of messages stuck together from the same sender, gap < 90s — treat as one
block); **`citacao`/`citacao_de`** (reply — the quoted text and who sent it).

## Repo tools

- Package manager: **npm** (NEVER pnpm — it breaks node_modules). Bring everything up locally: `npm run dev`.
- Tests: `npm test` (vitest). Cloud deploy: `railway up --service coletor --detach`
  (merging to main does NOT redeploy on its own).
- 2D Office (`/escritorio`): `50×36` multi-room floor plan (`scripts/gerar-escritorio-modern-loft.cjs`),
  sprite bundle in `web/public/assets/office-sprites-bundle.json` (`scripts/bake-aioffice-sprites.cjs`)
  and a bridge to Orca agents (`npm run orca-bridge` to sync the local Orca with the cloud panel).
