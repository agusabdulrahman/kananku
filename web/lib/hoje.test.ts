import { describe, expect, it } from 'vitest';
import type { Contrato } from './contratos';
import type { Evento } from './google/evento';
import {
  agendaDoDia,
  compromissosRestantes,
  contratosNoLimite,
  dataPorExtenso,
  estadoDoColetor,
  fraseDoDia,
  interrompidasHoje,
  ordenarTickets,
  resumoDaFila,
  resumoEsperando,
  sinaisDoDia,
  textoDaFila,
  textoEntregasAnteriores,
} from './hoje';

const MIN = 60_000;
const H = 60 * MIN;
const ms = (iso: string) => Date.parse(iso);
/** Monday, October 12, 2026, 15:00 in Brasília. */
const AGORA = ms('2026-10-12T18:00:00Z');

describe('dataPorExtenso', () => {
  it('weekday, day and month in Brasília', () => {
    // 23:00 on Wednesday in Brasília, already Thursday in UTC
    expect(dataPorExtenso(ms('2026-10-08T02:00:00Z'))).toBe('Wednesday, October 7');
    expect(dataPorExtenso(ms('2026-10-11T15:00:00Z'))).toBe('Sunday, October 11');
    expect(dataPorExtenso(ms('2026-03-01T12:00:00Z'))).toBe('Sunday, March 1');
  });
});

describe('fraseDoDia', () => {
  it('joins the three parts with a comma and "and", in plural or singular', () => {
    expect(fraseDoDia({ esperando: 7, comIa: 2, compromissos: 2 })).toBe(
      '7 clients waiting for a reply, the AI handling 2 conversations and 2 events for the rest of the day.',
    );
    expect(fraseDoDia({ esperando: 1, comIa: 1, compromissos: 1 })).toBe(
      '1 client waiting for a reply, the AI handling 1 conversation and 1 event for the rest of the day.',
    );
  });
  it('zero becomes a calm-day sentence', () => {
    expect(fraseDoDia({ esperando: 0, comIa: 0, compromissos: 0 })).toBe(
      'Nobody waiting for a reply, nothing in the AI send queue and no events for the rest of the day.',
    );
  });
  it('what is not known yet (calendar or queue down) is left out', () => {
    expect(fraseDoDia({ esperando: 3, comIa: null, compromissos: null })).toBe('3 clients waiting for a reply.');
    expect(fraseDoDia({ esperando: 3, comIa: 2, compromissos: null })).toBe(
      '3 clients waiting for a reply and the AI handling 2 conversations.',
    );
    expect(fraseDoDia({ esperando: 0, comIa: null, compromissos: 4 })).toBe(
      'Nobody waiting for a reply and 4 events for the rest of the day.',
    );
  });
});

describe('resumoEsperando', () => {
  it('counts the total and who went past 4 h (the same ruler as the ring)', () => {
    expect(resumoEsperando([{ waitingMs: 4 * H }, { waitingMs: 4 * H + 1 }, { waitingMs: 10 * MIN }])).toEqual({
      total: 3,
      acimaDe4h: 1,
      paradas: 0,
    });
  });
  it('a wait of more than 7 days stays out of the total and is counted separately, as in the Inbox', () => {
    expect(resumoEsperando([{ waitingMs: 2 * H }, { waitingMs: 7 * 24 * H + 1 }, { waitingMs: 30 * 24 * H }])).toEqual({
      total: 1,
      acimaDe4h: 0,
      paradas: 2,
    });
  });
});

describe('estadoDoColetor', () => {
  it('open, pairing (QR or connecting) or disconnected', () => {
    expect(estadoDoColetor({ connection: 'open' })).toBe('conectado');
    expect(estadoDoColetor({ connection: 'close', qr: 'abc' })).toBe('pareando');
    expect(estadoDoColetor({ connection: 'connecting' })).toBe('pareando');
    expect(estadoDoColetor({ connection: 'qr' })).toBe('pareando');
    expect(estadoDoColetor({ connection: 'close' })).toBe('desconectado');
    expect(estadoDoColetor(null)).toBe('desconectado');
  });
});

describe('textoEntregasAnteriores', () => {
  it('compares with the previous month in short text', () => {
    expect(textoEntregasAnteriores(9, 'September')).toBe('9 in September');
    expect(textoEntregasAnteriores(1, 'September')).toBe('1 in September');
    expect(textoEntregasAnteriores(0, 'September')).toBe('none in September');
  });
});

