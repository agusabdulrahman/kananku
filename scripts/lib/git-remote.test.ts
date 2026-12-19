import { describe, expect, it } from 'vitest';
import { githubDoRemoto } from './git-remote';

describe('githubDoRemoto', () => {
  it('default ssh and with a host alias', () => {
    expect(githubDoRemoto('git@github.com:Org/repo.git')).toBe('Org/repo');
    expect(githubDoRemoto('git@github.com-pessoal:fulano/x.git')).toBe('fulano/x');
  });
  it('https with and without .git, with a trailing slash', () => {
    expect(githubDoRemoto('https://github.com/Org/repo.git')).toBe('Org/repo');
    expect(githubDoRemoto('https://github.com/Org/repo/')).toBe('Org/repo');
  });
  it('ssh:// and other hosts', () => {
    expect(githubDoRemoto('ssh://git@github.com/Org/repo.git')).toBe('Org/repo');
    expect(githubDoRemoto('git@gitlab.com:Org/repo.git')).toBeNull();
    expect(githubDoRemoto('')).toBeNull();
  });
});
