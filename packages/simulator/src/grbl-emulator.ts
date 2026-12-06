import {
  AdapterCommandError,
  type MachineStatus,
  type MachineTransport,
  type Unsubscribe,
  type WorkOffsetRequest,
} from '@envisix/machine-core';
import type { Vec3 } from '@envisix/shared';
import type { SimulatedMachineAdapter } from './simulated-adapter.ts';

const WCS = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59'] as const;
const f3 = (v: number) => v.toFixed(3);
const vec = (v: Vec3) => `${f3(v.x)},${f3(v.y)},${f3(v.z)}`;

/**
 * A byte/line-level GRBL 1.1 emulator backed by the digital twin. It lets the real
 * `GrblMachineAdapter` protocol code (character counting, ok/error/ALARM handling, status parsing,
 * real-time bytes) be tested end-to-end without a serial port or hardware.
 */
export class GrblEmulatorTransport implements MachineTransport {
  readonly description = 'GRBL emulator (digital twin)';
  private open_ = false;
  private readonly lineListeners = new Set<(line: string) => void>();
  private readonly closeListeners = new Set<
    (reason: 'requested' | 'lost', error?: Error) => void
  >();
  private chain: Promise<void> = Promise.resolve();
  private unsubscribe: Unsubscribe | null = null;
  private reportWcoCountdown = 0;

  constructor(readonly sim: SimulatedMachineAdapter) {}

  get isOpen(): boolean {
    return this.open_;
  }

  async open(): Promise<void> {
    this.unsubscribe = this.sim.subscribe((e) => {
      switch (e.type) {
        case 'reset':
          this.reportWcoCountdown = 0;
          this.send("Grbl 1.1h ['$' for help]");
          break;
        case 'message':
          if (!e.text.startsWith('[SIM]')) this.send(`[MSG:${e.text}]`);
          break;
        case 'alarm':
          this.send(`ALARM:${e.code}`);
          break;
        case 'status':
          this.send(this.formatStatus(e.status));
          break;
        case 'disconnected':
          if (e.reason === 'lost') {
            this.open_ = false;
            for (const l of this.closeListeners) l('lost');
          }
          break;
      }
    });
    await this.sim.connect();
    this.open_ = true;
  }

  async close(): Promise<void> {
    this.open_ = false;
    this.unsubscribe?.();
    this.unsubscribe = null;
    await this.sim.disconnect().catch(() => undefined);
    for (const l of this.closeListeners) l('requested');
  }

  writeLine(line: string): void {
    // GRBL executes lines in order; responses must be in order too.
    this.chain = this.chain.then(() => this.execute(line.trim()));
  }

  writeRealtime(byte: number): void {
    switch (byte) {
      case 0x3f:
        this.sim.requestStatus();
        break;
      case 0x21:
        this.sim.feedHold();
        break;
      case 0x7e:
        this.sim.cycleStart();
        break;
      case 0x18:
        this.chain = Promise.resolve();
        this.sim.softReset();
        break;
      case 0x85:
        this.sim.jogCancel();
        break;
      case 0x90:
        this.sim.feedOverride('reset');
        break;
      case 0x91:
        this.sim.feedOverride('coarse+');
        break;
      case 0x92:
        this.sim.feedOverride('coarse-');
        break;
      case 0x93:
        this.sim.feedOverride('fine+');
        break;
      case 0x94:
        this.sim.feedOverride('fine-');
        break;
    }
  }

  onLine(listener: (line: string) => void): Unsubscribe {
    this.lineListeners.add(listener);
    return () => this.lineListeners.delete(listener);
  }

