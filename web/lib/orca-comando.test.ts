import { describe, expect, it } from 'vitest';
import type { OrcaPendingCommand } from './orca-bridge';
import { validarComandoOrca } from './orca-comando';

const cmd = (p: Partial<OrcaPendingCommand>): OrcaPendingCommand => ({
  id: 'x',
  createdAt: new Date().toISOString(),
  acao: 'enviar_prompt',
  ...p,
});

describe('validarComandoOrca', () => {
  it('formats: terminalHandle, slug and agentType', () => {
    expect(validarComandoOrca(cmd({ terminalHandle: 'term_68a7-4528:ab.c' }))).toBeNull();
    expect(validarComandoOrca(cmd({ terminalHandle: 'term $(rm)' }))).toBe('invalid terminalHandle');
    expect(validarComandoOrca(cmd({ terminalHandle: 'a'.repeat(201) }))).toBe('invalid terminalHandle');
    expect(validarComandoOrca(cmd({ slug: 'dm-5511999' }))).toBeNull();
    expect(validarComandoOrca(cmd({ slug: 'Maiúsculo' }))).toBe('invalid slug');
    expect(validarComandoOrca(cmd({ slug: '../x' }))).toBe('invalid slug');
    expect(validarComandoOrca(cmd({ agentType: 'claude' }))).toBeNull();
    expect(validarComandoOrca(cmd({ agentType: 'claude --flag' }))).toBe('invalid agentType');
  });

  it('text and data have a 64 KB cap', () => {
    expect(validarComandoOrca(cmd({ text: 'a'.repeat(64 * 1024) }))).toBeNull();
    expect(validarComandoOrca(cmd({ text: 'a'.repeat(64 * 1024 + 1) }))).toBe('text acima de 64 KB');
    // bytes, not characters: multibyte counts more
    expect(validarComandoOrca(cmd({ data: 'é'.repeat(40 * 1024) }))).toBe('data acima de 64 KB');
  });

  it('enviar_teclas requires terminalHandle and data', () => {
    expect(validarComandoOrca(cmd({ acao: 'enviar_teclas', terminalHandle: 't1', data: '\r' }))).toBeNull();
    expect(validarComandoOrca(cmd({ acao: 'enviar_teclas', data: 'x' }))).toBe('terminalHandle and data are required');
    expect(validarComandoOrca(cmd({ acao: 'enviar_teclas', terminalHandle: 't1', data: '' }))).toBe(
      'terminalHandle and data are required',
    );
  });

  it('required fields of the configuration actions', () => {
    expect(validarComandoOrca(cmd({ acao: 'vincular_repo', slug: 'a' }))).toBe('slug and folder are required');
    expect(validarComandoOrca(cmd({ acao: 'vincular_repo', slug: 'a', folder: 'p' }))).toBeNull();
    expect(validarComandoOrca(cmd({ acao: 'desvincular_repo' }))).toBe('slug is required');
    expect(validarComandoOrca(cmd({ acao: 'parear_ambiente', pairingCode: ' ' }))).toBe('pairingCode is required');
    expect(validarComandoOrca(cmd({ acao: 'remover_ambiente' }))).toBe('environment id is required');
  });
});
