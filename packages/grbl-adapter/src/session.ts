import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import {
  GRBL_REALTIME,
  type MachineTransport,
  type SimulationClock,
  type Unsubscribe,
} from '@envisix/machine-core';

/**
 * GRBL session recording (B-10): everything that crosses a transport, with timestamps, as JSON
 * Lines. The first line is a header; each further line is one event:
 *
 *   open / open-error       the host opened the port (or failed to)
 *   tx  d: line              a line the host sent
 *   rt  d: byte              a real-time byte the host sent (status polls `?` are not recorded)
 *   rx  d: line              a line from the controller (responses, status reports, alarms, …)
 *   close reason: requested  the host closed the port
 *   close reason: lost       the connection dropped
 *
 * `t` is milliseconds since the recording started.
 */
export const GRBL_SESSION_FORMAT = 'envisix-grbl-session';

export interface GrblSessionHeader {
  format: typeof GRBL_SESSION_FORMAT;
  version: 1;
  startedAt: string;
  transport: string;
  note?: string;
}

export type GrblSessionEvent =
  | { t: number; k: 'open' }
  | { t: number; k: 'open-error'; error: string }
  | { t: number; k: 'tx'; d: string }
  | { t: number; k: 'rt'; d: number }
  | { t: number; k: 'rx'; d: string }
  | { t: number; k: 'close'; reason: 'requested' | 'lost'; error?: string };

export interface GrblSession {
  header: GrblSessionHeader;
  events: GrblSessionEvent[];
}

export interface GrblSessionSink {
  header(header: GrblSessionHeader): void;
  event(event: GrblSessionEvent): void;
  close?(): void;
}

/** Keeps a session in memory (tests, diagnostics). */
export class MemorySessionSink implements GrblSessionSink {
  session: GrblSession | null = null;
  header(header: GrblSessionHeader): void {
    this.session = { header, events: [] };
  }
  event(event: GrblSessionEvent): void {
    this.session?.events.push(event);
  }
  toJsonl(): string {
    return this.session ? toJsonl(this.session) : '';
  }
}

/**
 * Appends a session to `<dir>/grbl-<timestamp>.jsonl`; the file is created on first use. Writes
 * are synchronous so a crash or power cut keeps everything up to the last line.
 */
export function fileSessionSink(dir: string): GrblSessionSink & { readonly path: string | null } {
  let fd: number | null = null;
  let path: string | null = null;
  const write = (value: unknown) => {
    if (fd !== null) writeSync(fd, `${JSON.stringify(value)}\n`);
  };
  return {
    get path() {
      return path;
    },
    header(header) {
      mkdirSync(dir, { recursive: true });
      const stamp = header.startedAt.replace(/[:.]/g, '-');
      path = join(dir, `grbl-${stamp}.jsonl`);
      fd = openSync(path, 'a');
      write(header);
    },
    event: write,
    close() {
      if (fd !== null) closeSync(fd);
      fd = null;
    },
  };
}

export function toJsonl(session: GrblSession): string {
  return [session.header, ...session.events].map((v) => JSON.stringify(v)).join('\n') + '\n';
}

export function parseSession(text: string): GrblSession {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const header = JSON.parse(lines[0] ?? '{}') as GrblSessionHeader;
  if (header.format !== GRBL_SESSION_FORMAT || header.version !== 1) {
    throw new Error('Not an Envisix GRBL session recording');
  }
  return { header, events: lines.slice(1).map((l) => JSON.parse(l) as GrblSessionEvent) };
}

/**
 * Wraps a transport and records its traffic. Behaviour is unchanged: every call goes straight
 * through to the wrapped transport.
 */
export class RecordingTransport implements MachineTransport {
  readonly description: string;
  private started: number | null = null;

  constructor(
    private readonly inner: MachineTransport,
    private readonly sink: GrblSessionSink,
    private readonly clock: Pick<SimulationClock, 'now'>,
  ) {
    this.description = inner.description;
    inner.onLine((line) => this.record({ k: 'rx', d: line }));
    inner.onClose((reason, error) => {
      // A requested close is recorded by close() itself, in order with the host's actions.
      if (reason === 'lost') {
        this.record({ k: 'close', reason, ...(error ? { error: error.message } : {}) });
      }
    });
  }

  get isOpen(): boolean {
    return this.inner.isOpen;
  }

  async open(): Promise<void> {
    // Recorded first: controllers (and the emulator) may greet before open() resolves.
    this.record({ k: 'open' });
    try {
      await this.inner.open();
    } catch (err) {
      this.record({ k: 'open-error', error: (err as Error).message });
      throw err;
    }
  }

  async close(): Promise<void> {
    this.record({ k: 'close', reason: 'requested' });
    await this.inner.close();
  }

  writeLine(line: string): void {
    this.record({ k: 'tx', d: line });
    this.inner.writeLine(line);
  }

  writeRealtime(byte: number): void {
    if (byte !== GRBL_REALTIME.status) this.record({ k: 'rt', d: byte });
    this.inner.writeRealtime(byte);
  }

