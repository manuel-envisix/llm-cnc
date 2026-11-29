export type TimerHandle = { readonly id: number };

/**
 * Time source for everything that waits: status polling, watchdogs, simulated motion.
 * Real adapters use `SystemClock`; the simulator and tests use `VirtualClock`.
 */
export interface SimulationClock {
  /** Milliseconds since an arbitrary epoch. */
  now(): number;
  setTimeout(callback: () => void, delayMs: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
  setInterval(callback: () => void, intervalMs: number): TimerHandle;
  clearInterval(handle: TimerHandle): void;
}

export class SystemClock implements SimulationClock {
  private next = 1;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();

  now(): number {
    return performance.now();
  }
  setTimeout(callback: () => void, delayMs: number): TimerHandle {
    const id = this.next++;
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        callback();
      }, delayMs),
    );
    return { id };
  }
  clearTimeout(handle: TimerHandle): void {
    const t = this.timers.get(handle.id);
    if (t !== undefined) clearTimeout(t);
    this.timers.delete(handle.id);
  }
  setInterval(callback: () => void, intervalMs: number): TimerHandle {
    const id = this.next++;
    this.timers.set(id, setInterval(callback, intervalMs));
    return { id };
  }
  clearInterval(handle: TimerHandle): void {
    const t = this.timers.get(handle.id);
    if (t !== undefined) clearInterval(t);
    this.timers.delete(handle.id);
  }
}

interface VirtualTimer {
  id: number;
  due: number;
  interval: number | null;
  callback: () => void;
  seq: number;
}

const flushMicrotasks = () =>
  new Promise<void>((resolve) => {
    if (typeof setImmediate === 'function') setImmediate(resolve);
    else setTimeout(resolve, 0);
  });

/**
 * Deterministic clock: time only moves when `advance` is called. Timers fire in due order
 * (ties in creation order). Tests never wait for real machining durations.
 */
export class VirtualClock implements SimulationClock {
  private time = 0;
  private nextId = 1;
  private seq = 0;
  private readonly timers = new Map<number, VirtualTimer>();

  now(): number {
    return this.time;
  }
  setTimeout(callback: () => void, delayMs: number): TimerHandle {
    return this.add(callback, delayMs, null);
  }
  clearTimeout(handle: TimerHandle): void {
    this.timers.delete(handle.id);
  }
  setInterval(callback: () => void, intervalMs: number): TimerHandle {
    return this.add(callback, intervalMs, Math.max(1, intervalMs));
  }
  clearInterval(handle: TimerHandle): void {
    this.timers.delete(handle.id);
  }

  get pendingTimers(): number {
    return this.timers.size;
  }

  /** Advances time synchronously, firing due timers. */
  advance(ms: number): void {
    const target = this.time + ms;
    for (let t = this.nextDue(target); t; t = this.nextDue(target)) this.fire(t);
    this.time = target;
  }

  /**
   * Advances time and lets promise continuations run between timers, so async code driven by
   * the clock (adapter commands) progresses as it would in real time.
   */
  async advanceAsync(ms: number): Promise<void> {
    const target = this.time + ms;
    await flushMicrotasks();
    for (let t = this.nextDue(target); t; t = this.nextDue(target)) {
      this.fire(t);
      await flushMicrotasks();
    }
    this.time = target;
    await flushMicrotasks();
  }

  private add(callback: () => void, delayMs: number, interval: number | null): TimerHandle {
    const id = this.nextId++;
    this.timers.set(id, {
      id,
      due: this.time + Math.max(0, delayMs),
      interval,
      callback,
      seq: this.seq++,
    });
    return { id };
  }

  private nextDue(limit: number): VirtualTimer | undefined {
    let best: VirtualTimer | undefined;
    for (const t of this.timers.values()) {
      if (t.due > limit) continue;
      if (!best || t.due < best.due || (t.due === best.due && t.seq < best.seq)) best = t;
    }
    return best;
  }

  private fire(timer: VirtualTimer): void {
    this.time = timer.due;
    if (timer.interval === null) {
      this.timers.delete(timer.id);
    } else {
      timer.due += timer.interval;
      timer.seq = this.seq++;
    }
    timer.callback();
  }
}
