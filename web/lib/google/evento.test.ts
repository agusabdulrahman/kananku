import { describe, expect, it } from 'vitest';
import {
  type Agenda,
  ErroAgenda,
  type Evento,
  agendaDoGoogle,
  comFuso,
  corpoDaEdicao,
  corpoDoGoogle,
  entradaDeJson,
  eventoDoGoogle,
  instanteDe,
  isoBrt,
  mesclarConvidados,
  SEM_TITULO,
  somarDias,
  validarEntrada,
} from './evento';

const principal: Agenda = { id: 'eu@exemplo.com', nome: 'Eu', cor: '#4285f4', principal: true, gravavel: true };
const feriados: Agenda = {
  id: 'pt.brazilian#holiday@group.v.calendar.google.com',
  nome: 'Feriados',
  cor: '#0b8043',
  principal: false,
  gravavel: false,
};

describe('datas', () => {
  it('without a timezone Brasília applies', () => expect(comFuso('2026-10-08T14:00')).toBe('2026-10-08T14:00:00-03:00'));
  it('with a timezone stays as it came', () => expect(comFuso('2026-10-08T17:00:00Z')).toBe('2026-10-08T17:00:00Z'));
  it('loose text is invalid input', () => expect(() => comFuso('amanhã 14h')).toThrow(ErroAgenda));
  it('isoBrt', () => expect(isoBrt(Date.parse('2026-10-08T17:00:00Z'))).toBe('2026-10-08T14:00:00-03:00'));
  it('somarDias rolls over the month', () => expect(somarDias('2026-10-31', 1)).toBe('2026-11-01'));
  it('instanteDe of an all-day is Brasília midnight', () =>
    expect(instanteDe('2026-10-08')).toBe(Date.parse('2026-10-08T03:00:00Z')));
});

describe('agendaDoGoogle', () => {
  it('writer writes, reader does not; nickname wins over name', () => {
    expect(
      agendaDoGoogle({ id: 'a', summary: 'A', summaryOverride: 'Apelido', accessRole: 'writer', backgroundColor: '#123456' }),
    ).toEqual({ id: 'a', nome: 'Apelido', cor: '#123456', principal: false, gravavel: true });
    expect(agendaDoGoogle({ id: 'b', accessRole: 'reader' }).gravavel).toBe(false);
  });
});

describe('eventoDoGoogle', () => {
  it('event with time, Meet and guests (without the own account)', () => {
    const ev = eventoDoGoogle(
      {
        id: 'e1',
        summary: 'Call',
        start: { dateTime: '2026-10-08T14:00:00-03:00' },
        end: { dateTime: '2026-10-08T15:00:00-03:00' },
        hangoutLink: 'https://meet.google.com/abc',
        attendees: [{ email: 'eu@exemplo.com', self: true }, { email: 'cliente@exemplo.com' }],
        htmlLink: 'https://calendar.google.com/x',
      },
      principal,
    );
    expect(ev).toEqual({
      id: 'e1',
      agenda: principal.id,
      titulo: 'Call',
      inicio: '2026-10-08T14:00:00-03:00',
      fim: '2026-10-08T15:00:00-03:00',
      diaInteiro: false,
      convidados: ['cliente@exemplo.com'],
      meet: 'https://meet.google.com/abc',
      recorrente: false,
      editavel: true,
      cor: '#4285f4',
      link: 'https://calendar.google.com/x',
    });
  });
  it('all-day, untitled, recurring, read-only calendar', () => {
    const ev = eventoDoGoogle(
      { id: 'e2', start: { date: '2026-10-12' }, end: { date: '2026-10-13' }, recurringEventId: 'r' },
      feriados,
    )!;
    expect([ev.diaInteiro, ev.titulo, ev.recorrente, ev.editavel, ev.inicio, ev.fim]).toEqual([
      true,
      '(no title)',
      true,
      false,
      '2026-10-12',
      '2026-10-13',
    ]);
  });
  it('a meeting organized by someone else is not editable and says who organized it', () => {
    const ev = eventoDoGoogle(
      {
        id: 'e4',
        start: { dateTime: '2026-10-08T14:00:00-03:00' },
        end: { dateTime: '2026-10-08T15:00:00-03:00' },
        organizer: { email: 'cliente@exemplo.com' },
      },
      principal,
    )!;
    expect([ev.editavel, ev.organizador]).toEqual([false, 'cliente@exemplo.com']);
  });
  it('organized by the own calendar, or with a guest able to edit, stays editable', () => {
    const base = { start: { dateTime: '2026-10-08T14:00:00-03:00' }, end: { dateTime: '2026-10-08T15:00:00-03:00' } };
    expect(eventoDoGoogle({ id: 'a', ...base, organizer: { email: 'eu@exemplo.com', self: true } }, principal)!.editavel).toBe(true);
    expect(
      eventoDoGoogle({ id: 'b', ...base, organizer: { email: 'x@ex.com' }, guestsCanModify: true }, principal)!.editavel,
    ).toBe(true);
  });
  it('cancelado some', () => expect(eventoDoGoogle({ id: 'e3', status: 'cancelled' }, principal)).toBeNull());
});

