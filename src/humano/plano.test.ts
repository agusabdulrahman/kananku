import { describe, expect, it } from 'vitest';
import { PERFIL_DEFAULT } from './baloes';
import {
  CPS_PADRAO,
  duracaoPlano,
  injetarTypo,
  type Passo,
  planoDeEntrega,
  TETO_SEGURANCA_MS,
} from './plano';

function seeded(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
}
type Enviar = Extract<Passo, { tipo: 'enviar' }>;
type Digitando = Extract<Passo, { tipo: 'digitando' }>;
const envios = (p: Passo[]) => p.filter((x): x is Enviar => x.tipo === 'enviar');
const digitando = (p: Passo[]) => p.filter((x): x is Digitando => x.tipo === 'digitando');
const somaDigitando = (p: Passo[]) => digitando(p).reduce((s, d) => s + d.ms, 0);

describe('planoDeEntrega v2', () => {
  it('no seen step; reading pause → typing → send per bubble, pause between bubbles', () => {
    const plano = planoDeEntrega(['oi', 'tudo certo por aqui'], PERFIL_DEFAULT, {
      rng: seeded(42),
    });
    expect(plano.some((p) => (p as { tipo: string }).tipo === 'visto')).toBe(false);
    expect(plano[0]?.tipo).toBe('pausa');
    expect(envios(plano).map((e) => e.texto)).toEqual(['oi', 'tudo certo por aqui']);
    const tipos = plano.map((p) => p.tipo);
    expect(tipos.slice(tipos.indexOf('enviar') + 1, tipos.lastIndexOf('enviar'))).toContain(
      'pausa',
    );
  });

  it('types at the profile speed (chars/s), with jitter; default 3.0', () => {
    const rng = () => 0.5;
    const texto = 'x'.repeat(90);
    expect(somaDigitando(planoDeEntrega([texto], PERFIL_DEFAULT, { rng }))).toBeCloseTo(
      (90 / CPS_PADRAO) * 1000,
      -2,
    );
    expect(
      somaDigitando(planoDeEntrega([texto], { ...PERFIL_DEFAULT, charsPorSegundo: 5 }, { rng })),
    ).toBeCloseTo(18_000, -2);
    expect(
      somaDigitando(planoDeEntrega([texto], { ...PERFIL_DEFAULT, charsPorSegundo: 0.5 }, { rng })),
    ).toBeCloseTo(50_000, -2);
  });

  it('thinking pause: a long bubble with a favorable rng gets short pauses mid-typing', () => {
    const rng = () => 0.1;
    const plano = planoDeEntrega(['y'.repeat(200)], PERFIL_DEFAULT, { rng });
    const idxEnvio = plano.findIndex((p) => p.tipo === 'enviar');
    const meio = plano.slice(1, idxEnvio);
    const pausas = meio.filter((p): p is Extract<Passo, { tipo: 'pausa' }> => p.tipo === 'pausa');
    expect(pausas.length).toBeGreaterThanOrEqual(4);
    for (const p of pausas) {
      expect(p.ms).toBeGreaterThanOrEqual(800);
      expect(p.ms).toBeLessThanOrEqual(3500);
    }
  });

  it('pause between bubbles uses the profile when it exists', () => {
    const rng = () => 0.5;
    const plano = planoDeEntrega(
      ['um', 'dois'],
      { ...PERFIL_DEFAULT, pausaEntreBaloes_s: 6 },
      { rng },
    );
    const idx1 = plano.findIndex((p) => p.tipo === 'enviar');
    const entre = plano.slice(idx1 + 1).find((p) => p.tipo === 'pausa') as { ms: number };
    expect(entre.ms).toBeCloseTo(6000, -2);
  });

  it('reading pause grows with the received msg size (30 ms/char, 6 s cap)', () => {
    const rng = () => 0.5;
    const curta = (
      planoDeEntrega(['ok'], PERFIL_DEFAULT, { rng, msgRecebidaChars: 10 })[0] as { ms: number }
    ).ms;
    const longa = (
      planoDeEntrega(['ok'], PERFIL_DEFAULT, { rng, msgRecebidaChars: 400 })[0] as { ms: number }
    ).ms;
    expect(longa).toBeGreaterThan(curta);
    expect(longa - curta).toBeLessThanOrEqual(6000);
  });

  it('typos on: a bubble with ≥ 4 words may go out wrong and the correction comes as a "*palavra" bubble 2–5 s later', () => {
    const rng = () => 0.001;
    const plano = planoDeEntrega(['mensagem grande o suficiente pra typo'], PERFIL_DEFAULT, {
      typos: true,
      rng,
    });
    const e = envios(plano);
    expect(e).toHaveLength(2);
    expect(e[0]?.texto).not.toBe('mensagem grande o suficiente pra typo');
    expect(e[1]?.texto.startsWith('*')).toBe(true);
    const entre = plano.slice(plano.indexOf(e[0] as Passo) + 1, plano.indexOf(e[1] as Passo));
    const pausa = entre.find((p) => p.tipo === 'pausa') as { ms: number };
    expect(pausa.ms).toBeGreaterThanOrEqual(2000);
    expect(pausa.ms).toBeLessThanOrEqual(5000);
    expect(
      envios(planoDeEntrega(['oi tudo bem'], PERFIL_DEFAULT, { typos: true, rng })),
    ).toHaveLength(1);
    expect(
      envios(planoDeEntrega(['mensagem grande o suficiente pra typo'], PERFIL_DEFAULT, { rng })),
    ).toHaveLength(1);
  });

  it('quote goes only on the first bubble', () => {
    const plano = planoDeEntrega(['a', 'b'], PERFIL_DEFAULT, { rng: seeded(1), citar: 'MSG1' });
    expect(envios(plano).map((e) => e.citar)).toEqual(['MSG1', undefined]);
  });

  it('the 6 min safety cap scales the plan', () => {
    const plano = planoDeEntrega(
      Array.from({ length: 8 }, () => 'z'.repeat(400)),
      { ...PERFIL_DEFAULT, charsPorSegundo: 1.8 },
      { rng: seeded(3) },
    );
    expect(duracaoPlano(plano)).toBeLessThanOrEqual(TETO_SEGURANCA_MS);
  });

  it('empty bubbles are discarded', () => {
    expect(
      envios(planoDeEntrega(['', '  ', 'ok'], PERFIL_DEFAULT, { rng: seeded(1) })),
    ).toHaveLength(1);
  });
});

describe('injetarTypo', () => {
  it('swaps two adjacent letters in a word ≥ 4 letters and returns the right word', () => {
    const r = injetarTypo('quero saber do prazo', () => 0.5);
    expect(r).not.toBeNull();
    expect(r?.texto).not.toBe('quero saber do prazo');
    expect(r?.texto.split(' ')).toHaveLength(4);
    expect('quero saber do prazo'.split(' ')).toContain(r?.correta);
  });
  it('without an eligible word → null', () => {
    expect(injetarTypo('oi ok', () => 0.5)).toBeNull();
  });
});
