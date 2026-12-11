import {
  AdapterCommandError,
  GRBL_REALTIME,
  type AdapterEvent,
  type AdapterListener,
  type FeedOverrideStep,
  type GrblSettings,
  type JogRequest,
  type MachineAdapter,
  type MachineTransport,
  type ProbeCycleResult,
  type ProbeRequest,
  type SimulationClock,
  type TimerHandle,
  type Unsubscribe,
  type WorkOffsetRequest,
} from '@envisix/machine-core';
import type { Vec3 } from '@envisix/shared';
import {
  cleanLine,
  formatAxes,
  GRBL_ALARMS,
  GRBL_ERRORS,
  parseLine,
  toMachineStatus,
  type GrblLine,
} from './protocol.ts';

/** GRBL's serial RX buffer; character counting keeps the sum of unacknowledged bytes below it. */
const RX_BUFFER_SIZE = 128;
const WCS_P: Record<WorkOffsetRequest['wcs'], number> = {
  G54: 1,
  G55: 2,
  G56: 3,
  G57: 4,
  G58: 5,
  G59: 6,
};

interface Pending {
  line: string;
  bytes: number;
  collect: string[];
  resolve: (lines: string[]) => void;
  reject: (err: Error) => void;
  /** Index into the streamed program (original line number - 1). */
  streamIndex?: number;
}

interface StreamState {
  /** Original line numbers (1-based) per transmitted entry, in order. */
  totalLines: number;
  remaining: number;
  completedLines: number;
  allSent: boolean;
  waitingForIdle: boolean;
  resolve: () => void;
  reject: (err: Error) => void;
}

/** Status query interval while connecting. */
const CONNECT_POLL_MS = 250;
/** After a status-only answer, how long a banner may still arrive as part of connecting. */
const BANNER_GRACE_MS = 500;

export interface GrblAdapterOptions {
  transport: MachineTransport;
  clock: SimulationClock;
  description?: string;
  /** Wait for the GRBL banner after opening the port (covers bootloader delay). Default 4000 ms. */
  bannerTimeoutMs?: number;
}

/**
 * GRBL 1.1 adapter speaking the serial protocol directly over a `MachineTransport`: character-
 * counting streaming, real-time commands, status/alarm/error parsing. Used for physical machines
 * (serial transport) and, in tests, against the digital twin through a line-level emulator.
 *
 * Never sends M6 or `$` commands from programs. Errors during streaming feed-hold the machine.
 */
export class GrblMachineAdapter implements MachineAdapter {
  readonly kind = 'grbl' as const;
  readonly description: string;

  private readonly transport: MachineTransport;
  private readonly clock: SimulationClock;
  private readonly bannerTimeoutMs: number;
  private readonly listeners = new Set<AdapterListener>();
  private readonly subscriptions: Unsubscribe[] = [];

  private connected = false;
  private closingRequested = false;
  private outbound: Pending[] = [];
  private inFlight: Pending[] = [];
  private streamState: StreamState | null = null;
  private lastWco: Vec3 = { x: 0, y: 0, z: 0 };
  /** Last reported overrides; GRBL includes Ov only every 10 to 20 status reports. */
  private lastOverrides = { feed: 100, rapid: 100, spindle: 100 };
  private lastProbe: { position: Vec3; success: boolean } | null = null;
  private bannerWaiter: (() => void) | null = null;
  private lastActiveState = '';

  constructor(options: GrblAdapterOptions) {
    this.transport = options.transport;
    this.clock = options.clock;
    this.description = options.description ?? `GRBL via ${options.transport.description}`;
    this.bannerTimeoutMs = options.bannerTimeoutMs ?? 4000;
  }

  subscribe(listener: AdapterListener): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ---- lifecycle --------------------------------------------------------------------------

