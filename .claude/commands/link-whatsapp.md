---
description: Links the current repository to a WhatsApp group or DM (creates .claude/whatsapp.json + a line in CLAUDE.md + indexes it in the panel)
allowed-tools: Bash, Read, Write, Edit
---

You are going to link the **current repository** (the cwd) to a WhatsApp group or DM, so that any
Claude opened in this repo already knows which conversation to consult through the `whatsapp-collector` MCP.

Canonical path — follow it in this order, do not improvise:

1. **Find the absolute cwd** with `pwd`. That is the `repoPath`.

   Also find the GitHub repository: `git remote get-url origin` → convert to
   `owner/repo` (accepts `git@github.com:owner/repo.git`, `git@github.com-alias:owner/repo.git`
   and `https://github.com/owner/repo.git`). If there is no remote, `github` stays empty and the
   triage agent does not run for this chat until there is one.

2. **Discover the panel (hybrid: local → Railway).** Never hardcode a URL or credentials — discover
   them at runtime, in this order:
   - **Local:** `curl -s --max-time 3 http://localhost:3000/api/links`. If it answers JSON, use
     `PANEL=http://localhost:3000` without auth.
   - **Railway (if local is down):** use the `railway` MCP — `list_projects`, find the WhatsApp
     collector's project (e.g. `whatsapp-collector`), then `list_services` and `list_variables`
     of the panel/collector service. From the variables, take:
     `RAILWAY_PUBLIC_DOMAIN` (→ `PANEL=https://<domain>`) and `PANEL_USER`/`PANEL_PASS`
     (→ `curl -u "$PANEL_USER:$PANEL_PASS"` on every call).
   - If neither answers, jump straight to the fallback in step 6 (repo side only).

3. **List the available chats.** `curl -s [auth] $PANEL/api/links` → the `chats` field (each one:
   `slug`, `name`, `messageCount`, `tipo`). If the list is large, filter by project terms.
   If the expected chat **does not appear**, it probably has no watch on the collector — turn it on with
   `curl -s [auth] -X POST $PANEL/api/groups -H 'Content-Type: application/json' -d '{"id":"<jid>","watch":true}'`
   (the JID comes from the `listar_grupos` MCP); collection starts from there on and the slug follows the
   kebab-case pattern of the name. Show the user the relevant options and **ask which** is this
   project's conversation. Do not guess.

4. **Confirm the fields** with the user (briefly): `cliente` (client/project name), `tipo`
   (`dm`, `grupo` or `projeto`), `notas` (one line of context). Suggest the type from the slug
   (`dm-…` → `dm`).

5. **Write the link.** Preferred path — POST to the panel, which already writes both sides at once
   (central `data/links.json` + `.claude/whatsapp.json` + a line in the repo's `CLAUDE.md`):
   ```bash
   curl -s [auth] -X POST $PANEL/api/links \
     -H 'Content-Type: application/json' \
     -d '{"slug":"<slug>","repoPath":"<pwd>","cliente":"<client>","tipo":"<type>","notas":"<notes>","github":"<owner/repo>"}'
   ```
   Check the response (it should return `links` with the entry).

   ⚠️ **Panel on another machine (cloud):** the `repoPath` is validated on the **server's**
   filesystem, so a local path is rejected with `"repoPath does not exist"`. That does NOT
   mean the index is unavailable — only that the server cannot reach your repo.
   Do the repo side yourself (step 6) and repeat the POST with `"indexOnly": true`:
   ```bash
   curl -s [auth] -X POST $PANEL/api/links \
     -H 'Content-Type: application/json' \
     -d '{"slug":"<slug>","repoPath":"<pwd>","cliente":"<client>","tipo":"<type>","notas":"<notes>","github":"<owner/repo>","indexOnly":true}'
   ```
   That way the central index is complete and nothing is left pending.

6. **Repo side (whenever the panel cannot reach your filesystem, and in the fallback for a
   panel that is down):** do it yourself —
   - Write `<pwd>/.claude/whatsapp.json` with `{ "grupo": "<slug>", "cliente": "<client>", "tipo": "<type>", "notas": "<notes>", "github": "<owner/repo>" }`.
   - In `<pwd>/CLAUDE.md` (create it if it does not exist), upsert the block between the markers
     `<!-- wa-link:start -->` and `<!-- wa-link:end -->`, with a line like:
     "This project's WhatsApp: `<slug>` (<client>). Query the history through the `whatsapp-collector` MCP
     using this slug. 'Any new message?': `caixa_de_entrada` with `grupos: ["<slug>"]` (cheap;
     `ler_mensagens` only to read the conversation). To follow it actively, use `/plantao`. Details in `.claude/whatsapp.json`."
   - Tell the user: the central index (panel) was **not** updated and why (down, or
     the cloud panel's `repoPath` validation).

7. **Confirm to the user** what was written (slug, repoPath, panel used — local or Railway — and
   whether the central index was updated or left pending).

Rule: this command only **creates/updates** the link. Do not send a message, do not touch other config.