  onClose(listener: (reason: 'requested' | 'lost', error?: Error) => void): Unsubscribe {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  private async execute(line: string): Promise<void> {
    if (!this.open_) return;
    try {
      const upper = line.toUpperCase();
      if (upper === '$H') {
        await this.sim.home();
      } else if (upper === '$X') {
        await this.sim.unlock();
      } else if (upper.startsWith('$J=')) {
        await this.sim.jog(parseJog(line.slice(3)));
      } else if (/^G10\s*L20?\b/i.test(line)) {
        await this.sim.setWorkOffset(parseG10(line));
      } else if (/^(G91\s*)?G38\.2/i.test(line)) {
        // Envisix sends incremental probes ("G91 G38.2 X-15 F50").
        const m = /G38\.2\s*([XYZ])\s*([-+]?[\d.]+)/i.exec(line);
        const axis = (m?.[1]?.toUpperCase() ?? 'Z') as 'X' | 'Y' | 'Z';
        const travel = Number(m?.[2]);
        const feed = Number(/F\s*([\d.]+)/i.exec(line)?.[1]);
        const r = await this.sim.probe({ axis, travelMm: travel, feedRateMmPerMin: feed });
        this.send(`[PRB:${vec(r.position)}:1]`);
      } else if (upper.startsWith('$')) {
        for (const l of await this.sim.sendLine(line)) this.send(l);
      } else {
        this.sim.acceptLine(line);
      }
      this.send('ok');
    } catch (err) {
      if (err instanceof AdapterCommandError && err.kind === 'error') {
        this.send(`error:${err.code ?? 20}`);
      }
      // Alarms and resets are reported through sim events (ALARM:n / banner), without ok.
    }
  }

  private formatStatus(s: MachineStatus): string {
    const state = s.subState !== undefined ? `${s.activeState}:${s.subState}` : s.activeState;
    const fields = [
      state,
      `MPos:${vec(s.mpos)}`,
      `FS:${Math.round(s.feedRate)},${Math.round(s.spindleSpeed)}`,
    ];
    const pins = `${s.pins.limitX ? 'X' : ''}${s.pins.limitY ? 'Y' : ''}${s.pins.limitZ ? 'Z' : ''}${s.pins.probe ? 'P' : ''}`;
    if (pins) fields.push(`Pn:${pins}`);
    // Like GRBL: WCO only every few reports, overrides likewise.
    if (this.reportWcoCountdown <= 0) {
      fields.push(`WCO:${vec(s.wco)}`);
      fields.push(`Ov:${s.overrides.feed},${s.overrides.rapid},${s.overrides.spindle}`);
      this.reportWcoCountdown = 10;
    } else {
      this.reportWcoCountdown--;
    }
    return `<${fields.join('|')}>`;
  }

  /** Forces WCO into the next status report (GRBL does this after offsets change). */
  private send(line: string): void {
    if (line === 'ok') this.reportWcoCountdown = 0;
    for (const l of this.lineListeners) l(line);
  }
}

function axes(text: string): Partial<Record<'X' | 'Y' | 'Z', number>> {
  const out: Partial<Record<'X' | 'Y' | 'Z', number>> = {};
  for (const m of text.matchAll(/([XYZ])\s*([-+]?[\d.]+)/gi)) {
    out[(m[1] ?? 'X').toUpperCase() as 'X' | 'Y' | 'Z'] = Number(m[2]);
  }
  return out;
}

function parseJog(body: string) {
  const feed = Number(/F\s*([\d.]+)/i.exec(body)?.[1]);
  const values = axes(body.replace(/G\d+(\.\d+)?/gi, '').replace(/F\s*[\d.]+/i, ''));
  if (!(feed > 0)) throw new AdapterCommandError('Jog feed missing', 'error', 22);
  return /G53/i.test(body)
    ? { machineTarget: values, feedRateMmPerMin: feed }
    : { distance: values, feedRateMmPerMin: feed };
}

function parseG10(line: string): WorkOffsetRequest {
  const p = Number(/P\s*(\d)/i.exec(line)?.[1] ?? '1');
  const wcs = WCS[p - 1] ?? 'G54';
  // L20: the current position gets these work coordinates. L2: the origin lies at these machine
  // coordinates.
  const mode = /L20\b/i.test(line) ? 'here' : 'machine';
  return { wcs, mode, values: axes(line.replace(/G10|L20|L2\b|P\s*\d/gi, '')) };
}
