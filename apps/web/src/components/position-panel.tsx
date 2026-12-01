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
import { useCallback, useEffect, useRef, useState } from 'react';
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

/** Step value of the "hold" jog mode (move while the button is held). */
const HOLD = 0;

/**
 * Hold-to-jog: starts a jog on press and keeps it alive every 100 ms; release, leaving the window,
 * hiding the tab or losing focus cancels it. If the keep-alives stop for any other reason (frozen
 * browser, network), the server's dead-man stops the jog after 350 ms.
 */
function useHoldJog(onError: (err: unknown) => void) {
  const active = useRef<number | null>(null);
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
        onError(err);
      });
    },
    [stop, onError],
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
  return { start, stop };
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
  const holdMode = step === HOLD;
  const feedFor = (axis: 'X' | 'Y' | 'Z') => (axis === 'Z' ? Math.min(feed, 250) : feed);
  const jog = (axis: 'X' | 'Y' | 'Z', sign: number) => {
    if (!holdMode) onJog({ [axis]: sign * step }, feedFor(axis));
  };

  // Latest values for the window key listener without re-subscribing on every render.
  const live = useRef({ disabled, holdDisabled, jogging, holdMode, jog, feedFor, onCancel });
  useEffect(() => {
    live.current = { disabled, holdDisabled, jogging, holdMode, jog, feedFor, onCancel };
  });
  useEffect(() => {
    if (!keys) return;
    const down = (e: KeyboardEvent) => {
      const l = live.current;
      if (e.key === 'Escape' && l.jogging) {
        e.preventDefault();
        hold.stop();
        l.onCancel();
        return;
      }
      const mapped = JOG_KEYS[e.key];
      if (!mapped || e.altKey || e.ctrlKey || e.metaKey || typingTarget(e.target)) return;
      e.preventDefault();
      // One step per press; holding a key never queues a stream of steps.
      if (e.repeat) return;
      const [axis, sign] = mapped;
      if (l.holdMode) {
        if (!l.holdDisabled) hold.start(axis, sign, l.feedFor(axis));
      } else if (!l.disabled) {
        l.jog(axis, sign);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (JOG_KEYS[e.key] && live.current.holdMode) hold.stop();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      hold.stop();
    };
  }, [keys, hold]);
  /** Props of a jog button: click = one step; in hold mode press-and-hold. */
  const jogButton = (axis: 'X' | 'Y' | 'Z', sign: 1 | -1) =>
    holdMode
      ? {
          disabled: holdDisabled,
          onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            hold.start(axis, sign, feedFor(axis));
          },
          onPointerUp: hold.stop,
          onPointerCancel: hold.stop,
          onLostPointerCapture: hold.stop,
          onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
          onKeyDown: (e: React.KeyboardEvent) => {
            if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
              e.preventDefault();
              hold.start(axis, sign, feedFor(axis));
            }
          },
          onKeyUp: hold.stop,
          onBlur: hold.stop,
          className: 'touch-none select-none',
        }
      : { disabled, onClick: () => jog(axis, sign) };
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
              <option value={HOLD}>Hold</option>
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
          title="Keyboard jogging: arrows = X/Y, Page Up/Down = Z, Esc = cancel jog. Uses the step and feed above; ignored while typing."
        >
          <Keyboard /> {keys ? 'Keys on' : 'Keys'}
        </Button>
      </div>
    </div>
  );
}
