# kananku web panel

This is the browser panel for [kananku](../README.md) — the interface at <http://localhost:3000> where you pair the WhatsApp session (QR code under `/config`), pick the groups to follow, review AI drafts and approve or auto-send replies.

It is not standalone: the panel only makes sense together with the collector, transcriber and notifier processes, started from the repository root (`npm run dev` runs all of them, including this one via `dev:panel`).

## Stack

- Next.js 16 (App Router) + React 19 + TypeScript
- Tailwind CSS v4 (via `@tailwindcss/postcss`)
- Integrations: Anthropic SDK, `@modelcontextprotocol/sdk`, `xterm`, `mammoth`, `unpdf`, `qrcode`
- `web/app/` holds the routes (panel, service desk, API route handlers), `web/app/components/` the shared UI

## Run it

From the repository root (recommended — starts the collector, panel, transcriber and notifier together):

```bash
npm --prefix web install
npm run dev          # panel on http://localhost:3000
```

Or just the panel, if the rest is already running:

```bash
npm --prefix web run dev
```

Other scripts:

```bash
npm --prefix web run build
npm --prefix web run start
```

See the [root README](../README.md) for pairing, deployment (Railway/Hostinger/Docker) and the full environment setup.
