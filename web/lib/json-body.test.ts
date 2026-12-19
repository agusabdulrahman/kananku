import { describe, expect, it } from 'vitest';

import { parseJsonObjectBody, validateAgentSeenUpdates } from './json-body';

function corpoJson(conteudo: string) {
  return new Request('http://localhost/api', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: conteudo,
  });
}

describe('parseJsonObjectBody', () => {
  it('accepts a valid JSON object', async () => {
    const resultado = await parseJsonObjectBody(corpoJson('{"name":"Ana"}'));
    expect(resultado).toEqual({ ok: true, body: { name: 'Ana' } });
  });

  it('rejeita Invalid JSON', async () => {
    const resultado = await parseJsonObjectBody(corpoJson('{inválido'));
    expect(resultado).toEqual({ ok: false, error: 'Invalid JSON' });
  });

  it('rejects a body that is not an object', async () => {
    for (const corpo of ['"texto"', '[1, 2]', 'null', '42']) {
      const resultado = await parseJsonObjectBody(corpoJson(corpo));
      expect(resultado).toEqual({ ok: false, error: 'corpo deve ser um objeto' });
    }
  });
});

describe('validateAgentSeenUpdates', () => {
  it('accepts a missing updates as empty', () => {
    expect(validateAgentSeenUpdates({})).toEqual({ ok: true, updates: {} });
  });

  it('accepts updates with string values', () => {
    expect(validateAgentSeenUpdates({ updates: { a: '123', b: '456' } })).toEqual({
      ok: true,
      updates: { a: '123', b: '456' },
    });
  });

  it('rejects updates that is not an object', () => {
    expect(validateAgentSeenUpdates({ updates: 'nao-objeto' })).toEqual({
      ok: false,
      error: 'updates deve ser um objeto',
    });
  });

  it('rejects a non-string value in updates', () => {
    expect(validateAgentSeenUpdates({ updates: { a: '123', b: 42 } })).toEqual({
      ok: false,
      error: 'updates deve conter apenas strings',
    });
  });
});
