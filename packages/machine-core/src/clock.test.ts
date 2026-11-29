import { describe, expect, it } from 'vitest';
import { VirtualClock } from './clock.ts';

describe('VirtualClock', () => {
  it('fires timers in due order, ties in creation order', () => {
    const clock = new VirtualClock();
    const fired: string[] = [];
    clock.setTimeout(() => fired.push('b'), 20);
    clock.setTimeout(() => fired.push('a1'), 10);
    clock.setTimeout(() => fired.push('a2'), 10);
    clock.advance(15);
    expect(fired).toEqual(['a1', 'a2']);
    expect(clock.now()).toBe(15);
    clock.advance(5);
    expect(fired).toEqual(['a1', 'a2', 'b']);
  });

  it('repeats intervals and supports clearing', () => {
    const clock = new VirtualClock();
    let n = 0;
    const h = clock.setInterval(() => n++, 100);
    clock.advance(350);
    expect(n).toBe(3);
    clock.clearInterval(h);
    clock.advance(1000);
    expect(n).toBe(3);
    expect(clock.pendingTimers).toBe(0);
  });

  it('lets promise continuations schedule further timers during advanceAsync', async () => {
    const clock = new VirtualClock();
    const wait = (ms: number) => new Promise<void>((r) => clock.setTimeout(r, ms));
    const log: number[] = [];
    const task = (async () => {
      await wait(100);
      log.push(clock.now());
      await wait(100);
      log.push(clock.now());
    })();
    await clock.advanceAsync(250);
    await task;
    expect(log).toEqual([100, 200]);
  });
});
