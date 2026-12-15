/** Safe internal path to navigate to after login; "/" when the value is not. */
export function caminhoInterno(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.startsWith('/')) return '/';
  try {
    const u = new URL(raw, 'http://x');
    if (u.origin !== 'http://x') return '/';
    const caminho = u.pathname + u.search;
    // "/.//site" normalizes to "//site", which the browser reads as another address.
    return caminho.startsWith('//') || caminho.startsWith('/\\') ? '/' : caminho;
  } catch {
    return '/';
  }
}
