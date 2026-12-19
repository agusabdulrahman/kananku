import { describe, expect, it } from 'vitest';
import { PERFIL_DEFAULT, quebrarEmBaloes } from './baloes';

describe('quebrarEmBaloes', () => {
  it('short text (≤80 chars) never splits', () => {
    expect(quebrarEmBaloes('blz, vou ver isso agora')).toEqual(['blz, vou ver isso agora']);
  });

  it('paragraphs (blank line) become bubbles', () => {
    const t = 'primeiro pensamento aqui, com um pouco mais de corpo pra passar do limite\n\nsegundo pensamento, outro assunto';
    expect(quebrarEmBaloes(t)).toEqual([
      'primeiro pensamento aqui, com um pouco mais de corpo pra passar do limite',
      'segundo pensamento, outro assunto',
    ]);
  });

  it('a single long paragraph splits by sentence near the profile target', () => {
    const t =
      'a ideia é a seguinte: o coletor da nuvem captura tudo em tempo real. ' +
      'o painel lê direto do volume e mostra na hora. ' +
      'e o mcp conversa com esse painel por http autenticado quando o modo remoto liga.';
    const baloes = quebrarEmBaloes(t, { ...PERFIL_DEFAULT, tamanhoMedioBalao: 80 });
    expect(baloes.length).toBeGreaterThanOrEqual(2);
    expect(baloes.length).toBeLessThanOrEqual(3);
    expect(baloes.join(' ')).toBe(t); // neither loses nor duplicates content
  });

  it('never exceeds 3 bubbles (the excess merges into the last)', () => {
    const t = Array.from({ length: 8 }, (_, i) => `pensamento numero ${i} com corpo suficiente aqui`).join('\n\n');
    expect(quebrarEmBaloes(t).length).toBe(3);
  });

  it('empty or whitespace-only text → no bubble', () => {
    expect(quebrarEmBaloes('')).toEqual([]);
    expect(quebrarEmBaloes('   \n  ')).toEqual([]);
  });

  it('a single long paragraph WITHOUT punctuation splits by word', () => {
    const t = 'palavra '.repeat(45).trim();
    const baloes = quebrarEmBaloes(t, { ...PERFIL_DEFAULT, tamanhoMedioBalao: 100 });
    expect(baloes.length).toBeGreaterThanOrEqual(2);
    expect(baloes.join(' ')).toBe(t);
  });

  it('a period WITHOUT a following space (version 2.1.0, URL, decimal) is NOT a sentence end', () => {
    const t =
      'irmão fechei aquele pacote de ajustes que a gente tinha listado na call de ontem à noite ' +
      'e acabei de publicar a versão 2.1.0 no servidor de produção agora há pouco. ' +
      'dá uma olhada quando puder e me fala se ficou do jeito que vc queria, qualquer coisa eu ajusto ainda hoje.';
    const baloes = quebrarEmBaloes(t, { ...PERFIL_DEFAULT, tamanhoMedioBalao: 80 });
    // no bubble may end in the middle of the version (e.g. "... version 2." / "1.")
    for (const b of baloes) {
      expect(b).not.toMatch(/\d\.$/);
    }
    // the whole version survives intact in some bubble
    expect(baloes.some((b) => b.includes('2.1.0'))).toBe(true);
    expect(baloes.join(' ')).toBe(t);
  });

  it('decimals and URLs cross the sentence split without cracking', () => {
    const t =
      'o custo ficou em 3.75 por mil tokens, bem abaixo do teto que a gente tinha definido antes. ' +
      'a doc completa tá em https://exemplo.com/v2.docs.html pra você conferir os detalhes com calma.';
    const baloes = quebrarEmBaloes(t, { ...PERFIL_DEFAULT, tamanhoMedioBalao: 80 });
    expect(baloes.some((b) => b.includes('3.75'))).toBe(true);
    expect(baloes.some((b) => b.includes('https://exemplo.com/v2.docs.html'))).toBe(true);
    expect(baloes.join(' ')).toBe(t);
  });

  it('merging because of excess paragraphs preserves content', () => {
    const partes = Array.from({ length: 5 }, (_, i) => `pensamento ${i} com corpo suficiente aqui dentro`);
    const baloes = quebrarEmBaloes(partes.join('\n\n'));
    expect(baloes.length).toBe(3);
    expect(baloes.join('\n\n')).toBe(partes.join('\n\n'));
  });

  it('excess paragraphs merge with a blank line, not glued by a space', () => {
    const partes = Array.from({ length: 5 }, (_, i) => `pensamento ${i} com corpo suficiente aqui dentro`);
    const ultimo = quebrarEmBaloes(partes.join('\n\n'))[2] as string;
    // paragraphs 3, 4 and 5 all fall in the last bubble: each one must
    // keep being a separate sentence, otherwise the reader gets a run-on
    // paragraph with sentences sticking to each other.
    expect(ultimo).toBe([partes[2], partes[3], partes[4]].join('\n\n'));
    expect(ultimo).not.toContain('dentro pensamento');
  });
});
