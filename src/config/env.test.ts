import { afterEach, describe, expect, it, vi } from 'vitest';

async function portaCarregada(vars: Record<string, string | undefined>): Promise<number> {
  for (const [nome, valor] of Object.entries(vars)) {
    if (valor === undefined) vi.stubEnv(nome, undefined as unknown as string);
    else vi.stubEnv(nome, valor);
  }
  vi.resetModules();
  const { env } = await import('./env');
  return env.CONTROL_PORT;
}

describe('control API port', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('uses the default 4310 when none of the variables exists', async () => {
    expect(await portaCarregada({ WAC_CONTROL_PORT: undefined, CONTROL_PORT: undefined })).toBe(
      4310,
    );
  });

  it('reads WAC_CONTROL_PORT alone', async () => {
    expect(await portaCarregada({ WAC_CONTROL_PORT: '4311', CONTROL_PORT: undefined })).toBe(4311);
  });

  it('accepts CONTROL_PORT as a compatibility fallback', async () => {
    expect(await portaCarregada({ WAC_CONTROL_PORT: undefined, CONTROL_PORT: '4312' })).toBe(4312);
  });

  it('WAC_CONTROL_PORT takes precedence over CONTROL_PORT', async () => {
    expect(await portaCarregada({ WAC_CONTROL_PORT: '4311', CONTROL_PORT: '4312' })).toBe(4311);
  });

  it('an empty value does not bring down the boot and falls back', async () => {
    expect(await portaCarregada({ WAC_CONTROL_PORT: '', CONTROL_PORT: undefined })).toBe(4310);
    expect(await portaCarregada({ WAC_CONTROL_PORT: '', CONTROL_PORT: '4312' })).toBe(4312);
  });
});
