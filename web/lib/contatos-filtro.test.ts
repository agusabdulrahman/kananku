import { describe, expect, it } from 'vitest';
import { type ContatoLinha, filtrarContatos } from './contatos-filtro';

const lista: ContatoLinha[] = [
  { id: '5511987650001', nome: 'Dr Paulo Lima', papel: 'client', dmJid: '5511987650001@s.whatsapp.net' },
  { id: '40000000000001', nome: 'Dr Paulo Lima', papel: 'client', dmJid: '5511987650001@s.whatsapp.net' },
  { id: '5511987650002', nome: 'BOT - Paulo Lima', papel: 'client', dmJid: '5511987650002@s.whatsapp.net' },
  { id: '5511987650003', nome: 'Amanda Souza', papel: 'client', dmJid: '5511987650003@s.whatsapp.net' },
  { id: '123', nome: 'José Ação', papel: 'team', dmJid: null },
];

describe('filtrarContatos', () => {
  it('groups the phone and LID of the same person in one row, with the DM slug', () => {
    const r = filtrarContatos(lista, 'dr paulo');
    expect(r.total).toBe(1);
    expect(r.mostrados[0]).toMatchObject({
      nome: 'Dr Paulo Lima',
      dmJid: '5511987650001@s.whatsapp.net',
      slug: 'dm-5511987650001',
      ids: ['5511987650001', '40000000000001'],
    });
  });

  it('search by number finds by id/dmJid, with or without formatting', () => {
    expect(filtrarContatos(lista, '+55 11 98765-0001').mostrados[0]?.slug).toBe('dm-5511987650001');
    expect(filtrarContatos(lista, '87650001').total).toBe(1);
  });

  it('search by name ignores accents and case', () => {
    expect(filtrarContatos(lista, 'jose acao').total).toBe(1);
  });

  it('without a search applies the limit and warns that it truncated', () => {
    const r = filtrarContatos(lista, undefined, 2);
    expect(r.mostrados).toHaveLength(2);
    expect(r.total).toBe(4);
    expect(r.truncado).toBe(true);
  });

  it('without a dmJid the contact stays alone and without a slug', () => {
    const r = filtrarContatos(lista, 'ação');
    expect(r.mostrados[0]).toMatchObject({ slug: null, ids: ['123'] });
  });
});
