import { describe, expect, it } from 'vitest';
import { parseLine } from './parser.ts';

describe('parseLine', () => {
  it('tokenizes words with comments, lowercase and spaces', () => {
    const p = parseLine('n10 g1 x10.5 Y-2 z .5 f 300 (cut) ; tail', 1);
    expect(p.error).toBeUndefined();
    expect(p.words.map((w) => `${w.letter}${w.text}`)).toEqual([
      'N10',
      'G1',
      'X10.5',
      'Y-2',
      'Z.5',
      'F300',
    ]);
    expect(p.comments).toEqual(['cut', 'tail']);
  });

  it('keeps decimal G-code text', () => {
    expect(parseLine('G38.2 Z-5 F50', 1).words[0]).toEqual({
      letter: 'G',
      value: 38.2,
      text: '38.2',
    });
  });

  it('detects system commands and % lines', () => {
    expect(parseLine('$H', 1).systemCommand).toBe('$H');
    expect(parseLine(' % ', 1).percent).toBe(true);
  });

  it('reports syntax errors', () => {
    expect(parseLine('G1 X', 1).error).toMatch(/Missing number/);
    expect(parseLine('G1 (open', 1).error).toMatch(/Unclosed/);
    expect(parseLine('G1 #1=2', 1).error).toMatch(/Unexpected character/);
  });

  it('flags block delete', () => {
    expect(parseLine('/G0 X1', 1).blockDelete).toBe(true);
  });
});
