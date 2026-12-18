import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AutoResposta, type AutoMsg, type AutoOutcome, autoEnvioLigado } from './auto-resposta.js';
import { addressedToMe, userPart } from './auto-resposta-core.js';

const SELF = ['6280000000001@s.whatsapp.net', '99887766@lid'];

describe('addressedToMe', () => {
  it('a DM is always for the AI', () => {
    expect(addressedToMe({ isDirect: true, quotedSender: null }, SELF)).toBe('dm');
  });
  it('a group message tagging the phone JID or the LID is a mention (device suffix ignored)', () => {
    expect(addressedToMe({ isDirect: false, mentionedJids: ['6280000000001:12@s.whatsapp.net'], quotedSender: null }, SELF)).toBe('mention');
    expect(addressedToMe({ isDirect: false, mentionedJids: ['99887766@lid'], quotedSender: null }, SELF)).toBe('mention');
  });
  it('a reply to a message of the account counts', () => {
    expect(addressedToMe({ isDirect: false, quotedSender: '6280000000001@s.whatsapp.net' }, SELF)).toBe('reply');
  });
  it('people talking among themselves does not', () => {
    expect(addressedToMe({ isDirect: false, mentionedJids: ['6281@s.whatsapp.net'], quotedSender: '6282@s.whatsapp.net' }, SELF)).toBeNull();
    expect(addressedToMe({ isDirect: false, quotedSender: null }, SELF)).toBeNull();
  });
  it('without known own JIDs it never fires in a group', () => {
    expect(addressedToMe({ isDirect: false, mentionedJids: ['x@lid'], quotedSender: null }, [])).toBeNull();
  });
  it('userPart strips the device and the server', () => {
    expect(userPart('628:3@s.whatsapp.net')).toBe('628');
    expect(userPart('123@lid')).toBe('123');
  });
});

function setup(over: { enabled?: boolean; outcome?: AutoOutcome | Error } = {}) {
  let t = 1_000_000;
  const call = vi.fn(async () => {
    if (over.outcome instanceof Error) throw over.outcome;
    return over.outcome ?? ({ status: 'sent', text: 'hi' } as AutoOutcome);
  });
  const notify = vi.fn(async () => {});
  const auto = new AutoResposta({
    connected: () => true,
    enabled: async () => over.enabled ?? true,
    selfJids: () => SELF,
    call,
    notify,
    agora: () => t,
  });
  const advance = (ms: number) => {
    t += ms;
  };
  return { auto, call, notify, advance };
}

function msg(over: Partial<AutoMsg> = {}): AutoMsg {
  return { id: 'm1', conversationSlug: 'dm-62811', groupName: 'Client', isDirect: true, fromMe: false, text: 'price?', quotedSender: null, ...over };
}

