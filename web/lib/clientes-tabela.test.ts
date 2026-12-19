import { describe, expect, it } from 'vitest';
import {
  type FiltrosClientes,
  type LinhaCliente,
  atividadeDiaria,
  contagemDosSegmentos,
  ehTrabalho,
  filtrarLinhas,
  formatarReais,
  ordenarLinhas,
  rotuloDoContrato,
  rotuloUltimaMsg,
  totaisDaTabela,
} from './clientes-tabela';
import type { Contrato } from './contratos';

// 12/10/2026 15:00 in Brasília.
const AGORA = Date.parse('2026-10-12T18:00:00Z');

const SEM: Contrato = { estado: 'sem', inicio: null, fim: null, valorMensal: null, limiteMensagens: null, nota: '' };
const contrato = (p: Partial<Contrato>): Contrato => ({ ...SEM, ...p });

function linha(over: Partial<LinhaCliente> = {}): LinhaCliente {
  return {
    slug: 'x',
    nome: 'X',
    tipo: 'grupo',
    etiquetas: [],
    aguardando: false,
    waitingMs: 0,
    silenciado: false,
    ultimaTimestamp: null,
    msgsCliente30d: 0,
    limite: null,
    entregas30d: 0,
    entregasTotal: 0,
    contrato: SEM,
    ...over,
  };
}

describe('atividadeDiaria', () => {
  it('counts by Brasília day, from oldest to today', () => {
    const dias = atividadeDiaria(
      [
        { timestamp: '2026-10-12T13:00:00Z' }, // hoje 10:00
        { timestamp: '2026-10-12T17:59:00Z' }, // hoje 14:59
        { timestamp: '2026-10-12T02:59:00Z' }, // 11/10 23:59 in Brasília
        { timestamp: '2026-09-13T12:00:00Z' }, // 29 days ago
      ],
      AGORA,
    );
    expect(dias).toHaveLength(30);
    expect(dias[29]).toBe(2);
    expect(dias[28]).toBe(1);
    expect(dias[0]).toBe(1);
    expect(dias.reduce((a, b) => a + b, 0)).toBe(4);
  });

  it('ignores what is older than the window, future or invalid', () => {
    const dias = atividadeDiaria(
      [
        { timestamp: '2026-09-12T12:00:00Z' }, // 30 days ago: outside
        { timestamp: '2026-10-12T19:00:00Z' }, // depois de agora
        { timestamp: 'lixo' },
      ],
      AGORA,
    );
    expect(dias.every((n) => n === 0)).toBe(true);
  });

  it('accepts another window size', () => {
    expect(atividadeDiaria([{ timestamp: '2026-10-12T13:00:00Z' }], AGORA, 7)).toEqual([0, 0, 0, 0, 0, 0, 1]);
  });
});

describe('rotuloUltimaMsg', () => {
  it('today shows the Brasília time', () => {
    expect(rotuloUltimaMsg('2026-10-12T13:05:00Z', AGORA)).toBe('10:05');
  });
  it('yesterday, weekday up to 6 days, then day and month', () => {
    expect(rotuloUltimaMsg('2026-10-11T23:00:00Z', AGORA)).toBe('yesterday'); // 11/10 20:00
    expect(rotuloUltimaMsg('2026-10-12T02:00:00Z', AGORA)).toBe('yesterday'); // 11/10 23:00 in Brasília
    expect(rotuloUltimaMsg('2026-10-08T15:00:00Z', AGORA)).toBe('Thu');
    expect(rotuloUltimaMsg('2026-10-06T15:00:00Z', AGORA)).toBe('Tue');
    expect(rotuloUltimaMsg('2026-10-05T15:00:00Z', AGORA)).toBe('5 Oct');
    expect(rotuloUltimaMsg('2026-09-29T15:00:00Z', AGORA)).toBe('29 Sep');
  });
  it('outro ano leva o ano', () => {
    expect(rotuloUltimaMsg('2025-08-12T15:00:00Z', AGORA)).toBe('12 Aug 2025');
  });
  it('no date or invalid becomes a dash; a clock ahead counts as today', () => {
    expect(rotuloUltimaMsg(null, AGORA)).toBe('—');
    expect(rotuloUltimaMsg('lixo', AGORA)).toBe('—');
    expect(rotuloUltimaMsg('2026-10-12T18:30:00Z', AGORA)).toBe('15:30');
  });
});

