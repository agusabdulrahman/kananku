import { describe, expect, it } from 'vitest';
import {
  autorDaMensagem,
  type ConversaPainel,
  conversaDeTrabalho,
  diasDoPeriodo,
  entregasPorMes,
  faixasDeResposta,
  janelasDaFila,
  mediana,
  type MsgAtendimento,
  montarPainel,
  partesDoTempo,
  periodoDe,
  respostasDaConversa,
  rodapesDosIndicadores,
  resumoDeHoje,
  serieDiaria,
  variacao,
} from './painel';

const MIN = 60_000;
const H = 60 * MIN;
const ms = (iso: string) => Date.parse(iso);
/** 2026-10-12 is a Monday; 18:00 UTC = 15:00 in Brasília. */
const AGORA = ms('2026-10-12T18:00:00Z');

function conversa(slug: string, msgs: Array<[string, MsgAtendimento['autor']]>, nome = slug): ConversaPainel {
  return { slug, nome, avatarPath: null, msgs: msgs.map(([iso, autor]) => ({ ms: ms(iso), autor })) };
}

describe('autorDaMensagem', () => {
  it('received from a client is the client\'s; from someone on the team is the team\'s', () => {
    expect(autorDaMensagem({ papel: 'client' }, 'dono')).toBe('cliente');
    expect(autorDaMensagem({ papel: 'team' }, 'dono')).toBe('equipe');
  });
  it('the account itself splits by origin and by the panel stamp', () => {
    const minha = { fromMe: true, papel: 'me' as const };
    expect(autorDaMensagem({ ...minha, origem: 'celular' }, 'dono')).toBe('celular');
    expect(autorDaMensagem({ ...minha, origem: 'web' }, 'dono')).toBe('celular');
    expect(autorDaMensagem({ ...minha, origem: 'coletor', daFila: true }, 'dono')).toBe('ia');
    expect(autorDaMensagem({ ...minha, origem: 'ia_meta' }, 'dono')).toBe('ia');
    expect(autorDaMensagem({ ...minha, origem: 'coletor', ator: 'painel', usuario: 'dono' }, 'dono')).toBe('painel');
    expect(autorDaMensagem({ ...minha, origem: 'coletor', ator: 'painel', usuario: 'ana' }, 'dono')).toBe('equipe');
    expect(autorDaMensagem(minha, 'dono')).toBe('sem-registro');
  });
  it('collector output without a stamp is only AI if it came from a queue delivery', () => {
    // Before the panel stamp, the operator's reply through the panel also came out like this.
    expect(autorDaMensagem({ fromMe: true, papel: 'me', origem: 'coletor' }, 'dono')).toBe('sem-registro');
    expect(autorDaMensagem({ fromMe: true, papel: 'me', origem: 'coletor', daFila: false }, 'dono')).toBe('sem-registro');
  });
  it('a message from the account itself without fromMe (another old device) stays unrecorded', () => {
    expect(autorDaMensagem({ papel: 'me' }, 'dono')).toBe('sem-registro');
  });
  it('with no owner configured, a panel stamp without a user counts as the operator themself', () => {
    expect(autorDaMensagem({ fromMe: true, papel: 'me', ator: 'painel' }, null)).toBe('painel');
    expect(autorDaMensagem({ fromMe: true, papel: 'me', origem: 'coletor', ator: 'ia', usuario: 'ai' }, 'dono')).toBe('ia');
  });
});

