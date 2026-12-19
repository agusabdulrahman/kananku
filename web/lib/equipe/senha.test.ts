import { describe, expect, it } from 'vitest';
import { gerarSenha, hashSenha, verificarSenha } from './senha';

describe('senha', () => {
  it('hash matches the right password and not another', async () => {
    const h = await hashSenha('segredo-123');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(h).not.toContain('segredo-123');
    expect(await verificarSenha('segredo-123', h)).toBe(true);
    expect(await verificarSenha('segredo-124', h)).toBe(false);
  });
  it('the same text generates a different hash (salt)', async () => {
    expect(await hashSenha('abcdefgh')).not.toBe(await hashSenha('abcdefgh'));
  });
  it('a strange format is false, never an exception', async () => {
    expect(await verificarSenha('x', 'md5$abc')).toBe(false);
    expect(await verificarSenha('x', '')).toBe(false);
  });
  it('a generated password has 16 characters that are safe to type', () => {
    const s = gerarSenha();
    expect(s).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(gerarSenha()).not.toBe(s);
  });
});
