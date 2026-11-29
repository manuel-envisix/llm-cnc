import type { Vec3 } from '@envisix/shared';

/** Stock block placed in the physical machine frame (same axes as homed machine coordinates). */
export interface StockPlacement {
  /** Front-left-bottom corner in the physical frame, mm. */
  origin: Vec3;
  size: { x: number; y: number; z: number };
  material?: string;
}

export interface CarveResult {
  removedVolumeMm3: number;
  /** Tool tip went below the stock bottom inside the stock footprint. */
  belowStockBottom: boolean;
}

/**
 * 2.5D heightmap material-removal model for three-axis routers: a regular grid over the stock
 * footprint storing the top surface height of each cell. Independent of any rendering layer.
 */
export class StockHeightmap {
  readonly placement: StockPlacement;
  readonly resolutionMm: number;
  readonly cols: number;
  readonly rows: number;
  /** Row-major heights in the physical frame (absolute Z), length cols * rows. */
  readonly heights: Float32Array;
  private revisionCounter = 0;

  constructor(placement: StockPlacement, resolutionMm = 0.5) {
    if (!(resolutionMm > 0)) throw new Error('resolution must be positive');
    this.placement = placement;
    this.resolutionMm = resolutionMm;
    this.cols = Math.max(1, Math.ceil(placement.size.x / resolutionMm));
    this.rows = Math.max(1, Math.ceil(placement.size.y / resolutionMm));
    this.heights = new Float32Array(this.cols * this.rows);
    this.reset();
  }

  get topZ(): number {
    return this.placement.origin.z + this.placement.size.z;
  }

  get bottomZ(): number {
    return this.placement.origin.z;
  }

  /** Increments whenever material is removed or the stock is reset. */
  get revision(): number {
    return this.revisionCounter;
  }

  reset(): void {
    this.heights.fill(this.topZ);
    this.revisionCounter++;
  }

  /** Surface height at a physical XY position, or null outside the stock footprint. */
  heightAt(x: number, y: number): number | null {
    const c = Math.floor((x - this.placement.origin.x) / this.resolutionMm);
    const r = Math.floor((y - this.placement.origin.y) / this.resolutionMm);
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return null;
    return this.heights[r * this.cols + c] ?? null;
  }

  /** Highest surface point under a flat tool of the given radius at (x, y), or null if off stock. */
  surfaceUnderTool(x: number, y: number, radius: number): number | null {
    let max: number | null = null;
    this.forCellsNear(x, y, x, y, radius, (index, _t) => {
      const h = this.heights[index] ?? 0;
      max = max === null ? h : Math.max(max, h);
    });
    return max;
  }

  /**
   * Removes material swept by a tool moving in a straight line between two tip points. The tool is
   * a flat end mill unless `profile` gives the height of the cutting edge above the tip at a radial
   * distance (e.g. a cone for a V-bit).
   */
  carve(
    from: Vec3,
    to: Vec3,
    toolRadius: number,
    profile?: (distanceMm: number) => number,
  ): CarveResult {
    let removed = 0;
    let belowBottom = false;
    const cellArea = this.resolutionMm * this.resolutionMm;
    const minZ = Math.min(from.z, to.z);
    if (minZ >= this.topZ) return { removedVolumeMm3: 0, belowStockBottom: false };
    this.forCellsNear(from.x, from.y, to.x, to.y, toolRadius, (index, t, d) => {
      const z = from.z + (to.z - from.z) * t + (profile ? profile(d) : 0);
      const h = this.heights[index] ?? this.topZ;
      if (z < h) {
        const newH = Math.max(z, this.bottomZ);
        removed += (h - newH) * cellArea;
        this.heights[index] = newH;
        if (z < this.bottomZ) belowBottom = true;
      }
    });
    if (removed > 0) this.revisionCounter++;
    return { removedVolumeMm3: removed, belowStockBottom: belowBottom };
  }

  /** Visits cells whose centre lies within `radius` of segment (x0,y0)-(x1,y1); t = closest param. */
  private forCellsNear(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    radius: number,
    visit: (index: number, t: number, distance: number) => void,
  ): void {
    const { origin } = this.placement;
    const res = this.resolutionMm;
    const cMin = Math.max(0, Math.floor((Math.min(x0, x1) - radius - origin.x) / res));
    const cMax = Math.min(this.cols - 1, Math.floor((Math.max(x0, x1) + radius - origin.x) / res));
    const rMin = Math.max(0, Math.floor((Math.min(y0, y1) - radius - origin.y) / res));
    const rMax = Math.min(this.rows - 1, Math.floor((Math.max(y0, y1) + radius - origin.y) / res));
    if (cMin > cMax || rMin > rMax) return;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy;
    const r2 = radius * radius;
    for (let r = rMin; r <= rMax; r++) {
      const cy = origin.y + (r + 0.5) * res;
      for (let c = cMin; c <= cMax; c++) {
        const cx = origin.x + (c + 0.5) * res;
        let t = len2 === 0 ? 0 : ((cx - x0) * dx + (cy - y0) * dy) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const px = x0 + dx * t - cx;
        const py = y0 + dy * t - cy;
        const d2 = px * px + py * py;
        if (d2 <= r2) visit(r * this.cols + c, t, Math.sqrt(d2));
      }
    }
  }
}
