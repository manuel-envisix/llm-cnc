import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronsDown,
  ChevronsUp,
  Square,
} from 'lucide-react';
import { useState } from 'react';
import { Panel } from '@/components/panel';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useStore } from '@/state/store';

const AXES = ['x', 'y', 'z'] as const;
const fmt = (v: number | undefined) => (v === undefined ? '—' : v.toFixed(3));

export function PositionPanel() {
  const { state, act } = useStore();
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
        jogging={state?.machine.state === 'JOGGING'}
        onJog={(d, feed) =>
          act(() => api.post('/api/machine/jog', { distance: d, feedRateMmPerMin: feed }))
        }
        onCancel={() => act(() => api.post('/api/machine/jog-cancel'))}
      />
    </Panel>
  );
}

function JogPad({
  disabled,
  jogging,
  onJog,
  onCancel,
}: {
  disabled: boolean;
  jogging: boolean;
  onJog: (d: Record<string, number>, feed: number) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState(10);
  const [feed, setFeed] = useState(1000);
  const jog = (axis: 'X' | 'Y' | 'Z', sign: number) =>
    onJog({ [axis]: sign * step }, axis === 'Z' ? Math.min(feed, 250) : feed);
  return (
    <div className="mt-3 border-t pt-3" aria-label="Jog">
      <div className="flex items-start gap-3">
        <div className="grid grid-cols-3 gap-1">
          <span />
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog Y+ (back)"
            disabled={disabled}
            onClick={() => jog('Y', 1)}
          >
            <ArrowUp />
          </Button>
          <span />
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog X- (left)"
            disabled={disabled}
            onClick={() => jog('X', -1)}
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
            disabled={disabled}
            onClick={() => jog('X', 1)}
          >
            <ArrowRight />
          </Button>
          <span />
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog Y- (front)"
            disabled={disabled}
            onClick={() => jog('Y', -1)}
          >
            <ArrowDown />
          </Button>
          <span />
        </div>
        <div className="flex flex-col gap-1">
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog Z+ (up)"
            disabled={disabled}
            onClick={() => jog('Z', 1)}
          >
            <ChevronsUp />
          </Button>
          <Button
            size="icon"
            variant="secondary"
            aria-label="Jog Z- (down)"
            disabled={disabled}
            onClick={() => jog('Z', -1)}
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
    </div>
  );
}
