import { describe, expect, it } from 'vitest';
import { CONTRATO_PADRAO, type Contrato } from './contratos';
import { type Feature } from './features';
import { ATIVO_MIN_MSGS, explicarSinal, montarDashboard } from './dashboard';
import type { EntradaMetrica } from './metricas';

const agora = Date.parse('2026-09-04T12:00:00.000Z');
const D = 86_400_000;
const iso = (diasAtras: number) => new Date(agora - diasAtras * D).toISOString();
const ymd = (diasDaqui: number) => new Date(agora + diasDaqui * D).toISOString().slice(0, 10);

function chat(slug: string, msgsCliente: number, msgsMinhas = 0): EntradaMetrica {
  const m: EntradaMetrica['mensagens'] = [];
  for (let i = 0; i < msgsCliente; i++) m.push({ timestamp: iso(1 + (i % 20)), fromMe: false });
  for (let i = 0; i < msgsMinhas; i++) m.push({ timestamp: iso(2), fromMe: true });
  return { slug, nome: slug.toUpperCase(), mensagens: m };
}
const contrato = (over: Partial<Contrato>): Contrato => ({ ...CONTRATO_PADRAO, ...over });
const feat = (slug: string, diasAtras: number, ref = `https://x/${slug}/${diasAtras}`): Feature => ({
  id: `${diasAtras}`, slug, nome: `f${diasAtras}`, ref, origem: 'pr', em: iso(diasAtras), por: null,
});

describe('montarDashboard — sinais', () => {
  it('encerrado-ativo and pausado-ativo only with activity >= ATIVO_MIN_MSGS', () => {
    const d = montarDashboard(
      [chat('a', ATIVO_MIN_MSGS), chat('b', ATIVO_MIN_MSGS - 1), chat('p', 9)],
      { a: contrato({ estado: 'encerrado' }), b: contrato({ estado: 'encerrado' }), p: contrato({ estado: 'pausado' }) },
      [], agora,
    );
    const por = Object.fromEntries(d.linhas.map((l) => [l.slug, l.sinais]));
    expect(por.a).toContain('encerrado-ativo');
    expect(por.b).not.toContain('encerrado-ativo');
    expect(por.p).toContain('pausado-ativo');
  });
  it('a past end counts as ended; sem-contrato-ativo; renovacao-30d only active with an end in <= 30d', () => {
    const d = montarDashboard(
      [chat('a', 6), chat('s', 6), chat('r', 1), chat('t', 1)],
      { a: contrato({ estado: 'ativo', fim: ymd(-1) }), r: contrato({ estado: 'ativo', fim: ymd(20) }), t: contrato({ estado: 'ativo', fim: ymd(45) }) },
      [], agora,
    );
    const por = Object.fromEntries(d.linhas.map((l) => [l.slug, l.sinais]));
    expect(por.a).toContain('encerrado-ativo');
    expect(por.s).toContain('sem-contrato-ativo');
    expect(por.r).toEqual(['renovacao-30d']);
    expect(por.t).toEqual([]);
  });
  it('an expired end on sem/pausado fires only the signal of its own state', () => {
    // The end date is a leftover on a contract that is not in force: it must not
    // somar encerrado-ativo ao sinal do estado.
    const d = montarDashboard(
      [chat('p', 9), chat('s', 9)],
      { p: contrato({ estado: 'pausado', fim: ymd(-3) }), s: contrato({ estado: 'sem', fim: ymd(-3) }) },
      [], agora,
    );
    const por = Object.fromEntries(d.linhas.map((l) => [l.slug, l.sinais]));
    expect(por.p).toEqual(['pausado-ativo']);
    expect(por.s).toEqual(['sem-contrato-ativo']);
  });
  it('sem-entrega-30d: active, talking and with no delivery in 30d; with a recent delivery, no', () => {
    const d = montarDashboard(
      [chat('a', 8), chat('b', 8)],
      { a: contrato({ estado: 'ativo' }), b: contrato({ estado: 'ativo' }) },
      [feat('b', 3), feat('a', 40)], agora,
    );
    const por = Object.fromEntries(d.linhas.map((l) => [l.slug, l]));
    expect(por.a?.sinais).toContain('sem-entrega-30d');
    expect(por.a?.featuresTotal).toBe(1);
    expect(por.a?.features30d).toBe(0);
    expect(por.b?.sinais).not.toContain('sem-entrega-30d');
    expect(por.b?.ultimaFeatureEm).toBe(iso(3));
  });
});

describe('montarDashboard — limite do contrato', () => {
  it('acima-do-contrato when the client\'s messages in 30 d exceed the limit', () => {
    const d = montarDashboard(
      [chat('a', 12, 30), chat('b', 10), chat('c', 50), chat('d', 50)],
      {
        a: contrato({ estado: 'ativo', limiteMensagens: 10 }),
        b: contrato({ estado: 'ativo', limiteMensagens: 10 }),
        c: contrato({ estado: 'ativo' }),
        d: contrato({ estado: 'pausado', limiteMensagens: 10 }),
      },
      [], agora,
    );
    const por = Object.fromEntries(d.linhas.map((l) => [l.slug, l.sinais]));
    // Counts only what the client sent: my 30 replies do not weigh.
    expect(por.a).toContain('acima-do-contrato');
    expect(por.b).not.toContain('acima-do-contrato');
    expect(por.c).not.toContain('acima-do-contrato');
    // Paused already has its own signal; the limit only applies with a running contract.
    expect(por.d).not.toContain('acima-do-contrato');
  });
});

