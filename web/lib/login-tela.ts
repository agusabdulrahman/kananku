const HORA_BRT = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' });

/** Login greeting by Brasília time, whatever the server timezone. */
export function saudacaoDoMomento(agora: Date): 'Good morning' | 'Good afternoon' | 'Good evening' {
  const hora = Number(HORA_BRT.format(agora));
  if (hora >= 5 && hora < 12) return 'Good morning';
  if (hora >= 12 && hora < 18) return 'Good afternoon';
  return 'Good evening';
}

/** Login error message as a sentence: capital at the start and a period at the end. */
export function textoDoErro(erro: string | null | undefined): string {
  const t = erro?.trim();
  if (!t) return 'Could not sign in. Please try again.';
  const frase = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(frase) ? frase : `${frase}.`;
}

/** "nome@gmail.com" becomes "no••@gmail.com" to show on screen where the code went. */
export function mascararEmail(email: string): string {
  const [local = '', dominio = ''] = email.split('@');
  const visivel = local.length <= 2 ? 1 : 2;
  return `${local.slice(0, visivel)}${'•'.repeat(Math.max(1, local.length - visivel))}@${dominio}`;
}

const ERROS_DA_VOLTA: Record<string, string> = {
  google_cancelado: 'You cancelled signing in with Google.',
  google_sem_acesso: 'This Google account does not have access to this panel.',
  google_falhou: 'Could not sign in with Google. Please try again.',
  google_indisponivel: 'Google sign-in is not configured on this panel.',
};

/** Sentence for the ?erro= with which the return from Google lands on the login; an unknown code shows nothing. */
export function erroDaVolta(codigo: string | undefined): string | null {
  return (codigo && Object.hasOwn(ERROS_DA_VOLTA, codigo) && ERROS_DA_VOLTA[codigo]) || null;
}
