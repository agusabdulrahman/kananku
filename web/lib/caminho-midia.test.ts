import { describe, expect, it } from 'vitest';
import { ehCaminhoDeMidia, slugDoCaminho } from './caminho-midia';

describe('ehCaminhoDeMidia', () => {
  it('accepts <slug>/<media folder>/<file> and the chat photo', () => {
    expect(ehCaminhoDeMidia('grupo-a/audio/2026-10-01_x.ogg')).toBe(true);
    expect(ehCaminhoDeMidia('dm-5511999999999/document/contrato.pdf')).toBe(true);
    expect(ehCaminhoDeMidia('grupo-a/gif/a.mp4')).toBe(true);
    expect(ehCaminhoDeMidia('grupo-a/avatar.jpg')).toBe(true);
  });
  it('refuses state and history', () => {
    expect(ehCaminhoDeMidia('grupo-a/messages.jsonl')).toBe(false);
    expect(ehCaminhoDeMidia('grupo-a/audio/x.jsonl')).toBe(false);
    expect(ehCaminhoDeMidia('api-tokens.json')).toBe(false);
    expect(ehCaminhoDeMidia('.equipe/usuarios.json')).toBe(false);
    expect(ehCaminhoDeMidia('grupo-a/transcripts/x.txt')).toBe(false);
    expect(ehCaminhoDeMidia('grupo-a/copilot/memory.md')).toBe(false);
  });
  it('refuses traversal, a dotted segment and wrong depth', () => {
    expect(ehCaminhoDeMidia('grupo-a/audio/../../api-tokens.json')).toBe(false);
    expect(ehCaminhoDeMidia('../grupo-a/audio/x.ogg')).toBe(false);
    expect(ehCaminhoDeMidia('grupo-a/audio/.oculto')).toBe(false);
    expect(ehCaminhoDeMidia('.tmp-outbound/audio/x')).toBe(false);
    expect(ehCaminhoDeMidia('grupo-a/audio/sub/x.ogg')).toBe(false);
    expect(ehCaminhoDeMidia('grupo-a//x.ogg')).toBe(false);
    expect(ehCaminhoDeMidia('')).toBe(false);
  });
});

describe('slugDoCaminho', () => {
  it('is the first segment', () => {
    expect(slugDoCaminho('grupo-a/audio/x.ogg')).toBe('grupo-a');
  });
});
