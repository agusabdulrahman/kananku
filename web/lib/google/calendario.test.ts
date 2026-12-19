import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErroAgenda } from './evento';
import { respostaDeErroAgenda } from './resposta';
import type { TokenGuardado } from './token-store';

let guardado: TokenGuardado | null;

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('GOOGLE_CLIENT_ID', 'cid');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'cs');
  guardado = {
    refresh_token: 'rt',
    access_token: 'at',
    expira_em: Date.now() + 3_600_000,
    email: 'eu@exemplo.com',
    escopos: [],
  };
  vi.doMock('./token-store', () => ({
    lerToken: vi.fn(async () => guardado),
    gravarToken: vi.fn(async (t: TokenGuardado) => {
      guardado = t;
    }),
    apagarToken: vi.fn(async () => {
      guardado = null;
    }),
  }));
});

afterEach(() => {
  vi.doUnmock('./token-store');
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const FERIADOS = 'pt.brazilian#holiday@group.v.calendar.google.com';
const AGENDAS = {
  items: [
    { id: FERIADOS, summary: 'Feriados', accessRole: 'reader', backgroundColor: '#0b8043' },
    { id: 'eu@exemplo.com', summary: 'Eu', primary: true, accessRole: 'owner', backgroundColor: '#4285f4' },
  ],
};

type Rota = (url: URL, init?: RequestInit) => Response | undefined | Promise<Response | undefined>;

/** Simulated Google: each route can answer; the calendar list has a default answer. */
function google(...rotas: Rota[]) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada, init) => {
    const url = new URL(String(entrada));
    for (const r of rotas) {
      const res = await r(url, init);
      if (res) return res;
    }
    if (url.pathname.endsWith('/users/me/calendarList')) return Response.json(AGENDAS);
    return new Response('{}', { status: 404 });
  });
}

const eventosPorAgenda: Rota = (url) => {
  if (!url.pathname.includes('/calendars/') || !url.pathname.endsWith('/events')) return undefined;
  return Response.json({
    items: url.pathname.includes('holiday')
      ? [{ id: 'f', summary: 'Feriado', start: { date: '2026-10-12' }, end: { date: '2026-10-13' } }]
      : [
          {
            id: 'c',
            summary: 'Call',
            start: { dateTime: '2026-10-08T14:00:00-03:00' },
            end: { dateTime: '2026-10-08T15:00:00-03:00' },
          },
        ],
  });
};

describe('state and configuration', () => {
  it('without credentials: not configured, and calls refuse', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', '');
    const { estadoAgenda, listarAgendas } = await import('./calendario');
    expect(await estadoAgenda()).toEqual({ configurado: false, conectado: false, email: null, agendas: [] });
    await expect(listarAgendas()).rejects.toMatchObject({ codigo: 'nao_configurado' });
  });
  it('without a token: disconnected', async () => {
    guardado = null;
    const { estadoAgenda } = await import('./calendario');
    expect(await estadoAgenda()).toMatchObject({ configurado: true, conectado: false });
  });
  it('connected brings email and calendars with the main one first', async () => {
    google();
    const { estadoAgenda } = await import('./calendario');
    const e = await estadoAgenda();
    expect([e.conectado, e.email, e.agendas.map((a) => a.id)]).toEqual([true, 'eu@exemplo.com', ['eu@exemplo.com', FERIADOS]]);
  });
});

