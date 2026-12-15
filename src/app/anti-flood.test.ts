import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AntiFlood } from './anti-flood';

const GRUPO = '120363000000000000@g.us';
const HORA = 60 * 60_000;

describe('AntiFlood: block expiry', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-anti-flood-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const criar = () =>
    new AntiFlood({ dataDir: dir, selfJid: () => null, sendText: async () => {} });

  const salvar = (desde: number) =>
    writeFile(
      join(dir, '.anti-flood-estado.json'),
      JSON.stringify({
        envios: [],
        recusas: {},
        bloqueios: { [GRUPO]: { desde, slug: 'cliente' } },
      }),
    );

  it('a block older than the deadline lifts by itself', async () => {
    await salvar(Date.now() - 13 * HORA);
    const a = criar();
    expect(a.bloqueados()).toHaveLength(0);
    expect(a.verificar({ jid: GRUPO, regime: 'automacao' }).ok).toBe(true);
    await a.flush();
  });

  it('a recent block stays until the operator releases it', async () => {
    await salvar(Date.now() - HORA);
    const a = criar();
    const d = a.verificar({ jid: GRUPO, regime: 'automacao' });
    expect(!d.ok && d.regra).toBe('bloqueado');
    await a.flush();
  });

  it('automatically resumes a previous block when a new message arrives and there is room', async () => {
    const agora = Date.now();
    await writeFile(
      join(dir, '.anti-flood-estado.json'),
      JSON.stringify({
        envios: [{ jid: GRUPO, em: agora - 5_000, regime: 'automacao', citou: false }],
        bloqueios: { [GRUPO]: { desde: agora - 10 * 60_000 } },
      }),
    );
    const a = criar();
    a.observar({ id: 'nova', groupJid: GRUPO, fromMe: false, timestamp: new Date(agora) });
    const pedido = { jid: GRUPO, regime: 'automacao', citar: 'nova' } as const;
    const pausa = a.verificar(pedido);
    expect(!pausa.ok && pausa.regra).toBe('intervalo');
    expect(a.bloqueados()).toHaveLength(1);
    await a.flush();

    await salvar(agora - 10 * 60_000);
    const pronta = criar();
    pronta.observar({ id: 'nova', groupJid: GRUPO, fromMe: false, timestamp: new Date(agora) });
    expect(pronta.verificar(pedido).ok).toBe(true);
    expect(pronta.bloqueados()).toHaveLength(0);
    await pronta.flush();
  });

  it('old refusals without classification do not become attempts to quote history', async () => {
    const agora = Date.now();
    await writeFile(
      join(dir, '.anti-flood-estado.json'),
      JSON.stringify({ recusas: { [GRUPO]: [agora - 2000, agora - 1000] } }),
    );
    const a = criar();
    a.observar({ id: 'antiga', groupJid: GRUPO, fromMe: false, timestamp: new Date(agora - HORA) });
    const d = a.verificar({ jid: GRUPO, regime: 'automacao', citar: 'antiga' });
    expect(!d.ok && d.regra).toBe('citacao_antiga');
    expect(a.bloqueados()).toHaveLength(0);
    await a.flush();
  });

  it('expira_h 0 leaves the block to the operator only', async () => {
    await salvar(Date.now() - 48 * HORA);
    await writeFile(join(dir, 'anti-flood.json'), JSON.stringify({ bloqueio: { expira_h: 0 } }));
    const a = criar();
    expect(a.bloqueados()).toHaveLength(1);
    await a.flush();
  });
});
