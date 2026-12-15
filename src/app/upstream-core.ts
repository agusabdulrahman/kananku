/**
 * Pure core of the Baileys upstream watcher: given what GitHub and npm
 * returned and what has already been notified, decides what is news and formats the notice.
 * No I/O and no clock of its own — the Radar (loop) injects them.
 */

export interface UpstreamCommit {
  sha: string;
  /** "YYYY-MM-DD" */
  data: string;
  titulo: string;
}

/** What the network returned: commits from newest to oldest + the latest dist-tag. */
export interface UpstreamSnapshot {
  commits: UpstreamCommit[];
  versaoNpm: string | null;
}

/** What has already been notified (persisted in the radar status). */
export interface UpstreamEstado {
  ultimoSha: string | null;
  ultimaVersaoNpm: string | null;
}

export interface UpstreamNovidades {
  commitsNovos: UpstreamCommit[];
  versaoNova: string | null;
}

/**
 * New commits = those that come BEFORE the last seen sha in the list (newest).
 * With no seen sha it is the first run: nothing to notify, just mark where to start —
 * otherwise the first notice would dump the whole history window. A seen sha that
 * is no longer in the window counts everything as new (better to over-notify than to miss).
 */
export function novidadesUpstream(
  snap: UpstreamSnapshot,
  estado: UpstreamEstado,
  versaoInstalada: string,
): UpstreamNovidades {
  let commitsNovos: UpstreamCommit[] = [];
  if (estado.ultimoSha !== null) {
    const idx = snap.commits.findIndex((c) => c.sha === estado.ultimoSha);
    commitsNovos = idx === -1 ? snap.commits : snap.commits.slice(0, idx);
  }
  const versaoNova =
    snap.versaoNpm !== null &&
    snap.versaoNpm !== versaoInstalada &&
    snap.versaoNpm !== estado.ultimaVersaoNpm
      ? snap.versaoNpm
      : null;
  return { commitsNovos, versaoNova };
}

/** Cap of commits listed in the notice — the rest becomes "… e mais N". */
const MAX_COMMITS = 10;

/** Notice with WhatsApp formatting; an empty string = nothing to send. */
export function formatarUpstream(n: UpstreamNovidades, versaoInstalada: string): string {
  if (n.commitsNovos.length === 0 && n.versaoNova === null) return '';
  const blocos: string[] = ['🔭 *Baileys upstream*'];
  if (n.versaoNova !== null) {
    blocos.push(`📦 npm publicou *${n.versaoNova}* (instalada ${versaoInstalada})`);
  }
  if (n.commitsNovos.length > 0) {
    const mostrados = n.commitsNovos.slice(0, MAX_COMMITS);
    const resto = n.commitsNovos.length - mostrados.length;
    const itens = mostrados.map((c) => `• \`${c.sha}\` ${c.data} — ${c.titulo}`).join('\n');
    const sufixo = resto > 0 ? `\n_… e mais ${resto}_` : '';
    const plural = n.commitsNovos.length === 1 ? 'commit novo' : 'commits novos';
    blocos.push(`${n.commitsNovos.length} ${plural} na master:\n${itens}${sufixo}`);
  }
  return blocos.join('\n\n');
}

/** One check per interval (hours); never checked → check. */
export function deveVerificarUpstream(
  verificadoEmMs: number | null,
  agoraMs: number,
  intervaloH: number,
): boolean {
  if (verificadoEmMs === null) return true;
  return agoraMs - verificadoEmMs >= intervaloH * 60 * 60_000;
}
