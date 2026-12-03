import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronsDown,
  ChevronsUp,
  Keyboard,
  LocateFixed,
  Square,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Panel } from '@/components/panel';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useStore } from '@/state/store';

const AXES = ['x', 'y', 'z'] as const;
const fmt = (v: number | undefined) => (v === undefined ? '—' : v.toFixed(3));

export function PositionPanel() {
  const { state, act, notify } = useStore();
  const s = state?.machine.status;
  const work = s
    ? { x: s.mpos.x - s.wco.x, y: s.mpos.y - s.wco.y, z: s.mpos.z - s.wco.z }
    : undefined;
  const flags = state?.machine.flags;
  const sim = state?.simulation;
  const off = sim?.physicalToMachineOffset;
  const lost =
    off && state?.machine.flags.xyHomed && (Math.abs(off.x) > 0.01 || Math.abs(off.y) > 0.01);

  return (
    <Panel title="Position">
      <table className="w-full font-mono text-sm" data-testid="dro">
        <thead>
          <tr className="text-left text-[11px] text-muted-foreground">
            <th className="font-normal">Axis</th>
            <th className="text-right font-normal">Work</th>
            <th className="text-right font-normal">Machine</th>
          </tr>
        </thead>
        <tbody>
          {AXES.map((a) => (
            <tr key={a}>
              <td className="py-0.5 font-semibold uppercase">
                {a}
                {a === 'z' && !flags?.zReferenced && (
                  <span className="ml-1 text-[10px] text-warn">?</span>
                )}
                {a !== 'z' && !flags?.xyHomed && (
                  <span className="ml-1 text-[10px] text-warn">?</span>
                )}
              </td>
              <td className="text-right text-base tabular-nums">{fmt(work?.[a])}</td>
              <td className="text-right tabular-nums text-muted-foreground">{fmt(s?.mpos[a])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
        <span>F {s ? Math.round(s.feedRate) : 0} mm/min</span>
        <span>Feed ov {s?.overrides.feed ?? 100}%</span>
        <span>Probe {s?.pins.probe ? 'ON' : 'off'}</span>
        <span>
          Limits {s?.pins.limitX ? 'X ' : ''}
          {s?.pins.limitY ? 'Y' : ''}
          {!s?.pins.limitX && !s?.pins.limitY ? '—' : ''}
        </span>
      </div>
      {lost && (
        <p className="mt-1 text-[11px] text-danger">
          Simulated physical position differs from reported position (lost steps).
        </p>
      )}
      <p className="mt-1 text-[11px] text-muted-foreground">
        ? = not referenced. Machine Z is not absolute (no Z switch).
      </p>
      <JogPad
        disabled={!state || !['IDLE', 'CONNECTED_UNKNOWN'].includes(state.machine.state)}
        holdDisabled={
          !state || !['IDLE', 'CONNECTED_UNKNOWN', 'JOGGING'].includes(state.machine.state)
        }
        jogging={state?.machine.state === 'JOGGING'}
        onJog={(d, feed) =>
          act(() => api.action('jog_machine', { distance: d, feedRateMmPerMin: feed }))
        }
        onCancel={() => act(() => api.action('cancel_jog'))}
        onError={(err) => notify('error', err instanceof Error ? err.message : String(err))}
        canGoToZero={Boolean(state?.machine.ready && state.machine.state === 'IDLE')}
        onGoToZero={() => act(() => api.action('go_to_work_zero'))}
      />
    </Panel>
  );
}

/**
 * A press shorter than this jogs one step; a longer one jogs continuously until release (never
 * both). Applies to the jog buttons and, with keyboard jogging on, to the keys.
 */
const HOLD_AFTER_MS = 300;

/**
 * Hold-to-jog: starts a jog on press and keeps it alive every 100 ms; release, leaving the window,
 * hiding the tab or losing focus cancels it. If the keep-alives stop for any other reason (frozen
 * browser, network), the server's dead-man stops the jog after 350 ms.
 */
function useHoldJog(onErrorProp: (err: unknown) => void) {
  const active = useRef<number | null>(null);
  // Stable callbacks: effects that depend on them must not re-run (and cancel the jog) on every
  // status update.
  const onErrorRef = useRef(onErrorProp);
  useEffect(() => {
    onErrorRef.current = onErrorProp;
  });
  const stop = useCallback(() => {
    if (active.current === null) return;
    window.clearInterval(active.current);
    active.current = null;
    void api.action('cancel_jog').catch(() => undefined);
  }, []);
  const start = useCallback(
    (axis: 'X' | 'Y' | 'Z', direction: 1 | -1, feed: number) => {
      if (active.current !== null) return;
      active.current = window.setInterval(
        () => void api.action('jog_hold_keepalive').catch(() => undefined),
        100,
      );
      api.action('jog_hold_start', { axis, direction, feedRateMmPerMin: feed }).catch((err) => {
        stop();
        onErrorRef.current(err);
      });
    },
    [stop],
  );
  useEffect(() => {
    const release = () => stop();
    const hidden = () => {
      if (document.visibilityState !== 'visible') stop();
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', hidden);
      stop();
    };
  }, [stop]);
  return useMemo(() => ({ start, stop }), [start, stop]);
}

/** A jog button or key being held. */
interface JogPress {
  axis: 'X' | 'Y' | 'Z';
  sign: 1 | -1;
  /** Pending until the press turns into a continuous jog (null = holding). */
  timer: number | null;
  frame: number | null;
}

/** Keyboard jogging (opt-in): arrows move X/Y, Page Up/Down move Z. */
const JOG_KEYS: Record<string, ['X' | 'Y' | 'Z', 1 | -1]> = {
  ArrowLeft: ['X', -1],
  ArrowRight: ['X', 1],
  ArrowUp: ['Y', 1],
  ArrowDown: ['Y', -1],
  PageUp: ['Z', 1],
  PageDown: ['Z', -1],
};

/** Keys typed into a form field or an embedded frame never jog. */
const typingTarget = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA', 'IFRAME'].includes(t.tagName));

function JogPad({
  disabled,
  holdDisabled,
  jogging,
  onJog,
  onCancel,
  onError,
  canGoToZero,
  onGoToZero,
}: {
  disabled: boolean;
  holdDisabled: boolean;
  jogging: boolean;
  onJog: (d: Record<string, number>, feed: number) => void;
  onCancel: () => void;
  onError: (err: unknown) => void;
  canGoToZero: boolean;
  onGoToZero: () => void;
}) {
  const [step, setStep] = useState(10);
  const [feed, setFeed] = useState(1000);
  const [keys, setKeys] = useState(false);
  const hold = useHoldJog(onError);
  const feedFor = (axis: 'X' | 'Y' | 'Z') => (axis === 'Z' ? Math.min(feed, 250) : feed);

  // Latest values for timers and the window key listener without re-subscribing on every render.
  const live = useRef({ disabled, holdDisabled, jogging, step, feedFor, onJog, onCancel });
  useEffect(() => {
    live.current = { disabled, holdDisabled, jogging, step, feedFor, onJog, onCancel };
  });

  /** The press in progress; `timer` is pending until it turns into a continuous jog. */
  const press = useRef<JogPress | null>(null);
  const pressStart = useCallback(
    (axis: 'X' | 'Y' | 'Z', sign: 1 | -1) => {
      if (press.current) return; // one press at a time
      const p: JogPress = { axis, sign, timer: null, frame: null };
      p.timer = window.setTimeout(() => {
        // On a busy page the release may already be queued: input is handled before the next
        // frame, so only a press that is still held then becomes a continuous jog.
        p.frame = window.requestAnimationFrame(() => {
          if (press.current !== p) return;
          p.timer = null;
          const l = live.current;
          if (!l.holdDisabled) hold.start(axis, sign, l.feedFor(axis));
        });
      }, HOLD_AFTER_MS);
      press.current = p;
    },
    [hold],
  );
  /** Release: a short press jogs one step, a long one stops. `cancel` never starts a step. */
  const pressEnd = useCallback(
    (cancel = false) => {
      const p = press.current;
      if (!p) return;
      press.current = null;
      if (p.timer !== null) {
        window.clearTimeout(p.timer);
        if (p.frame !== null) window.cancelAnimationFrame(p.frame);
        const l = live.current;
        if (!cancel && !l.disabled) l.onJog({ [p.axis]: p.sign * l.step }, l.feedFor(p.axis));
      } else {
        hold.stop();
      }
    },
    [hold],
  );
  useEffect(() => {
    const cancel = () => pressEnd(true);
    const hidden = () => {
      if (document.visibilityState !== 'visible') cancel();
    };
    // A release anywhere ends the press (the button's own pointerup runs first and steps).
    window.addEventListener('pointerup', cancel);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pointerup', cancel);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', hidden);
      cancel();
    };
  }, [pressEnd]);

  useEffect(() => {
    if (!keys) return;
    const down = (e: KeyboardEvent) => {
      const l = live.current;
      if (e.key === 'Escape' && l.jogging) {
        e.preventDefault();
        pressEnd(true);
        l.onCancel();
        return;
      }
      const mapped = JOG_KEYS[e.key];
      if (!mapped || e.altKey || e.ctrlKey || e.metaKey || typingTarget(e.target)) return;
      e.preventDefault();
      // Auto-repeat never queues steps: the press itself turns into a continuous jog.
      if (e.repeat) return;
      pressStart(mapped[0], mapped[1]);
    };
    const up = (e: KeyboardEvent) => {
      if (JOG_KEYS[e.key]) pressEnd();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      pressEnd(true);
    };
  }, [keys, pressStart, pressEnd]);

  /** Props of a jog button: click = one step, press and hold = move until released. */
  const jogButton = (axis: 'X' | 'Y' | 'Z', sign: 1 | -1) => ({
    disabled: holdDisabled,
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Pointer already gone (or synthetic): the window-level release still ends the press.
      }
      pressStart(axis, sign);
    },
    onPointerUp: () => pressEnd(),
    onPointerCancel: () => pressEnd(true),
    // Fires after pointerup too; by then the press has ended.
    onLostPointerCapture: () => pressEnd(true),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onKeyDown: (e: React.KeyboardEvent) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
        e.preventDefault();
        pressStart(axis, sign);
      }
    },
    onKeyUp: (e: React.KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') pressEnd();
    },
    onBlur: () => pressEnd(true),
    title: 'Click: one step. Press and hold: move until released.',
    className: 'touch-none select-none',
  });
  return (
    <div className="mt-3 border-t pt-3" aria-label="Jog">
      <div className="flex items-start gap-3">
        <div className="grid grid-cols-3 gap-1">
          <span />
          <Button size="icon" variant="secondary" aria-label="Jog Y+ (back)" {...jogButton('Y', 1)}>
            <ArrowUp />
          </Button>
          <span />
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog X- (left)"
            {...jogButton('X', -1)}
          >
            <ArrowLeft />
          </Button>
          <Button
            size="icon"
            variant="warn"
            aria-label="Cancel jog"
            disabled={!jogging}
            onClick={onCancel}
          >
            <Square />
          </Button>
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog X+ (right)"
            {...jogButton('X', 1)}
          >
            <ArrowRight />
          </Button>
          <span />
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog Y- (front)"
            {...jogButton('Y', -1)}
          >
            <ArrowDown />
          </Button>
          <span />
        </div>
        <div className="flex flex-col gap-1">
          <Button size="icon" variant="secondary" aria-label="Jog Z+ (up)" {...jogButton('Z', 1)}>
            <ChevronsUp />
          </Button>
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog Z- (down)"
            {...jogButton('Z', -1)}
          >
            <ChevronsDown />
          </Button>
        </div>
        <div className="flex flex-1 flex-col gap-1.5 text-xs">
          <label className="flex items-center justify-between gap-1 text-muted-foreground">
            Step
            <Select
              aria-label="Jog step"
              value={step}
              onChange={(e) => setStep(Number(e.target.value))}
            >
              {[0.1, 1, 5, 10, 50].map((v) => (
                <option key={v} value={v}>
                  {v} mm
                </option>
              ))}
            </Select>
          </label>
          <label className="flex items-center justify-between gap-1 text-muted-foreground">
            Feed
            <Select
              aria-label="Jog feed"
              value={feed}
              onChange={(e) => setFeed(Number(e.target.value))}
            >
              {[100, 500, 1000, 2000].map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </Select>
          </label>
        </div>
      </div>
      <div className="mt-2 flex items-center gap-1.5">
        <Button
          size="sm"
          variant="outline"
          disabled={!canGoToZero}
          onClick={onGoToZero}
          title="Raise to the safe height (if lower), then move to X/Y work zero. Never lowers Z."
        >
          <LocateFixed /> Go to X0 Y0
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-pressed={keys}
          onClick={() => setKeys((k) => !k)}
          className={cn('ml-auto', keys && 'border-primary bg-primary/15 text-foreground')}
          title="Keyboard jogging: arrows = X/Y, Page Up/Down = Z, Esc = cancel jog. Tap = one step, hold = move until released. Uses the step and feed above; ignored while typing."
        >
          <Keyboard /> {keys ? 'Keys on' : 'Keys'}
        </Button>
      </div>
    </div>
  );
}
