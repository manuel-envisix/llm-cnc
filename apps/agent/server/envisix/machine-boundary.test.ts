import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * AGENTS.md rule 3 and ADR-0011: the agent app and the workspace pages in it never reach machine,
 * serial, transport or adapter code. They call application services through the action endpoint.
 */
const FORBIDDEN = [
  '@envisix/grbl-adapter',
  '@envisix/simulator',
  '@envisix/machine-core',
  '@envisix/server',
  'serialport',
  '@serialport',
];
const root = path.resolve(__dirname, '../..');

/**
 * Not walked: dependencies, build output generated from the sources checked here, and data/
 * (the local agent database, tens of thousands of files that made this test time out).
 */
const SKIPPED = ['node_modules', '.react-router', 'build', 'dist', '.generated', '.output', 'data'];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIPPED.includes(name)) return [];
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|mjs|js)$/.test(name) && !name.endsWith('boundary.test.ts') ? [full] : [];
  });
}

describe('machine code boundary', () => {
  it('is not a dependency of apps/agent', () => {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    for (const forbidden of FORBIDDEN) {
      expect(names.filter((n) => n === forbidden || n.startsWith(`${forbidden}/`))).toEqual([]);
    }
  });

  it('is not imported by any file under apps/agent', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(root)) {
      const text = readFileSync(file, 'utf8');
      for (const forbidden of FORBIDDEN) {
        if (
          new RegExp(
            `from\\s+["']${forbidden}|import\\(["']${forbidden}|require\\(["']${forbidden}`,
          ).test(text)
        ) {
          offenders.push(`${path.relative(root, file)} imports ${forbidden}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
