/**
 * Reads a number field that may hold a calculation, as in Estlcam: `19-10,5`, `2*3.175`,
 * `(160-136)/2`. Only numbers, + − * /, parentheses and a comma or point as decimal mark are
 * accepted. Returns null for anything else.
 */
export function evalNumber(text: string): number | null {
  const src = text.replace(/\s+/g, '').replace(/,/g, '.').replace(/[−–]/g, '-');
  if (src === '' || !/^[\d.+\-*/()]+$/.test(src)) return null;
  let i = 0;
  const peek = () => src[i];
  const number = (): number | null => {
    const m = /^\d*\.?\d+|^\d+\./.exec(src.slice(i));
    if (!m) return null;
    i += m[0].length;
    return Number(m[0]);
  };
  const factor = (): number | null => {
    const c = peek();
    if (c === '-' || c === '+') {
      i++;
      const v = factor();
      return v === null ? null : c === '-' ? -v : v;
    }
    if (c === '(') {
      i++;
      const v = sum();
      if (v === null || peek() !== ')') return null;
      i++;
      return v;
    }
    return number();
  };
  const product = (): number | null => {
    let v = factor();
    while (v !== null && (peek() === '*' || peek() === '/')) {
      const op = src[i++];
      const r = factor();
      if (r === null) return null;
      v = op === '*' ? v * r : v / r;
    }
    return v;
  };
  const sum = (): number | null => {
    let v = product();
    while (v !== null && (peek() === '+' || peek() === '-')) {
      const op = src[i++];
      const r = product();
      if (r === null) return null;
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const v = sum();
  if (v === null || i !== src.length || !Number.isFinite(v)) return null;
  return Math.round(v * 1e6) / 1e6;
}

/**
 * A stepover field (Estlcam "Räumzustellung"): a percentage of the tool diameter, or a distance
 * when it ends in "mm" ("0,5mm" on a 12.7 mm bit is 3.9 %). Calculations work in both. Rounded to
 * 0.1 %; null when the text is no number or a distance comes without a diameter.
 */
export function stepoverPercent(text: string, diameterMm: number | null | undefined): number | null {
  const mm = /mm\s*$/i.test(text);
  const v = evalNumber(mm ? text.replace(/mm\s*$/i, '') : text.replace(/%\s*$/, ''));
  if (v === null) return null;
  if (!mm) return v;
  if (!diameterMm || diameterMm <= 0) return null;
  return Math.round((v / diameterMm) * 1000) / 10;
}
