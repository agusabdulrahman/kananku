# Plan: Testing the AI integration (MCP) + English refactor

Branch: `docs/ai-assistant-plan`. Panel: `https://wacrew-production-d5547588.up.railway.app` (Railway).
MCP endpoint: `https://wacrew-production-d5547588.up.railway.app/mcp`.

## 1. Status

| # | Test | Status |
|---|------|--------|
| 1 | Connect the connector in claude.ai (OAuth, DCR) | Done |
| 2 | Read: list groups, read last message (chat Agus), draft a reply | Done |
| 3 | Group capture: turn on **Monitor** in `/config → Groups` for "research" | Done |
| 4 | Raise scope to **Read and send** (reconnect connector) | Next |
| 5 | Send a message to a test chat (with confirmation) | Next |
| 6 | Cancel a delivery (`cancelar_envio`, say "cancela") | Next |
| 7 | Fill in the writing-style skill `voz-do-operador` | Next |
| 8 | Balas otomatis / auto-reply (Phase 2 of `docs/ai-assistant-plan.md`) | Not built yet |
| 9 | 9router as copilot provider (`COPILOT_OPENAI_*` in `.env`) | Optional |

## 2. Next tests

### 4. Read and send scope
1. Panel → `/config` → **AI apps** → Disconnect.
2. claude.ai → Settings → Connectors → remove kananku → Add custom connector again (same URL).
3. On the authorization screen choose **Leitura e envio** (= Read and send) → **Permitir** (= Allow).

### 5. Send test (use only a test chat: group "research" or a DM to yourself)
Prompt: `Reply in chat research with the short version. Show the final text first and send only after I say OK.`

Expected:
- Claude shows the text, waits for OK (chat mode `confirmar`, the default).
- After OK, `responder` returns a **ticket**. The message goes out later with human-like latency (seen, "typing", then sent). `status_envio` shows `entregando 0/N`: that is normal, not a failure.
- Possible refusals (nothing is sent, Claude rewrites): style review score, "culpa/foi mal", repeated opening, wrong greeting for the time of day, anti-flood (HTTP 429).

### 6. Cancel
Say `cancela` while a ticket is pending. Expected: Claude calls `cancelar_envio` immediately, then reads the chat before re-sending.

### 7. Voice skill
`voz-do-operador` is still an empty template. Provide 10-20 real messages you wrote, then fill it so drafts stop sounding generic.

## 3. Pass criteria

- Read-only scope cannot send (tools for sending are not visible).
- No message reaches a real client during tests.
- A send in `confirmar` mode never goes out without your OK.
- A cancelled ticket does not send the remaining bubbles.

## 4. English refactor (so the UI and wording are easier to follow)

Already English: `/config`, `/agenda`, `/clientes` pages, plus most code comments.

Still Portuguese, to review next:

| Area | Where | Notes |
|------|-------|-------|
| OAuth authorize screen (the "Conectar Claude a este WhatsApp?" page) | `web/app/oauth/` | Allow/Deny, scope labels |
| Remaining panel pages | `web/app/(painel)/...` (atendimento, dashboard, equipe, escritorio, links, ...) | Same method used on config/agenda/clientes |
| Sidebar and nav labels | `web/app/components/` | "Clientes", "Equipe", etc. |
| Relative times / helpers | `web/lib/sla.ts` (`relativeLabel`), `web/lib/minutos.ts` | Shared with MCP output |
| MCP tool names and results | `web/mcp/server.ts` | Renaming tools breaks existing clients; translate descriptions/outputs first |
| Style review messages | `web/lib/estilo/` | `hits`, `sugestoes` text |
| Skills | `.claude/skills/` | `comunicacao-cliente`, `plantao`, `voz-do-operador` |

Notes:
- Do not rename identifiers that are data (tag "Pessoal", default column "Entrada") without a migration.
- Currency stays `pt-BR` (BRL).
- Update tests when a label changes (done for `agenda-semana` and `clientes-tabela`). Known stale test: `clientes.test.ts > rotuloTempo` expects "há 3h" but code returns "3h ago".

## 5. Glossary (Portuguese → English, as seen in connector login and the panel)

| Portuguese | English |
|------------|---------|
| Conectar Claude a este WhatsApp? | Connect Claude to this WhatsApp? |
| Só leitura | Read-only |
| Leitura e envio | Read and send |
| Permitir / Negar | Allow / Deny |
| anti-flood | rate limiting against message floods |
| revisão de texto | text review before sending |
| responder | reply |
| confirmar / autonomo | confirm first / autonomous |
| cancelar_envio | cancel a pending send |
| plantão | on-call monitor (wakes the agent on new messages) |
| aguardando / sem resposta | waiting / unanswered |
| grupo / conversa | group / conversation |
| etiqueta | tag |
| equipe / time | team |
| entrega | delivery (a feature delivered to a client) |
| contrato | contract |
| ticket | send ticket (a queued message with human-like delay) |

## 6. Security notes

- Use a long random `PANEL_PASS` on Railway. The panel is internet-facing.
- A 9router URL over plain `http` sends the API key unencrypted; use `https` for anything beyond a quick test.
- Disconnect the connector from `/config → AI apps` when finished testing.