describe('validarEntrada', () => {
  it('without an end lasts 30 min', () => {
    const v = validarEntrada({ titulo: ' Call ', inicio: '2026-10-08T14:00' });
    expect([v.titulo, v.inicio, v.fim, v.diaInteiro]).toEqual([
      'Call',
      '2026-10-08T14:00:00-03:00',
      '2026-10-08T14:30:00-03:00',
      false,
    ]);
  });
  it('duracaoMin atravessa a meia-noite', () =>
    expect(validarEntrada({ titulo: 'x', inicio: '2026-10-08T23:30', duracaoMin: 60 }).fim).toBe(
      '2026-10-09T00:30:00-03:00',
    ));
  it('all-day without an end = one day', () => {
    const v = validarEntrada({ titulo: 'x', inicio: '2026-10-08', diaInteiro: true });
    expect([v.inicio, v.fim]).toEqual(['2026-10-08', '2026-10-09']);
  });
  it('refuses end before start, empty title, impossible date and bad email', () => {
    expect(() => validarEntrada({ titulo: 'x', inicio: '2026-10-08T14:00', fim: '2026-10-08T13:00' })).toThrow(
      'end must be after start',
    );
    expect(() => validarEntrada({ titulo: '  ', inicio: '2026-10-08T14:00' })).toThrow('title is required');
    expect(() => validarEntrada({ titulo: 'x', inicio: '2026-02-30', diaInteiro: true })).toThrow(ErroAgenda);
    expect(() => validarEntrada({ titulo: 'x', inicio: '2026-10-08T14:00', convidados: ['não é email'] })).toThrow(
      'invalid guest email',
    );
  });
  it('normalized guests and no repetition', () =>
    expect(
      validarEntrada({ titulo: 'x', inicio: '2026-10-08T14:00', convidados: ['A@Ex.com', 'a@ex.com '] }).convidados,
    ).toEqual(['a@ex.com']));
});

describe('corpoDoGoogle', () => {
  it('with a time carries timeZone; Meet asks for a conference; without a guest does not send attendees', () => {
    expect(corpoDoGoogle(validarEntrada({ titulo: 'Call', inicio: '2026-10-08T14:00', meet: true }), 'req-1')).toEqual({
      summary: 'Call',
      start: { dateTime: '2026-10-08T14:00:00-03:00', timeZone: 'America/Sao_Paulo' },
      end: { dateTime: '2026-10-08T14:30:00-03:00', timeZone: 'America/Sao_Paulo' },
      conferenceData: { createRequest: { requestId: 'req-1', conferenceSolutionKey: { type: 'hangoutsMeet' } } },
    });
  });
  it('all-day uses date', () =>
    expect(corpoDoGoogle(validarEntrada({ titulo: 'x', inicio: '2026-10-08', diaInteiro: true }), 'r').start).toEqual({
      date: '2026-10-08',
    }));
});