  async connect(): Promise<void> {
    if (this.connected) throw new AdapterCommandError('Already connected', 'error');
    this.closingRequested = false;
    this.lastOverrides = { feed: 100, rapid: 100, spindle: 100 };
    this.subscriptions.push(
      this.transport.onLine((line) => this.onLine(line)),
      this.transport.onClose((reason) => this.onTransportClose(reason)),
    );
    // Ask for a status report while waiting. A status report proves that GRBL answers, as a
    // banner does. The polling also matters on its own: on some Windows serial setups a reply
    // reaches us only when we write the next byte (measured 2026-12-08; cause not found).
    let poll: TimerHandle | null = null;
    try {
      this.bannerSeen = false;
      this.welcomeSeen = false;
      await this.transport.open();
      this.transport.writeRealtime(GRBL_REALTIME.status);
      poll = this.clock.setInterval(
        () => this.transport.writeRealtime(GRBL_REALTIME.status),
        CONNECT_POLL_MS,
      );
      if (!(await this.waitForBanner(this.bannerTimeoutMs))) {
        // No answer at all: ask GRBL to reset and announce itself.
        this.bannerSeen = false;
        const retry = this.waitForBanner(this.bannerTimeoutMs);
        this.transport.writeRealtime(GRBL_REALTIME.softReset);
        if (!(await retry)) {
          throw new AdapterCommandError(
            'GRBL does not answer (no banner, no status report); check port and baud rate',
            'timeout',
          );
        }
      }
      // GRBL answered with a status report: a banner may still follow (the board reset when
      // the port opened). Taking it now keeps it from reading as a reset after connecting.
      if (!this.welcomeSeen) await this.waitForWelcome(BANNER_GRACE_MS);
    } catch (err) {
      this.cleanupSubscriptions();
      await this.transport.close().catch(() => undefined);
      throw err;
    } finally {
      if (poll) this.clock.clearInterval(poll);
    }
    this.connected = true;
    this.emit({ type: 'connected', firmware: this.firmware });
  }

  async disconnect(): Promise<void> {
    this.closingRequested = true;
    this.failAll(new AdapterCommandError('Disconnected', 'disconnected'));
    this.connected = false;
    await this.transport.close();
    this.cleanupSubscriptions();
    this.emit({ type: 'disconnected', reason: 'requested' });
  }

  // ---- real-time --------------------------------------------------------------------------

  requestStatus(): void {
    if (this.connected) this.transport.writeRealtime(GRBL_REALTIME.status);
  }
  feedHold(): void {
    if (this.connected) this.transport.writeRealtime(GRBL_REALTIME.feedHold);
  }
  cycleStart(): void {
    if (this.connected) this.transport.writeRealtime(GRBL_REALTIME.cycleStart);
  }
  jogCancel(): void {
    if (this.connected) this.transport.writeRealtime(GRBL_REALTIME.jogCancel);
  }
  feedOverride(step: FeedOverrideStep): void {
    if (this.connected) this.transport.writeRealtime(GRBL_REALTIME.feedOverride[step]);
  }
  softReset(): void {
    if (!this.connected) return;
    this.failAll(new AdapterCommandError('Soft reset', 'reset'));
    // GRBL resets the overrides to 100 % on a soft reset.
    this.lastOverrides = { feed: 100, rapid: 100, spindle: 100 };
    this.transport.writeRealtime(GRBL_REALTIME.softReset);
  }

  // ---- queued commands --------------------------------------------------------------------

  async home(): Promise<void> {
    await this.command('$H');
  }

  async unlock(): Promise<void> {
    await this.command('$X');
  }

  async jog(request: JogRequest): Promise<void> {
    if (!(request.feedRateMmPerMin > 0))
      throw new AdapterCommandError('Invalid jog feed', 'error', 2);
    const line = request.machineTarget
      ? `$J=G53 G90 G21 ${formatAxes(request.machineTarget)} F${Math.round(request.feedRateMmPerMin)}`
      : `$J=G91 G21 ${formatAxes(request.distance ?? {})} F${Math.round(request.feedRateMmPerMin)}`;
    await this.command(line);
  }

  async setWorkOffset(request: WorkOffsetRequest): Promise<void> {
    const l = request.mode === 'machine' ? 'L2' : 'L20';
    await this.command(`G10 ${l} P${WCS_P[request.wcs]} ${formatAxes(request.values)}`);
  }

  async readSettings(): Promise<GrblSettings> {
    const lines = await this.command('$$');
    const settings: Record<number, number> = {};
    for (const l of lines) {
      const parsed = parseLine(l);
      if (parsed.kind === 'setting') settings[parsed.id] = parsed.value;
    }
    return settings;
  }

  async sendLine(line: string): Promise<string[]> {
    const text = line.trim();
    if (/\bM0*6\b/i.test(cleanLine(text))) {
      throw new AdapterCommandError(
        'M6 is not supported by GRBL; use the guided tool change',
        'error',
        20,
      );
    }
    return this.command(text);
  }

