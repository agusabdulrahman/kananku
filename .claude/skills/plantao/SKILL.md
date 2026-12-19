---
name: plantao
description: Use when the operator asks to "ficar de olho", "monitorar", "me avisa/me acorda quando chegar mensagem" on a WhatsApp chat — in any session, from any directory. Also when an already-armed WhatsApp monitor is silent/not firing.
---

# WhatsApp message standby (plantão)

## Overview

Arms **ONE** harness Monitor that wakes the agent on every new message in a chat,
via **SSE from the cloud** — it works with a "clean" Mac (no local collector, `npm run dev`,
pm2 or sync needed). The 24/7 collector is the cloud one (Railway); the Mac only holds an HTTP connection.

REPO = the root of the kananku repository, or the plugin folder when installed as a plugin (in
Antigravity, `~/.gemini/config/plugins/wacrew`). Use ABSOLUTE paths (the session may be in
another directory). In Claude Code, with the skill installed by symlink, find it like this:
```bash
REPO="$(dirname "$(dirname "$(dirname "$(readlink -f ~/.claude/skills/plantao)")")")"
```

## Steps

**0. If the request does NOT name the chat** ("fica de olho no whatsapp", "arma um plantão aí") **or the
name is ambiguous**, work it out from context — NEVER pick on your own:
- Linked repo? If `.claude/whatsapp.json` exists in the current project, the chat is the one there (use the slug
  and skip to step 2).
- Otherwise, derive tokens from the project (the cwd's folder name, `"name"` in package.json) and rank the similar
  chats: `$REPO/scripts/plantao-candidatos.sh <tokens>` (no tokens = the most active).
- Build an `AskUserQuestion` with up to 4 candidates as options (label = chat name) — whoever
  wants another uses "Other" (types the name, resolve it through step 1).

**1. Resolve the slug** (chat name → slug):
```bash
# credentials: ~/.wacrew/env (works in any runtime) or the variables file at the repo root
for f in "$HOME/.wacrew/env" "$REPO/.env"; do [ -f "$f" ] && { set -a; . "$f"; set +a; break; }; done
curl -s -u "$WAC_CLOUD_USER:$WAC_CLOUD_PASS" "$WAC_CLOUD_URL/api/groups/summary" \
  | python3 -c 'import sys,json
for g in json.load(sys.stdin):
    if "SEARCHED_NAME".lower() in (str(g.get("name",""))+g.get("slug","")).lower():
        print(g["slug"],"|",g["name"])'
```

**2. Check the group's CAPTURE (the new/just-created group pitfall):** a new group is born with
`watch: false` in the cloud — the monitor would be armed but **deaf forever**. Check in
`GET /api/groups` (look the chat up by name). Note: this endpoint brings `id`/`name`/`watch`
but **NOT `slug`** — the slug only comes from `/api/groups/summary` (step 1); do not try to take it from here.
If `"watch": false`, turn it on:
```bash
curl -s -u "$WAC_CLOUD_USER:$WAC_CLOUD_PASS" -X POST -H "content-type: application/json" \
  -d '{"id":"<group jid>","watch":true}' "$WAC_CLOUD_URL/api/groups"
```
(The cloud collector hot-reloads the config — it takes effect immediately, no restart.)

**3. Kill zombie monitors:** `TaskList` → `TaskStop` on any old Monitor of the SAME chat.
Arming without killing the old one = duplicate/triplicate triggers.

**4. Arm the Monitor** (the script encapsulates SSE + reconnection with resume + lock + filter):
```
Monitor(timeout_ms: 1800000, description: "SSE standby on <slug>[, <slug2>...]", command:
  $REPO/scripts/plantao-stream.sh <slug> [<slug2> ...])
```
($REPO expanded to the real absolute path — the Monitor does not inherit your session's variables.)
**The harness Monitor expires: a 30 min cap (`timeout_ms: 1800000`), `persistent` no
longer exists.** On the expiry notification, re-arm with the SAME command right away — the script's lock
frees itself (dead pid) and the new standby starts at "now"; the gap is seconds.
If the session sat idle for a long time, check the chat with `ler_mensagens` instead of trusting only
the trigger.
Several chats = ONE Monitor with several slugs (a single connection; the line comes with `[slug]` in front).
`--alertar` in place of the slugs follows all the chats with `alertar` on in triage.
**PERSONAL collector** (the 2nd container, the operator's personal WhatsApp): prefix `PLANTAO_CLOUD=pessoal`
in the command (`PLANTAO_CLOUD=pessoal $REPO/scripts/plantao-stream.sh <slug>`); the script uses the
`WAC_PESSOAL_*` trio from the root environment file. Personal slugs come from the `whatsapp-pessoal` MCP
(`listar_grupos` there), not from the main one — they are different accounts.
If the Monitor dies right away with code 3 and "plantão já ativo", a standby for that
set already exists on this machine (another session or a zombie) — it is not a script error; find and kill the old one.

**5. Confirm to the operator:** standby armed; what the agent/MCP itself sends does not fire;
their manual reply (phone/web) fires as context.

## When the monitor fires

Each line is an event, and the prefix says who wrote:
- `Fulano: text` — received message. If you need context/media, use the MCP tools
  (`ler_mensagens` etc.). **Do not reply in the group on your own** — the request was "tell me";
  respect the chat's mode (`confirmar` is the default).
- `Você (celular): text` / `Você (web): text` — the OPERATOR replied by hand. Absorb it as
  context (they already handled it; do not repeat, do not reply on top of it, do not say you saw it). Only
  speak up if what they wrote contradicts something you know about the project.
- `Painel (<login>): text` — someone on the team (or the operator themself, with their login)
  replied through the panel; it is context, do not reply on top of it or repeat it.
- `IA da Meta (sua conta): text` — Meta's automatic reply on behalf of the account. Treat it as
  context and warn the operator if it promised something wrong.
- What the agent/MCP itself sent does NOT appear (the server hides `origem: coletor`).

A connection that drops (deploy, wifi) reconnects on its own and resumes where it left off — nothing is lost in the
gap (cap of 200 messages per chat; above that the server warns it truncated).

## Common mistakes

- **Old recipe (`tail -F` on the local `data/<slug>/messages.jsonl`):** it only works with the LOCAL
  collector running (`npm run dev`). With a clean Mac the file does not grow and the monitor stays SILENT.
  Always use the cloud script (step 4); the local recipe is only for when the dev setup is up.
- **Skipping step 2:** a monitor armed on a group with `watch: false` never fires.
- **Silent monitor after the group was renamed:** the slug is stable per jid (it does not change with the
  name), so the standby stays valid — but if the monitor was armed BEFORE the stable-slug era
  on a slug derived from the wrong old/new name, re-resolve the slug in step 1
  (`listar_grupos` brings `renomeados`) and re-arm.
- **Checking pm2/local collector as a prerequisite:** it is not — the standby via the cloud needs no
  local process at all.