  onLine(listener: (line: string) => void): Unsubscribe {
    return this.inner.onLine(listener);
  }

  onClose(listener: (reason: 'requested' | 'lost', error?: Error) => void): Unsubscribe {
    return this.inner.onClose(listener);
  }

  /** Ends the recording (flushes the file). */
  finish(): void {
    this.sink.close?.();
  }

  private record(event: DistributiveOmit<GrblSessionEvent, 't'>): void {
    const now = this.clock.now();
    if (this.started === null) {
      this.started = now;
      this.sink.header({
        format: GRBL_SESSION_FORMAT,
        version: 1,
        startedAt: new Date().toISOString(),
        transport: this.inner.description,
      });
    }
    this.sink.event({
      t: Math.round((now - this.started) * 10) / 10,
      ...event,
    } as GrblSessionEvent);
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Something the host did that the recording did not expect. */
export interface ReplayDivergence {
  index: number;
  expected: string;
  actual: string;
}

type Outgoing =
  | { kind: 'open' }
  | { kind: 'tx'; line: string }
  | { kind: 'rt'; byte: number }
  | {
      kind: 'close';
    };

interface Incoming {
  /** Delivered once the host performed this many outgoing events. */
  after: number;
  /** Delay after the later of that outgoing event and the previous delivery, ms. */
  delayMs: number;
  event: Extract<GrblSessionEvent, { k: 'rx' } | { k: 'close' } | { k: 'open-error' }>;
}

const describeOutgoing = (o: Outgoing | undefined): string =>
  !o
    ? 'end of recording'
    : o.kind === 'tx'
      ? `line "${o.line}"`
      : o.kind === 'rt'
        ? `real-time byte 0x${o.byte.toString(16)}`
        : o.kind;

/**
 * Plays a recorded session back as if it were the controller (tests without hardware). The host
 * must send the recorded lines and real-time bytes in order; replies are delivered once the
 * command they answer was sent (`ok`/`error` answer the tx lines in order, as GRBL does) with the
 * recorded delays. Status polls are answered with the latest recorded status report, so a
 * different polling rate does not matter. Deviations are collected in `divergences`.
 */
export class ReplayTransport implements MachineTransport {
  readonly description: string;
  readonly divergences: ReplayDivergence[] = [];
  private readonly outgoing: Outgoing[] = [];
  private readonly incoming: Incoming[] = [];
  private readonly statusLines: { index: number; line: string }[] = [];
  private sent = 0;
  private readonly sentAt: number[] = [];
  private cursor = 0;
  private lastDelivery = 0;
  private status: string | null = null;
  private open_ = false;
  private timer: unknown = null;
  private readonly lineListeners = new Set<(line: string) => void>();
  private readonly closeListeners = new Set<
    (reason: 'requested' | 'lost', error?: Error) => void
  >();

  constructor(
    session: GrblSession,
    private readonly clock: SimulationClock,
  ) {
    this.description = `replay of ${session.header.transport}`;
    let lastOutT = 0;
    let lastInT = 0;
    const outT: number[] = [0];
    const txIndex: number[] = []; // outgoing count at each tx, for ok/error pairing
    let answered = 0;
    for (const e of session.events) {
      if (
        e.k === 'open' ||
        e.k === 'tx' ||
        e.k === 'rt' ||
        (e.k === 'close' && e.reason === 'requested')
      ) {
        this.outgoing.push(
          e.k === 'tx'
            ? { kind: 'tx', line: e.d }
            : e.k === 'rt'
              ? { kind: 'rt', byte: e.d }
              : { kind: e.k === 'open' ? 'open' : 'close' },
        );
        if (e.k === 'tx') txIndex.push(this.outgoing.length);
        lastOutT = e.t;
        outT.push(e.t);
        continue;
      }
      if (e.k === 'open-error') {
        this.incoming.push({ after: this.outgoing.length, delayMs: 0, event: e });
        continue;
      }
      if (e.k === 'rx' && e.d.startsWith('<')) {
        this.statusLines.push({ index: this.incoming.length, line: e.d });
      }
      // GRBL answers each line with exactly one ok/error, in order.
      const isAnswer = e.k === 'rx' && (e.d === 'ok' || e.d.startsWith('error:'));
      const after = isAnswer ? (txIndex[answered++] ?? this.outgoing.length) : this.outgoing.length;
      const reference = Math.max(outT[after] ?? lastOutT, lastInT);
      this.incoming.push({ after, delayMs: Math.max(0, e.t - reference), event: e });
      lastInT = e.t;
    }
  }

  get isOpen(): boolean {
    return this.open_;
  }

  /** Outgoing events the host has not sent yet. */
  get remaining(): number {
    return this.outgoing.length - this.sent;
  }

  /** Next event the recording expects from the host (for generic replay drivers). */
  peekOutgoing(): Outgoing | undefined {
    return this.outgoing[this.sent];
  }

  /** Incoming events not delivered yet. */
  get pending(): number {
    return this.incoming.length - this.cursor;
  }

