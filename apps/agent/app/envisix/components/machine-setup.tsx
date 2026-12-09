import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Panel } from '@/envisix/components/panel';
import { Button } from '@/envisix/components/ui/button';
import { Input, Label, Select } from '@/envisix/components/ui/input';
import { api } from '@/envisix/lib/api';
import { useStore } from '@/envisix/state/store';

type Axis = 'X' | 'Y' | 'Z';

interface Travel {
  axes: {
    axis: Axis;
    travelMm: number;
    seedTravelMm: number;
    grblSetting: string;
    calibratable: boolean;
    calibrated: boolean;
    homingDirection: 'positive' | 'negative';
  }[];
  calibrationExtraMm: number;
  envelopeMarginMm: number;
  controllerSetting?: string;
}

const STEPS = [0.1, 0.5, 1, 5];
const FEEDS = [100, 250, 500];
const fmt = (v: number | undefined) => (v === undefined ? '—' : v.toFixed(2));

/**
 * Machine setup: measure the real travel of an axis. Calibration jogs may go past the end of the
 * profile travel (in short, slow steps), then the operator saves the measured value.
 */
export function MachineSetup() {
  const { state, act } = useStore();
  const [travel, setTravel] = useState<Travel | null>(null);
  const [controllerLine, setControllerLine] = useState<string | null>(null);
  const load = useCallback(() => {
    void api.action<Travel>('get_machine_travel', {}).then(setTravel, () => setTravel(null));
  }, []);
  useEffect(load, [load]);

  const m = state?.machine;
  const homed = Boolean(m?.flags.xyHomed);
  const idle = m?.state === 'IDLE';

  return (
    <div className="flex flex-col gap-2">
      <Panel title="Machine travel">
        <div className="space-y-3 p-3 text-sm">
          <table className="w-full text-xs">
            <thead className="text-muted-foreground">
              <tr>
                <th className="text-left font-normal">Axis</th>
                <th className="text-right font-normal">Travel</th>
                <th className="text-right font-normal">Profile seed</th>
                <th className="text-right font-normal">Machine now</th>
                <th className="text-left font-normal pl-3">GRBL</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {travel?.axes.map((a) => (
                <tr key={a.axis}>
                  <td>{a.axis}</td>
                  <td className="text-right">
                    {fmt(a.travelMm)} mm{a.calibrated ? ' (measured)' : ''}
                  </td>
                  <td className="text-right text-muted-foreground">{fmt(a.seedTravelMm)}</td>
                  <td className="text-right">
                    {fmt(m?.status?.mpos[a.axis.toLowerCase() as 'x' | 'y' | 'z'])}
                  </td>
                  <td className="pl-3 text-muted-foreground">{a.grblSetting}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[11px] text-muted-foreground">
            Jobs and jogs stay inside 0 … −travel in machine coordinates: 5 mm (the homing
            pull-off) from the side with the limit switch, {travel?.envelopeMarginMm ?? 1} mm from
            the other end. GRBL soft limits are off on this machine, so this check is the only one
            that stops a jog before the end of an axis.
          </p>
        </div>
      </Panel>
      {travel?.axes
        .filter((a) => a.calibratable)
        .map((a) => (
          <AxisCalibration
            key={a.axis}
            axis={a.axis as 'X' | 'Y'}
            travel={a.travelMm}
            seed={a.seedTravelMm}
            extra={travel.calibrationExtraMm}
            position={m?.status?.mpos[a.axis.toLowerCase() as 'x' | 'y']}
            canJog={homed && idle}
            homed={homed}
            onSaved={(r) => {
              setTravel(r);
              setControllerLine(r.controllerSetting ?? null);
            }}
            act={act}
          />
        ))}
      {travel?.axes
        .filter((a) => !a.calibratable && a.axis !== 'Z')
        .map((a) => (
          <p key={a.axis} className="rounded-md border px-3 py-2 text-xs text-muted-foreground">
            {a.axis} homes in the negative direction. GRBL then puts the homed position at −
            {a.grblSetting} + pull-off, so a new travel would shift every {a.axis} coordinate. Its
            travel cannot be calibrated here yet.
          </p>
        ))}
      <SpindleControl
        control={state?.profile.spindle.control}
        maxRpm={state?.profile.spindle.maxRpm}
        idle={!m || ['IDLE', 'DISCONNECTED', 'CONNECTED_UNKNOWN', 'ALARM'].includes(m.state)}
        act={act}
      />
      {controllerLine && (
        <p
          className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs"
          data-testid="controller-setting"
        >
          Saved. Now set <span className="font-mono font-semibold">{controllerLine}</span> on the
          controller (Console), so the controller and Envisix use the same travel. Approvals made
          before this change are no longer valid.
        </p>
      )}
    </div>
  );
}

function AxisCalibration({
  axis,
  travel,
  seed,
  extra,
  position,
  canJog,
  homed,
  onSaved,
  act,
}: {
  axis: 'X' | 'Y';
  travel: number;
  seed: number;
  extra: number;
  position: number | undefined;
  canJog: boolean;
  homed: boolean;
  onSaved(travel: Travel): void;
  act: ReturnType<typeof useStore>['act'];
}) {
  const [step, setStep] = useState(1);
  const [feed, setFeed] = useState(250);
  const [draft, setDraft] = useState<string | null>(null);
  const limit = seed + extra;
  // Measured travel: how far the far end lies from machine 0.
  const measured = position !== undefined ? Math.floor(-position * 10) / 10 : null;
  const value = draft ?? (measured !== null && measured > 0 ? String(measured) : '');
  const jog = (direction: 1 | -1) =>
    act(() =>
      api.action('calibration_jog', {
        axis,
        distanceMm: direction * step,
        feedRateMmPerMin: feed,
      }),
    );
  const save = () => {
    const mm = Number(value.replace(',', '.'));
    if (!(mm > 0)) return;
    void act(
      () => api.action<Travel>('set_machine_travel', { axis, travelMm: mm }),
      `${axis} travel saved: ${mm} mm`,
    ).then((r) => {
      if (r) {
        setDraft(null);
        onSaved(r);
      }
    });
  };

  return (
    <Panel title={`Calibrate ${axis} travel`}>
      <div className="space-y-3 p-3 text-sm">
        <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
          <li>Home X/Y. {homed ? '(done)' : ''}</li>
          <li>
            Jog {axis} toward the far end in small steps. These jogs may go up to {extra} mm past
            the current end (machine {axis} −{travel}), at most 5 mm per step and 500 mm/min.
          </li>
          <li>
            Stop a few millimetres before the axis touches its stop. Nothing else stops it there:
            keep a hand on the physical E-stop.
          </li>
          <li>Save the position as the travel, then set the GRBL value on the controller.</li>
        </ol>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-0.5">
            <Label htmlFor={`cal-step-${axis}`}>Step</Label>
            <Select
              id={`cal-step-${axis}`}
              value={step}
              onChange={(e) => setStep(Number(e.target.value))}
            >
              {STEPS.map((s) => (
                <option key={s} value={s}>
                  {s} mm
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-0.5">
            <Label htmlFor={`cal-feed-${axis}`}>Feed</Label>
            <Select
              id={`cal-feed-${axis}`}
              value={feed}
              onChange={(e) => setFeed(Number(e.target.value))}
            >
              {FEEDS.map((f) => (
                <option key={f} value={f}>
                  {f} mm/min
                </option>
              ))}
            </Select>
          </div>
          <Button
            variant="outline"
            disabled={!canJog}
            onClick={() => void jog(-1)}
            aria-label={`${axis} toward the far end`}
          >
            <ArrowLeft /> Far end
          </Button>
          <Button
            variant="outline"
            disabled={!canJog}
            onClick={() => void jog(1)}
            aria-label={`${axis} toward home`}
          >
            Home side <ArrowRight />
          </Button>
          <span className="ml-auto font-mono text-xs">
            machine {axis} {fmt(position)} mm
          </span>
        </div>
        {!canJog && (
          <p className="text-[11px] text-muted-foreground">
            {homed ? 'Wait until the machine is idle.' : 'Home X/Y first (Prepare).'}
          </p>
        )}
        <div className="flex items-end gap-2">
          <div className="space-y-0.5">
            <Label htmlFor={`cal-travel-${axis}`}>
              Travel {axis} (mm, 10 … {limit})
            </Label>
            <Input
              id={`cal-travel-${axis}`}
              className="w-32 font-mono"
              inputMode="decimal"
              value={value}
              onChange={(e) => setDraft(e.target.value)}
            />
          </div>
          <Button onClick={save} disabled={!value || !homed}>
            Save travel
          </Button>
          <span className="text-[11px] text-muted-foreground">
            Prefilled from the position: the distance from machine 0 to here.
          </span>
        </div>
      </div>
    </Panel>
  );
}

/**
 * How the spindle is switched (B-40): by hand, or through a relay on GRBL's spindle enable
 * output. Changing it withdraws all approvals.
 */
function SpindleControl({
  control,
  maxRpm,
  idle,
  act,
}: {
  control: 'manual' | 'grbl' | undefined;
  maxRpm: number | undefined;
  idle: boolean;
  act: ReturnType<typeof useStore>['act'];
}) {
  const set = (next: 'manual' | 'grbl') =>
    void act(() => api.action('set_spindle_control', { control: next }));
  return (
    <Panel title="Spindle">
      <div className="space-y-2 p-3 text-sm">
        <Label className="flex items-center gap-2">
          Switched
          <Select
            aria-label="Spindle control"
            value={control ?? 'manual'}
            disabled={!idle || !control}
            onChange={(e) => set(e.target.value as 'manual' | 'grbl')}
          >
            <option value="manual">by hand (M3/M5 do nothing)</option>
            <option value="grbl">by GRBL through the relay (M3 on, M5 off)</option>
          </Select>
        </Label>
        <p className="text-[11px] text-muted-foreground">
          Choose GRBL only once the relay is wired to the spindle enable output and you have
          checked that M3 switches the spindle on and M5 off. Jobs then start with M3 S
          {maxRpm ?? '$30'} and end with M5, and the start dialog no longer asks whether you switched
          the spindle on. A feed hold does not stop the spindle; the emergency stop on the machine
          does. Changing this withdraws all approvals.
        </p>
      </div>
    </Panel>
  );
}