describe('rotuloDoContrato', () => {
  it('active with no near end', () => {
    expect(rotuloDoContrato(contrato({ estado: 'ativo' }), AGORA)).toEqual({ tom: 'ok', texto: 'Active' });
    expect(rotuloDoContrato(contrato({ estado: 'ativo', fim: '2026-12-31' }), AGORA)).toEqual({ tom: 'ok', texto: 'Active' });
  });
  it('active that expires within 30 days asks for renewal', () => {
    expect(rotuloDoContrato(contrato({ estado: 'ativo', fim: '2026-11-04' }), AGORA)).toEqual({
      tom: 'warn',
      texto: 'Renews in 23 days',
    });
    expect(rotuloDoContrato(contrato({ estado: 'ativo', fim: '2026-10-13' }), AGORA).texto).toBe('Renews tomorrow');
    expect(rotuloDoContrato(contrato({ estado: 'ativo', fim: '2026-10-12' }), AGORA).texto).toBe('Renews today');
    expect(rotuloDoContrato(contrato({ estado: 'ativo', fim: '2026-11-11' }), AGORA).texto).toBe('Renews in 30 days');
    expect(rotuloDoContrato(contrato({ estado: 'ativo', fim: '2026-11-12' }), AGORA).texto).toBe('Active');
  });
  it('active with an end that has already passed is expired', () => {
    expect(rotuloDoContrato(contrato({ estado: 'ativo', fim: '2026-09-30' }), AGORA)).toEqual({
      tom: 'danger',
      texto: 'Expired 30/09',
    });
  });
  it('paused, ended and no contract', () => {
    expect(rotuloDoContrato(contrato({ estado: 'pausado' }), AGORA)).toEqual({ tom: 'neutro', texto: 'Paused' });
    expect(rotuloDoContrato(contrato({ estado: 'encerrado' }), AGORA)).toEqual({ tom: 'neutro', texto: 'Ended' });
    expect(rotuloDoContrato(SEM, AGORA)).toEqual({ tom: 'mudo', texto: 'No contract' });
  });
});

describe('formatarReais', () => {
  it('thousands with a dot and cents only when present', () => {
    expect(formatarReais(1800)).toBe('R$ 1.800');
    expect(formatarReais(900)).toBe('R$ 900');
    expect(formatarReais(1800.5)).toBe('R$ 1.800,50');
    expect(formatarReais(0)).toBe('R$ 0');
  });
  it('no value becomes null', () => {
    expect(formatarReais(null)).toBeNull();
    expect(formatarReais(Number.NaN)).toBeNull();
  });
});

describe('ehTrabalho', () => {
  it('group is work, except one marked only as personal', () => {
    expect(ehTrabalho(linha({ tipo: 'grupo' }))).toBe(true);
    expect(ehTrabalho(linha({ tipo: 'grupo', etiquetas: ['Pessoal'] }))).toBe(false);
    expect(ehTrabalho(linha({ tipo: 'grupo', etiquetas: ['Pessoal', 'Acme'] }))).toBe(true);
  });
  it('direct conversation only with a company, contract or delivery label', () => {
    expect(ehTrabalho(linha({ tipo: 'dm' }))).toBe(false);
    expect(ehTrabalho(linha({ tipo: 'dm', etiquetas: ['Pessoal'] }))).toBe(false);
    expect(ehTrabalho(linha({ tipo: 'dm', etiquetas: ['Acme'] }))).toBe(true);
    expect(ehTrabalho(linha({ tipo: 'dm', contrato: contrato({ estado: 'ativo' }) }))).toBe(true);
    expect(ehTrabalho(linha({ tipo: 'dm', contrato: contrato({ estado: 'encerrado' }) }))).toBe(true);
    expect(ehTrabalho(linha({ tipo: 'dm', entregasTotal: 1 }))).toBe(true);
  });
  it('contrato vale mais que a etiqueta pessoal', () => {
    expect(ehTrabalho(linha({ tipo: 'dm', etiquetas: ['Pessoal'], contrato: contrato({ estado: 'ativo' }) }))).toBe(true);
  });
});

