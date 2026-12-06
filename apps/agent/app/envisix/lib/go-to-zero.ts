import { api } from '@/envisix/lib/api';
import type { ServerState } from '@/envisix/lib/types';

/** What the "Go to X0 Y0" action may do now: with a Z reference it is the full safe move. */
export function goToZeroMode(state: ServerState | null): 'ready' | 'z-unreferenced' | 'no' {
  const m = state?.machine;
  if (!m || m.state !== 'IDLE') return 'no';
  if (m.ready) return 'ready';
  const f = m.flags;
  return f.xyHomed && f.workOffsetValid && f.statusFresh && !f.zReferenced
    ? 'z-unreferenced'
    : 'no';
}

/** With Z unreferenced there is no safe height to lift to: the operator vouches for the tool. */
export function confirmToolClear(): boolean {
  return window.confirm(
    'Z is not referenced, so Envisix does not know the height of the workpiece.\n\n' +
      'Raise the tool clear of the workpiece, clamps and fixtures first. ' +
      'The machine then moves in X and Y only.\n\n' +
      'Is the tool clear?',
  );
}

/** Moves to X/Y work zero; without a Z reference the operator confirms first, and it is X/Y only. */
export function goToZero(mode: 'ready' | 'z-unreferenced'): Promise<unknown> | undefined {
  if (mode === 'ready') return api.action('go_to_work_zero');
  return confirmToolClear() ? api.action('go_to_work_zero', { confirmToolClear: true }) : undefined;
}

/** Restores the saved X/Y zero (no motion), then moves there. */
export async function restoreAndGo(zReferenced: boolean): Promise<unknown> {
  if (!zReferenced && !confirmToolClear()) return undefined;
  await api.action('restore_work_zero');
  return api.action('go_to_work_zero', zReferenced ? {} : { confirmToolClear: true });
}
