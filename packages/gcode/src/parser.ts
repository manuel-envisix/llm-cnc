export interface Word {
  letter: string;
  value: number;
  /** Original text of the number, e.g. "38.2" — needed to distinguish G38.2 from G38.20. */
  text: string;
}

export interface ParsedLine {
  /** 1-based line number in the source. */
  line: number;
  raw: string;
  words: Word[];
  comments: string[];
  /** `$...` system command (GRBL-specific, never allowed inside jobs). */
  systemCommand?: string;
  /** Line begins with `/` (block delete) — not supported by GRBL. */
  blockDelete: boolean;
  /** `%` program delimiter line. */
  percent: boolean;
  error?: string;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)/;

/** Tokenizes one line of RS274/NGC as accepted by GRBL 1.1. Never throws. */
export function parseLine(raw: string, line: number): ParsedLine {
  const result: ParsedLine = {
    line,
    raw,
    words: [],
    comments: [],
    blockDelete: false,
    percent: false,
  };
  let text = raw.trim();

  if (text.startsWith('$')) {
    result.systemCommand = text;
    return result;
  }
  if (text === '%') {
    result.percent = true;
    return result;
  }
  if (text.startsWith('/')) {
    result.blockDelete = true;
    text = text.slice(1);
  }

  let i = 0;
  while (i < text.length) {
    const ch = text.charAt(i);
    if (ch === ' ' || ch === '\t') {
      i++;
      continue;
    }
    if (ch === '(') {
      const end = text.indexOf(')', i + 1);
      if (end === -1) {
        result.error = 'Unclosed comment';
        return result;
      }
      const body = text.slice(i + 1, end);
      if (body.includes('(')) {
        result.error = 'Nested comments are not allowed';
        return result;
      }
      result.comments.push(body.trim());
      i = end + 1;
      continue;
    }
    if (ch === ';') {
      result.comments.push(text.slice(i + 1).trim());
      break;
    }
    const letter = ch.toUpperCase();
    if (letter < 'A' || letter > 'Z') {
      result.error = `Unexpected character '${ch}' at column ${i + 1}`;
      return result;
    }
    // GRBL allows spaces between a letter and its number.
    let j = i + 1;
    while (text.charAt(j) === ' ' || text.charAt(j) === '\t') j++;
    const match = NUMBER.exec(text.slice(j));
    if (!match) {
      result.error = `Missing number after '${letter}' at column ${i + 1}`;
      return result;
    }
    const numText = match[0];
    result.words.push({ letter, value: Number(numText), text: numText.replace(/^\+/, '') });
    i = j + numText.length;
  }
  return result;
}

export function splitLines(source: string | readonly string[]): string[] {
  return typeof source === 'string' ? source.split(/\r?\n/) : [...source];
}