describe('filtrarLinhas', () => {
  const linhas = [
    linha({ slug: 'g1', nome: 'Clínica Ébano', tipo: 'grupo', etiquetas: ['Bug'], aguardando: true, contrato: contrato({ estado: 'ativo' }) }),
    linha({ slug: 'g2', nome: 'Norte Logística', tipo: 'grupo', contrato: contrato({ estado: 'pausado' }) }),
    linha({ slug: 'dm-1', nome: 'Lia', tipo: 'dm', etiquetas: ['Lead'] }),
    linha({ slug: 'dm-2', nome: 'Mãe', tipo: 'dm', etiquetas: ['Pessoal'] }),
    linha({ slug: 'g3', nome: 'Alfa', tipo: 'grupo', contrato: contrato({ estado: 'ativo', fim: '2026-10-20' }) }),
  ];
  const base: FiltrosClientes = { contexto: 'trabalho', busca: '', segmento: 'todos', etiqueta: null, contrato: null };
  const slugs = (f: Partial<FiltrosClientes>) => filtrarLinhas(linhas, { ...base, ...f }, AGORA).map((l) => l.slug);

  it('contexto de trabalho tira o pessoal; tudo mostra todos', () => {
    expect(slugs({})).toEqual(['g1', 'g2', 'dm-1', 'g3']);
    expect(slugs({ contexto: 'tudo' })).toEqual(['g1', 'g2', 'dm-1', 'dm-2', 'g3']);
  });
  it('search without accents and without case', () => {
    expect(slugs({ busca: 'clinica' })).toEqual(['g1']);
    expect(slugs({ busca: '  LOGÍS ' })).toEqual(['g2']);
  });
  it('segments waiting, groups and direct conversations; label', () => {
    expect(slugs({ segmento: 'esperando' })).toEqual(['g1']);
    expect(slugs({ segmento: 'grupos' })).toEqual(['g1', 'g2', 'g3']);
    expect(slugs({ segmento: 'dms' })).toEqual(['dm-1']);
    expect(slugs({ etiqueta: 'Lead' })).toEqual(['dm-1']);
  });
  it('muted waiting does not enter Waiting, as in the footer and header', () => {
    const comMudo = [...linhas, linha({ slug: 'g4', nome: 'Mudo', aguardando: true, silenciado: true })];
    expect(filtrarLinhas(comMudo, { ...base, segmento: 'esperando' }, AGORA).map((l) => l.slug)).toEqual(['g1']);
    expect(contagemDosSegmentos(comMudo, base, AGORA).esperando).toBe(1);
  });
  it('count of each segment with the other filters applying', () => {
    expect(contagemDosSegmentos(linhas, base, AGORA)).toEqual({ todos: 4, esperando: 1, grupos: 3, dms: 1 });
    expect(contagemDosSegmentos(linhas, { ...base, contexto: 'tudo', segmento: 'grupos' }, AGORA)).toEqual({
      todos: 5,
      esperando: 1,
      grupos: 3,
      dms: 2,
    });
    expect(contagemDosSegmentos(linhas, { ...base, contrato: 'ativo' }, AGORA)).toEqual({ todos: 2, esperando: 1, grupos: 2, dms: 0 });
  });
  it('contract by state and who renews in 30 days', () => {
    expect(slugs({ contrato: 'ativo' })).toEqual(['g1', 'g3']);
    expect(slugs({ contrato: 'pausado' })).toEqual(['g2']);
    expect(slugs({ contrato: 'sem' })).toEqual(['dm-1']);
    expect(slugs({ contrato: 'renova' })).toEqual(['g3']);
  });
});

