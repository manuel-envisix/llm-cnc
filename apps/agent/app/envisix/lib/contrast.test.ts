import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../envisix.css", import.meta.url), "utf8");

function token(name: string): string {
  const match = css.match(new RegExp(`--env-${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!match) throw new Error(`token ${name} missing`);
  return match[1]!;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

// Every pair below carries text the operator has to read. The disabled token is not in the list:
// it is for disabled controls only.
const TEXT_PAIRS: [string, string, string][] = [
  ["ink", "background", "body text on the page"],
  ["ink", "surface", "body text on panels"],
  ["muted", "surface", "secondary text on panels"],
  ["muted", "background", "secondary text on the page"],
  ["muted", "sunken", "secondary text in panel headers"],
  ["teal-ink", "surface", "links and active labels"],
  ["teal-ink", "mint", "active navigation entry"],
  ["on-teal", "teal", "primary button"],
  ["alarm", "surface", "alarm text"],
  ["alarm", "alarm-surface", "alarm banner"],
  ["warn-ink", "warn-surface", "warning banner"],
  ["running", "surface", "running state"],
  ["ink", "hold", "Feed hold button"],
  ["axis-x", "surface", "X axis value"],
  ["axis-y", "surface", "Y axis value"],
  ["axis-z", "surface", "Z axis value"],
];

describe("design tokens", () => {
  it.each(TEXT_PAIRS)("%s on %s reaches 4.5:1 (%s)", (fg, bg) => {
    expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(4.5);
  });

  it("white on the alarm red (Software stop) reaches 4.5:1", () => {
    expect(contrast("#ffffff", token("alarm"))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the disabled token away from readable text", () => {
    // 3:1 is enough for a disabled control outline, and the token must stay below body text.
    expect(contrast(token("disabled"), token("surface"))).toBeGreaterThanOrEqual(3);
    expect(contrast(token("disabled"), token("surface"))).toBeLessThan(4.5);
  });
});