describe('sinaisDoDia', () => {
  const contrato = (c: Partial<Contrato>): Contrato => ({
    estado: 'ativo',
    inicio: null,
    fim: null,
    valorMensal: null,
    limiteMensagens: null,
    nota: '',
    ...c,
  });
  const linhas = [
    { slug: 'rota', nome: 'Rota Fit', contrato: contrato({}), sinais: ['sem-entrega-30d' as const] },
    { slug: 'alfa', nome: 'Alfa Imóveis', contrato: contrato({ fim: '2026-11-04' }), sinais: ['renovacao-30d' as const] },
    { slug: 'casa', nome: 'Casa Lima', contrato: contrato({ estado: 'encerrado' }), sinais: ['encerrado-ativo' as const] },
    { slug: 'pires', nome: 'Oficina Pires', contrato: contrato({ fim: '2026-10-01' }), sinais: ['encerrado-ativo' as const] },
    { slug: 'nova', nome: 'Nova', contrato: contrato({ estado: 'sem' }), sinais: ['sem-contrato-ativo' as const] },
    { slug: 'verde', nome: 'Verde Agro', contrato: contrato({ estado: 'pausado' }), sinais: ['pausado-ativo' as const] },
    { slug: 'amanha', nome: 'Amanhã', contrato: contrato({ fim: '2026-10-13' }), sinais: ['renovacao-30d' as const] },
    { slug: 'ebano', nome: 'Clínica Ébano', contrato: contrato({ limiteMensagens: 300 }), sinais: ['acima-do-contrato' as const] },
  ];
  const esperando = [
    { slug: 'norte', groupName: 'Norte Logística', waitingMs: 26 * H },
    { slug: 'bonito', groupName: 'Café Bonito', waitingMs: 3 * 24 * H + 5 * H },
    { slug: 'trigal', groupName: 'Padaria Trigal', waitingMs: 5 * H },
  ];
  const s = sinaisDoDia(linhas, esperando, AGORA);

  it('short text per signal, with the day count until renewal', () => {
    expect(s.map((x) => [x.slug, x.texto, x.tom])).toEqual([
      ['norte', 'no reply for 26 h', 'perigo'],
      ['bonito', 'no reply for 3 days', 'perigo'],
      ['casa', 'contract ended', 'perigo'],
      ['pires', 'contract expired', 'perigo'],
      ['rota', 'no delivery in 30 days', 'atencao'],
      ['nova', 'active, no contract', 'atencao'],
      ['verde', 'paused, but active', 'atencao'],
      ['ebano', 'over contract', 'atencao'],
      ['alfa', 'renews in 23 days', 'neutro'],
      ['amanha', 'renews tomorrow', 'neutro'],
    ]);
  });
  it('each item has a unique key', () => {
    expect(new Set(s.map((x) => x.chave)).size).toBe(s.length);
  });
  it('each item explains what to do, like the panel\'s list', () => {
    expect(s.find((x) => x.slug === 'norte')?.explicacao).toBe(
      'client waiting for a reply for over 24 h: reply or mark as resolved in the inbox',
    );
    expect(s.find((x) => x.slug === 'rota')?.explicacao).toBe(
      'active, paying client with no delivery recorded in 30 days',
    );
  });
  it('includes the sender and message preview in the waiting signal when available', () => {
    const comPrevia = sinaisDoDia(
      [],
      [
        { slug: 'acme', groupName: 'Acme Corp', waitingMs: 30 * H, who: 'Marina', preview: 'Consegue revisar o relatório?' },
        { slug: 'dm-1', groupName: 'Carlos', waitingMs: 28 * H, who: 'Carlos', preview: 'Bom dia, tudo certo?' },
      ],
      AGORA,
    );
    expect(comPrevia.find((x) => x.slug === 'acme')?.explicacao).toBe('Marina: Consegue revisar o relatório?');
    expect(comPrevia.find((x) => x.slug === 'dm-1')?.explicacao).toBe('Bom dia, tudo certo?');
  });
  it('corta esperas paradas acima de 7 dias (ESPERA_PARADA_MS)', () => {
    const res = sinaisDoDia(
      [],
      [
        { slug: 'no-limite', groupName: 'Banco X', waitingMs: 7 * 24 * H },
        { slug: 'parada', groupName: 'Portaria', waitingMs: 7 * 24 * H + 1 },
      ],
      AGORA,
    );
    expect(res.map((x) => x.slug)).toEqual(['no-limite']);
  });
  it('filters ignored signals and muted conversations (muted)', () => {
    const filtrados = sinaisDoDia(linhas, esperando, AGORA, {
      sinaisIgnorados: {
        'norte|espera': '2026-10-12T10:00:00Z',
        'rota|sem-entrega-30d': '2026-10-12T10:00:00Z',
      },
      muted: {
        bonito: true,
        casa: true,
      },
    });
    const chaves = filtrados.map((x) => x.chave);
    expect(chaves).not.toContain('norte|espera');
    expect(chaves).not.toContain('rota|sem-entrega-30d');
    expect(filtrados.some((x) => x.slug === 'bonito')).toBe(false);
    expect(filtrados.some((x) => x.slug === 'casa')).toBe(false);
    expect(chaves).toContain('pires|encerrado-ativo');
  });
});