describe('leitura', () => {
  it('events from all calendars, sorted, with the calendar id encoded in the URL', async () => {
    const f = google(eventosPorAgenda);
    const { listarEventos } = await import('./calendario');
    const evs = await listarEventos('2026-10-05', '2026-10-19');
    expect(evs.map((e) => [e.id, e.agenda])).toEqual([
      ['c', 'eu@exemplo.com'],
      ['f', FERIADOS],
    ]);
    const urls = f.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('/calendars/pt.brazilian%23holiday%40group.v.calendar.google.com/events?'))).toBe(
      true,
    );
    const q = new URL(urls.find((u) => u.includes('/events?'))!).searchParams;
    expect([q.get('timeMin'), q.get('timeMax'), q.get('singleEvents')]).toEqual([
      '2026-10-05T00:00:00-03:00',
      '2026-10-19T00:00:00-03:00',
      'true',
    ]);
  });
  it('filters by calendar and caches until a write', async () => {
    const f = google(eventosPorAgenda);
    const { listarEventos, limparCache } = await import('./calendario');
    await listarEventos('2026-10-05', '2026-10-12', ['eu@exemplo.com']);
    const antes = f.mock.calls.length;
    await listarEventos('2026-10-05', '2026-10-12', ['eu@exemplo.com']);
    expect(f.mock.calls.length).toBe(antes);
    limparCache();
    await listarEventos('2026-10-05', '2026-10-12', ['eu@exemplo.com']);
    expect(f.mock.calls.length).toBeGreaterThan(antes);
    expect(f.mock.calls.some((c) => String(c[0]).includes('holiday'))).toBe(false);
  });
  it('a read that started before a write does not go back into the cache', async () => {
    let soltar!: () => void;
    const segura = new Promise<void>((r) => {
      soltar = r;
    });
    let leituras = 0;
    google(async (url) => {
      if (!url.pathname.endsWith('/events')) return undefined;
      leituras++;
      if (leituras === 1) await segura;
      return Response.json({ items: [] });
    });
    const { listarEventos, listarAgendas, limparCache } = await import('./calendario');
    await listarAgendas();
    const antiga = listarEventos('2026-10-05', '2026-10-12', ['eu@exemplo.com']);
    await new Promise((r) => setTimeout(r, 0));
    limparCache();
    soltar();
    await antiga;
    await listarEventos('2026-10-05', '2026-10-12', ['eu@exemplo.com']);
    expect(leituras).toBe(2);
  });
  it('a window larger than 62 days is refused', async () => {
    google();
    const { listarEventos } = await import('./calendario');
    await expect(listarEventos('2026-10-01', '2027-01-01')).rejects.toMatchObject({ codigo: 'entrada_invalida' });
  });
  it('an ordinary 403 on a calendar skips only it; a rate-limit 403 brings down the read', async () => {
    const agendaSemAcesso: Rota = (url) =>
      url.pathname.includes('holiday') ? new Response('{}', { status: 403 }) : undefined;
    google(agendaSemAcesso, eventosPorAgenda);
    const m1 = await import('./calendario');
    expect((await m1.listarEventos('2026-10-05', '2026-10-12')).map((e) => e.id)).toEqual(['c']);

    vi.restoreAllMocks();
    vi.resetModules();
    const limite: Rota = (url) =>
      url.pathname.endsWith('/events')
        ? Response.json({ error: { errors: [{ reason: 'rateLimitExceeded' }] } }, { status: 403 })
        : undefined;
    google(limite);
    const m2 = await import('./calendario');
    await expect(m2.listarEventos('2026-10-05', '2026-10-12')).rejects.toMatchObject({ codigo: 'google_indisponivel' });
  });
});

describe('token', () => {
  it('expired: two simultaneous reads renew only once', async () => {
    guardado = { ...guardado!, expira_em: 0 };
    let renovacoes = 0;
    const f = google((url) => {
      if (url.hostname !== 'oauth2.googleapis.com') return undefined;
      renovacoes++;
      return Response.json({ access_token: 'novo', expires_in: 3600 });
    });
    const { listarAgendas } = await import('./calendario');
    await Promise.all([listarAgendas(), listarAgendas()]);
    expect(renovacoes).toBe(1);
    expect(guardado?.access_token).toBe('novo');
    const chamadaAoCalendario = f.mock.calls.find((c) => String(c[0]).includes('/calendarList'))!;
    expect(new Headers(chamadaAoCalendario[1]?.headers).get('authorization')).toBe('Bearer novo');
  });
  it('invalid_grant deletes the token and answers disconnected', async () => {
    guardado = { ...guardado!, expira_em: 0 };
    google((url) =>
      url.hostname === 'oauth2.googleapis.com' ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : undefined,
    );
    const { listarAgendas } = await import('./calendario');
    await expect(listarAgendas()).rejects.toMatchObject({ codigo: 'desconectado' });
    expect(guardado).toBeNull();
  });
  it('401 with a token within validity forces a renewal and retries', async () => {
    let chamadas = 0;
    google((url, init) => {
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'novo', expires_in: 3600 });
      if (!url.pathname.endsWith('/calendarList')) return undefined;
      chamadas++;
      return new Headers(init?.headers).get('authorization') === 'Bearer novo'
        ? Response.json(AGENDAS)
        : new Response('', { status: 401 });
    });
    const { listarAgendas } = await import('./calendario');
    expect((await listarAgendas()).length).toBe(2);
    expect(chamadas).toBe(2);
  });
});

