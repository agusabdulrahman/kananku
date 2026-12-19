# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Operator (owner):** owner of a software agency that serves clients through the company's own
  WhatsApp. Uses the panel all day on the computer and also on the phone, to reply quickly
  away from the desk. Reads conversations, replies, tracks who is waiting, contracts, deliveries and the calendar.
- **Attendants (team):** employees with their own login, computer only. They enter
  `/atendimento` and only see the chats the operator released. They reply as if they were the operator.
- **AI agent:** does not use the interface, but what it does shows up in it (drafts, sends with
  human latency, triage). The interface must make clear who did what.

## Product Purpose

Bring together in one place all of the company's client WhatsApp groups and conversations (about 200),
show what needs a reply and for how long, and let the operator, the team and the AI
reply without losing context. Success: no client left without a reply, less time
hunting for conversations, and the operator seeing at a glance who is too active for the contract, who is renewing
and what was delivered.

## Positioning

Not a generic CRM nor a WhatsApp Web with a different skin: it is the operations desk of a person who
sells and delivers software over WhatsApp, with the full history in the cloud, AI that writes in
their voice and at a human pace, and a team with per-chat scoped access.

## Operating Context

- Client group conversations and DMs, with text, audio (with transcription), image, video,
  documents, reactions, quotes and polls.
- Who sent it matters: client, operator from the phone, operator from the panel, attendant from the
  panel, Meta AI, agent.
- A "awaiting reply" queue by wait time; labels per chat; notes and memory per
  client; contract and deliveries per client; synced Google calendar.
- Heavy keyboard use (command palette, j/k, shortcuts).

## Capabilities and Constraints

- Next.js 16 (App Router) + React 19 + Tailwind; light and dark theme; installable PWA.
- Entire interface in pt-BR.
- Screens: sidebar with navigation and conversation list, conversation + context panel
  (context, notes, contract, AI copilot), inbox/triage, clients (grid and kanban),
  dashboard (totals, signals, deliveries, per-client table), weekly calendar, team, project
  links, new conversation, settings, login, restricted team area.
- Today there is no mobile layout; the operator wants to use it on the phone, the team does not.
- Concept names are mixed today (conversation, group, client, contact) and need a
  single vocabulary.
- Operator decision: **cards in standardized, reusable sizes**, a small set of
  formats repeated across the app, so component code does not multiply.
- Open: the product's own name (the operator asked for a proposal).

## Evidence on Hand

- Real data exists in the collector, but client names and numbers are private: prototypes and
  code use generic sample data, never real clients.

## Product Principles

1. What needs a reply appears first, with the wait time visible.
2. Who did what is never ambiguous (client, operator, team, AI).
3. Calm density: lots of information, little noise, everything operable by keyboard.
4. A single vocabulary and a small set of reusable pieces across all screens.
5. The operator decides: the AI suggests and delivers at their pace, never over them.
