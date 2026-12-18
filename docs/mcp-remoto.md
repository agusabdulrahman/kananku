# Remote MCP (claude.ai Connector)

With the panel running (Railway, VPS, Docker), kananku also acts as a remote MCP server at `https://<your-panel>/mcp`. It works for claude.ai's custom connector (including the mobile app) and for any MCP client with OAuth.

## Connect

1. In claude.ai, go to **Settings → Connectors → Add custom connector**.
2. Paste `https://<your-panel>/mcp` (the full address appears in **Settings → AI Apps** in the panel, with a copy button).
3. claude.ai will open the panel's authorization screen. Log in with the owner's credentials, choose **Read-only** or **Read and send**, and click **Allow**.

> **Note:** Each panel corresponds to one WhatsApp account. To connect two accounts, add two separate connectors.

## Scopes

| Scope             | What the app can access                                                                                         |
| :---------------- | :-------------------------------------------------------------------------------------------------------------- |
| **Read-only**     | List and read conversations, search, summarize, view media, transcribe, triage status, and schedule (view only) |
| **Read and send** | All MCP tools, including reply, react, edit, change mode, and schedule                                          |

Sending via the connector goes through the same safeguards as the local MCP: text review, delivery with human-like latency, and anti-flood protection.

## Disconnect

Go to **Settings → AI Apps → Disconnect**. Access is revoked immediately (both the access token and refresh token are invalidated).

## How It Works

- **Process & Port:** The MCP process runs inside the container in HTTP mode, listening only on `127.0.0.1` (`scripts/mcp-http.sh`, port `WAC_MCP_HTTP_PORT`, default `4320`). Setting `WAC_MCP_HTTP=0` disables it.
- **Routing:** The panel exposes `/mcp`, validates the token, and forwards the call with the granted scope.
- **OAuth 2.1:** Runs directly on the panel with the following endpoints and token lifespans:
  - **Discovery:** `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`
  - **Dynamic Client Registration:** `/api/oauth/register`
  - **Authorization (PKCE, owner only):** `/oauth/authorize`
  - **Token & Refresh:** `/api/oauth/token` (Access tokens last **1 hour**; refresh tokens last **60 days**, rotating on each use)
- **Storage:** State is stored in `DATA_DIR/.oauth.json` (`0600` permissions), containing only code and token hashes.
- **Proxy Configuration:** Behind a proxy, the public URL is inferred from `x-forwarded-host`/`x-forwarded-proto`. To hardcode it, set `WAC_PUBLIC_URL`.