describe('contratosNoLimite', () => {
  const linha = (slug: string, msgsCliente30d: number, c: Partial<Contrato>) => ({
    slug,
    nome: slug.toUpperCase(),
    msgsCliente30d,
    contrato: { estado: 'ativo' as const, inicio: null, fim: null, valorMensal: null, limiteMensagens: null, nota: '', ...c },
  });
  it('only an active contract with a limit, from the most over the limit to the most relaxed', () => {
    const r = contratosNoLimite(
      [
        linha('folgado', 40, { limiteMensagens: 200 }),
        linha('acima', 412, { limiteMensagens: 300 }),
        linha('perto', 142, { limiteMensagens: 150 }),
        linha('semLimite', 900, {}),
        linha('pausado', 500, { estado: 'pausado', limiteMensagens: 100 }),
        linha('vencido', 500, { limiteMensagens: 100, fim: '2026-10-01' }),
      ],
      AGORA,
    );
    expect(r).toEqual([
      { slug: 'acima', nome: 'ACIMA', valor: 412, limite: 300 },
      { slug: 'perto', nome: 'PERTO', valor: 142, limite: 150 },
      { slug: 'folgado', nome: 'FOLGADO', valor: 40, limite: 200 },
    ]);
  });
  it('a tie in usage goes to whoever sent more', () => {
    const r = contratosNoLimite([linha('a', 50, { limiteMensagens: 100 }), linha('b', 100, { limiteMensagens: 200 })], AGORA);
    expect(r.map((x) => x.slug)).toEqual(['b', 'a']);
  });
});

describe('fila da IA', () => {
  const t = (ticket: string, estado: string, entregarEm: string, iniciadoEm: string | null = null) => ({
    ticket,
    slug: ticket,
    estado,
    enviados: 0,
    total: 2,
    entregarEm,
    iniciadoEm,
  });
  const tickets = [
    t('b', 'agendado', '2026-10-12T18:40:00Z'),
    t('a', 'entregando', '2026-10-12T17:59:00Z', '2026-10-12T17:59:30Z'),
    t('c', 'agendado', '2026-10-12T18:20:00Z'),
    t('fim', 'entregue', '2026-10-12T17:00:00Z'),
  ];
  it('counts only what is alive and finds the next delivery', () => {
    expect(resumoDaFila(tickets)).toEqual({ total: 3, entregando: 1, agendados: 2, proximaMs: ms('2026-10-12T18:20:00Z') });
  });
  it('going out first, then scheduled by time', () => {
    expect(ordenarTickets(tickets).map((x) => x.ticket)).toEqual(['a', 'c', 'b']);
  });
  it('"With the AI" cell text', () => {
    expect(textoDaFila(resumoDaFila(tickets))).toBe('1 delivering now');
    expect(textoDaFila(resumoDaFila([tickets[0] as (typeof tickets)[number]]))).toBe('next at 15:40');
    expect(textoDaFila(resumoDaFila([]))).toBe('queue is empty');
    expect(textoDaFila(null)).toBe('queue unavailable');
  });
});

describe('interrompidasHoje', () => {
  it('distinct tickets interrupted today (Brasília) in the delivery log', () => {
    const linhas = [
      { ts: '2026-10-12T12:00:00Z', ticket: 'a', estado: 'agendado' },
      { ts: '2026-10-12T12:01:00Z', ticket: 'a', estado: 'interrompido' },
      { ts: '2026-10-12T12:01:00Z', ticket: 'a', estado: 'interrompido' },
      { ts: '2026-10-12T14:00:00Z', ticket: 'b', estado: 'interrompido' },
      { ts: '2026-10-12T02:00:00Z', ticket: 'c', estado: 'interrompido' }, // day 11 in Brasília
      { ts: '2026-10-12T15:00:00Z', ticket: 'd', estado: 'entregue' },
    ];
    expect(interrompidasHoje(linhas, AGORA)).toBe(2);
  });
});

