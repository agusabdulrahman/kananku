import { describe, expect, it } from 'vitest';
import {
  calcularPendencias,
  deveEnviarDigest,
  ehNomeLegivel,
  type EntradaRadar,
  formatarDigest,
  formatarFone,
  hashPendencias,
  RADAR_DEFAULTS,
} from './radar-core.js';

const H = 60 * 60_000;
const AGORA = Date.parse('2026-08-26T18:00:00Z');
const CFG = { ...RADAR_DEFAULTS, ativo: true, prazoMinimoMin: 120 };

function entrada(over: Partial<EntradaRadar>): EntradaRadar {
  return {
    slug: 'acme',
    nome: 'Acme',
    ultimaMsg: { fromMe: false, timestampMs: AGORA - 4 * H },
    lastActivityMs: null,
    muted: false,
    ...over,
  };
}

describe('calcularPendencias', () => {
  it('a client without a reply past the deadline becomes pending', () => {
    const p = calcularPendencias([entrada({})], AGORA, CFG);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ slug: 'acme', horas: 4 });
  });

  it('the last message being MINE is not pending (I already replied)', () => {
    expect(
      calcularPendencias(
        [entrada({ ultimaMsg: { fromMe: true, timestampMs: AGORA - 4 * H } })],
        AGORA,
        CFG,
      ),
    ).toEqual([]);
  });

  it('below the minimum deadline it does not nag yet', () => {
    expect(
      calcularPendencias(
        [entrada({ ultimaMsg: { fromMe: false, timestampMs: AGORA - 1 * H } })],
        AGORA,
        CFG,
      ),
    ).toEqual([]);
  });

  it('muted and no-message chats are left out', () => {
    expect(
      calcularPendencias([entrada({ muted: true }), entrada({ slug: 'b', ultimaMsg: null })], AGORA, CFG),
    ).toEqual([]);
  });

  it('a cutoff date discards a dormant chat (activity before the cutoff)', () => {
    const cfg = { ...CFG, dataCorte: '2026-08-01' };
    const dormente = entrada({
      slug: 'velho',
      ultimaMsg: { fromMe: false, timestampMs: Date.parse('2026-07-10T10:00:00Z') },
    });
    expect(calcularPendencias([dormente], AGORA, cfg)).toEqual([]);
    // recent lastActivity rescues it even with an old last msg
    const vivo = entrada({
      slug: 'vivo',
      ultimaMsg: { fromMe: false, timestampMs: AGORA - 200 * H },
      lastActivityMs: AGORA - 3 * H,
    });
    expect(calcularPendencias([vivo], AGORA, cfg)).toHaveLength(1);
  });

  it('off returns empty and sorts by descending wait when on', () => {
    expect(calcularPendencias([entrada({})], AGORA, { ...CFG, ativo: false })).toEqual([]);
    const p = calcularPendencias(
      [
        entrada({ slug: 'a', ultimaMsg: { fromMe: false, timestampMs: AGORA - 3 * H } }),
        entrada({ slug: 'b', ultimaMsg: { fromMe: false, timestampMs: AGORA - 9 * H } }),
      ],
      AGORA,
      CFG,
    );
    expect(p.map((x) => x.slug)).toEqual(['b', 'a']);
  });
});

describe('digest', () => {
  const pend = calcularPendencias([entrada({})], AGORA, CFG);

  it('the hash is stable per set of slugs (order does not matter)', () => {
    const p2 = [...pend].reverse();
    expect(hashPendencias(pend)).toBe(hashPendencias(p2));
  });

  it('sends when the set changes and the cooldown has passed; holds otherwise', () => {
    expect(deveEnviarDigest('h1', null, null, AGORA, 120)).toBe(true); // first
    expect(deveEnviarDigest('h1', 'h1', AGORA - 3 * H, AGORA, 120)).toBe(false); // nothing changed
    expect(deveEnviarDigest('h2', 'h1', AGORA - 1 * H, AGORA, 120)).toBe(false); // changed but in cooldown
    expect(deveEnviarDigest('h2', 'h1', AGORA - 3 * H, AGORA, 120)).toBe(true); // changed and passed
  });

  it('an empty list never fires a digest', () => {
    expect(deveEnviarDigest('', 'h1', AGORA - 9 * H, AGORA, 120)).toBe(false);
  });

  it('formats with bold and one item per line (WhatsApp)', () => {
    const p = [
      { slug: 'a', nome: 'Fulano', desdeIso: '', horas: 4 },
      { slug: 'b', nome: 'Acme', desdeIso: '', horas: 30 },
    ];
    expect(formatarDigest(p)).toBe(
      '⏰ *2 aguardando resposta*\n\n• Fulano — _4h_\n• Acme — _1d_',
    );
  });

  it('a long list is cut at 8 names + "e mais N"', () => {
    const p = Array.from({ length: 12 }, (_, i) => ({
      slug: `s${i}`,
      nome: `Chat${i}`,
      desdeIso: '',
      horas: 5,
    }));
    const texto = formatarDigest(p);
    expect(texto).toContain('*12 aguardando resposta*');
    expect(texto).toContain('• Chat7 — _5h_');
    expect(texto).not.toContain('Chat8');
    expect(texto).toContain('_… e mais 4_');
  });
});

describe('nomes de pendência', () => {
  it('ehNomeLegivel: rejects a raw number/LID, accepts a name with a letter', () => {
    expect(ehNomeLegivel('Carlos')).toBe(true);
    expect(ehNomeLegivel('393444670820')).toBe(false);
    expect(ehNomeLegivel('desconhecido')).toBe(false); // capture placeholder, not a name
    expect(ehNomeLegivel('19590016929798')).toBe(false);
    expect(ehNomeLegivel('')).toBe(false);
    expect(ehNomeLegivel('  ')).toBe(false);
  });

  it('formatarFone: BR becomes +55 DD rest; other country codes become +digits', () => {
    expect(formatarFone('5544900000003')).toBe('+55 44 90000-0003');
    expect(formatarFone('393444670820')).toBe('+393444670820');
  });
});
