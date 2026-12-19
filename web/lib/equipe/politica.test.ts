import { describe, expect, it } from 'vitest';
import { areaDoAtendente, decidir, ehNavegacao } from './politica';

const dono = { papel: 'dono' as const, login: 'operador' };
const ana = { papel: 'atendente' as const, login: 'ana' };

describe('areaDoAtendente', () => {
  it('matches only the area and its routes', () => {
    for (const p of ['/atendimento', '/atendimento/', '/atendimento/g/grupo-a', '/api/atendimento/enviar', '/api/logout']) {
      expect(areaDoAtendente(p)).toBe(true);
    }
    for (const p of ['/atendimentox', '/api/atendimentos', '/api/atendimento', '/config', '/', '/api/send', '/g/grupo-a', '/atendimento/../config']) {
      expect(areaDoAtendente(p)).toBe(false);
    }
  });
});

describe('decidir', () => {
  it('no identity: a page goes to login, an API gets 401', () => {
    expect(decidir(null, '/clientes', true)).toEqual({ tipo: 'login' });
    expect(decidir(null, '/api/messages', false)).toEqual({ tipo: 'negar', status: 401 });
  });
  it('owner passes everything', () => {
    expect(decidir(dono, '/config', true)).toEqual({ tipo: 'seguir' });
    expect(decidir(dono, '/api/atendimento/chats', false)).toEqual({ tipo: 'seguir' });
  });
  it('attendant: the area passes; the rest is redirected (page) or 403 (API)', () => {
    expect(decidir(ana, '/atendimento/g/grupo-a', true)).toEqual({ tipo: 'seguir' });
    expect(decidir(ana, '/api/atendimento/mensagens', false)).toEqual({ tipo: 'seguir' });
    expect(decidir(ana, '/config', true)).toEqual({ tipo: 'redirecionar', para: '/atendimento' });
    expect(decidir(ana, '/', true)).toEqual({ tipo: 'redirecionar', para: '/atendimento' });
    expect(decidir(ana, '/api/media/grupo-a/audio/x.ogg', false)).toEqual({ tipo: 'negar', status: 403 });
    expect(decidir(ana, '/api/send', false)).toEqual({ tipo: 'negar', status: 403 });
  });
});

describe('ehNavegacao', () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it('Sec-Fetch-Dest: document is navigation; another destination is not', () => {
    expect(ehNavegacao(h({ 'sec-fetch-dest': 'document' }), 'GET')).toBe(true);
    expect(ehNavegacao(h({ 'sec-fetch-dest': 'empty', accept: 'text/html' }), 'GET')).toBe(false);
  });
  it('without Sec-Fetch-Dest: a GET that accepts HTML is navigation', () => {
    expect(ehNavegacao(h({ accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }), 'GET')).toBe(true);
    expect(ehNavegacao(h({ accept: 'application/json' }), 'GET')).toBe(false);
    expect(ehNavegacao(h({}), 'GET')).toBe(false);
    expect(ehNavegacao(h({ accept: 'text/html' }), 'POST')).toBe(false);
  });
});
