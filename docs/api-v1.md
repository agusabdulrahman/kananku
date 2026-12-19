# API v1

A stable surface for consuming the collector from outside: list chats, read
history, receive new messages in real time, send, edit, react and manage triage.

The old routes (`/api/messages`, `/api/send`, `/api/triage`…) still exist and
serve the panel. They authenticate with Basic/cookie and change shape whenever
the screen needs it, so **do not use them as an integration**. v1 is the one
with a contract.

Base: `https://<host>/api/v1`

## Authentication

Bearer token with a scope. `read` reads; `write` reads and writes.

```bash
curl -H "authorization: Bearer $TOKEN" https://<host>/api/v1/health
```

Create and manage tokens on the server:

```bash
node scripts/api-token.mjs criar meu-projeto --escopos read,write
node scripts/api-token.mjs listar
node scripts/api-token.mjs revogar tk_abc123
```

The raw token is shown **once**, at creation. The file (`<data>/api-tokens.json`)
stores only the sha256, so a copy of the volume does not yield a usable
credential. Revocation takes effect within 10 seconds, which is the cache TTL
that avoids re-reading the file on every request.

## Format

Success comes in an envelope:

```json
{ "data": [ … ], "page": { "next": "<cursor>", "hasMore": true } }
```

An error always has the same shape, with a stable code the client can branch on:

```json
{ "error": { "code": "not_found", "message": "chat \"x\" not found" } }
```

Codes: `unauthorized` (401), `forbidden` (403), `invalid_request` (400),
`not_found` (404), `conflict` (409), `rate_limited` (429), `internal` (500).

## Endpoints

| method | route | scope | what it does |
|---|---|---|---|
| GET | `/health` | read | WhatsApp connection; doubles as a credential test |
| GET | `/chats` | read | lists chats (`?q`, `?limit`, `?offset`) |
| GET | `/chats/{slug}` | read | chat detail and triage state |
| PATCH | `/chats/{slug}` | write | `mode`, `muted`, `note`, `tags`, `resolvedAt` |
| GET | `/chats/{slug}/messages` | read | history (`?limit`, `?before`) |
| POST | `/chats/{slug}/messages` | write | sends text or media by URL |
| GET | `/chats/{slug}/events` | read | SSE of new messages |
| PATCH | `/messages/{id}` | write | edits your own message (`chat` in the body) |
| PUT/DELETE | `/messages/{id}/reaction` | write | sets/removes a reaction |
| GET | `/contacts` | read | known contacts, with the DM jid |
| GET | `/media/{path}` | read | file referenced in `mediaPath` |
| GET | `/radar` | read | who is waiting for a reply |
| GET | `/openapi` | read | specification, for generating a client |

## History pagination

Messages come back in chronological order within the window, and pagination
moves **backwards**: take `page.next` and send it as `before` to load the
previous block.

```js
const first = await fetchJson(`/chats/${slug}/messages?limit=100`);
const previous = await fetchJson(`/chats/${slug}/messages?limit=100&before=${first.page.next}`);
```

## Sending without duplicates

Send `Idempotency-Key` on every write. If the client repeats the call (timeout,
automatic retry, user double-clicking), the second one returns the first one's
response, with `idempotent-replay: true`, instead of sending the message again.

```bash
curl -X POST https://<host>/api/v1/chats/my-chat/messages \
  -H "authorization: Bearer $TOKEN" \
  -H "idempotency-key: $(uuidgen)" \
  -H "content-type: application/json" \
  -d '{"text":"hi"}'
```

Without the key, every call sends: a retry after a timeout becomes a duplicate
message in the chat.

The response carries the chat's `mode`: `confirm` means the internal convention
asks for human approval before sending. The API **does not block**: the
integrator decides, but the data is there.

By default sending is humanized (seen, typing, pauses) and goes in as a
scheduled delivery. In that case the response also carries:

- `ticket`: delivery id. Use it with `status_envio` or `cancelar_envio` (MCP) to
  follow or cancel it.
- `startsInSeconds`: seconds until typing starts (comes from `previsao_s`).
- `typingSeconds`: estimated typing duration once it starts (comes from `duracao_s`).

The three fields only appear when the collector returns them; for example they
do not appear with `"human": false`.

## Real time

