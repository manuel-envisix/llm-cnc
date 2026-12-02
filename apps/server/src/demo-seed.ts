import { JONAS_DEMO_SPEC } from '@envisix/cam';
import type { Store } from '@envisix/persistence';
import type { ActionRunner } from './actions.ts';

const SEEDED_KEY = 'demo.seeded';

export interface DemoSeedResult {
  seeded: boolean;
  /** Why nothing was added (already seeded, or the database already has jobs). */
  reason?: string;
  jobs: string[];
}

/**
 * Demo data for `pnpm demo` (B-07): the JONAS engraving job and an artwork job from a generated
 * logo, created through the same actions the workspace and the agent use, so they arrive
 * validated and ready to run in the twin. Workpiece, tools (incl. the V-bit) and probe presets
 * are already seeded for every database. Runs once per database and never into one that already
 * has jobs.
 */
export async function seedDemo(actions: ActionRunner, store: Store): Promise<DemoSeedResult> {
  if (store.getSetting<boolean>(SEEDED_KEY)) {
    return { seeded: false, reason: 'already seeded', jobs: [] };
  }
  const existing = (await actions.run('list_jobs', {}, { kind: 'ui' })) as unknown[];
  if (existing.length > 0) {
    store.setSetting(SEEDED_KEY, true);
    return { seeded: false, reason: 'database already has jobs', jobs: [] };
  }
  const ui = { kind: 'ui' } as const;
  const jobs: string[] = [];

  const jonas = (await actions.run('create_job', JONAS_DEMO_SPEC, ui)) as { jobId: string };
  jobs.push(jonas.jobId);

  const logo = demoLogo();
  const staged = (await actions.run(
    'stage_engraving_artwork',
    { name: 'Demo logo', ...logo },
    ui,
  )) as { artworkId: string };
  await actions.run(
    'update_artwork',
    { artworkId: staged.artworkId, useSuggestions: true, depthMm: 0.5 },
    ui,
  );
  const engraving = (await actions.run(
    'create_engraving_job',
    { artworkId: staged.artworkId, depthMm: 0.5, widthMm: 60 },
    ui,
  )) as { jobId: string };
  jobs.push(engraving.jobId);

  store.setSetting(SEEDED_KEY, true);
  return { seeded: true, jobs };
}

/** A small high-contrast logo: a ring, a diamond and a thin underline (black on white). */
export function demoLogo(): { width: number; height: number; rgba: string } {
  const width = 200;
  const height = 120;
  const rgba = Buffer.alloc(width * height * 4, 255);
  const ink = (x: number, y: number) => {
    const ring = Math.hypot(x - 55, y - 52);
    if (ring <= 42 && ring >= 28) return true;
    if (Math.abs(x - 145) + Math.abs(y - 52) <= 36) return true;
    return y >= 104 && y <= 106 && x >= 15 && x <= 185;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!ink(x, y)) continue;
      const p = (y * width + x) * 4;
      rgba[p] = rgba[p + 1] = rgba[p + 2] = 0;
    }
  }
  return { width, height, rgba: rgba.toString('base64') };
}
