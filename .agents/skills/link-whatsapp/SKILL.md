---
name: link-whatsapp
description: Links the current repository to a WhatsApp group or DM (creates .claude/whatsapp.json + a line in CLAUDE.md/AGENTS.md + indexes it in the panel). Use when the operator asks to "linkar", "vincular" or "conectar" a repo/project to a WhatsApp conversation.
---

# Link project ↔ WhatsApp

Follow **exactly** the canonical step-by-step in `.claude/commands/link-whatsapp.md` at the root
of this repository (`wacrew`) — it is the single source of the flow: discover the panel
(local → Railway), list the chats, confirm the fields with the operator and write the link.

Two adaptations when running outside Claude Code (e.g. Codex):

1. Where the flow says to write the marked line into the destination repo's `CLAUDE.md`, do the
   SAME upsert in `AGENTS.md` too (create it if it does not exist) — same block, same markers
   `<!-- wa-link:start -->` / `<!-- wa-link:end -->` — so any agent sees the link.
2. Ignore Claude-harness-specific instructions (e.g. arming the Monitor tool); the link
   itself (`.claude/whatsapp.json` + a line in the instructions file + the panel index) is
   agent-agnostic.
