# Operator voice — how to fill it in

This folder is a **template**. It does not describe anyone until you run the extraction over
your own history and fill in the `{{...}}` fields of `SKILL.md`.

**Fast path:** ask your agent to run the MCP `gerar_voz` tool. It measures
your history directly on the collector (local or cloud), separates what you typed from
what the automation sent by itself, splits work from personal and returns the filled-in `SKILL.md`, with
real examples. The agent shows the triage, you correct whatever is in the wrong mode, and it
saves the skill. The step-by-step below is the manual path, for those who want to review every number.

The goal: when the agent writes a message that goes to WhatsApp in your name, it should
sound like **you**, and not like a polite assistant. The difference between the two
is measurable, and that is what the script measures.

## Why describing your style is not enough

If you write "I am informal, I use slang, I write short", the result will be a generic
caricature of informality. Nobody knows offhand that they use a comma in 28% of
messages, or that the word they open messages with most represents only 4% of them.

Those numbers are what separates "informal" from **you**. And they are already in your history.

## Step 1 — find the cutoff date

The date on which the automation started sending messages for you. Everything from then on is
AI text, and including it makes the profile learn its own echo instead of your way of writing.

If you just installed the collector and never automated sending, use today's date.

## Step 2 — triage: separate personal from work

```bash
python3 .claude/skills/voz-do-operador/extrair-voz.py \
    --data data --antes 2026-06-01 --triagem
```

It prints a list of chats sorted by register: high score = informal/personal, low
score = work. You will extract **two separate profiles**, because almost everyone
writes differently to a friend and to a client — and it is the work profile that
customer support uses.

Note down the slugs of each group. Trust your own judgment, not only the score: you know who
is a client and who is a friend.

## Step 3 — extract each profile

```bash
# professional profile (work chats)
python3 .claude/skills/voz-do-operador/extrair-voz.py \
    --data data --antes 2026-06-01 --chats slug-cliente-1 slug-cliente-2 ...

# personal profile (friend/family chats)
python3 .claude/skills/voz-do-operador/extrair-voz.py \
    --data data --antes 2026-06-01 --chats slug-amigo-1 slug-amigo-2 ...
```

The report brings bubble size, burst, punctuation, case, abbreviation pairs,
opening frequency cap, emoji palette, laughter spelling and the most
repeated words.

## Step 4 — read before you write

**Statistics give the proportions; they do not give the rhythm.** Open 30 or 40 of your real
bursts and read them. Reading is where things no counter catches show up: how you turn
a sentence midway, how you disagree without saying no, the particle you use and nobody else does.

Copy **real** examples into `SKILL.md`. Do not write examples "in the style of" — the whole
value of the file comes from it not being made up.

## Step 5 — fill in SKILL.md

Replace every `{{...}}`. A field left half done is worse than empty: it looks like
authority and is not.

Two sections deserve extra care:

- **Frequency cap.** It is the rule that protects the voice most. If the agent uses your
  favorite catchphrase in every message, it will be dozens of times above your real
  frequency, and that sounds robotic even with the right vocabulary.
- **What does not appear in the professional profile.** Compare the two profiles: what has a high
  count in the personal one and **zero** in the work one is exactly what must not leak to the client.

## Step 6 — test against an answer key

Take a real conversation and rewrite some of your messages using the skill. Compare with
what you actually wrote at the time. Where they diverge, the file is wrong — adjust
the file, not your memory.

## Step 7 — make the agent required to use it

An instruction in a prompt is a reminder; the agent can skip it. This project ships two
stronger layers, and they are already configured:

- **MCP server `instructions`** (`web/mcp/server.ts`) — loaded at the start of the
  session, before any send decision.
- **`PreToolUse` hook** (`.claude/hooks/exigir-voz.sh`) — denies the call to the send
  tools when the voice skill was not loaded in the session. The agent reads the reason,
  loads it and tries again on its own.

The hook looks for the skill by name. If you rename yours, adjust `SKILL` in the script.

## Privacy

**Do not version the extracted corpus or your filled-in skill.** Both contain
private conversation of yours and of third parties. Keep the filled-in skill outside the repository (for example
in `~/.claude/skills/<your-voice>/`), and the corpus in a directory ignored by git.

This template is the only part that goes into the repository.