describe('janelasDaFila', () => {
  const t = (ticket: string, ts: string, estado: string, extra: Record<string, unknown> = {}) => ({
    ts,
    ticket,
    slug: 'norte',
    jid: 'norte@g.us',
    estado,
    iniciadoEm: null as string | null,
    duracao_s: 30,
    ...extra,
  });
  const daFila = janelasDaFila([
    t('a', '2026-10-12T12:00:00.000Z', 'agendado'),
    t('a', '2026-10-12T12:00:30.200Z', 'entregando', { iniciadoEm: '2026-10-12T12:00:30.000Z' }),
    t('a', '2026-10-12T12:00:40.000Z', 'entregando', { iniciadoEm: '2026-10-12T12:00:30.000Z' }),
    t('a', '2026-10-12T12:00:50.000Z', 'entregue', { iniciadoEm: '2026-10-12T12:00:30.000Z' }),
    t('so-agendado', '2026-10-12T14:00:00.000Z', 'agendado'),
    t('aberto', '2026-10-12T13:00:00.000Z', 'entregando', { iniciadoEm: '2026-10-12T12:59:50.000Z' }),
    t('outro', '2026-10-12T15:00:10.000Z', 'entregue', { slug: 'ebano', jid: 'v@g.us', iniciadoEm: '2026-10-12T15:00:00.000Z' }),
  ]);
  it('from typing to the end of the delivery, with seconds of slack for WhatsApp\'s rounding', () => {
    expect(daFila('norte', 'norte@g.us', ms('2026-10-12T12:00:45Z'))).toBe(true);
    expect(daFila('norte', 'norte@g.us', ms('2026-10-12T12:00:54Z'))).toBe(true);
    expect(daFila('norte', 'norte@g.us', ms('2026-10-12T12:00:20Z'))).toBe(false);
    expect(daFila('norte', 'norte@g.us', ms('2026-10-12T12:01:30Z'))).toBe(false);
  });
  it('finds the conversation by slug or jid, and only theirs', () => {
    expect(daFila('norte-renomeado', 'norte@g.us', ms('2026-10-12T12:00:45Z'))).toBe(true);
    expect(daFila('norte', undefined, ms('2026-10-12T12:00:45Z'))).toBe(true);
    expect(daFila('ebano', 'v@g.us', ms('2026-10-12T12:00:45Z'))).toBe(false);
    expect(daFila('ebano', 'v@g.us', ms('2026-10-12T15:00:05Z'))).toBe(true);
  });
  it('a scheduled one that has not started does not count; a delivery with no recorded end counts by the expected duration', () => {
    expect(daFila('norte', 'norte@g.us', ms('2026-10-12T14:00:30Z'))).toBe(false);
    expect(daFila('norte', 'norte@g.us', ms('2026-10-12T13:01:00Z'))).toBe(true);
    expect(daFila('norte', 'norte@g.us', ms('2026-10-12T13:05:00Z'))).toBe(false);
  });
  it('without a delivery record, nothing is from the queue', () => {
    expect(janelasDaFila([])('norte', 'norte@g.us', ms('2026-10-12T12:00:45Z'))).toBe(false);
  });
});

describe('respostasDaConversa', () => {
  it('measures from the client\'s first unanswered message to the first reply', () => {
    const c = conversa('a', [
      ['2026-10-12T10:00:00Z', 'cliente'],
      ['2026-10-12T10:05:00Z', 'cliente'],
      ['2026-10-12T10:20:00Z', 'celular'],
      ['2026-10-12T10:21:00Z', 'ia'],
      ['2026-10-12T11:00:00Z', 'cliente'],
      ['2026-10-12T11:02:00Z', 'equipe'],
    ]);
    expect(respostasDaConversa(c.msgs)).toEqual([
      { ms: ms('2026-10-12T10:20:00Z'), esperaMs: 20 * MIN, quem: 'celular' },
      { ms: ms('2026-10-12T11:02:00Z'), esperaMs: 2 * MIN, quem: 'equipe' },
    ]);
  });
  it('our message with no client waiting is not a reply, and an open wait does not enter', () => {
    const c = conversa('a', [
      ['2026-10-12T09:00:00Z', 'ia'],
      ['2026-10-12T10:00:00Z', 'cliente'],
    ]);
    expect(respostasDaConversa(c.msgs)).toEqual([]);
  });
});

describe('mediana', () => {
  it('empty is null; odd takes the middle; even averages the two middle ones', () => {
    expect(mediana([])).toBeNull();
    expect(mediana([5, 1, 3])).toBe(3);
    expect(mediana([4, 1, 3, 2])).toBe(2.5);
  });
});

