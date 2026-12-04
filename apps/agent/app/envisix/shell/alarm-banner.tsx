import { TriangleAlert } from "lucide-react";
import { Button } from "@/envisix/components/ui/button";
import { api } from "@/envisix/lib/api";
import { useStore } from "@/envisix/state/store";

/** What the operator does next, per GRBL alarm code. Text only; the controller stays the authority. */
const NEXT_STEP: Record<number, string> = {
  1: "Check the machine and the limit switches. Move the axis off the switch by hand if it is safe, then unlock and home.",
  2: "The G-code target is outside the machine travel. Home the machine and check the work zero before you run the job again.",
  3: "The machine was reset while it moved. Its position is likely lost. Unlock, then home.",
  4: "The probe is already triggered. Check the touch plate and the clip, then unlock and probe again.",
  5: "The probe did not touch the plate within the travel. Check the plate position, then unlock and probe again.",
  6: "Homing was interrupted. Unlock and home again.",
  7: "The safety door was open while homing. Close it, then unlock and home again.",
  8: "The machine could not leave the limit switch. Check the switch and the axis, then unlock and home again.",
  9: "No limit switch was found. Check the wiring and the search distance, then unlock and home again.",
};

/** Alarm takeover: a banner under the header with the next step, Unlock and Home. */
export function AlarmBanner() {
  const { state, act } = useStore();
  const m = state?.machine;
  if (!m || m.state !== "ALARM") return null;
  const code = m.alarm?.code;
  const step =
    (code !== undefined ? NEXT_STEP[code] : undefined) ??
    "Find the cause first. Then unlock and home the machine.";
  return (
    <div
      role="alert"
      data-testid="alarm-banner"
      className="flex shrink-0 items-center gap-3 border-b border-alarm/40 bg-alarm-surface px-4 py-2 text-sm text-alarm"
    >
      <TriangleAlert className="size-5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          {m.alarm ? `Alarm ${m.alarm.code}: ${m.alarm.message}` : "Alarm"}
        </p>
        <p className="text-ink">{step}</p>
      </div>
      <Button
        variant="warn"
        onClick={() => act(() => api.action("unlock_machine"))}
        title="$X clears the alarm without homing. The position stays unknown."
      >
        Unlock
      </Button>
      <Button variant="outline" onClick={() => act(() => api.action("home_machine"))}>
        Home
      </Button>
    </div>
  );
}