describe('ordenarLinhas', () => {
  const linhas = [
    linha({ slug: 'a', nome: 'Beta', msgsCliente30d: 40, limite: 100, entregas30d: 1, ultimaTimestamp: '2026-10-10T10:00:00Z' }),
    linha({ slug: 'b', nome: 'alfa', msgsCliente30d: 90, limite: 60, entregas30d: 3, ultimaTimestamp: '2026-10-12T10:00:00Z' }),
    linha({ slug: 'c', nome: 'Ômega', msgsCliente30d: 300, limite: null, entregas30d: 0, ultimaTimestamp: null }),
    linha({ slug: 'd', nome: 'Delta', msgsCliente30d: 10, limite: 10, entregas30d: 2, ultimaTimestamp: '2026-10-11T10:00:00Z' }),
  ];
  const ordem = (chave: Parameters<typeof ordenarLinhas>[1]['chave'], desc = true) =>
    ordenarLinhas(linhas, { chave, desc }).map((l) => l.slug);

  it('wait keeps the order that came from the server', () => {
    expect(ordem('espera')).toEqual(['a', 'b', 'c', 'd']);
  });
  it('contract usage by fraction of the limit, no limit last', () => {
    expect(ordem('uso')).toEqual(['b', 'd', 'a', 'c']);
    expect(ordem('uso', false)).toEqual(['a', 'd', 'b', 'c']);
  });
  it('activity, deliveries and last message', () => {
    expect(ordem('atividade')).toEqual(['c', 'b', 'a', 'd']);
    expect(ordem('entregas')).toEqual(['b', 'd', 'a', 'c']);
    expect(ordem('ultima')).toEqual(['b', 'd', 'a', 'c']);
    expect(ordem('ultima', false)).toEqual(['a', 'd', 'b', 'c']);
  });
  it('name in Portuguese alphabetical order', () => {
    expect(ordem('nome', false)).toEqual(['b', 'a', 'd', 'c']);
  });
  it('contract value, no value last', () => {
    const comValor = [
      linha({ slug: 'x', contrato: contrato({ estado: 'ativo', valorMensal: 900 }) }),
      linha({ slug: 'y' }),
      linha({ slug: 'z', contrato: contrato({ estado: 'ativo', valorMensal: 1800 }) }),
    ];
    expect(ordenarLinhas(comValor, { chave: 'contrato', desc: true }).map((l) => l.slug)).toEqual(['z', 'x', 'y']);
    expect(ordenarLinhas(comValor, { chave: 'contrato', desc: false }).map((l) => l.slug)).toEqual(['x', 'z', 'y']);
  });
});

describe('totaisDaTabela', () => {
  it('sums the value of the contracts in force, counts who went over the limit, deliveries and who is waiting', () => {
    const t = totaisDaTabela(
      [
        linha({ contrato: contrato({ estado: 'ativo', valorMensal: 1800 }), msgsCliente30d: 412, limite: 300, entregas30d: 3, aguardando: true }),
        linha({ contrato: contrato({ estado: 'ativo', valorMensal: 1200, fim: '2026-09-01' }), msgsCliente30d: 10, limite: 100 }),
        linha({ contrato: contrato({ estado: 'pausado', valorMensal: 700 }), entregas30d: 1 }),
        linha({ contrato: contrato({ estado: 'ativo', valorMensal: 600 }), msgsCliente30d: 50, limite: 50, aguardando: true, silenciado: true }),
        linha({ msgsCliente30d: 999, limite: null }),
      ],
      AGORA,
    );
    expect(t).toEqual({ clientes: 5, somaMensal: 2400, acima: 1, entregas30d: 4, esperando: 1 });
  });
});

// ── short pure date, for the renewal ────────────────────────────────────────
import { diaEMes } from './clientes-tabela';

describe('diaEMes', () => {
  it('day and month; the year only when it is not the current one', () => {
    expect(diaEMes('2026-10-30', AGORA)).toBe('30 Oct');
    expect(diaEMes('2027-01-02', AGORA)).toBe('2 Jan 2027');
  });
  it('empty or invalid becomes a dash', () => {
    expect(diaEMes(null, AGORA)).toBe('—');
    expect(diaEMes('31/12/2026', AGORA)).toBe('—');
  });
});
