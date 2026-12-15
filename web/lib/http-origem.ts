/**
 * Origin of an HTTP request, from the `Sec-Fetch-*` headers the browser sends.
 * It serves routes that act on the operator Mac without login (the local panel runs without
 * PANEL_USER/PASS): a page from another site cannot fire commands at them.
 */

/**
 * `true` when the request came from the site itself (or from a client that does not send
 * `Sec-Fetch-Site`, like Node fetch, curl and the relay — those go through the cloud Basic
 * Auth). `cross-site` and `same-site` (another subdomain) are refused.
 */
export function origemDoProprioSite(headers: Headers): boolean {
  const site = headers.get('sec-fetch-site');
  return site === null || site === 'same-origin' || site === 'none';
}

/** `true` when the declared body is JSON (what a cross-site form cannot send without a preflight). */
export function corpoEhJson(headers: Headers): boolean {
  const tipo = (headers.get('content-type') ?? '').toLowerCase();
  return tipo.startsWith('application/json');
}