describe('corpoDaEdicao', () => {
  const atual: Evento = {
    id: 'e1',
    agenda: principal.id,
    titulo: 'Call',
    inicio: '2026-10-08T14:00:00-03:00',
    fim: '2026-10-08T15:30:00-03:00',
    diaInteiro: false,
    local: 'Sala',
    convidados: ['c@ex.com'],
    recorrente: false,
    editavel: true,
    cor: '#4285f4',
  };
  it('changing only the start keeps the duration', () => {
    const { corpo } = corpoDaEdicao(atual, { inicio: '2026-10-09T10:00' }, 'r');
    expect([corpo.start, corpo.end]).toEqual([
      { dateTime: '2026-10-09T10:00:00-03:00', timeZone: 'America/Sao_Paulo' },
      { dateTime: '2026-10-09T11:30:00-03:00', timeZone: 'America/Sao_Paulo' },
    ]);
  });
  it('does not touch guests if none come, but notifies whoever is already invited', () => {
    const r = corpoDaEdicao(atual, { titulo: 'Call nova' }, 'r');
    expect(r.corpo).not.toHaveProperty('attendees');
    expect(r.avisar).toBe(true);
    expect(r.corpo.summary).toBe('Call nova');
  });
  it('an empty location clears the field in Google', () => expect(corpoDaEdicao(atual, { local: '' }, 'r').corpo.location).toBe(''));
  it('turning into all-day requires the new start', () =>
    expect(() => corpoDaEdicao(atual, { diaInteiro: true }, 'r')).toThrow('send the start'));
  it('a guest list equal to the current one does not rewrite attendees', () => {
    const r = corpoDaEdicao(atual, { titulo: 'Call', convidados: ['C@ex.com'] }, 'r');
    expect(r.corpo).not.toHaveProperty('attendees');
  });
  it('removing all guests notifies whoever left', () => {
    const r = corpoDaEdicao(atual, { convidados: [] }, 'r');
    expect([r.corpo.attendees, r.avisar]).toEqual([[], true]);
  });
  it('turning into all-day deletes the old time in Google', () => {
    const { corpo } = corpoDaEdicao(atual, { diaInteiro: true, inicio: '2026-10-09' }, 'r');
    expect([corpo.start, corpo.end]).toEqual([
      { date: '2026-10-09', dateTime: null, timeZone: null },
      { date: '2026-10-10', dateTime: null, timeZone: null },
    ]);
  });
  it('sair de dia inteiro apaga a data antiga no Google', () => {
    const ad: Evento = { ...atual, diaInteiro: true, inicio: '2026-10-08', fim: '2026-10-09' };
    const { corpo } = corpoDaEdicao(ad, { diaInteiro: false, inicio: '2026-10-08T10:00' }, 'r');
    expect(corpo.start).toEqual({ dateTime: '2026-10-08T10:00:00-03:00', timeZone: 'America/Sao_Paulo', date: null });
  });
  it('an untitled event stays untitled when something else changes', () => {
    const semTitulo: Evento = { ...atual, titulo: SEM_TITULO };
    expect(corpoDaEdicao(semTitulo, { local: 'Sala 2' }, 'r').corpo).not.toHaveProperty('summary');
    expect(corpoDaEdicao(semTitulo, { titulo: SEM_TITULO }, 'r').corpo).not.toHaveProperty('summary');
    expect(corpoDaEdicao(semTitulo, { titulo: 'Agora tem' }, 'r').corpo.summary).toBe('Agora tem');
  });
  it('a moved 2-day all-day event keeps 2 days and notifies nobody', () => {
    const ad: Evento = { ...atual, diaInteiro: true, inicio: '2026-10-08', fim: '2026-10-10', convidados: [] };
    const r = corpoDaEdicao(ad, { inicio: '2026-10-20' }, 'r');
    expect([r.corpo.start, r.corpo.end, r.avisar]).toEqual([{ date: '2026-10-20' }, { date: '2026-10-22' }, false]);
  });
});

describe('entradaDeJson', () => {
  it('takes only known fields with the right type', () =>
    expect(entradaDeJson({ titulo: 'x', inicio: '2026-10-08T14:00', id: 'ignorado', meet: true })).toEqual({
      titulo: 'x',
      inicio: '2026-10-08T14:00',
      meet: true,
    }));
  it('a wrong type is invalid input', () => {
    expect(() => entradaDeJson({ titulo: 1 })).toThrow('titulo precisa ser texto');
    expect(() => entradaDeJson({ convidados: 'a@b.com' })).toThrow('convidados');
    expect(() => entradaDeJson(null)).toThrow(ErroAgenda);
  });
});

describe('mesclarConvidados', () => {
  it('keeps the own account, the room and the response of whoever stays; removes whoever left', () => {
    const atuais = [
      { email: 'eu@exemplo.com', self: true, responseStatus: 'accepted' },
      { email: 'sala@resource.exemplo', resource: true },
      { email: 'c@ex.com', responseStatus: 'accepted' },
      { email: 'saiu@ex.com', responseStatus: 'needsAction' },
    ];
    expect(mesclarConvidados(atuais, ['c@ex.com', 'novo@ex.com'])).toEqual([
      { email: 'eu@exemplo.com', self: true, responseStatus: 'accepted' },
      { email: 'sala@resource.exemplo', resource: true },
      { email: 'c@ex.com', responseStatus: 'accepted' },
      { email: 'novo@ex.com' },
    ]);
  });
});