describe('partesDoTempo', () => {
  it('less than a minute does not become zero; the rest follows the wait ruler', () => {
    expect(partesDoTempo(20_000)).toEqual([{ valor: '<1', unidade: 'min' }]);
    expect(partesDoTempo(18 * MIN)).toEqual([{ valor: '18', unidade: 'min' }]);
    expect(partesDoTempo(65 * MIN)).toEqual([
      { valor: '1', unidade: 'h' },
      { valor: '05', unidade: 'm' },
    ]);
  });
});

describe('variacao', () => {
  it('fraction relative to the previous one; with no base there is no variation', () => {
    expect(variacao(120, 100)).toBeCloseTo(0.2);
    expect(variacao(90, 100)).toBeCloseTo(-0.1);
    expect(variacao(5, 0)).toBeNull();
    expect(variacao(null, 10)).toBeNull();
  });
});

describe('periodoDe', () => {
  it('accepts 7, 30 and 90; the rest becomes 30', () => {
    expect(periodoDe('7')).toBe(7);
    expect(periodoDe('90')).toBe(90);
    expect(periodoDe('15')).toBe(30);
    expect(periodoDe(undefined)).toBe(30);
    expect(periodoDe(['7'])).toBe(7);
  });
});

describe('faixasDeResposta', () => {
  it('boundaries: "up to" includes the limit', () => {
    const f = faixasDeResposta([5 * MIN, 5 * MIN + 1, 30 * MIN, 2 * H, 4 * H, 4 * H + 1]);
    expect(f.map((x) => x.n)).toEqual([1, 2, 1, 1, 1]);
    expect(f.map((x) => x.rotulo)).toEqual(['up to 5 min', '5 to 30 min', '30 min to 2 h', '2 to 4 h', 'over 4 h']);
  });
  it('percentages close to 100 by the largest remainder', () => {
    const f = faixasDeResposta([1, 1, 1, 10 * MIN, 10 * MIN, 10 * MIN, H]);
    expect(f.reduce((s, x) => s + x.pct, 0)).toBe(100);
    expect(f.map((x) => x.pct)).toEqual([43, 43, 14, 0, 0]);
  });
  it('no replies, everything zero', () => {
    expect(faixasDeResposta([]).map((x) => x.pct)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe('days in Brasília', () => {
  it('the period ends today (Brasília timezone) and runs from oldest to newest', () => {
    // 02:00 UTC on the 12th is still the 11th in Brasília.
    expect(diasDoPeriodo(ms('2026-10-12T02:00:00Z'), 3)).toEqual(['2026-10-09', '2026-10-10', '2026-10-11']);
  });
  it('daily series counts by Brasília day and ignores what falls outside', () => {
    const dias = ['2026-10-10', '2026-10-11'];
    const s = serieDiaria([ms('2026-10-11T02:59:00Z'), ms('2026-10-11T03:00:00Z'), ms('2026-10-09T12:00:00Z')], dias);
    expect(s).toEqual([1, 1]);
  });
});

describe('entregasPorMes', () => {
  const f = (em: string) => ({ em });
  it('12 months up to the current one, with a short label, and the average of the previous months since the first delivery', () => {
    const r = entregasPorMes(
      [f('2026-08-10T12:00:00Z'), f('2026-09-01T02:00:00Z'), f('2026-09-15T12:00:00Z'), f('2026-10-02T12:00:00Z')],
      AGORA,
    );
    expect(r.meses).toHaveLength(12);
    expect(r.meses[0]).toEqual({ mes: '2025-11', rotulo: 'Nov', n: 0 });
    // 2026-09-01T02:00Z is still August 31 in Brasília.
    expect(r.meses.slice(-3)).toEqual([
      { mes: '2026-08', rotulo: 'Aug', n: 2 },
      { mes: '2026-09', rotulo: 'Sep', n: 1 },
      { mes: '2026-10', rotulo: 'Oct', n: 1 },
    ]);
    expect(r.media).toBeCloseTo(1.5);
    expect([r.atual, r.anterior, r.nomeMes, r.nomeMesAnterior]).toEqual([1, 1, 'October', 'September']);
  });
  it('with no delivery before the current month there is no average', () => {
    expect(entregasPorMes([f('2026-10-02T12:00:00Z')], AGORA).media).toBeNull();
    expect(entregasPorMes([], AGORA).media).toBeNull();
  });
});

describe('montarPainel', () => {
  const conversas = [
    conversa(
      'norte',
      [
        // previous period (7 days earlier): 1 received, answered in 40 min
        ['2026-10-01T12:00:00Z', 'cliente'],
        ['2026-10-01T12:40:00Z', 'celular'],
        // current period: 3 received
        ['2026-10-12T12:00:00Z', 'cliente'],
        ['2026-10-12T12:03:00Z', 'cliente'],
        ['2026-10-12T12:10:00Z', 'ia'],
        ['2026-10-12T13:00:00Z', 'cliente'],
        ['2026-10-12T19:00:00Z', 'painel'], // depois de agora: fora
      ],
      'Norte Logística',
    ),
    conversa('ebano', [['2026-10-08T14:00:00Z', 'cliente'], ['2026-10-08T14:02:00Z', 'equipe']], 'Clínica Ébano'),
  ];
  const p = montarPainel(conversas, [], AGORA, 7);

  it('received in the period, in the previous one and the variation', () => {
    expect(p.dias).toEqual(['2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11', '2026-10-12']);
    expect([p.recebidas.total, p.recebidas.anterior]).toEqual([4, 1]);
    expect(p.recebidas.variacao).toBeCloseTo(3);
    expect(p.recebidas.serie).toEqual([0, 0, 1, 0, 0, 0, 3]);
    expect(p.recebidas.serieAnterior).toEqual([0, 0, 1, 0, 0, 0, 0]);
  });
  it('first reply: median of the period and of the previous one, per day and who replied', () => {
    expect(p.primeiraResposta.total).toBe(2);
    expect(p.primeiraResposta.medianaMs).toBe(6 * MIN); // 10 min e 2 min
    expect(p.primeiraResposta.anteriorMs).toBe(40 * MIN);
    expect(p.primeiraResposta.serieMediana).toEqual([null, null, 2 * MIN, null, null, null, 10 * MIN]);
    expect(p.quem.map((q) => [q.id, q.n, q.pct])).toEqual([
      ['celular', 0, 0],
      ['painel', 0, 0],
      ['equipe', 1, 50],
      ['ia', 1, 50],
    ]);
  });
  it('most active by client messages in the period', () => {
    expect(p.maisAtivos.map((c) => [c.slug, c.n])).toEqual([
      ['norte', 3],
      ['ebano', 1],
    ]);
  });
  it('heat map by weekday (Monday first) and Brasília hour', () => {
    expect(p.calor).toHaveLength(7);
    expect(p.calor[0]).toHaveLength(24);
    // Monday 10/12, 09:00 and 10:00 in Brasília
    expect(p.calor[0]?.[9]).toBe(2);
    expect(p.calor[0]?.[10]).toBe(1);
    // Thursday 10/08, 11:00 in Brasília
    expect(p.calor[3]?.[11]).toBe(1);
    expect(p.calor.flat().reduce((s, n) => s + n, 0)).toBe(4);
  });
  it('a reply with no origin record only appears when it exists', () => {
    const q = montarPainel([conversa('x', [['2026-10-12T10:00:00Z', 'cliente'], ['2026-10-12T10:01:00Z', 'sem-registro']])], [], AGORA, 7).quem;
    expect(q.map((x) => x.id)).toEqual(['celular', 'painel', 'equipe', 'ia', 'sem-registro']);
    expect(q.at(-1)?.rotulo).toBe('Unrecorded');
    expect(q.at(-1)?.pct).toBe(100);
  });
});

describe('conversaDeTrabalho', () => {
  const dono = new Set(['5511999990000']);
  it('leaves out what the panel muted, what is personal only and the conversation with oneself', () => {
    expect(conversaDeTrabalho({ slug: 'norte', etiquetas: ['Contrato'] }, false, dono)).toBe(true);
    expect(conversaDeTrabalho({ slug: 'dm-551188887777' }, false, dono)).toBe(true);
    expect(conversaDeTrabalho({ slug: 'norte' }, true, dono)).toBe(false);
    expect(conversaDeTrabalho({ slug: 'dm-1', etiquetas: ['Pessoal'] }, false, dono)).toBe(false);
    expect(conversaDeTrabalho({ slug: 'dm-1', etiquetas: ['Pessoal', 'Lead'] }, false, dono)).toBe(true);
    expect(conversaDeTrabalho({ slug: 'dm-5511999990000' }, false, dono)).toBe(false);
  });
});

describe('rodapesDosIndicadores', () => {
  const base = montarPainel([], [], AGORA, 30);
  it('more messages gets the green chip; fewer stays neutral; with no base there is no chip', () => {
    const p = { ...base, recebidas: { ...base.recebidas, total: 112, anterior: 100, variacao: 0.12 } };
    expect(rodapesDosIndicadores(p).recebidas).toEqual({ chip: { texto: '+12%', tom: 'ok' }, texto: 'vs. previous 30 days' });
    const menos = { ...base, recebidas: { ...base.recebidas, total: 90, anterior: 100, variacao: -0.1 } };
    expect(rodapesDosIndicadores(menos).recebidas.chip).toEqual({ texto: '−10%', tom: 'neutro' });
    expect(rodapesDosIndicadores(base).recebidas).toEqual({ chip: null, texto: 'none in the previous 30 days' });
  });
  it('first reply: dropping is good (green), rising calls for attention', () => {
    const r = (variacao: number | null, medianaMs: number | null) =>
      rodapesDosIndicadores({ ...base, primeiraResposta: { ...base.primeiraResposta, variacao, medianaMs } }).resposta;
    expect(r(-0.09, 18 * MIN)).toEqual({ chip: { texto: '−9%', tom: 'ok' }, texto: 'faster than before' });
    expect(r(0.25, 18 * MIN)).toEqual({ chip: { texto: '+25%', tom: 'atencao' }, texto: 'slower than before' });
    expect(r(0, 18 * MIN)).toEqual({ chip: { texto: '0%', tom: 'neutro' }, texto: 'same as the previous 30 days' });
    expect(r(null, 18 * MIN)).toEqual({ chip: null, texto: 'no replies in the previous 30 days' });
    expect(r(null, null)).toEqual({ chip: null, texto: 'no replies in the period' });
  });
  it('deliveries: difference from the previous month', () => {
    const e = (atual: number, anterior: number) =>
      rodapesDosIndicadores({ ...base, entregas: { ...base.entregas, atual, anterior, nomeMesAnterior: 'September' } }).entregas;
    expect(e(11, 9)).toEqual({ chip: { texto: '+2', tom: 'ok' }, texto: '9 in September' });
    expect(e(3, 9)).toEqual({ chip: { texto: '−6', tom: 'neutro' }, texto: '9 in September' });
    expect(e(0, 0)).toEqual({ chip: null, texto: 'none in September' });
  });
});

describe('resumoDeHoje', () => {
  it('median of today\'s replies and what the AI sent today (Brasília)', () => {
    const c = conversa('a', [
      ['2026-10-12T02:00:00Z', 'cliente'], // day 11 in Brasília
      ['2026-10-12T02:30:00Z', 'ia'], // resposta ainda do dia 11
      ['2026-10-12T12:00:00Z', 'cliente'],
      ['2026-10-12T12:20:00Z', 'ia'],
      ['2026-10-12T12:21:00Z', 'ia'],
      ['2026-10-12T13:00:00Z', 'cliente'],
      ['2026-10-12T13:10:00Z', 'celular'],
    ]);
    expect(resumoDeHoje([c], AGORA)).toEqual({ medianaMs: 15 * MIN, respostas: 2, iaEnviadas: 2 });
  });
});
