---
name: agenda-radar
description: Daily pass — creates follow-up reminders (the no-reply radar) and events for meetings agreed in the chats, in the operator's Google Calendar.
---

# Radar calendar

Run once a day (morning cron) or on demand via /agenda-radar. Requires the whatsapp-collector
MCP in remote mode with Google connected at /agenda in the panel
(tools `agenda_ver`/`agenda_marcar`).

## Step 1 — no-reply follow-ups

1. Load the environment variables from the repo root (the `WAC_CLOUD_*` trio);
   `GET $WAC_CLOUD_URL/api/radar` with Basic `$WAC_CLOUD_USER:$WAC_CLOUD_PASS`.
2. For each pending item with `horas >= 12`: `agenda_marcar` with `titulo: "Responder <name>"`,
   `inicio: "<today>T09:00"`, `duracao_min: 15` and `descricao` with the slug and the wait. Never
   pass `convidados`.
3. MANDATORY DEDUP: before creating, `agenda_ver(de: <today>, ate: <tomorrow>)` and skip any
   pending item that already has an event today with the same title "Responder <name>". Running the skill twice
   on the same day MUST NOT duplicate anything.
4. Cap: at most 10 reminders per day (the longest waits first); the rest
   stays only in the panel.

## Step 2 — meetings agreed in the chats

1. `listar_grupos` → chats with activity in the last 24h; ignore muted ones.
2. For each one, `ler_mensagens` from the last 24h and look for a SCHEDULED
   commitment between the parties (explicit or deducible date+time: "amanhã
   14:30", "quinta às 10"). A vague proposal ("bora marcar?") does NOT count.
3. For each commitment: `agenda_ver` on the commitment's day and check whether an event already exists at that
   time with the same subject; if not, `agenda_marcar` with `titulo: "[radar] <description> — <chat>"`
   at the deduced date/time (30 min default), without `convidados`.
4. If in doubt about date/time, do NOT create — list it as "uncertain" in the summary.

## Step 3 — summary

If it created ANYTHING (or found uncertain items): send ONE message in the operator's
"yourself" chat (the `responder` MCP to their own number, `um_balao: true`)
with the summary: reminders created, events detected, uncertain ones. If it created
nothing, it sends nothing.

MANDATORY FORMATTING (WhatsApp, no run-on paragraph):

```
📅 *agenda-radar — <dd/mm>*

*Reminders created (N)*
• Fulano — _25d no reply_
• Beltrano — _12d_

*Meetings scheduled*
• [radar] Call with Fulano — _Thu 15:00_
(or "none with a set date/time")

*Uncertain*
• Sicrano wants to meet with X — _no time set_
```

Empty sections disappear (do not write "none" everywhere); long lists are cut
at 8 items + `_… and N more_`.

## Hard rules

- NEVER create an event in a calendar that is not the operator's main one.
- NEVER message a client — the only recipient is the self-chat.
- Never delete/edit existing events — only create.
