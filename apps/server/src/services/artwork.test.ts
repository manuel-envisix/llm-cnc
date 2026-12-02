import { describe, expect, it } from 'vitest';
import { ArtworkService, type ArtworkPersistence } from './artwork.ts';

const outline = {
  svg: '<svg><polygon points="0,0 100,0 100,20 0,20"/><polygon points="0,40 100,40 100,60 0,60"/></svg>',
  width: 100,
  height: 60,
};
const stock = { widthMm: 235, depthMm: 145, thicknessMm: 19, material: 'wood' };
const tool = { type: 'flat-end-mill' as const, diameterMm: 3 };

describe('ArtworkService', () => {
  it('keeps staged artworks and shape choices across a server restart', () => {
    let saved: Parameters<ArtworkPersistence['save']>[0] | null = null;
    const persistence: ArtworkPersistence = {
      load: () => (saved ? structuredClone(saved) : null),
      save: (state) => (saved = structuredClone(state)),
    };
    const before = new ArtworkService(persistence);
    const item = before.stage('Logo', outline);
    before.update(item, stock, tool, { modes: { '1': 'skip' }, depthMm: 0.5 });

    const after = new ArtworkService(persistence);
    expect(after.current).toBe(item.id);
    const restored = after.get();
    expect(restored.depthMm).toBe(0.5);
    const shapes = after.describe(restored, stock, tool, false).shapes.map((s) => s.mode);
    expect(shapes).toEqual(['outline', 'skip']);
    // Shape analysis is CPU-heavy (distance fields); allow for a busy machine.
  }, 20_000);
});
