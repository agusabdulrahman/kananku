import { describe, expect, it } from 'vitest';
import type { Contacts } from '../contacts';
import { destinoDoSlug } from './destino';

const contatos = async () =>
  ({ phones: new Map([['98200000000001', '5511999999999']]), lids: new Set(['98200000000001', '98200000000002']) }) as unknown as Contacts;
const grupos = async () => [
  { id: '120363000000000000@g.us', name: 'Grupo A', slug: 'grupo-a' },
  { id: '120363000000000001@g.us', name: 'Nome Novo' },
];
const semRegistros = async () => [];

describe('destinoDoSlug', () => {
  it('group by persisted slug or by name', async () => {
    expect(await destinoDoSlug('grupo-a', { contatos, grupos, registros: semRegistros })).toBe('120363000000000000@g.us');
    expect(await destinoDoSlug('nome-novo', { contatos, grupos, registros: semRegistros })).toBe('120363000000000001@g.us');
  });
  it('DM by LID becomes the phone', async () => {
    expect(await destinoDoSlug('dm-98200000000001', { contatos, grupos, registros: semRegistros })).toBe('5511999999999@s.whatsapp.net');
  });
  it('DM by plain phone (no sidecar entry) goes to the phone itself', async () => {
    expect(await destinoDoSlug('dm-5511888888888', { contatos, grupos, registros: semRegistros })).toBe('5511888888888@s.whatsapp.net');
  });
  it('LID with no known phone goes as @lid', async () => {
    expect(await destinoDoSlug('dm-98200000000002', { contatos, grupos, registros: semRegistros })).toBe('98200000000002@lid');
  });
  it('desconhecido → null', async () => {
    expect(await destinoDoSlug('grupo-x', { contatos, grupos, registros: semRegistros })).toBeNull();
  });

  describe('two groups with the same canonical slug', () => {
    const duplicados = async () => [
      { id: '120363000000000002@g.us', name: 'Grupo B', slug: 'grupo-b' },
      { id: '120363000000000003@g.us', name: 'Grupo B' },
    ];
    const reg = (groupJid: string, timestamp: string) => ({ groupJid, timestamp });

    it('goes to the group of the chat\'s newest record', async () => {
      const registros = async () => [
        reg('120363000000000002@g.us', '2026-10-01T10:00:00.000Z'),
        reg('120363000000000003@g.us', '2026-10-02T10:00:00.000Z'),
        reg('120363000000000002@g.us', '2026-09-30T10:00:00.000Z'),
      ];
      expect(await destinoDoSlug('grupo-b', { contatos, grupos: duplicados, registros })).toBe('120363000000000003@g.us');
    });
    it('no records → null (does not guess between the two)', async () => {
      expect(await destinoDoSlug('grupo-b', { contatos, grupos: duplicados, registros: semRegistros })).toBeNull();
    });
    it('DM does not read records nor config', async () => {
      const falha = async () => {
        throw new Error('não devia ler');
      };
      expect(await destinoDoSlug('dm-5511888888888', { contatos, grupos: falha, registros: falha })).toBe('5511888888888@s.whatsapp.net');
    });
  });

  describe('group with records: the identity is the directory\'s', () => {
    const reg = (groupJid: string, timestamp: string) => ({ groupJid, timestamp });

    it('config points to another group with the same derived slug, but the records show the real jid → uses the records\'', async () => {
      const outro = async () => [{ id: '120363000000000005@g.us', name: 'Grupo C' }];
      const registros = async () => [
        reg('120363000000000006@g.us', '2026-10-01T10:00:00.000Z'),
        reg('120363000000000006@g.us', '2026-10-02T10:00:00.000Z'),
      ];
      expect(await destinoDoSlug('grupo-c', { contatos, grupos: outro, registros })).toBe('120363000000000006@g.us');
    });
    it('the group jid of the newest record applies', async () => {
      const registros = async () => [
        reg('120363000000000007@g.us', '2026-10-03T10:00:00.000Z'),
        reg('120363000000000006@g.us', '2026-10-01T10:00:00.000Z'),
      ];
      expect(await destinoDoSlug('grupo-c', { contatos, grupos: semRegistros, registros })).toBe('120363000000000007@g.us');
    });
    it('a record without a group jid does not become a destination: falls back to the config', async () => {
      const registros = async () => [reg('5511999999999@s.whatsapp.net', '2026-10-03T10:00:00.000Z')];
      expect(await destinoDoSlug('grupo-a', { contatos, grupos, registros })).toBe('120363000000000000@g.us');
    });
    it('no records and no config → null', async () => {
      expect(await destinoDoSlug('grupo-z', { contatos, grupos: semRegistros, registros: semRegistros })).toBeNull();
    });
  });
});
