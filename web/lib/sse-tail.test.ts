import { describe, expect, it } from 'vitest';
import { formatCursor, parseCursor, splitJsonlBuffer, tailJsonl } from './sse-tail';

const buf = (s: string) => Buffer.from(s, 'utf8');

describe('splitJsonlBuffer', () => {
  it('extracts complete lines and returns an empty carry', () => {
    const { lines, carry } = splitJsonlBuffer(Buffer.alloc(0), buf('{"a":1}\n{"b":2}\n'));
    expect(lines).toEqual(['{"a":1}', '{"b":2}']);
    expect(carry.length).toBe(0);
  });

  it('holds a partial line in the carry until the \\n arrives', () => {
    const r1 = splitJsonlBuffer(Buffer.alloc(0), buf('{"a":1}\n{"b":'));
    expect(r1.lines).toEqual(['{"a":1}']);
    const r2 = splitJsonlBuffer(r1.carry, buf('2}\n'));
    expect(r2.lines).toEqual(['{"b":2}']);
    expect(r2.carry.length).toBe(0);
  });

  it('does not corrupt multibyte UTF-8 cut between chunks', () => {
    const full = buf('{"t":"você"}\n');
    const cut = 9; // cuts in the middle of the "ê" (2 bytes)
    const r1 = splitJsonlBuffer(Buffer.alloc(0), full.subarray(0, cut));
    expect(r1.lines).toEqual([]);
    const r2 = splitJsonlBuffer(r1.carry, full.subarray(cut));
    expect(r2.lines).toEqual(['{"t":"você"}']);
  });

  it('ignores empty lines', () => {
    const { lines } = splitJsonlBuffer(Buffer.alloc(0), buf('\n\n{"a":1}\n\n'));
    expect(lines).toEqual(['{"a":1}']);
  });

  it('an empty chunk emits nothing and preserves the carry', () => {
    const r = splitJsonlBuffer(buf('{"parc'), Buffer.alloc(0));
    expect(r.lines).toEqual([]);
    expect(r.carry.toString()).toBe('{"parc');
  });
});


describe('tailJsonl', () => {
  it('returns the absolute offset of the end of each line', () => {
    const r = tailJsonl(Buffer.alloc(0), buf('{"a":1}\n{"b":2}\n'), 100);
    expect(r.lines).toEqual([
      { line: '{"a":1}', end: 108 },
      { line: '{"b":2}', end: 116 },
    ]);
    expect(r.consumed).toBe(16);
  });

  it('a partial line stays in the carry and the next one\'s offset accounts for the carry', () => {
    const r1 = tailJsonl(Buffer.alloc(0), buf('{"a":1}\n{"b":'), 0);
    expect(r1.lines.map((l) => l.end)).toEqual([8]);
    expect(r1.consumed).toBe(8);
    const r2 = tailJsonl(r1.carry, buf('2}\n'), 8);
    expect(r2.lines).toEqual([{ line: '{"b":2}', end: 16 }]);
  });

  it('multibyte cut between chunks counts bytes, not characters', () => {
    const full = buf('{"t":"você"}\n');
    const r1 = tailJsonl(Buffer.alloc(0), full.subarray(0, 9), 0);
    const r2 = tailJsonl(r1.carry, full.subarray(9), 0);
    expect(r2.lines).toEqual([{ line: '{"t":"você"}', end: full.length }]);
  });
});

describe('cursor', () => {
  it('round trip', () => {
    const m = new Map([
      ['a', 12],
      ['dm-55', 30],
    ]);
    expect(formatCursor(m)).toBe('a=12;dm-55=30');
    expect(parseCursor('a=12;dm-55=30')).toEqual(m);
  });

  it('ignores invalid pieces and negative/non-numeric values', () => {
    expect(parseCursor('a=12;lixo;b=-1;c=x;=5')).toEqual(new Map([['a', 12]]));
  });

  it('empty/null becomes an empty map', () => {
    expect(parseCursor(null).size).toBe(0);
    expect(parseCursor('').size).toBe(0);
  });
});
