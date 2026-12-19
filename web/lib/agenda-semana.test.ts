import { describe, expect, it } from 'vitest';
import type { Evento } from './google/evento';
import {
  blocosDaSemana,
  corDoTexto,
  diaBrt,
  diasDaSemana,
  entradaDoRascunho,
  inicioDaSemana,
  janelaDaSemana,
  minutosBrt,
  rascunhoDoEvento,
  rascunhoNovo,
  resumoParaIa,
  rotuloBrt,
  rotuloDoDia,
} from './agenda-semana';

const base: Evento = {
  id: 'e',
  agenda: 'a',
  titulo: 'x',
  inicio: '',
  fim: '',
  diaInteiro: false,
  convidados: [],
  recorrente: false,
  editavel: true,
  cor: '#4285f4',
};
const ev = (p: Partial<Evento>): Evento => ({ ...base, ...p });
const semana = diasDaSemana('2026-10-05');

describe('dates in Brasília', () => {
  it('02:00 UTC is still the previous day', () => expect(diaBrt(Date.parse('2026-10-08T02:00:00Z'))).toBe('2026-10-07'));
  it('minutosBrt', () => expect(minutosBrt(Date.parse('2026-10-08T17:30:00Z'))).toBe(14 * 60 + 30));
  it('week starts on Monday (Sunday goes back 6 days)', () => {
    expect(inicioDaSemana('2026-10-11')).toBe('2026-10-05');
    expect(inicioDaSemana('2026-10-05')).toBe('2026-10-05');
  });
  it('days and window', () => {
    expect(semana).toEqual([
      '2026-10-05',
      '2026-10-06',
      '2026-10-07',
      '2026-10-08',
      '2026-10-09',
      '2026-10-10',
      '2026-10-11',
    ]);
    expect(janelaDaSemana('2026-10-05')).toEqual({ de: '2026-10-05T00:00:00-03:00', ate: '2026-10-12T00:00:00-03:00' });
  });
  it('day label', () => expect(rotuloDoDia('2026-10-07')).toBe('qua 07/10'));
});

describe('blocosDaSemana', () => {
  it('dois eventos sobrepostos dividem a coluna', () => {
    const { blocos } = blocosDaSemana(
      [
        ev({ id: '1', inicio: '2026-10-07T14:00:00-03:00', fim: '2026-10-07T15:00:00-03:00' }),
        ev({ id: '2', inicio: '2026-10-07T14:30:00-03:00', fim: '2026-10-07T16:00:00-03:00' }),
      ],
      semana,
    );
    expect(blocos.map((b) => [b.chave, b.coluna, b.colunas, b.topoMin])).toEqual([
      ['a|1', 0, 2, 840],
      ['a|2', 1, 2, 870],
    ]);
  });
  it('touching without overlapping take the full width', () => {
    const { blocos } = blocosDaSemana(
      [
        ev({ id: '1', inicio: '2026-10-07T09:00:00-03:00', fim: '2026-10-07T10:00:00-03:00' }),
        ev({ id: '2', inicio: '2026-10-07T10:00:00-03:00', fim: '2026-10-07T11:00:00-03:00' }),
      ],
      semana,
    );
    expect(blocos.map((b) => b.colunas)).toEqual([1, 1]);
  });
  it('an event that crosses midnight appears on both days', () => {
    const { blocos } = blocosDaSemana(
      [ev({ inicio: '2026-10-07T23:00:00-03:00', fim: '2026-10-08T01:00:00-03:00' })],
      semana,
    );
    expect(blocos.map((b) => [b.dia, b.topoMin, b.fimMin])).toEqual([
      ['2026-10-07', 1380, 1440],
      ['2026-10-08', 0, 60],
    ]);
  });
  it('all-day uses an exclusive end', () => {
    const { diaInteiro } = blocosDaSemana([ev({ diaInteiro: true, inicio: '2026-10-07', fim: '2026-10-09' })], semana);
    expect(Object.keys(diaInteiro)).toEqual(['2026-10-07', '2026-10-08']);
  });
  it('a short event gets a minimum height', () => {
    const { blocos } = blocosDaSemana(
      [ev({ inicio: '2026-10-07T09:00:00-03:00', fim: '2026-10-07T09:05:00-03:00' })],
      semana,
    );
    expect(blocos[0]!.fimMin - blocos[0]!.topoMin).toBe(20);
  });
});

