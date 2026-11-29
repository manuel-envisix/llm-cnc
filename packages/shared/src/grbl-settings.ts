/**
 * GRBL 1.1 `$$` settings: numeric id -> numeric value.
 * Reference: https://github.com/gnea/grbl/wiki/Grbl-v1.1-Configuration
 */
export type GrblSettings = Readonly<Record<number, number>>;

export interface GrblSettingsParseResult {
  settings: Record<number, number>;
  /** Lines that were not empty and not a valid `$n=value` line. */
  invalidLines: string[];
}

const SETTING_LINE = /^\$(\d+)\s*=\s*([+-]?(?:\d+\.?\d*|\.\d+))(?:\s*\(.*\))?\s*$/;

/** Parses `$$` output (or a pasted settings dump). Tolerates `ok` lines and trailing comments. */
export function parseGrblSettings(text: string): GrblSettingsParseResult {
  const settings: Record<number, number> = {};
  const invalidLines: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.toLowerCase() === 'ok') continue;
    const match = SETTING_LINE.exec(line);
    if (!match) {
      invalidLines.push(line);
      continue;
    }
    settings[Number(match[1])] = Number(match[2]);
  }
  return { settings, invalidLines };
}

/** Human-readable names for the GRBL 1.1 settings we rely on. */
export const GRBL_SETTING_NAMES: Readonly<Record<number, string>> = {
  0: 'Step pulse time (µs)',
  1: 'Step idle delay (ms)',
  2: 'Step pulse invert mask',
  3: 'Step direction invert mask',
  4: 'Invert step enable pin',
  5: 'Invert limit pins',
  6: 'Invert probe pin',
  10: 'Status report options mask',
  11: 'Junction deviation (mm)',
  12: 'Arc tolerance (mm)',
  13: 'Report in inches',
  20: 'Soft limits enable',
  21: 'Hard limits enable',
  22: 'Homing cycle enable',
  23: 'Homing direction invert mask',
  24: 'Homing locate feed rate (mm/min)',
  25: 'Homing search seek rate (mm/min)',
  26: 'Homing switch debounce delay (ms)',
  27: 'Homing switch pull-off distance (mm)',
  30: 'Maximum spindle speed (RPM)',
  31: 'Minimum spindle speed (RPM)',
  32: 'Laser-mode enable',
  100: 'X steps/mm',
  101: 'Y steps/mm',
  102: 'Z steps/mm',
  110: 'X max rate (mm/min)',
  111: 'Y max rate (mm/min)',
  112: 'Z max rate (mm/min)',
  120: 'X acceleration (mm/s²)',
  121: 'Y acceleration (mm/s²)',
  122: 'Z acceleration (mm/s²)',
  130: 'X max travel (mm)',
  131: 'Y max travel (mm)',
  132: 'Z max travel (mm)',
};