  async probe(request: ProbeRequest): Promise<ProbeCycleResult> {
    this.lastProbe = null;
    // G91: the travel is relative to the current position. In the default G90 a "Z-30" would be an
    // absolute work Z, i.e. an unbounded plunge if the probe misses. Restore G90 afterwards.
    try {
      await this.command(
        `G91 G38.2 ${request.axis}${request.travelMm.toFixed(3)} F${Math.round(request.feedRateMmPerMin)}`,
      );
    } finally {
      if (this.connected) await this.command('G90').catch(() => undefined);
    }
    const probe = this.lastProbe as { position: Vec3; success: boolean } | null;
    if (!probe || !probe.success) {
      throw new AdapterCommandError('Probe did not trigger', 'alarm', 5);
    }
    return { position: probe.position };
  }

  stream(program: readonly string[]): Promise<void> {
    if (!this.connected)
      return Promise.reject(new AdapterCommandError('Not connected', 'not-connected'));
    if (this.streamState)
      return Promise.reject(new AdapterCommandError('Already streaming', 'error', 8));
    const entries: { index: number; text: string }[] = [];
    for (const [index, raw] of program.entries()) {
      const text = cleanLine(raw);
      if (!text) continue;
      if (/\bM0*6\b/i.test(text) || text.startsWith('$')) {
        return Promise.reject(
          new AdapterCommandError(
            `Line ${index + 1} is not allowed in a streamed program: ${text}`,
            'error',
            20,
          ),
        );
      }
      if (text.length + 1 > RX_BUFFER_SIZE - 1) {
        return Promise.reject(
          new AdapterCommandError(`Line ${index + 1} is too long for GRBL`, 'error', 11),
        );
      }
      entries.push({ index, text });
    }
    return new Promise((resolve, reject) => {
      const s: StreamState = {
        totalLines: program.length,
        remaining: entries.length,
        completedLines: 0,
        allSent: false,
        waitingForIdle: false,
        resolve,
        reject,
      };
      this.streamState = s;
      this.emitProgress(null);
      if (entries.length === 0) {
        this.finishStream(null);
        return;
      }
      for (const e of entries) {
        this.outbound.push({
          line: e.text,
          bytes: e.text.length + 1,
          collect: [],
          streamIndex: e.index,
          resolve: () => this.onStreamLineOk(e.index),
          reject: () => undefined,
        });
      }
      s.allSent = true;
      this.pump();
    });
  }

  // ---- internals --------------------------------------------------------------------------

  private firmware = 'Grbl';
  /** GRBL answered while connecting: a banner or a status report. */
  private bannerSeen = false;
  /** The banner itself was received while connecting. */
  private welcomeSeen = false;
  private welcomeWaiter: (() => void) | null = null;

  private command(line: string): Promise<string[]> {
    if (!this.connected)
      return Promise.reject(new AdapterCommandError('Not connected', 'not-connected'));
    return new Promise((resolve, reject) => {
      this.outbound.push({ line, bytes: line.length + 1, collect: [], resolve, reject });
      this.pump();
    });
  }

  /** Character-counting flow control. */
  private pump(): void {
    let used = this.inFlight.reduce((n, p) => n + p.bytes, 0);
    while (this.outbound.length > 0) {
      const next = this.outbound[0];
      if (!next || used + next.bytes > RX_BUFFER_SIZE - 1) break;
      this.outbound.shift();
      this.inFlight.push(next);
      used += next.bytes;
      this.transport.writeLine(next.line);
    }
  }