describe('AutoResposta', () => {
  it('answers a DM only after the chat has been quiet', async () => {
    const { auto, call, advance } = setup();
    await auto.onMensagem(msg());
    await auto.passo();
    expect(call).not.toHaveBeenCalled();
    advance(16_000);
    await auto.passo();
    expect(call).toHaveBeenCalledWith({ slug: 'dm-62811', messageId: 'm1' });
    await auto.passo();
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('queues a DM while auto-send is off and answers it if turned on before the wait ends', async () => {
    let on = false;
    let t = 1_000_000;
    const call = vi.fn(async () => ({ status: 'sent', text: 'hi' }) as AutoOutcome);
    const auto = new AutoResposta({ connected: () => true, enabled: async () => on, selfJids: () => SELF, call, notify: async () => {}, agora: () => t });
    await auto.onMensagem(msg());
    on = true;
    t += 16_000;
    await auto.passo();
    expect(call).toHaveBeenCalledWith({ slug: 'dm-62811', messageId: 'm1' });
  });

  it('does nothing when auto-send is off for the chat', async () => {
    const { auto, call, advance } = setup({ enabled: false });
    await auto.onMensagem(msg());
    advance(60_000);
    await auto.passo();
    expect(call).not.toHaveBeenCalled();
  });

  it('in a group, ignores plain talk and answers a mention', async () => {
    const { auto, call, advance } = setup();
    const g = { conversationSlug: 'acme', isDirect: false, groupName: 'Acme' };
    await auto.onMensagem(msg({ ...g, id: 'g1', text: 'lunch?' }));
    advance(60_000);
    await auto.passo();
    expect(call).not.toHaveBeenCalled();
    await auto.onMensagem(msg({ ...g, id: 'g2', text: '@bot price?', mentionedJids: ['99887766@lid'] }));
    advance(16_000);
    await auto.passo();
    expect(call).toHaveBeenCalledWith({ slug: 'acme', messageId: 'g2' });
  });

  it('keeps waiting while the chat is still busy, and keeps the addressed message as the target', async () => {
    const { auto, call, advance } = setup();
    const g = { conversationSlug: 'acme', isDirect: false, groupName: 'Acme' };
    await auto.onMensagem(msg({ ...g, id: 'g1', text: '@bot price?', mentionedJids: ['99887766@lid'] }));
    advance(10_000);
    await auto.onMensagem(msg({ ...g, id: 'g2', text: 'and the color?' }));
    advance(10_000);
    await auto.passo();
    expect(call).not.toHaveBeenCalled();
    advance(6_000);
    await auto.passo();
    expect(call).toHaveBeenCalledWith({ slug: 'acme', messageId: 'g1' });
  });

  it('a message from the account cancels the wait', async () => {
    const { auto, call, advance } = setup();
    await auto.onMensagem(msg());
    await auto.onMensagem(msg({ id: 'mine', fromMe: true }));
    advance(60_000);
    await auto.passo();
    expect(call).not.toHaveBeenCalled();
  });

  it('ignores a message without text (a bare voice note)', async () => {
    const { auto, call, advance } = setup();
    await auto.onMensagem(msg({ text: '' }));
    advance(60_000);
    await auto.passo();
    expect(call).not.toHaveBeenCalled();
  });

  it('tells the operator when the panel held the reply, and stays quiet on sent/skipped', async () => {
    const held = setup({ outcome: { status: 'held', reason: 'no basis', text: 'Halo' } });
    await held.auto.onMensagem(msg());
    held.advance(16_000);
    await held.auto.passo();
    expect(held.notify).toHaveBeenCalledTimes(1);
    expect(held.notify.mock.calls[0]?.[0]).toContain('no basis');
    expect(held.notify.mock.calls[0]?.[0]).toContain('Halo');

    const skipped = setup({ outcome: { status: 'skipped', reason: 'already_answered' } });
    await skipped.auto.onMensagem(msg());
    skipped.advance(16_000);
    await skipped.auto.passo();
    expect(skipped.notify).not.toHaveBeenCalled();

    const took = setup({ outcome: { status: 'skipped', reason: 'operator_took_over' } });
    await took.auto.onMensagem(msg());
    took.advance(16_000);
    await took.auto.passo();
    expect(took.notify.mock.calls[0]?.[0]).toContain('operator_took_over');
  });

  it('retries a failing panel call, then tells the operator once', async () => {
    const { auto, call, notify, advance } = setup({ outcome: new Error('panel 502') });
    await auto.onMensagem(msg());
    for (let i = 0; i < 6; i++) {
      advance(80_000);
      await auto.passo();
    }
    expect(call).toHaveBeenCalledTimes(3);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[0]).toContain('panel 502');
  });

  it('gives up on a message that waited more than 30 minutes', async () => {
    const { auto, call, advance } = setup({ outcome: new Error('down') });
    await auto.onMensagem(msg());
    advance(31 * 60_000);
    await auto.passo();
    expect(call).not.toHaveBeenCalled();
  });
});

describe('autoEnvioLigado', () => {
  let dir = '';
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = '';
  });

  it('is on only when autonomo AND copilot are both on', async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-auto-'));
    await writeFile(
      join(dir, '.triage.json'),
      JSON.stringify({ autonomo: { a: true, b: true }, copilot: { a: true, c: true } }),
    );
    const on = autoEnvioLigado(dir);
    expect(await on('a')).toBe(true);
    expect(await on('b')).toBe(false);
    expect(await on('c')).toBe(false);
  });

  it('is off without a triage file', async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-auto-'));
    expect(await autoEnvioLigado(dir)('a')).toBe(false);
  });
});
