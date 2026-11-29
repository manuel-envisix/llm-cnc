import { randomUUID } from 'node:crypto';
import type { CameraProvider, CameraSnapshot, CameraSourceKind } from '@envisix/machine-core';
import type { MachineRuntime } from '../runtime.ts';
import { encodePng } from './png.ts';

const MAX_SNAPSHOTS = 20;

/** Top-down render of the simulated bed: stock heightmap shaded by depth, tool position marked. */
export class SimulatedCameraProvider implements CameraProvider {
  readonly id = 'sim-top';
  readonly kind = 'simulated' as const;
  readonly label = 'Simulated top camera';

  constructor(private readonly getRuntime: () => MachineRuntime) {}

  async isAvailable(): Promise<boolean> {
    return this.getRuntime().sim !== null;
  }

  async captureSnapshot(): Promise<CameraSnapshot> {
    const sim = this.getRuntime().sim;
    if (!sim) throw new Error('Simulated camera is only available in simulation mode');
    const W = 540;
    const H = 600;
    const scale = 2; // px per mm over the 270 × 300 bed
    const rgb = new Uint8Array(W * H * 3);
    const set = (x: number, y: number, r: number, g: number, b: number) => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const i = (y * W + x) * 3;
      rgb[i] = r;
      rgb[i + 1] = g;
      rgb[i + 2] = b;
    };
    // Bed.
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set(x, y, 46, 48, 52);
    // Physical frame: X in [-270, 0] -> px 0..W, Y in [-300, 0] (front at bottom of image).
    const toPx = (mx: number, my: number): [number, number] => [
      Math.round((mx + 270) * scale),
      Math.round((0 - my) * scale),
    ];
    const hm = sim.adapter.stock;
    if (hm) {
      const { origin, size } = hm.placement;
      for (let py = 0; py < H; py++) {
        for (let px = 0; px < W; px++) {
          const mx = px / scale - 270;
          const my = -py / scale;
          if (mx < origin.x || mx >= origin.x + size.x || my < origin.y || my >= origin.y + size.y)
            continue;
          const h = hm.heightAt(mx, my) ?? hm.topZ;
          const depth = Math.min(1, (hm.topZ - h) / Math.max(1, size.z));
          const shade = 1 - depth * 0.75;
          set(px, py, Math.round(196 * shade), Math.round(160 * shade), Math.round(110 * shade));
        }
      }
    }
    const tip = sim.adapter.tipPosition();
    const [tx, ty] = toPx(tip.x, tip.y);
    for (let d = -8; d <= 8; d++) {
      set(tx + d, ty, 230, 60, 60);
      set(tx, ty + d, 230, 60, 60);
    }
    return {
      id: randomUUID(),
      source: 'simulated',
      mimeType: 'image/png',
      data: encodePng(W, H, rgb),
      width: W,
      height: H,
      capturedAt: new Date().toISOString(),
    };
  }
}

export interface StoredSnapshot extends CameraSnapshot {
  description: string;
}

/**
 * Snapshot store for all camera sources. Webcam frames and test images are uploaded by the
 * browser (the server never assumes a physical camera exists); the simulated camera renders the
 * digital twin. The AI vision pipeline consumes all of them through the same interface.
 */
export class CameraService {
  private readonly snapshots: StoredSnapshot[] = [];
  private readonly simulated: SimulatedCameraProvider;

  constructor(getRuntime: () => MachineRuntime) {
    this.simulated = new SimulatedCameraProvider(getRuntime);
  }

  async capture(preferred?: CameraSourceKind): Promise<StoredSnapshot> {
    if (
      (preferred === undefined || preferred === 'simulated') &&
      (await this.simulated.isAvailable())
    ) {
      const s = await this.simulated.captureSnapshot();
      return this.keep({
        ...s,
        description:
          'Simulated top view of the machine bed; brown = stock, darker = deeper cuts, red cross = tool',
      });
    }
    const latest = this.snapshots.find((s) => s.source === 'webcam' || s.source === 'uploaded');
    if (!latest)
      throw new Error(
        'No camera image available. Open the camera panel and capture a webcam frame or upload an image.',
      );
    return latest;
  }

  addUploaded(input: {
    source: 'webcam' | 'uploaded';
    mimeType: string;
    data: Buffer;
    width?: number;
    height?: number;
  }): StoredSnapshot {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(input.mimeType))
      throw new Error('Unsupported image type');
    if (input.data.length > 8 * 1024 * 1024) throw new Error('Image larger than 8 MB');
    return this.keep({
      id: randomUUID(),
      source: input.source,
      mimeType: input.mimeType as CameraSnapshot['mimeType'],
      data: input.data,
      width: input.width ?? 0,
      height: input.height ?? 0,
      capturedAt: new Date().toISOString(),
      description:
        input.source === 'webcam'
          ? 'Webcam frame captured by the operator'
          : 'Image uploaded by the operator',
    });
  }

  get(id: string): StoredSnapshot | undefined {
    return this.snapshots.find((s) => s.id === id);
  }

  list(): Omit<StoredSnapshot, 'data'>[] {
    return this.snapshots.map(({ data: _d, ...meta }) => meta);
  }

  private keep(s: StoredSnapshot): StoredSnapshot {
    this.snapshots.unshift(s);
    if (this.snapshots.length > MAX_SNAPSHOTS) this.snapshots.pop();
    return s;
  }
}