describe('escrita', () => {
  it('create: main by default, Meet asks for a conference, without a guest nobody is notified', async () => {
    const f = google((url, init) =>
      init?.method === 'POST' && url.pathname.endsWith('/events')
        ? Response.json({
            id: 'novo',
            summary: 'Call',
            start: { dateTime: '2026-10-08T14:00:00-03:00' },
            end: { dateTime: '2026-10-08T14:30:00-03:00' },
            hangoutLink: 'https://meet.google.com/x',
          })
        : undefined,
    );
    const { criarEvento } = await import('./calendario');
    const ev = await criarEvento({ titulo: 'Call', inicio: '2026-10-08T14:00', meet: true });
    expect([ev.id, ev.agenda, ev.meet]).toEqual(['novo', 'eu@exemplo.com', 'https://meet.google.com/x']);
    const [url, init] = f.mock.calls.find((c) => c[1]?.method === 'POST')!;
    const q = new URL(String(url)).searchParams;
    expect([q.get('sendUpdates'), q.get('conferenceDataVersion')]).toEqual(['none', '1']);
    expect(JSON.parse(String(init!.body))).toHaveProperty('conferenceData');
  });
  it('create with a guest notifies by email', async () => {
    const f = google((url, init) =>
      init?.method === 'POST'
        ? Response.json({
            id: 'n',
            start: { dateTime: '2026-10-08T14:00:00-03:00' },
            end: { dateTime: '2026-10-08T14:30:00-03:00' },
          })
        : undefined,
    );
    const { criarEvento } = await import('./calendario');
    await criarEvento({ titulo: 'Call', inicio: '2026-10-08T14:00', convidados: ['cliente@exemplo.com'] });
    const [url] = f.mock.calls.find((c) => c[1]?.method === 'POST')!;
    expect(new URL(String(url)).searchParams.get('sendUpdates')).toBe('all');
  });
  it('a read-only calendar refuses without writing to Google', async () => {
    const f = google();
    const { criarEvento } = await import('./calendario');
    await expect(criarEvento({ titulo: 'x', inicio: '2026-10-08T14:00', agenda: FERIADOS })).rejects.toMatchObject({
      codigo: 'somente_leitura',
    });
    expect(f.mock.calls.some((c) => c[1]?.method === 'POST')).toBe(false);
  });
  it('edit: reads the current one, sends PATCH and notifies whoever is already invited', async () => {
    const atual = {
      id: 'c',
      summary: 'Call',
      start: { dateTime: '2026-10-08T14:00:00-03:00' },
      end: { dateTime: '2026-10-08T15:00:00-03:00' },
      attendees: [{ email: 'cliente@exemplo.com' }],
    };
    const f = google((url, init) => {
      if (!url.pathname.endsWith('/events/c')) return undefined;
      if (init?.method === 'PATCH') return Response.json({ ...atual, summary: 'Call nova' });
      return Response.json(atual);
    });
    const { editarEvento } = await import('./calendario');
    const ev = await editarEvento('eu@exemplo.com', 'c', { titulo: 'Call nova' });
    expect(ev.titulo).toBe('Call nova');
    const [url, init] = f.mock.calls.find((c) => c[1]?.method === 'PATCH')!;
    expect(new URL(String(url)).searchParams.get('sendUpdates')).toBe('all');
    expect(JSON.parse(String(init!.body))).not.toHaveProperty('attendees');
  });
  it('editing guests preserves room, own account and responses', async () => {
    const atual = {
      id: 'c',
      summary: 'Call',
      start: { dateTime: '2026-10-08T14:00:00-03:00' },
      end: { dateTime: '2026-10-08T15:00:00-03:00' },
      attendees: [
        { email: 'eu@exemplo.com', self: true },
        { email: 'sala@resource.exemplo', resource: true },
        { email: 'cliente@exemplo.com', responseStatus: 'accepted' },
      ],
    };
    const f = google((url, init) => {
      if (!url.pathname.endsWith('/events/c')) return undefined;
      return Response.json(atual);
    });
    const { editarEvento } = await import('./calendario');
    await editarEvento('eu@exemplo.com', 'c', { convidados: ['cliente@exemplo.com', 'novo@exemplo.com'] });
    const init = f.mock.calls.find((c) => c[1]?.method === 'PATCH')![1]!;
    expect(JSON.parse(String(init.body)).attendees).toEqual([
      { email: 'eu@exemplo.com', self: true },
      { email: 'sala@resource.exemplo', resource: true },
      { email: 'cliente@exemplo.com', responseStatus: 'accepted' },
      { email: 'novo@exemplo.com' },
    ]);
  });
  it('a 403 for someone who did not organize explains the reason', async () => {
    google((url, init) => {
      if (!url.pathname.endsWith('/events/c')) return undefined;
      if (init?.method === 'PATCH') {
        return Response.json({ error: { errors: [{ reason: 'forbiddenForNonOrganizer' }] } }, { status: 403 });
      }
      return Response.json({
        id: 'c',
        start: { dateTime: '2026-10-08T14:00:00-03:00' },
        end: { dateTime: '2026-10-08T15:00:00-03:00' },
      });
    });
    const { editarEvento } = await import('./calendario');
    await expect(editarEvento('eu@exemplo.com', 'c', { titulo: 'x' })).rejects.toThrow('only the organizer');
  });
  it('deleting an event that is already gone answers nao_existe', async () => {
    google((url, init) => (init?.method === 'DELETE' ? new Response('', { status: 410 }) : undefined));
    const { apagarEvento } = await import('./calendario');
    await expect(apagarEvento('eu@exemplo.com', 'x')).rejects.toMatchObject({ codigo: 'nao_existe' });
  });
});

describe('respostaDeErroAgenda', () => {
  it('maps code to status and hides an unexpected error', () => {
    expect(respostaDeErroAgenda(new ErroAgenda('desconectado'))).toEqual({
      status: 409,
      corpo: { error: 'agenda desconectada, reconecte em /agenda', codigo: 'desconectado' },
    });
    expect(respostaDeErroAgenda(new ErroAgenda('somente_leitura')).status).toBe(403);
    expect(respostaDeErroAgenda(new Error('segredo'))).toEqual({
      status: 500,
      corpo: { error: 'erro interno', codigo: 'erro_interno' },
    });
  });
});
