import { describe, expect, it } from 'vitest';
import {
  colunasParaTela,
  filtrarWatchValido,
  hashTela,
  larguraVisual,
  intervaloRelay,
  LIMPAR_TELA_XTERM,
  mapearTeclasParaCli,
  montarFrameXterm,
} from './orca-terminal';

describe('hashTela', () => {
  it('is stable for the same screen', () => {
    const a = hashTela({ tail: ['x', 'y'], status: 'running' });
    const b = hashTela({ tail: ['x', 'y'], status: 'running' });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{8}$/);
  });

  it('changes when a line or the status changes', () => {
    const base = hashTela({ tail: ['x', 'y'], status: 'running' });
    expect(hashTela({ tail: ['x', 'z'], status: 'running' })).not.toBe(base);
    expect(hashTela({ tail: ['x', 'y'], status: 'exited' })).not.toBe(base);
  });

  it('changes when only the draft changes, and an empty draft equals absent', () => {
    const base = hashTela({ tail: ['x'], status: 'running' });
    expect(hashTela({ tail: ['x'], status: 'running', draft: 'digitando' })).not.toBe(base);
    expect(hashTela({ tail: ['x'], status: 'running', draft: '' })).toBe(base);
    expect(hashTela({ tail: ['x'], status: 'running', draft: null })).toBe(base);
  });

  it('does not confuse a line break with content', () => {
    expect(hashTela({ tail: ['a\nb'] })).not.toBe(hashTela({ tail: ['a', 'b'] }));
  });
});

describe('montarFrameXterm', () => {
  it('clears the screen and the scrollback before repainting, joining with CRLF', () => {
    const frame = montarFrameXterm(['linha 1', 'linha 2']);
    expect(frame.startsWith(LIMPAR_TELA_XTERM)).toBe(true);
    expect(frame.slice(LIMPAR_TELA_XTERM.length)).toBe('linha 1\r\nlinha 2');
  });

  it('an empty screen becomes just the clearing', () => {
    expect(montarFrameXterm([])).toBe(LIMPAR_TELA_XTERM);
  });

  it('does not let an embedded line break misalign the lines', () => {
    const frame = montarFrameXterm(['a\nb']);
    expect(frame).not.toContain('\n');
  });
});

describe('larguraVisual / colunasParaTela', () => {
  it('counts emoji and CJK as two cells and ignores variation selectors', () => {
    expect(larguraVisual('abc')).toBe(3);
    expect(larguraVisual('🖥️')).toBe(2);
    expect(larguraVisual('日本')).toBe(4);
  });

  it('uses the longest line when it exceeds the available columns', () => {
    expect(colunasParaTela(['curta', 'x'.repeat(120)], 80)).toBe(120);
    expect(colunasParaTela(['curta'], 80)).toBe(80);
    expect(colunasParaTela([], 0)).toBe(1);
  });
});

describe('mapearTeclasParaCli', () => {
  it('plain text goes raw in a single --text, without --enter', () => {
    expect(mapearTeclasParaCli('abc')).toEqual([{ tipo: 'texto', args: ['--text', 'abc'] }]);
  });

  it('Enter and escape sequences go raw', () => {
    expect(mapearTeclasParaCli('\r')).toEqual([{ tipo: 'texto', args: ['--text', '\r'] }]);
    expect(mapearTeclasParaCli('\x1b[A')).toEqual([{ tipo: 'texto', args: ['--text', '\x1b[A'] }]);
  });

  it('Ctrl+C becomes --interrupt, preserving the order with the surrounding text', () => {
    expect(mapearTeclasParaCli('ab\x03cd')).toEqual([
      { tipo: 'texto', args: ['--text', 'ab'] },
      { tipo: 'interrupt', args: ['--interrupt'] },
      { tipo: 'texto', args: ['--text', 'cd'] },
    ]);
    expect(mapearTeclasParaCli('\x03')).toEqual([{ tipo: 'interrupt', args: ['--interrupt'] }]);
  });

  it('text starting with -- does not become a CLI flag', () => {
    expect(mapearTeclasParaCli('--json')).toEqual([
      { tipo: 'texto', args: ['--text', '-'] },
      { tipo: 'texto', args: ['--text', '-json'] },
    ]);
    expect(mapearTeclasParaCli('-x')).toEqual([{ tipo: 'texto', args: ['--text', '-x'] }]);
  });

  it('an empty batch makes no call', () => {
    expect(mapearTeclasParaCli('')).toEqual([]);
  });
});

describe('filtrarWatchValido', () => {
  it('keeps only the handles with a deadline in the future', () => {
    const agora = 1_000_000;
    expect(
      filtrarWatchValido({ a: agora + 10, b: agora - 1, c: agora, '': agora + 50 }, agora),
    ).toEqual(['a']);
  });

  it('tolerates a missing or corrupted record', () => {
    expect(filtrarWatchValido(null, 1)).toEqual([]);
    expect(filtrarWatchValido({ a: 'x' as unknown as number }, 1)).toEqual([]);
  });
});

describe('intervaloRelay', () => {
  it('shortens while there is an assisted terminal and goes back to normal afterwards', () => {
    expect(intervaloRelay(1, 4500)).toBe(1500);
    expect(intervaloRelay(0, 4500)).toBe(4500);
    expect(intervaloRelay(2, 1000)).toBe(1000);
  });
});