describe('corDoTexto', () => {
  it('a light background asks for dark text', () => {
    expect(corDoTexto('#9fe1e7')).toBe('#111827');
    expect(corDoTexto('#0b8043')).toBe('#ffffff');
    expect(corDoTexto('lixo')).toBe('#ffffff');
  });
});

describe('rascunho', () => {
  it('new rounds to the half hour and lasts 1 h', () => {
    const r = rascunhoNovo('2026-10-07', 14 * 60 + 47, 'a');
    expect([r.horaInicio, r.horaFim, r.agenda]).toEqual(['14:30', '15:30', 'a']);
  });
  it('new at 23:30 ends 23:59 on the same day', () => {
    const r = rascunhoNovo('2026-10-07', 23 * 60 + 30, 'a');
    expect([r.horaInicio, r.horaFim, r.diaFim]).toEqual(['23:30', '23:59', '2026-10-07']);
  });
  it('dia inteiro: tela mostra fim inclusivo, Google recebe exclusivo', () => {
    const r = rascunhoDoEvento(ev({ diaInteiro: true, inicio: '2026-10-07', fim: '2026-10-09' }));
    expect([r.dia, r.diaFim]).toEqual(['2026-10-07', '2026-10-08']);
    expect(entradaDoRascunho(r)).toMatchObject({ diaInteiro: true, inicio: '2026-10-07', fim: '2026-10-09' });
  });
  it('with a time it round-trips unchanged; guests separated by commas', () => {
    const r = rascunhoDoEvento(
      ev({ inicio: '2026-10-07T14:00:00-03:00', fim: '2026-10-07T15:30:00-03:00', convidados: ['c@ex.com'] }),
    );
    expect(entradaDoRascunho({ ...r, convidados: 'c@ex.com, d@ex.com' })).toMatchObject({
      inicio: '2026-10-07T14:00:00-03:00',
      fim: '2026-10-07T15:30:00-03:00',
      convidados: ['c@ex.com', 'd@ex.com'],
      diaInteiro: false,
    });
  });
});

describe('rotuloBrt', () => {
  it('with a time', () =>
    expect(rotuloBrt(ev({ inicio: '2026-10-07T14:00:00-03:00', fim: '2026-10-07T15:00:00-03:00' }))).toBe(
      'qua 07/10 14:00–15:00',
    ));
  it('all-day for one day', () =>
    expect(rotuloBrt(ev({ diaInteiro: true, inicio: '2026-10-07', fim: '2026-10-08' }))).toBe('qua 07/10 (dia inteiro)'));
  it('all-day for several days', () =>
    expect(rotuloBrt(ev({ diaInteiro: true, inicio: '2026-10-07', fim: '2026-10-09' }))).toBe(
      'qua 07/10 → qui 08/10 (dia inteiro)',
    ));
});

describe('resumoParaIa', () => {
  it('carries hora_brt, link and the read-only mark and who organized', () => {
    expect(
      resumoParaIa(
        ev({
          inicio: '2026-10-07T14:00:00-03:00',
          fim: '2026-10-07T15:00:00-03:00',
          link: 'https://calendar.google.com/e',
          editavel: false,
          organizador: 'cliente@exemplo.com',
        }),
        'Eu',
      ),
    ).toEqual({
      agenda: 'a',
      agenda_nome: 'Eu',
      id: 'e',
      titulo: 'x',
      hora_brt: 'qua 07/10 14:00–15:00',
      inicio: '2026-10-07T14:00:00-03:00',
      fim: '2026-10-07T15:00:00-03:00',
      link: 'https://calendar.google.com/e',
      somente_leitura: true,
      organizador: 'cliente@exemplo.com',
    });
  });
});

// ── event header and panel ─────────────────────────────────────────────
import { conversaDoEvento, eventoEmFoco, numeroDaSemana, rotuloDoEvento, rotuloDoMes } from './agenda-semana';

describe('numeroDaSemana (ISO)', () => {
  it('the week of October 5 to 11, 2026 is week 41', () => {
    expect(numeroDaSemana('2026-10-05')).toBe(41);
    expect(numeroDaSemana('2026-10-11')).toBe(41);
  });
  it('virada de ano segue a quinta-feira', () => {
    expect(numeroDaSemana('2025-12-29')).toBe(1);
    expect(numeroDaSemana('2026-01-01')).toBe(1);
    expect(numeroDaSemana('2026-12-28')).toBe(53);
    expect(numeroDaSemana('2027-01-03')).toBe(53);
    expect(numeroDaSemana('2027-01-04')).toBe(1);
  });
});

