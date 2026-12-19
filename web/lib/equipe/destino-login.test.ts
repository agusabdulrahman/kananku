import { describe, expect, it } from 'vitest';
import { caminhoInterno } from './destino-login';

describe('caminhoInterno', () => {
  it('keeps internal paths', () => {
    expect(caminhoInterno('/clientes?x=1')).toBe('/clientes?x=1');
    expect(caminhoInterno('/atendimento/g/a')).toBe('/atendimento/g/a');
  });
  it('falls back to "/" when the destination would leave the origin or is not a path', () => {
    for (const v of ['//evil.example', '/\\evil.example', '/\t/evil.example', 'https://evil.example', 42, null, undefined]) {
      expect(caminhoInterno(v)).toBe('/');
    }
  });
  it('does not become another site\'s path on a second pass', () => {
    for (const v of ['/.//evil.example', '/..//evil.example', '/%2e//evil.example', '/./\\evil.example']) {
      const uma = caminhoInterno(v);
      expect(uma.startsWith('//') || uma.startsWith('/\\')).toBe(false);
      expect(caminhoInterno(uma)).toBe(uma);
    }
  });
});
