import type { Vec3 } from '@envisix/shared';
import type { Unsubscribe } from './types.ts';

/** Probe input and results (virtual touch plate in simulation, GRBL `Pn:P` / `[PRB:...]` on hardware). */
export interface ProbeProvider {
  /** Current probe input state, if known. */
  isTriggered(): boolean | null;
  onChange(listener: (triggered: boolean) => void): Unsubscribe;
  /** Last probe result in machine coordinates. */
  lastResult(): ProbeResult | null;
}

export interface ProbeResult {
  success: boolean;
  /** Machine position where the probe triggered (or stopped). */
  position: Vec3;
  at: number;
}

export type CameraSourceKind = 'webcam' | 'simulated' | 'uploaded';

export interface CameraSnapshot {
  id: string;
  source: CameraSourceKind;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  data: Uint8Array;
  width: number;
  height: number;
  capturedAt: string;
}

/** Same interface for physical webcams, simulated renders and uploaded test images. */
export interface CameraProvider {
  readonly id: string;
  readonly kind: CameraSourceKind;
  readonly label: string;
  isAvailable(): Promise<boolean>;
  captureSnapshot(): Promise<CameraSnapshot>;
}
