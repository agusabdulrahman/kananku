import { describe, expect, it } from 'vitest';
import { casaBusca, casaMensagemBusca, normalizarBusca } from './busca';

describe('normalizarBusca', () => {
  it('strips accents and case', () => {
    expect(normalizarBusca('Clínica ÉBANO')).toBe('clinica ebano');
  });

  it('keeps number, emoji and punctuation', () => {
    expect(normalizarBusca('#14 🔥 Oferta!')).toBe('#14 🔥 oferta!');
  });
});

describe('casaBusca', () => {
  it('empty query (or only whitespace) matches everything', () => {
    expect(casaBusca('Qualquer coisa', '')).toBe(true);
    expect(casaBusca('Qualquer coisa', '   ')).toBe(true);
  });

  it('matches a fragment anywhere, ignoring accents and case', () => {
    expect(casaBusca('Clínica Ébano', 'ebano')).toBe(true);
    expect(casaBusca('Clínica Ébano', 'NICA E')).toBe(true);
  });

  it('searches in any of the given texts', () => {
    expect(casaBusca(['Padaria Trigal', 'padaria-trigal', 'cliente'], 'client')).toBe(true);
    expect(casaBusca(['Padaria Trigal', 'padaria-trigal'], 'odonto')).toBe(false);
  });

  it('does not match what is not there', () => {
    expect(casaBusca('Rota Fit', 'lume')).toBe(false);
  });
});

describe('casaMensagemBusca', () => {
  it('finds text and transcription ignoring accents and case', () => {
    expect(casaMensagemBusca({ text: 'Reunião em Brasília' }, 'brasilia')).toBe(true);
    expect(casaMensagemBusca({ text: '', transcript: 'Entrega em São Paulo' }, 'sao paulo')).toBe(true);
  });

  it('rejects an empty term or one with only spaces', () => {
    expect(casaMensagemBusca({ text: 'Qualquer mensagem' }, '')).toBe(false);
    expect(casaMensagemBusca({ text: 'Qualquer mensagem' }, '   ')).toBe(false);
  });

  it('does not match when the term is absent', () => {
    expect(casaMensagemBusca({ text: 'Bom dia', transcript: null }, 'brasilia')).toBe(false);
  });
});
