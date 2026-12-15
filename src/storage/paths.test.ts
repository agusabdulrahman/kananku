import { afterEach, describe, expect, it } from 'vitest';
import {
  mediaFileName,
  setGroupSlugOverrides,
  slugForGroup,
  slugify,
  timestampSlug,
} from './paths';

afterEach(() => {
  setGroupSlugOverrides(new Map());
});

describe('slugify', () => {
  it('normalizes accents and uppercase characters', () => {
    expect(slugify('Ação Já')).toBe('acao-ja');
  });

  it('returns sem-nome when the input has only symbols or is empty', () => {
    expect(slugify('!@#$%^&*()_+-=[]{}|;:\'",.<>/?')).toBe('sem-nome');
    expect(slugify('   ')).toBe('sem-nome');
    expect(slugify('')).toBe('sem-nome');
  });

  it('limits the result to 80 characters and strips hyphens at the ends', () => {
    expect(slugify('---meu-grupo---')).toBe('meu-grupo');
    const longo = 'a'.repeat(100);
    expect(slugify(longo)).toHaveLength(80);
    expect(slugify(longo)).toBe('a'.repeat(80));
  });

  it('is idempotent for any input', () => {
    const amostras = [
      'Ação Já',
      '---Grupo & Teste 123---',
      '!@#$%',
      'a'.repeat(120),
      `${'a'.repeat(79)}-b`,
      '',
    ];
    for (const amostra of amostras) {
      expect(slugify(slugify(amostra))).toBe(slugify(amostra));
    }
  });
});

describe('slugForGroup', () => {
  it('uses the slug configured via setGroupSlugOverrides when the jid exists', () => {
    setGroupSlugOverrides(new Map([['12345@g.us', 'slug-fixo']]));
    expect(slugForGroup('12345@g.us', 'Nome Diferente do Grupo')).toBe('slug-fixo');
  });

  it('falls back to slugify of the name when there is no override', () => {
    expect(slugForGroup('99999@g.us', 'Ação Já')).toBe('acao-ja');
  });
});

describe('timestampSlug', () => {
  it('formats the local date in the YYYY-MM-DD_HH-mm-ss pattern', () => {
    const data = new Date(2026, 5, 22, 14, 30, 5);
    expect(timestampSlug(data)).toBe('2026-06-22_14-30-05');
  });

  it('left-pads single-digit components with zero', () => {
    const data = new Date(2026, 0, 2, 3, 4, 5);
    expect(timestampSlug(data)).toBe('2026-01-02_03-04-05');
  });
});

describe('mediaFileName', () => {
  it('builds the deterministic name with date, sender, type, id and extension', () => {
    const data = new Date(2026, 5, 22, 14, 30, 5);
    expect(mediaFileName(data, 'João Silva', 'image', 'ABCDEF123456', 'jpg')).toBe(
      '2026-06-22_14-30-05_joao-silva_image_ABCDEF123456.jpg',
    );
  });

  it('removes unsafe characters and truncates the message id to 16 characters', () => {
    const data = new Date(2026, 5, 22, 14, 30, 5);
    expect(mediaFileName(data, 'Maria', 'audio', 'id/com:caracteres*inseguros!12345', 'ogg')).toBe(
      '2026-06-22_14-30-05_maria_audio_idcomcaracteresi.ogg',
    );
    expect(mediaFileName(data, 'Maria', 'document', '///', 'pdf')).toBe(
      '2026-06-22_14-30-05_maria_document_noid.pdf',
    );
  });
});
