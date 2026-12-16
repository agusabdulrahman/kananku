/**
 * Phone number typed by hand to open a direct conversation. WhatsApp
 * addresses the account by `<digits with country code>@s.whatsapp.net`; here we only check the
 * shape (between 8 and 15 digits, the ceiling of the international standard). Whether the account exists
 * is something the collector asks WhatsApp at send time.
 *
 * Pure and with no `node:*`: the screen imports it directly.
 */

const MIN_DIGITOS = 8;
const MAX_DIGITOS = 15;

export type AnaliseNumero =
  | {
      valido: true;
      digitos: string;
      jid: string;
      /** Slug of the direct conversation (`dm-<digits>`), the same one the collector uses. */
      slug: string;
      exibicao: string;
      /** Hint that does not prevent sending (e.g.: a Brazil number without the 55). */
      aviso: string | null;
    }
  | { valido: false; digitos: string; erro: string | null };

function soDigitos(s: string): string {
  return s.replace(/\D/g, '');
}

/** `5511987654321` → `+55 11 98765-4321`. A number from another country becomes `+<digits>`. */
export function formatarTelefone(numero: string): string {
  const d = soDigitos(numero);
  if (!d) return '';
  const br = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(d);
  if (br) return `+55 ${br[1]} ${br[2]}-${br[3]}`;
  return `+${d}`;
}

/**
 * Mobile (area code + 9 + 8 digits) or landline (area code + 8 digits starting from 2 to 5) of
 * Brazil, typed without the 55 in front.
 */
function pareceBrasilSemDdi(d: string): boolean {
  return /^[1-9]{2}9\d{8}$/.test(d) || /^[1-9]{2}[2-5]\d{7}$/.test(d);
}

export function analisarNumero(texto: string): AnaliseNumero {
  const digitos = soDigitos(texto);
  if (!digitos) return { valido: false, digitos, erro: null };
  if (digitos.length < MIN_DIGITOS) {
    return { valido: false, digitos, erro: `Incomplete number. Enter at least ${MIN_DIGITOS} digits, including the country code.` };
  }
  if (digitos.length > MAX_DIGITOS) {
    return { valido: false, digitos, erro: `Number too long. With the country code, a phone number has at most ${MAX_DIGITOS} digits.` };
  }
  return {
    valido: true,
    digitos,
    jid: `${digitos}@s.whatsapp.net`,
    slug: `dm-${digitos}`,
    exibicao: formatarTelefone(digitos),
    aviso: pareceBrasilSemDdi(digitos) ? 'The country code seems to be missing. Brazilian numbers start with 55.' : null,
  };
}
