/**
 * Who can sign in without a password (Google or email code): the owner emails in
 * PANEL_OWNER_EMAILS, separated by comma or space. Without the variable, those two
 * paths stay off and only the password counts.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function emailValido(email: string): boolean {
  return email.length <= 254 && EMAIL_RE.test(email);
}

export function emailsDoDono(env: Partial<NodeJS.ProcessEnv> = process.env): string[] {
  return (env.PANEL_OWNER_EMAILS ?? '')
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(emailValido);
}

export function ehEmailDoDono(email: string, env: Partial<NodeJS.ProcessEnv> = process.env): boolean {
  const e = email.trim().toLowerCase();
  return e !== '' && emailsDoDono(env).includes(e);
}

/**
 * Login request coming from the screen itself: JSON and, when the browser reports the origin,
 * from the same site. A form from another site does not send application/json without going
 * through the CORS check, so this closes off forced login by a third-party page.
 */
export function pedidoDoProprioSite(headers: Headers): boolean {
  const tipo = (headers.get('content-type') ?? '').toLowerCase();
  if (!tipo.startsWith('application/json')) return false;
  const site = headers.get('sec-fetch-site');
  return site === null || site === 'same-origin' || site === 'none';
}