describe('montarDashboard — costs, totals and order', () => {
  it('msgs per delivery and value per delivery; null with no data', () => {
    const d = montarDashboard(
      [chat('a', 10, 4), chat('b', 10)],
      { a: contrato({ estado: 'ativo', valorMensal: 3000 }), b: contrato({ estado: 'ativo' }) },
      [feat('a', 1), feat('a', 2)], agora,
    );
    const a = d.linhas.find((l) => l.slug === 'a');
    const b = d.linhas.find((l) => l.slug === 'b');
    expect(a).toMatchObject({ msgs30d: 14, msgsCliente30d: 10, features30d: 2, msgsPorFeature30d: 5, valorPorFeature: 1500 });
    expect(b).toMatchObject({ features30d: 0, msgsPorFeature30d: null, valorPorFeature: null });
    expect(d.totais).toEqual({ clientes: 2, ativos: 2, encerrados: 0, features30d: 2, comSinal: 1 });
  });
  it('sorts: most signals first, then most client msgs', () => {
    // x and y tie at 1 signal (encerrado-ativo / renovacao-30d). The next
    // criterion is msgsCliente30d, strictly greater first, which is why x has 9
    // and y has 6: inverting the numbers, the expected order would invert too.
    const d = montarDashboard(
      [chat('x', 9), chat('y', 6), chat('z', 20)],
      { x: contrato({ estado: 'encerrado' }), y: contrato({ estado: 'ativo', fim: ymd(5) }), z: contrato({ estado: 'ativo' }) },
      [feat('z', 2), feat('y', 2)], agora,
    );
    expect(d.linhas.map((l) => l.slug)).toEqual(['x', 'y', 'z']);
  });
  it('an active state with an expired end counts as ended in the totals', () => {
    const d = montarDashboard(
      [chat('a', 8), chat('b', 1)],
      { a: contrato({ estado: 'ativo', fim: ymd(-2) }), b: contrato({ estado: 'ativo' }) },
      [], agora,
    );
    expect(d.totais).toMatchObject({ clientes: 2, ativos: 1, encerrados: 1 });
    expect(d.linhas.find((l) => l.slug === 'a')?.sinais).toEqual(['encerrado-ativo']);
  });
  it('explicarSinal has a sentence for each signal', () => {
    for (const s of ['encerrado-ativo', 'sem-contrato-ativo', 'pausado-ativo', 'renovacao-30d', 'sem-entrega-30d', 'acima-do-contrato'] as const) {
      expect(explicarSinal(s).length).toBeGreaterThan(10);
    }
  });
});

describe('montarDashboard — only the client counts as demand', () => {
  it('a message from someone on the team does not raise usage, the limit signal or "ativo"', () => {
    const msgs: EntradaMetrica['mensagens'] = [];
    for (let i = 0; i < 3; i++) msgs.push({ timestamp: iso(1), fromMe: false, papel: 'client' });
    for (let i = 0; i < 9; i++) msgs.push({ timestamp: iso(1), fromMe: false, papel: 'team' });
    const d = montarDashboard(
      [{ slug: 'g', nome: 'G', mensagens: msgs }],
      { g: contrato({ estado: 'ativo', limiteMensagens: 5 }) },
      [], agora,
    );
    const l = d.linhas[0]!;
    expect(l.msgs30d).toBe(12);
    expect(l.msgsCliente30d).toBe(3);
    expect(l.sinais).not.toContain('acima-do-contrato');
    expect(l.sinais).not.toContain('sem-entrega-30d');
  });
  it('with no role given, a message that is not mine keeps counting as the client\'s', () => {
    const d = montarDashboard([chat('a', 4)], {}, [], agora);
    expect(d.linhas[0]!.msgsCliente30d).toBe(4);
  });
});

describe('montarDashboard — the day is Brasília\'s', () => {
  // 10/03 at 22:30 in Brasília is already 10/04 in UTC.
  const noite = Date.parse('2026-10-04T01:30:00Z');
  const ontem = new Date(noite - D).toISOString();
  const ativoNaNoite: EntradaMetrica = {
    slug: 'a',
    nome: 'A',
    mensagens: Array.from({ length: 6 }, () => ({ timestamp: ontem, fromMe: false })),
  };
  it('a contract that expires tonight is not expired yet', () => {
    const d = montarDashboard([ativoNaNoite], { a: contrato({ estado: 'ativo', fim: '2026-10-03' }) }, [], noite);
    const l = d.linhas[0]!;
    expect(l.sinais).not.toContain('encerrado-ativo');
    expect(l.sinais).toContain('renovacao-30d');
    expect(d.totais.ativos).toBe(1);
  });
  it('the next day in Brasília, expired', () => {
    const d = montarDashboard([ativoNaNoite], { a: contrato({ estado: 'ativo', fim: '2026-10-03' }) }, [], noite + 3 * 3_600_000);
    expect(d.linhas[0]!.sinais).toContain('encerrado-ativo');
  });
});
