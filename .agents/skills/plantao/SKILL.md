---
name: plantao
description: Use when the operator asks to keep an eye on, monitor, or be told when a message arrives in a WhatsApp chat. Resolves the chat, ensures capture and uses the persistent monitoring mechanism available in the runtime.
---

# WhatsApp message standby (runtime adapter)

Read the canonical skill completely before acting:

`<repo-root>/.claude/skills/plantao/SKILL.md` (from this folder: `../../../.claude/skills/plantao/SKILL.md`)

Preserve from it:

- the discovery and confirmation of the chat;
- the slug resolution;
- the `watch` check for groups;
- the removal of duplicate monitors;
- the `fromMe` message filter;
- the rule of never replying automatically.

## Runtime adaptation

The `Monitor`, `TaskList` and `TaskStop` tools cited in the canonical skill are specific to
Claude Code. The equivalent changes per runtime:

| Runtime | Arm | Inspect | End |
|---|---|---|---|
| Claude Code | `Monitor(timeout_ms: 1800000, command: …)`, re-arm when it expires | `TaskList` | `TaskStop` |
| Qwen Code | `monitor(command: …, idle_timeout_ms: 600000, max_events: 10000)` | `list_agents` | `task_stop` |
| Antigravity, Codex and others that only wake when the task finishes | background command with `--uma-vez` (below) | the background task | end the task |

The watched command is the same (with `--uma-vez` in the runtimes of the last row):

```bash
<repo-root>/scripts/plantao-stream.sh <slug>
```

Installed as a plugin, `<repo-root>` is the plugin folder (in Antigravity,
`~/.gemini/config/plugins/wacrew`).

### Runtimes that only wake when the task finishes (`--uma-vez`)

In Antigravity and Codex, a background task wakes the agent when it EXITS, not on each
line. The script has a mode for this:

```bash
<repo-root>/scripts/plantao-stream.sh --uma-vez <slug> [<slug2> ...]
```

It waits for the first event, prints the line (same format as the normal standby) and exits with 0.
The cycle is:

1. Run the command above in the background.
2. When it finishes, read the line that came out and handle it per the skill (`ler_mensagens` if you need
   context; in autonomous, the table of the `autonomo` skill).
3. Run the same command again, right away. It resumes where it left off: what arrived while you
   were handling the event comes out on the next run, with no gap.

An exit with code 3 = a standby for that set already exists on this machine; do not arm another. The cursor is only
valid for 60 min (`PLANTAO_CURSOR_MAX_MIN`): a standby stopped for longer restarts at "now".

**Credentials:** outside the repository there is no root variables file. The script then reads
`~/.wacrew/env` (or the file in `WAC_ENV_FILE`), in the same format: `WAC_CLOUD_URL`,
`WAC_CLOUD_USER`, `WAC_CLOUD_PASS` and, for the personal collector (`PLANTAO_CLOUD=pessoal`),
`WAC_PESSOAL_URL`, `WAC_PESSOAL_USER`, `WAC_PESSOAL_PASS`. If the script exits with
"WAC_CLOUD_URL not configured", ask the operator to create that file (with permission only for
them); do not copy a password into any other place.

**Qwen Code limit (important):** `monitor` stops on its own after `idle_timeout_ms` with no output
(cap 600000 ms = 10 min) or `max_events` events. A quiet chat brings the standby down — so, for a
long watch, prefer `/loop` or `cron_create` calling `novidades` at an interval, and tell the
operator which of the two you armed. Never declare the standby armed with `monitor` promising hours.

Before arming, end the previous monitor of the same chat (a zombie duplicates replies). If the runtime does not
offer persistent monitoring able to wake the agent, do not declare the standby armed:
explain the limitation and offer `novidades` on demand or `alertar_chat` (notification on the Mac).

Never replace the standby with an improvised blocking loop nor send messages to the chat.
