import { describe, expect, it, vi } from 'vitest';
import { type AutoDeps, parseSuggestion, replyAutomatically } from './auto-resposta';
import type { Contacts } from './contacts';
import type { MessageView } from './data';
import { BASELINE_PADRAO } from './estilo/baseline';
import { contextoDeEscrita } from './estilo/contexto';
import type { TriageState } from './triage';

const NOW = new Date('2026-12-18T10:00:00.000Z');
const contacts = {
  names: new Map(),
  ownIds: new Set(['62000000001']),
  teamIds: new Set(),
  phones: new Map(),
  lids: new Set(),
  hasSidecar: false,
} as unknown as Contacts;

function msg(over: Partial<MessageView>): MessageView {
  return {
    id: 'm1',
    timestamp: '2026-12-18T09:58:00.000Z',
    group: 'Acme',
    groupJid: '120363@g.us',
    sender: '6281111111111@s.whatsapp.net',
    senderName: 'Client',
    fromMe: false,
    type: 'text',
    text: 'what is the price?',
    quotedText: null,
    quotedSender: null,
    mediaPath: null,
    transcript: null,
    reactions: [],
    receipt: null,
    poll: null,
    ...over,
  } as MessageView;
}

function triage(over: Partial<TriageState> = {}): TriageState {
  return {
    resolved: {}, muted: {}, notes: {}, lastSeen: {}, copilot: { acme: true }, alertar: {}, autonomo: { acme: true },
    typos: {}, memorySources: {}, etiquetas: {}, agente: {}, executor: {}, latenciaMaxima: {}, sinaisIgnorados: {},
    ...over,
  } as TriageState;
}

function deps(over: Partial<AutoDeps> & { msgs?: MessageView[] } = {}): AutoDeps & { send: ReturnType<typeof vi.fn> } {
  const msgs = over.msgs ?? [msg({})];
  const send = vi.fn(async () => ({ ticket: 'T1' }));
  return {
    triage: async () => triage(),
    messages: async () => msgs,
    contacts: async () => contacts,
    context: async () => ({ groupMemory: 'Casual, calls the client "kak".', sharedMemory: '', messages: [] }),
    complete: async () => '[[MEM:ok]]\nHalo kak, harganya 100rb ya',
    trava: async () => null,
    writing: async (slug, m, c, now) => contextoDeEscrita(m, c, now, BASELINE_PADRAO),
    posture: async () => [],
    now: () => NOW,
    ...over,
    send,
  } as AutoDeps & { send: ReturnType<typeof vi.fn> };
}

describe('parseSuggestion', () => {
  it('reads the grounded marker and strips it', () => {
    expect(parseSuggestion('[[MEM:ok]]\nHalo')).toEqual({ grounded: true, text: 'Halo' });
    expect(parseSuggestion('[[MEM:none]]\nHalo')).toEqual({ grounded: false, text: 'Halo' });
  });
  it('treats a missing marker as not grounded', () => {
    expect(parseSuggestion('Halo').grounded).toBe(false);
  });
});

describe('replyAutomatically', () => {
  it('sends in a group quoting the message, with human latency', async () => {
    const d = deps();
    const r = await replyAutomatically({ slug: 'acme', messageId: 'm1' }, d);
    expect(r).toMatchObject({ status: 'sent', text: 'Halo kak, harganya 100rb ya', ticket: 'T1' });
    expect(d.send).toHaveBeenCalledWith('120363@g.us', 'Halo kak, harganya 100rb ya', expect.objectContaining({ humano: true, slug: 'acme', citar: 'm1' }));
  });

  it('does not quote in a DM', async () => {
    const d = deps({ triage: async () => triage({ copilot: { 'dm-6281': true }, autonomo: { 'dm-6281': true } }) });
    await replyAutomatically({ slug: 'dm-6281', messageId: 'm1' }, d);
    expect(d.send.mock.calls[0]?.[2]).not.toHaveProperty('citar');
  });

  it('does nothing when auto-send is off, or the copilot is off', async () => {
    for (const t of [triage({ autonomo: {} }), triage({ copilot: {} })]) {
      const d = deps({ triage: async () => t });
      expect(await replyAutomatically({ slug: 'acme', messageId: 'm1' }, d)).toEqual({ status: 'skipped', reason: 'auto_send_off' });
      expect(d.send).not.toHaveBeenCalled();
    }
  });

  it('skips a message that was already answered', async () => {
    const d = deps({ msgs: [msg({}), msg({ id: 'm2', fromMe: true, timestamp: '2026-12-18T09:59:00.000Z' })] });
    expect(await replyAutomatically({ slug: 'acme', messageId: 'm1' }, d)).toEqual({ status: 'skipped', reason: 'already_answered' });
    expect(d.send).not.toHaveBeenCalled();
  });

  it('skips a message older than 30 minutes', async () => {
    const d = deps({ msgs: [msg({ timestamp: '2026-12-18T09:00:00.000Z' })] });
    expect(await replyAutomatically({ slug: 'acme', messageId: 'm1' }, d)).toEqual({ status: 'skipped', reason: 'too_old' });
  });

  it('backs off silently when the operator took over by hand', async () => {
    const d = deps({ trava: async () => ({ regra: 'operador_assumiu', motivo: 'x' }) });
    expect(await replyAutomatically({ slug: 'acme', messageId: 'm1' }, d)).toEqual({ status: 'skipped', reason: 'operator_took_over' });
    expect(d.send).not.toHaveBeenCalled();
  });

  it('holds and flags the operator when the client asked if it is a bot', async () => {
    const d = deps({ trava: async () => ({ regra: 'perguntou_ia', motivo: 'asked' }) });
    const r = await replyAutomatically({ slug: 'acme', messageId: 'm1' }, d);
    expect(r.status).toBe('held');
    expect(d.send).not.toHaveBeenCalled();
  });

  it('holds the draft when the memory has nothing to base it on', async () => {
    const d = deps({ complete: async () => '[[MEM:none]]\nHalo kak' });
    expect(await replyAutomatically({ slug: 'acme', messageId: 'm1' }, d)).toMatchObject({ status: 'held', text: 'Halo kak' });
    expect(d.send).not.toHaveBeenCalled();
  });

  it('holds an empty model reply', async () => {
    const d = deps({ complete: async () => '' });
    expect(await replyAutomatically({ slug: 'acme', messageId: 'm1' }, d)).toMatchObject({ status: 'held' });
  });

  it('holds when the style review blocks the text (self-blame)', async () => {
    const d = deps({ complete: async () => '[[MEM:ok]]\nculpa minha, foi mal' });
    const r = await replyAutomatically({ slug: 'acme', messageId: 'm1' }, d);
    expect(r.status).toBe('held');
    expect(d.send).not.toHaveBeenCalled();
  });

  it('holds when the posture review refuses', async () => {
    const d = deps({ posture: async () => [{ regra: 'concordancia', motivo: 'agrees to anything' }] });
    expect(await replyAutomatically({ slug: 'acme', messageId: 'm1' }, d)).toMatchObject({ status: 'held' });
    expect(d.send).not.toHaveBeenCalled();
  });

  it('does not send when someone answers while the model is writing', async () => {
    let calls = 0;
    const d = deps({
      messages: async () => (++calls === 1 ? [msg({})] : [msg({}), msg({ id: 'm2', fromMe: true, timestamp: '2026-12-18T09:59:30.000Z' })]),
    });
    expect(await replyAutomatically({ slug: 'acme', messageId: 'm1' }, d)).toEqual({ status: 'skipped', reason: 'already_answered' });
    expect(d.send).not.toHaveBeenCalled();
  });
});