  async open(): Promise<void> {
    this.open_ = true;
    this.expect({ kind: 'open' });
    const failure = this.incoming[this.cursor];
    if (failure?.event.k === 'open-error' && failure.after <= this.sent) {
      this.cursor++;
      this.open_ = false;
      throw new Error(failure.event.error);
    }
  }

  async close(): Promise<void> {
    if (!this.open_) return;
    this.expect({ kind: 'close' });
    this.open_ = false;
    for (const l of this.closeListeners) l('requested');
  }

  writeLine(line: string): void {
    this.expect({ kind: 'tx', line });
  }

  writeRealtime(byte: number): void {
    if (byte === GRBL_REALTIME.status) {
      const reply = this.status ?? this.statusLines.find((s) => s.index >= this.cursor)?.line;
      if (reply) this.clock.setTimeout(() => this.deliverLine(reply), 5);
      return;
    }
    this.expect({ kind: 'rt', byte });
  }

  onLine(listener: (line: string) => void): Unsubscribe {
    this.lineListeners.add(listener);
    return () => this.lineListeners.delete(listener);
  }

  onClose(listener: (reason: 'requested' | 'lost', error?: Error) => void): Unsubscribe {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  private expect(actual: Outgoing): void {
    const expected = this.outgoing[this.sent];
    const same =
      expected?.kind === actual.kind &&
      (actual.kind !== 'tx' || (expected as { line: string }).line === actual.line) &&
      (actual.kind !== 'rt' || (expected as { byte: number }).byte === actual.byte);
    if (!same) {
      this.divergences.push({
        index: this.sent,
        expected: describeOutgoing(expected),
        actual: describeOutgoing(actual),
      });
      return;
    }
    this.sent++;
    this.sentAt[this.sent] = this.clock.now();
    this.pump();
  }

  /** Delivers every incoming event whose command was sent and whose delay has passed. */
  private pump(): void {
    if (this.timer !== null) return;
    const next = this.incoming[this.cursor];
    if (!next || next.after > this.sent) return;
    if (next.event.k === 'open-error') return; // handled by open()
    const due = Math.max(this.sentAt[next.after] ?? 0, this.lastDelivery) + next.delayMs;
    const wait = due - this.clock.now();
    if (wait > 0) {
      this.timer = this.clock.setTimeout(() => {
        this.timer = null;
        this.pump();
      }, wait);
      return;
    }
    this.cursor++;
    this.lastDelivery = this.clock.now();
    const e = next.event;
    if (e.k === 'close') {
      this.open_ = false;
      for (const l of this.closeListeners) l('lost', e.error ? new Error(e.error) : undefined);
    } else if (e.d.startsWith('<')) {
      this.status = e.d; // status reports only answer polls
    } else {
      this.deliverLine(e.d);
    }
    this.pump();
  }

  private deliverLine(line: string): void {
    if (!this.open_) return;
    for (const l of this.lineListeners) l(line);
  }
}

/**
 * Drives a replay with nothing but the recording: each outgoing event is re-issued through the
 * adapter's public API (connect, sendLine, real-time commands, disconnect), so any recorded
 * session — e.g. one from the real machine — can be replayed in a test. `advance` moves the
 * test clock.
 */
export async function driveReplay(
  adapter: {
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    sendLine(line: string): Promise<string[]>;
    feedHold(): void;
    cycleStart(): void;
    jogCancel(): void;
    softReset(): void;
  },
  transport: ReplayTransport,
  advance: (ms: number) => Promise<void>,
  options: { stepMs?: number; maxWaitMs?: number } = {},
): Promise<{ errors: string[] }> {
  const stepMs = options.stepMs ?? 50;
  const maxWaitMs = options.maxWaitMs ?? 600_000;
  const errors: string[] = [];
  for (let next = transport.peekOutgoing(); next; next = transport.peekOutgoing()) {
    const before = transport.remaining;
    let done = false;
    const settle = (p: Promise<unknown>) =>
      p.then(
        () => (done = true),
        (err: Error) => {
          errors.push(err.message);
          done = true;
        },
      );
    if (next.kind === 'open') settle(adapter.connect());
    else if (next.kind === 'close') settle(adapter.disconnect());
    else if (next.kind === 'tx') settle(adapter.sendLine(next.line));
    else {
      const rt: Record<number, () => void> = {
        [GRBL_REALTIME.feedHold]: () => adapter.feedHold(),
        [GRBL_REALTIME.cycleStart]: () => adapter.cycleStart(),
        [GRBL_REALTIME.jogCancel]: () => adapter.jogCancel(),
        [GRBL_REALTIME.softReset]: () => adapter.softReset(),
      };
      const send = rt[next.byte];
      if (!send)
        throw new Error(`Replay driver cannot send real-time byte 0x${next.byte.toString(16)}`);
      send();
      done = true;
    }
    for (let waited = 0; !done && waited < maxWaitMs; waited += stepMs) await advance(stepMs);
    if (transport.remaining === before && transport.divergences.length > 0) break;
  }
  // Let trailing replies (alarms, connection loss) arrive.
  for (let i = 0; i < 100 && transport.pending > 0; i++) await advance(stepMs);
  return { errors };
}