The browsers' native `EventSource` cannot send the `Authorization` header, and
the `/api/v1/chats/{slug}/events` route requires Bearer token authentication.
Consume the stream in your own backend (for example, Node 20+ with `fetch` and
stream reading):

```js
const res = await fetch(`${base}/chats/${slug}/events`, {
  headers: { authorization: `Bearer ${process.env.WAC_API_TOKEN}` },
});
if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

const reader = res.body.getReader();
const decoder = new TextDecoder();
let buffer = "";

while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });

  const blocks = buffer.split("\n\n");
  buffer = blocks.pop() ?? "";
  for (const block of blocks) {
    const lines = block.split("\n");
    const type = lines.findLast((l) => l.startsWith("event:"))?.slice(6).trim();
    if (type && type !== "message") continue;

    const payload = lines
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    if (payload) console.log(JSON.parse(payload));
  }
}
```

The example reads new messages from the moment of connection. The stream also
emits `entrega` events for delivery state changes, which the example ignores.
The server sends a heartbeat every 25 s to keep the connection open through
proxies.

## CORS

Off by default, which is the right choice when the consumer has its own backend:
the token stays on their server and never reaches the browser.

If the consumer is a pure front end, allow the origins:

```
WAC_API_CORS_ORIGINS=https://app.example.com,https://other.example.com
```

In that case use **only a `read` token**: a token in a front end is visible to
anyone who opens DevTools.

## Rate limit

120 requests per minute per token, adjustable with `WAC_API_RATE_LIMIT`. The
response carries `x-ratelimit-remaining`; when exceeded, 429 with `retry-after`.
If `WAC_API_RATE_LIMIT` is not set, 120 applies silently. A value that is empty,
non-numeric, non-integer or less than 1 is ignored, with a log warning, and 120
applies.

It is an in-memory window, per instance. It contains a client with a runaway
loop; it is not meant as a defense against distributed abuse.

In addition, every send goes through the collector's [anti-flood](anti-flood.md):
pacing per chat and per account, plus common sense for group conversations. A
refusal is also a 429, with the reason in `error` and the details in
`anti_flood`.

## Example: list chats and open one

```js
const base = "https://<host>/api/v1";
const h = { authorization: `Bearer ${process.env.WAC_API_TOKEN}` };

const { data: chats } = await fetch(`${base}/chats?limit=50`, { headers: h }).then((r) => r.json());

const slug = chats[0].slug;
const { data: msgs } = await fetch(`${base}/chats/${slug}/messages?limit=100`, { headers: h })
  .then((r) => r.json());

for (const m of msgs) {
  console.log(m.fromMe ? "me" : m.senderName, m.text ?? `[${m.type}]`);
  if (m.mediaPath) console.log(`  media: ${base}/media/${m.mediaPath}`);
}
```

## Triage agent

Routes used by the triage workflow.

| Route | Scope | Use |
|---|---|---|
| `GET /api/v1/agente/fila?slug=` | read | chats with the agent on, a linked repository and a new third-party message since the checkpoint. `slug` forces one chat. |
| `POST /api/v1/agente/checkpoint` `{slug, ate}` | write | advances the checkpoint (never moves back). |
| `POST /api/v1/agente/despacho` `{passada, itens}` | write | writes the pass's decision queue; the collector sends it to the operator and executes `ok N`. **Idempotent per `passada`**: a repeated POST (workflow retry) does not overwrite the file already written; it returns `duplicado: true` and keeps any `enviadoEm`/`executadoEm` the operator already marked. |

Dispatch item: `{ slug, cliente, tipo: issue|pergunta|bug|info, titulo, url?, texto?, issue?: {repo, numero}, acao?: nenhuma|label|enviar, label? }`.

## Deliveries per client

| Route | Scope | Use |
|---|---|---|
| `GET /api/v1/features?slug=&desde=` | read | recorded deliveries (manual via MCP or automatic from a merged PR). |
| `POST /api/v1/features` `{slug, nome, ref?, origem?, por?, em?}` | write | records a delivery; a `ref` already recorded **in the same chat** returns `duplicada: true` without writing (the same `ref` in another chat is a different delivery). `em` is the ISO instant of the delivery; the default is now, and the workflow sends the PR's `merged_at`. |
