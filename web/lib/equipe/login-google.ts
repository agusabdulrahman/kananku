import type { ConfigOAuth } from '../google/oauth';

/**
 * "Sign in with Google": the same OAuth client as the Agenda, asking only for identity
 * (openid and email). It does not store a Google token; it only uses the verified email to
 * decide whether the person is the owner.
 */

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const EMISSORES = new Set(['https://accounts.google.com', 'accounts.google.com']);

export const CAMINHO_CALLBACK_LOGIN = '/api/login/google/callback';
/** Short-lived cookies for the round trip with Google: the signed `state` and the destination after sign-in. */
export const COOKIE_STATE_LOGIN = 'wac_login_google';
export const COOKIE_DESTINO_LOGIN = 'wac_login_destino';

export function urlDeLoginGoogle(cfg: ConfigOAuth, redirect: string, state: string): string {
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirect,
    response_type: 'code',
    scope: 'openid email',
    prompt: 'select_account',
    state,
  });
  return `${AUTH_URL}?${q}`;
}

/**
 * Verified email from an id_token received directly from Google token endpoint
 * (TLS and client secret): in that case OpenID makes checking the signature unnecessary,
 * but issuer, audience, expiry and email verification are checked.
 */
export function emailDoIdToken(idToken: string, clientId: string, agoraS = Math.floor(Date.now() / 1000)): string | null {
  const partes = idToken.split('.');
  if (partes.length !== 3) return null;
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(Buffer.from(partes[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!p || typeof p !== 'object') return null;
  const aud = p.aud;
  const paraEsteApp = aud === clientId || (Array.isArray(aud) && aud.includes(clientId));
  if (!paraEsteApp || typeof p.iss !== 'string' || !EMISSORES.has(p.iss)) return null;
  if (typeof p.exp !== 'number' || p.exp <= agoraS) return null;
  if (p.email_verified !== true || typeof p.email !== 'string') return null;
  return p.email.trim().toLowerCase();
}

/** Exchanges the code from the Google return for the verified email; null on any failure. */
export async function emailDoCodigoGoogle(cfg: ConfigOAuth, code: string, redirect: string): Promise<string | null> {
  try {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: redirect,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const corpo = (await res.json().catch(() => null)) as { id_token?: unknown } | null;
    return typeof corpo?.id_token === 'string' ? emailDoIdToken(corpo.id_token, cfg.clientId) : null;
  } catch {
    return null;
  }
}
