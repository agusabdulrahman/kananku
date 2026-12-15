import { describe, expect, it } from 'vitest';
import { comTeto } from './reconciler.js';

describe('comTeto', () => {
  it('returns the value when the promise resolves before the cap', async () => {
    await expect(comTeto(Promise.resolve(7), 1_000, 'x')).resolves.toBe(7);
  });

  it('rejects when the promise never resolves', async () => {
    const nunca = new Promise<number>(() => {});
    await expect(comTeto(nunca, 20, 'avatarUrl')).rejects.toThrow('avatarUrl: sem resposta em 20 ms');
  });

  it('passes on the original rejection', async () => {
    await expect(comTeto(Promise.reject(new Error('caiu')), 1_000, 'x')).rejects.toThrow('caiu');
  });
});
