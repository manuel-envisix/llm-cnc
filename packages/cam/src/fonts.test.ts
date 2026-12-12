import { describe, expect, it } from 'vitest';
import {
  FONT_IDS,
  ITALIC_SLANT,
  layoutText,
  textWidthUnits,
  unsupportedCharacters,
} from './stroke-font.ts';
import { textStrokes } from './artwork.ts';

describe('engraving fonts (Estlcam Schriftart, kursiv)', () => {
  it('has lower case and umlauts in every font but the stroke font', () => {
    for (const font of FONT_IDS.filter((f) => f !== 'stroke')) {
      const bad = unsupportedCharacters('Größe Äpfel 12,5 mm', font);
      expect(bad, font).toEqual([]);
      const laid = layoutText('Größe', { heightMm: 10, font });
      expect(laid.strokes.length, font).toBeGreaterThan(3);
      // Cap height is the given height: H fills 0..10 mm.
      const ys = layoutText('H', { heightMm: 10, font })
        .strokes.flat()
        .map((p) => p[1]);
      expect(Math.max(...ys), font).toBeCloseTo(10, 0);
    }
    // The stroke font engraves lower case in capitals.
    expect(textWidthUnits('abc')).toBe(textWidthUnits('ABC'));
    expect(textWidthUnits('abc', undefined, 'sans')).not.toBe(
      textWidthUnits('ABC', undefined, 'sans'),
    );
    expect(unsupportedCharacters('Größe', 'stroke')).toEqual(['Ö']);
  });

  it('slants italic text by 12° without changing its width', () => {
    const upright = layoutText('I', { heightMm: 10, font: 'sans' });
    const italic = layoutText('I', { heightMm: 10, font: 'sans', italic: true });
    expect(italic.widthMm).toBe(upright.widthMm);
    const top = (l: typeof upright) => l.strokes.flat().reduce((a, p) => (p[1] > a[1] ? p : a));
    const shift = top(italic)[0] - top(upright)[0];
    expect(shift).toBeCloseTo(top(upright)[1] * ITALIC_SLANT, 5);
  });

  it('places drawing text in the chosen font', () => {
    const plain = textStrokes({ text: 'Tic Tac Toe', heightMm: 18 }, []);
    const script = textStrokes(
      { text: 'Tic Tac Toe', heightMm: 18, font: 'script', italic: true },
      [],
    );
    expect(script.length).toBeGreaterThan(0);
    expect(JSON.stringify(script)).not.toBe(JSON.stringify(plain));
  });
});