  private onLine(raw: string): void {
    const parsed: GrblLine = parseLine(raw);
    switch (parsed.kind) {
      case 'ok': {
        const p = this.inFlight.shift();
        p?.resolve(p.collect);
        this.pump();
        return;
      }
      case 'error': {
        const p = this.inFlight.shift();
        const message = `error:${parsed.code} ${GRBL_ERRORS[parsed.code] ?? ''}`.trim();
        this.emit({
          type: 'error',
          code: parsed.code,
          message: p ? `${message} (${p.line})` : message,
        });
        if (p?.streamIndex !== undefined && this.streamState) {
          // Stop deterministically: hold motion, drop unsent lines, fail the job.
          this.transport.writeRealtime(GRBL_REALTIME.feedHold);
          this.outbound = this.outbound.filter((o) => o.streamIndex === undefined);
          this.finishStream(
            new AdapterCommandError(`Line ${p.streamIndex + 1}: ${message}`, 'error', parsed.code),
          );
        } else {
          p?.reject(new AdapterCommandError(message, 'error', parsed.code));
        }
        this.pump();
        return;
      }
      case 'alarm': {
        const message = GRBL_ALARMS[parsed.code] ?? `Alarm ${parsed.code}`;
        this.emit({ type: 'alarm', code: parsed.code, message });
        // GRBL discards its buffers on alarm.
        this.failAll(
          new AdapterCommandError(`ALARM:${parsed.code} ${message}`, 'alarm', parsed.code),
        );
        return;
      }
      case 'welcome': {
        this.firmware = `Grbl ${parsed.version}`;
        this.bannerSeen = true;
        this.welcomeSeen = true;
        if (this.welcomeWaiter) {
          this.welcomeWaiter();
          this.welcomeWaiter = null;
        }
        // Anything in flight was discarded by the reset.
        this.failAll(new AdapterCommandError('Controller reset', 'reset'));
        if (this.bannerWaiter) {
          this.bannerWaiter();
          this.bannerWaiter = null;
        } else if (this.connected) {
          this.emit({ type: 'reset' });
        }
        return;
      }
      case 'status': {
        if (parsed.report.wco) this.lastWco = parsed.report.wco;
        if (parsed.report.overrides) this.lastOverrides = parsed.report.overrides;
        if (!this.connected) {
          // While connecting: GRBL answers, which is all connect() waits for.
          this.bannerSeen = true;
          if (this.bannerWaiter) {
            this.bannerWaiter();
            this.bannerWaiter = null;
          }
          return;
        }
        const status = toMachineStatus(parsed.report, this.lastWco, this.lastOverrides);
        this.lastActiveState = status.activeState;
        this.emit({ type: 'status', status });
        const s = this.streamState;
        if (s?.waitingForIdle && status.activeState === 'Idle' && this.inFlight.length === 0) {
          this.emitProgress(null);
          this.finishStream(null);
        }
        return;
      }
      case 'probe':
        this.lastProbe = { position: parsed.position, success: parsed.success };
        this.inFlight[0]?.collect.push(raw);
        return;
      case 'message':
        this.emit({ type: 'message', text: parsed.text });
        return;
      case 'setting':
      case 'feedback':
      case 'other':
        this.inFlight[0]?.collect.push(raw.trim());
        return;
    }
  }

  private onStreamLineOk(index: number): void {
    const s = this.streamState;
    if (!s) return;
    s.remaining--;
    s.completedLines = Math.max(s.completedLines, index + 1);
    this.emitProgress(index + 2 <= s.totalLines ? index + 2 : null);
    if (s.remaining === 0) {
      // All lines are planned; the job is done when GRBL reports Idle.
      s.waitingForIdle = true;
      this.requestStatus();
    }
  }

  private emitProgress(currentLine: number | null): void {
    const s = this.streamState;
    if (!s) return;
    this.emit({
      type: 'streamProgress',
      progress: {
        totalLines: s.totalLines,
        completedLines:
          s.waitingForIdle && this.lastActiveState === 'Idle' ? s.totalLines : s.completedLines,
        currentLine,
      },
    });
  }

  private finishStream(error: Error | null): void {
    const s = this.streamState;
    if (!s) return;
    this.streamState = null;
    if (error) {
      s.reject(error);
    } else {
      s.completedLines = s.totalLines;
      s.resolve();
    }
  }

  private failAll(err: Error): void {
    const pending = [...this.inFlight, ...this.outbound];
    this.inFlight = [];
    this.outbound = [];
    for (const p of pending) if (p.streamIndex === undefined) p.reject(err);
    this.finishStream(this.streamState ? err : null);
  }

  private onTransportClose(reason: 'requested' | 'lost'): void {
    if (this.closingRequested || reason === 'requested') return;
    this.connected = false;
    this.failAll(new AdapterCommandError('Connection lost', 'disconnected'));
    this.cleanupSubscriptions();
    this.emit({
      type: 'disconnected',
      reason: 'lost',
      message: `${this.transport.description} closed unexpectedly`,
    });
  }

  private waitForWelcome(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = this.clock.setTimeout(() => {
        this.welcomeWaiter = null;
        resolve();
      }, timeoutMs);
      this.welcomeWaiter = () => {
        this.clock.clearTimeout(timer);
        resolve();
      };
    });
  }

  private waitForBanner(timeoutMs: number): Promise<boolean> {
    if (this.bannerSeen) return Promise.resolve(true);
    return new Promise((resolve) => {
      let timer: TimerHandle | null = null;
      this.bannerWaiter = () => {
        if (timer) this.clock.clearTimeout(timer);
        resolve(true);
      };
      timer = this.clock.setTimeout(() => {
        this.bannerWaiter = null;
        resolve(false);
      }, timeoutMs);
    });
  }

  private cleanupSubscriptions(): void {
    for (const u of this.subscriptions.splice(0)) u();
  }

  private emit(event: AdapterEvent): void {
    for (const l of this.listeners) l(event);
  }
}