describe('agenda do dia', () => {
  const ev = (id: string, inicio: string, fim: string, extra: Partial<Evento> = {}): Evento => ({
    id,
    agenda: 'principal',
    titulo: id,
    inicio,
    fim,
    diaInteiro: false,
    convidados: [],
    recorrente: false,
    editavel: true,
    cor: '#2459d6',
    ...extra,
  });
  const eventos = [
    ev('radar', '2026-10-12T09:00:00-03:00', '2026-10-12T09:15:00-03:00', { local: 'lembrete do radar' }),
    ev('call', '2026-10-12T11:00:00-03:00', '2026-10-12T12:00:00-03:00', { meet: 'https://meet.google.com/x' }),
    ev('agora', '2026-10-12T14:30:00-03:00', '2026-10-12T15:30:00-03:00', { convidados: ['a@x', 'b@x'] }),
    ev('entrega', '2026-10-12T15:43:00-03:00', '2026-10-12T16:30:00-03:00'),
    ev('revisar', '2026-10-12T18:30:00-03:00', '2026-10-12T19:00:00-03:00'),
    ev('prazo', '2026-10-12', '2026-10-13', { diaInteiro: true }),
    ev('ontem', '2026-10-11T09:00:00-03:00', '2026-10-11T10:00:00-03:00'),
  ];

  it('8 am to 8 pm strip with the day\'s blocks and the now line', () => {
    const a = agendaDoDia(eventos, AGORA, 10);
    expect([a.inicioH, a.fimH, a.marcas]).toEqual([8, 20, [8, 11, 14, 17, 20]]);
    expect(a.agora).toBeCloseTo((7 / 12) * 100);
    const radar = a.blocos.find((b) => b.chave === 'principal|radar');
    expect(radar?.esquerda).toBeCloseTo((1 / 12) * 100);
    expect(radar?.largura).toBeCloseTo((15 / 720) * 100);
    expect(radar?.passado).toBe(true);
    expect(a.blocos.some((b) => b.chave.endsWith('ontem') || b.chave.endsWith('prazo'))).toBe(false);
  });
  it('list: all-day first, then by time, with state and detail', () => {
    const a = agendaDoDia(eventos, AGORA, 10);
    expect(a.itens.map((i) => [i.titulo, i.quando, i.estado, i.detalhe])).toEqual([
      ['prazo', 'all day', 'normal', 'just you'],
      ['radar', '09:00', 'passado', 'lembrete do radar'],
      ['call', '11:00', 'passado', 'Google Meet'],
      ['agora', '14:30', 'agora', 'now, until 15:30'],
      ['entrega', '15:43', 'proximo', 'in 43 min'],
      ['revisar', '18:30', 'normal', 'just you'],
    ]);
    expect(a.restantes).toBe(0);
  });
  it('with no room, the ones already past leave first', () => {
    const a = agendaDoDia(eventos, AGORA, 4);
    expect(a.itens.map((i) => i.titulo)).toEqual(['prazo', 'agora', 'entrega', 'revisar']);
    expect(a.restantes).toBe(2);
  });
  it('a short event gets a minimum width on the strip', () => {
    const a = agendaDoDia([ev('rapido', '2026-10-12T10:00:00-03:00', '2026-10-12T10:05:00-03:00')], AGORA);
    expect(a.blocos[0]?.largura).toBeCloseTo(1.6);
  });
  it('an early or late event stretches the strip, which closes on a multiple of 4 h so the marks land on whole hours', () => {
    const tarde = agendaDoDia([ev('tarde', '2026-10-12T21:00:00-03:00', '2026-10-12T22:10:00-03:00')], AGORA);
    expect([tarde.inicioH, tarde.fimH, tarde.marcas]).toEqual([8, 24, [8, 12, 16, 20, 24]]);
    const ambos = agendaDoDia(
      [ev('cedo', '2026-10-12T06:30:00-03:00', '2026-10-12T07:00:00-03:00'), ev('tarde', '2026-10-12T21:00:00-03:00', '2026-10-12T22:10:00-03:00')],
      AGORA,
    );
    expect([ambos.inicioH, ambos.fimH, ambos.marcas]).toEqual([4, 24, [4, 9, 14, 19, 24]]);
  });
  it('a distant next one shows hours and minutes', () => {
    const a = agendaDoDia([ev('longe', '2026-10-12T17:20:00-03:00', '2026-10-12T18:00:00-03:00')], AGORA);
    expect(a.itens[0]?.detalhe).toBe('in 2 h 20 min');
  });
  it('appointments until the end of the day: with a time and not yet finished', () => {
    expect(compromissosRestantes(eventos, AGORA)).toBe(3);
  });
});
