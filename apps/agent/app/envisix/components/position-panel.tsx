import {
  ArrowDown,
  ArrowDownLeft,
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  ChevronsDown,
  ChevronsUp,
  Keyboard,
  LocateFixed,
  Square,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { Panel } from '@/envisix/components/panel';
import { Button } from '@/envisix/components/ui/button';
import { Select } from '@/envisix/components/ui/input';
import { api } from '@/envisix/lib/api';
import { cn } from '@/envisix/lib/utils';
import { goToZero, goToZeroMode } from '@/envisix/lib/go-to-zero';
import { useStore } from '@/envisix/state/store';

const AXES = ['x', 'y', 'z'] as const;
const fmt = (v: number | undefined) => (v === undefined ? '—' : v.toFixed(3));

export function PositionPanel() {
  const { state, act, notify } = useStore();
  const { pathname } = useLocation();
  const s = state?.machine.status;
  const work = s
    ? { x: s.mpos.x - s.wco.x, y: s.mpos.y - s.wco.y, z: s.mpos.z - s.wco.z }
    : undefined;
  const flags = state?.machine.flags;
  const goToMode = goToZeroMode(state);
  const sim = state?.simulation;
  const off = sim?.physicalToMachineOffset;
  const lost =
    off && state?.machine.flags.xyHomed && (Math.abs(off.x) > 0.01 || Math.abs(off.y) > 0.01);

  return (
    <Panel
      title="Position"
      actions={
        pathname !== '/manual' ? (
          <Link to="/manual" className="text-xs font-medium text-teal-ink underline">
            Manual control
          </Link>
        ) : undefined
      }
    >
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
        canGoToZero={goToMode !== 'no'}
        onGoToZero={() => {
          if (goToMode !== 'no') void act(async () => goToZero(goToMode));
        }}
      />
    </Panel>
  );
}

/**
 * A press shorter than this jogs one step; a longer one jogs continuously until release (never
 * both). Applies to the jog buttons and, with keyboard jogging on, to the keys.
 */
const HOLD_AFTER_MS = 300;
/** A hold timer this late means the page was blocked (a release may still be queued). */
const HOLD_LATE_MS = 100;
/** Wait before checking again after a late timer. */
const HOLD_RECHECK_MS = 50;

type JogAxis = 'X' | 'Y' | 'Z';
/** Direction per moving axis; two or three axes jog together along their diagonal. */
type JogDirs = Partial<Record<JogAxis, 1 | -1>>;
const sameDirs = (a: JogDirs, b: JogDirs) => (['X', 'Y', 'Z'] as const).every((k) => a[k] === b[k]);
const hasDirs = (d: JogDirs) => Object.keys(d).length > 0;

/** Jog step choices; digit keys 1–9 pick 1–9 mm and 0 picks 0.1 mm. */
const STEPS = [0.1, 1, 5, 10, 50];
/** Feed choices (mm/min); + and − step through them. */
const FEEDS = [100, 250, 500, 1000, 1500, 2000];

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
  /**
   * Starts (or redirects) the continuous jog. A running one is replaced by the server itself, so a
   * direction change sends no cancel that could overtake the new start.
   */
  const start = useCallback(
    (directions: JogDirs, feed: number) => {
      if (!hasDirs(directions)) return;
      if (active.current !== null) window.clearInterval(active.current);
      active.current = window.setInterval(
        () => void api.action('jog_hold_keepalive').catch(() => undefined),
        100,
      );
      api.action('jog_hold_start', { directions, feedRateMmPerMin: feed }).catch((err) => {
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

/** A jog button or keys being held. */
interface JogPress {
  /** Every direction pressed during the press (a short press steps along all of them). */
  dirs: JogDirs;
  /** What the continuous jog currently moves (holding only). */
  holding: JogDirs | null;
  /** Pending until the press turns into a continuous jog (null = holding). */
  timer: number | null;
  /** When the button or key went down (event time, same clock as `performance.now()`). */
  downAt: number;
}

/** Keyboard jogging (opt-in): arrows move X/Y, Page Up/Down move Z; keys combine. */
const JOG_KEYS: Record<string, [JogAxis, 1 | -1]> = {
  ArrowLeft: ['X', -1],
  ArrowRight: ['X', 1],
  ArrowUp: ['Y', 1],
  ArrowDown: ['Y', -1],
  PageUp: ['Z', 1],
  PageDown: ['Z', -1],
};

/** Directions of the keys held now; opposite keys on one axis cancel out. */
const keyDirs = (held: ReadonlySet<string>): JogDirs => {
  const sum: Record<JogAxis, number> = { X: 0, Y: 0, Z: 0 };
  for (const k of held) {
    const m = JOG_KEYS[k];
    if (m) sum[m[0]] += m[1];
  }
  const d: JogDirs = {};
  for (const a of ['X', 'Y', 'Z'] as const) if (sum[a] !== 0) d[a] = sum[a] > 0 ? 1 : -1;
  return d;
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
  /** Z has no switch: any move that includes Z runs at most 250 mm/min. */
  const feedFor = (dirs: JogDirs) => (dirs.Z !== undefined ? Math.min(feed, 250) : feed);

  // Latest values for timers and the window key listener without re-subscribing on every render.
  const live = useRef({ disabled, holdDisabled, jogging, step, feed, feedFor, onJog, onCancel });
  useEffect(() => {
    live.current = { disabled, holdDisabled, jogging, step, feed, feedFor, onJog, onCancel };
  });

  /** The press in progress; `timer` is pending until it turns into a continuous jog. */
  const press = useRef<JogPress | null>(null);
  /** Continuous jog along `dirs` (restarted when the direction changes, stopped when empty). */
  const holdAlong = useCallback(
    (p: JogPress, dirs: JogDirs) => {
      if (p.holding && sameDirs(p.holding, dirs)) return;
      const l = live.current;
      if (hasDirs(dirs) && !l.holdDisabled) {
        p.holding = dirs;
        hold.start(dirs, l.feedFor(dirs)); // replaces a running hold on the server
      } else {
        if (p.holding) hold.stop();
        p.holding = null;
      }
    },
    [hold],
  );
  /** A press starts, or more directions join it (several keys, or a key during a button). */
  const pressStart = useCallback(
    (dirs: JogDirs, current: () => JogDirs = () => dirs, at = performance.now()) => {
      const existing = press.current;
      if (existing) {
        Object.assign(existing.dirs, dirs);
        if (existing.timer === null) holdAlong(existing, current());
        return;
      }
      const p: JogPress = { dirs: { ...dirs }, holding: null, timer: null, downAt: at };
      // A timer that fires late means the page was blocked, and a release may still be queued.
      // Then check again a little later. Only when the page answers on time has a release that
      // already happened been handled, so only a press that is still held becomes a continuous
      // jog.
      const decide = (due: number, tries: number) => {
        if (press.current !== p) return;
        const now = performance.now();
        if (now - due > HOLD_LATE_MS && tries > 0) {
          p.timer = window.setTimeout(
            () => decide(now + HOLD_RECHECK_MS, tries - 1),
            HOLD_RECHECK_MS,
          );
          return;
        }
        p.timer = null;
        holdAlong(p, current());
      };
      const wait = Math.max(0, HOLD_AFTER_MS - (performance.now() - at));
      const due = performance.now() + wait;
      p.timer = window.setTimeout(() => decide(due, 2), wait);
      press.current = p;
    },
    [holdAlong],
  );
  /** Some of the held directions were released; the continuous jog follows the rest. */
  const pressChange = useCallback(
    (remaining: JogDirs) => {
      const p = press.current;
      if (p && p.timer === null) holdAlong(p, remaining);
    },
    [holdAlong],
  );
  /** Release: a short press jogs one step, a long one stops. `cancel` never starts a step. */
  const pressEnd = useCallback(
    (cancel = false, at = performance.now()) => {
      const p = press.current;
      if (!p) return;
      press.current = null;
      // Click or hold by event time, not by when the page got to handle the release. A hold that
      // started for a press that was in fact short only stops: it never adds a step on top.
      if (p.timer !== null || at - p.downAt < HOLD_AFTER_MS) {
        if (p.holding) {
          hold.stop();
          return;
        }
        if (p.timer !== null) window.clearTimeout(p.timer);
        const l = live.current;
        if (!cancel && !l.disabled && hasDirs(p.dirs)) {
          const distance = Object.fromEntries(
            Object.entries(p.dirs).map(([a, s]) => [a, s * l.step]),
          );
          l.onJog(distance, l.feedFor(p.dirs));
        }
      } else if (p.holding) {
        hold.stop();
      }
    },
    [hold],
  );
  /** Keys held right now (keyboard jogging). */
  const heldKeys = useRef(new Set<string>());
  useEffect(() => {
    const cancel = () => {
      heldKeys.current.clear();
      pressEnd(true);
    };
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
    const held = heldKeys.current;
    const down = (e: KeyboardEvent) => {
      const l = live.current;
      if (e.key === 'Escape' && l.jogging) {
        e.preventDefault();
        held.clear();
        pressEnd(true);
        l.onCancel();
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey || typingTarget(e.target)) return;
      // + / − : feed; 1–9 : step in mm, 0 : 0.1 mm.
      if (e.key === '+' || e.key === '-') {
        e.preventDefault();
        const i = Math.max(0, FEEDS.indexOf(l.feed));
        const next = e.key === '+' ? Math.min(FEEDS.length - 1, i + 1) : Math.max(0, i - 1);
        setFeed(FEEDS[next]!);
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        setStep(e.key === '0' ? 0.1 : Number(e.key));
        return;
      }
      const mapped = JOG_KEYS[e.key];
      if (!mapped) return;
      e.preventDefault();
      // Auto-repeat never queues steps: the press itself turns into a continuous jog.
      if (e.repeat || held.has(e.key)) return;
      held.add(e.key);
      pressStart({ [mapped[0]]: mapped[1] }, () => keyDirs(held), e.timeStamp);
    };
    const up = (e: KeyboardEvent) => {
      if (!JOG_KEYS[e.key] || !held.delete(e.key)) return;
      if (held.size === 0) pressEnd(false, e.timeStamp);
      else pressChange(keyDirs(held));
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      held.clear();
      pressEnd(true);
    };
  }, [keys, pressStart, pressChange, pressEnd]);

  /** Props of a jog button: click = one step, press and hold = move until released. */
  const jogButton = (dirs: JogDirs) => ({
    disabled: holdDisabled,
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Pointer already gone (or synthetic): the window-level release still ends the press.
      }
      pressStart(dirs, undefined, e.timeStamp);
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => pressEnd(false, e.timeStamp),
    onPointerCancel: () => pressEnd(true),
    // Fires after pointerup too; by then the press has ended.
    onLostPointerCapture: () => pressEnd(true),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onKeyDown: (e: React.KeyboardEvent) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
        e.preventDefault();
        pressStart(dirs, undefined, e.timeStamp);
      }
    },
    onKeyUp: (e: React.KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') pressEnd(false, e.timeStamp);
    },
    onBlur: () => pressEnd(true),
    title: 'Click: one step. Press and hold: move until released.',
    className: 'touch-none select-none',
  });
  const stepOptions = STEPS.includes(step) ? STEPS : [...STEPS, step].sort((a, b) => a - b);
  return (
    <div className="mt-3 border-t pt-3" aria-label="Jog">
      <div className="flex items-start gap-3">
        <div className="grid grid-cols-3 gap-1">
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog X- Y+ (left, back)"
            {...jogButton({ X: -1, Y: 1 })}
          >
            <ArrowUpLeft />
          </Button>
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog Y+ (back)"
            {...jogButton({ Y: 1 })}
          >
            <ArrowUp />
          </Button>
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog X+ Y+ (right, back)"
            {...jogButton({ X: 1, Y: 1 })}
          >
            <ArrowUpRight />
          </Button>
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog X- (left)"
            {...jogButton({ X: -1 })}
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
            {...jogButton({ X: 1 })}
          >
            <ArrowRight />
          </Button>
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog X- Y- (left, front)"
            {...jogButton({ X: -1, Y: -1 })}
          >
            <ArrowDownLeft />
          </Button>
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog Y- (front)"
            {...jogButton({ Y: -1 })}
          >
            <ArrowDown />
          </Button>
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog X+ Y- (right, front)"
            {...jogButton({ X: 1, Y: -1 })}
          >
            <ArrowDownRight />
          </Button>
        </div>
        <div className="flex flex-col gap-1">
          <Button size="icon" variant="secondary" aria-label="Jog Z+ (up)" {...jogButton({ Z: 1 })}>
            <ChevronsUp />
          </Button>
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog Z- (down)"
            {...jogButton({ Z: -1 })}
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
              {stepOptions.map((v) => (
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
              {FEEDS.map((v) => (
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
          title="Raise to the safe height (if lower), then move to X/Y work zero. Never lowers Z. Without a Z reference you confirm that the tool is clear and it moves in X and Y only."
        >
          <LocateFixed /> Go to X0 Y0
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-pressed={keys}
          onClick={() => setKeys((k) => !k)}
          className={cn('ml-auto', keys && 'border-primary bg-primary/15 text-foreground')}
          title="Keyboard jogging: arrows = X/Y, Page Up/Down = Z (keys combine, e.g. left + up = diagonal), Esc = cancel jog. Tap = one step, hold = move until released. + / − = feed, 1–9 = step in mm, 0 = 0.1 mm. Ignored while typing."
        >
          <Keyboard /> {keys ? 'Keys on' : 'Keys'}
        </Button>
      </div>
    </div>
  );
}
