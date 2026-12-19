import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// ecosystem.config.cjs is CommonJS; loaded through Node's require.
const require = createRequire(import.meta.url);
const config = require('../ecosystem.config.cjs') as {
  apps: Array<{ name: string; cwd: string; node_args?: string; interpreter_args?: string }>;
};
const root = path.resolve(import.meta.dirname, '..');

const app = (name: string) => {
  const found = config.apps.find((a) => a.name === name);
  if (!found) throw new Error(`app ${name} ausente no ecosystem`);
  return found;
};

describe('ecosystem.config.cjs: .env carregado no pm2', () => {
  it.each(['wa-collector', 'wa-panel'])('%s receives --env-file-if-exists with the root .env', (name) => {
    expect(app(name).node_args ?? '').toMatch(/--env-file-if-exists=\S*\.env/);
  });

  it('wa-notifier recebe --env-file-if-exists', () => {
    expect(app('wa-notifier').interpreter_args ?? '').toMatch(/--env-file-if-exists=\S*\.env/);
  });

  it.each(['wa-collector', 'wa-panel'])('%s reads WAC_ENV_TESTE from the root .env (real node)', (name) => {
    // Builds a temporary root with a .env, at the same relative depth as the app's cwd.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ecosystem-'));
    try {
      const a = app(name);
      const cwdRel = path.relative(root, a.cwd);
      const cwd = path.join(tmp, cwdRel);
      fs.mkdirSync(cwd, { recursive: true });
      fs.writeFileSync(path.join(tmp, '.env'), 'WAC_ENV_TESTE=ok\n');
      const flags = (a.node_args ?? '').split(' ').filter(Boolean);
      const out = execFileSync(
        process.execPath,
        [...flags, '-e', 'process.stdout.write(process.env.WAC_ENV_TESTE ?? "")'],
        { cwd, encoding: 'utf8' },
      );
      expect(out).toBe('ok');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