describe('rotuloDoMes', () => {
  it('week within one month', () => expect(rotuloDoMes(diasDaSemana('2026-10-05'))).toBe('October 2026'));
  it('semana entre dois meses', () => expect(rotuloDoMes(diasDaSemana('2026-09-28'))).toBe('Sep – Oct 2026'));
  it('semana na virada do ano', () => expect(rotuloDoMes(diasDaSemana('2026-12-28'))).toBe('Dec 2026 – Jan 2027'));
});

describe('rotuloDoEvento', () => {
  it('with a time on the same day', () =>
    expect(rotuloDoEvento(ev({ inicio: '2026-10-07T11:00:00-03:00', fim: '2026-10-07T12:00:00-03:00' }))).toBe(
      'Wed, 7 Oct · 11:00–12:00',
    ));
  it('with a time crossing midnight', () =>
    expect(rotuloDoEvento(ev({ inicio: '2026-10-07T23:00:00-03:00', fim: '2026-10-08T01:00:00-03:00' }))).toBe(
      'Wed, 7 Oct 23:00 → Thu, 8 Oct 01:00',
    ));
  it('all-day for one day and for several', () => {
    expect(rotuloDoEvento(ev({ diaInteiro: true, inicio: '2026-10-07', fim: '2026-10-08' }))).toBe('Wed, 7 Oct · all day');
    expect(rotuloDoEvento(ev({ diaInteiro: true, inicio: '2026-10-30', fim: '2026-11-03' }))).toBe(
      'Fri, 30 Oct → Mon, 2 Nov · all day',
    );
  });
});

describe('conversaDoEvento', () => {
  const chats = [
    { slug: 'norte-logistica', nome: 'Norte Logística' },
    { slug: 'clinica-ebano', nome: 'Clínica Ébano' },
    { slug: 'servico-pro-acme', nome: 'Serviço PRO 🤝 Acme' },
    { slug: 'dm-5511999998888', nome: 'Ana' },
    { slug: 'ana-paula-x', nome: 'Ana Paula' },
  ];
  it('slug written in the description (radar reminder)', () =>
    expect(conversaDoEvento(ev({ titulo: 'Responder fulano', descricao: 'slug: norte-logistica · 26h sem resposta' }), chats)).toEqual(
      chats[0],
    ));
  it('chat name in the title, ignoring accents and case', () => {
    expect(conversaDoEvento(ev({ titulo: 'Call CLINICA EBANO · lembretes' }), chats)).toEqual(chats[1]);
    expect(conversaDoEvento(ev({ titulo: '[radar] Ajuste do app — Serviço PRO 🤝 Acme' }), chats)).toEqual(chats[2]);
  });
  it('o nome mais longo ganha', () =>
    expect(conversaDoEvento(ev({ titulo: 'Reunião com Ana Paula' }), chats)).toEqual(chats[4]));
  it('a name that is too short or only part of a word does not link', () => {
    expect(conversaDoEvento(ev({ titulo: 'Almoço com Ana' }), chats)).toBeNull();
    expect(conversaDoEvento(ev({ titulo: 'Nortes logísticas' }), chats)).toBeNull();
    expect(conversaDoEvento(ev({ titulo: 'Futebol', descricao: 'quadra norte-logisticas' }), chats)).toBeNull();
  });
});

describe('eventoEmFoco', () => {
  const agora = Date.parse('2026-10-07T15:17:00-03:00');
  const a = ev({ id: 'a', inicio: '2026-10-07T09:00:00-03:00', fim: '2026-10-07T09:30:00-03:00' });
  const b = ev({ id: 'b', inicio: '2026-10-07T15:00:00-03:00', fim: '2026-10-07T16:30:00-03:00' });
  const c = ev({ id: 'c', inicio: '2026-10-07T16:00:00-03:00', fim: '2026-10-07T17:00:00-03:00' });
  const d = ev({ id: 'd', inicio: '2026-10-08T08:00:00-03:00', fim: '2026-10-08T08:30:00-03:00' });
  const dia = ev({ id: 'dia', diaInteiro: true, inicio: '2026-10-07', fim: '2026-10-08' });
  it('what is happening right now', () => expect(eventoEmFoco([a, dia, c, b, d], agora)?.id).toBe('b'));
  it('otherwise the next one', () => expect(eventoEmFoco([a, dia, d, c], agora)?.id).toBe('c'));
  it('only past or all-day: none', () => expect(eventoEmFoco([a, dia], agora)).toBeNull());
});
