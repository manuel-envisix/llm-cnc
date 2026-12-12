import { interpret, type InterpretResult, type Segment } from '@envisix/gcode';
import {
  AXES,
  axisKey,
  switchSide,
  workingEnvelope,
  type Bounds3,
  type MachineProfile,
  type Vec3,
} from '@envisix/shared';

export type ValidationSeverity = 'error' | 'warning' | 'info';

export interface ValidationDiagnostic {
  severity: ValidationSeverity;
  code: string;
  message: string;
  line?: number;
}

export interface ValidationContext {
  profile: MachineProfile;
  /** Active work coordinate offset in machine coordinates; null if unknown. */
  workOffset: Vec3 | null;
  /** Installed tool; null if none recorded. */
  installedTool: { id: string; diameterMm: number; angleDeg?: number | null } | null;
  /** Tool the job was programmed for, if known (CAM jobs). */
  expectedTool?: { diameterMm: number; angleDeg?: number | null } | null;
  /**
   * Thickness of the stock the program was generated for (CAM jobs). Through-cut depths and tab
   * heights depend on it, so a program made for another thickness must be generated again.
   */
  programStockThicknessMm?: number | null;
  /** Stock in work coordinates (origin at the front-left top corner). */
  stock?: {
    /**
     * Outline of the stock; null when the job's zero point comes from its drawing (Estlcam style),
     * so where the stock lies relative to the zero is unknown and only its thickness is checked.
     */
    widthMm: number | null;
    depthMm: number | null;
    /** Front-left corner in work coordinates when the zero is not at it (default 0, 0). */
    xMm?: number | undefined;
    yMm?: number | undefined;
    thicknessMm: number;
    /**
     * Spoilboard under the stock. Only with one may cuts go below the stock bottom, and only by
     * the operator's explicit `cutThroughAllowanceMm` (never inferred from the program).
     */
    spoilboard?: { thicknessMm: number; cutThroughAllowanceMm: number } | null;
  } | null;
}

export interface ValidationReport {
  ok: boolean;
  diagnostics: ValidationDiagnostic[];
  workBounds: Bounds3 | null;
  cutBounds: Bounds3 | null;
  machineBounds: Bounds3 | null;
  stats: {
    lines: number;
    segments: number;
    feedLengthMm: number;
    rapidLengthMm: number;
    estimatedSeconds: number;
  };
  /** Simplified toolpath for previews (work coordinates). */
  segments: Segment[];
}

const fmt = (v: number) => (Math.round(v * 100) / 100).toString();

function axisLimitedRate(profile: MachineProfile, s: Segment): number {
  const d = { x: s.to.x - s.from.x, y: s.to.y - s.from.y, z: s.to.z - s.from.z };
  const len = Math.hypot(d.x, d.y, d.z);
  if (len === 0) return Infinity;
  let rate = Infinity;
  for (const axis of AXES) {
    const c = Math.abs(d[axisKey(axis)]) / len;
    if (c > 1e-9) rate = Math.min(rate, profile.axes[axis].maxRateMmPerMin / c);
  }
  return rate;
}

/**
 * Validates a program against the machine profile and the current execution context. The result
 * gates approval: any `error` blocks execution. Warnings must be acknowledged by the operator.
 */
export function validateProgram(
  program: string | readonly string[],
  context: ValidationContext,
): ValidationReport {
  const { profile } = context;
  const diagnostics: ValidationDiagnostic[] = [];
  const result: InterpretResult = interpret(program, { arcToleranceMm: 0.02 });
  const push = (d: ValidationDiagnostic) => diagnostics.push(d);

  for (const d of result.diagnostics) {
    push({ severity: d.severity, code: d.code, message: d.message, line: d.line });
  }
  if (result.segments.length === 0) {
    push({ severity: 'error', code: 'NO_MOTION', message: 'Program contains no motion' });
  }
  for (const tc of result.toolChanges) {
    push({
      severity: 'error',
      code: 'TOOL_CHANGE_UNSUPPORTED',
      message: `Tool change (M6${tc.tool !== null ? ` T${tc.tool}` : ''}) — guided tool changes are not available yet; split the job per tool`,
      line: tc.line,
    });
  }
  if (result.wcsUsed.some((w) => w !== 'G54')) {
    push({
      severity: 'error',
      code: 'WCS_UNSUPPORTED',
      message: `Program uses ${result.wcsUsed.filter((w) => w !== 'G54').join(', ')}; only G54 is supported`,
    });
  }

  // Spindle / coolant on this machine.
  const lines = typeof program === 'string' ? program.split(/\r?\n/) : [...program];
  lines.forEach((raw, i) => {
    const code = raw.replace(/\(.*?\)|;.*/g, '').toUpperCase();
    if (/\bM0*[34]\b/.test(code) && profile.spindle.control === 'manual') {
      push({
        severity: 'warning',
        code: 'SPINDLE_MANUAL',
        message: 'M3/M4 has no effect on this machine; the spindle is switched manually',
        line: i + 1,
      });
    }
    if (/\bM0*[78]\b/.test(code)) {
      push({
        severity: 'warning',
        code: 'NO_COOLANT',
        message: 'Coolant commands have no effect on this machine',
        line: i + 1,
      });
    }
  });
  if (profile.spindle.control === 'manual') {
    push({
      severity: 'info',
      code: 'MANUAL_SPINDLE',
      message: 'Switch the spindle on manually before starting; M5 does not stop it',
    });
  }

  // Tool.
  if (!context.installedTool) {
    push({ severity: 'error', code: 'NO_TOOL', message: 'No tool is recorded as installed' });
  } else if (
    context.expectedTool &&
    Math.abs(context.expectedTool.diameterMm - context.installedTool.diameterMm) > 1e-6
  ) {
    push({
      severity: 'error',
      code: 'TOOL_MISMATCH',
      message: `Job expects a ${fmt(context.expectedTool.diameterMm)} mm tool but a ${fmt(context.installedTool.diameterMm)} mm tool is installed`,
    });
  } else if (
    context.expectedTool?.angleDeg &&
    Math.abs(context.expectedTool.angleDeg - (context.installedTool.angleDeg ?? 0)) > 1e-6
  ) {
    push({
      severity: 'error',
      code: 'TOOL_ANGLE_MISMATCH',
      message: `Job was generated for a ${fmt(context.expectedTool.angleDeg)}° V-bit but the installed tool is set to ${context.installedTool.angleDeg ? `${fmt(context.installedTool.angleDeg)}°` : 'no angle'}; regenerate the job`,
    });
  }
  const toolRadius =
    (context.installedTool?.diameterMm ?? context.expectedTool?.diameterMm ?? 0) / 2;

  // Motion checks.
  let feedCapWarned = false;
  let rapidErrorLines = 0;
  let estimatedSeconds = 0;
  for (const s of result.segments) {
    const len = Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y, s.to.z - s.from.z);
    const maxRate = axisLimitedRate(profile, s);
    if (s.kind === 'rapid') {
      estimatedSeconds += (len / maxRate) * 60;
      const movesXY = s.from.x !== s.to.x || s.from.y !== s.to.y;
      if (movesXY && Math.min(s.from.z, s.to.z) < 0) {
        if (rapidErrorLines++ < 5) {
          push({
            severity: 'error',
            code: 'RAPID_IN_MATERIAL',
            message: `Rapid X/Y move below the stock surface (Z ${fmt(Math.min(s.from.z, s.to.z))})`,
            line: s.line,
          });
        }
      }
    } else {
      const feed = s.feed ?? maxRate;
      estimatedSeconds += (len / Math.min(feed, maxRate)) * 60;
      if (feed > maxRate + 1e-6 && !feedCapWarned) {
        feedCapWarned = true;
        push({
          severity: 'warning',
          code: 'FEED_CAPPED',
          message: `Feed ${fmt(feed)} mm/min exceeds the machine limit (${fmt(maxRate)} mm/min); GRBL will cap it`,
          line: s.line,
        });
      }
    }
  }

  // Stock.
  const cut = result.cutBounds;
  if (
    context.stock &&
    typeof context.programStockThicknessMm === 'number' &&
    Math.abs(context.programStockThicknessMm - context.stock.thicknessMm) > 0.01
  ) {
    push({
      severity: 'error',
      code: 'STOCK_THICKNESS_CHANGED',
      message: `The job was generated for ${fmt(context.programStockThicknessMm)} mm stock, the workpiece is ${fmt(context.stock.thicknessMm)} mm. Through-cut depth and tab height depend on it: generate the job again (CAM page, Update job).`,
    });
  }
  if (context.stock && cut) {
    const st = context.stock;
    const sb = st.spoilboard ?? null;
    const intoSpoilboard = -st.thicknessMm - cut.min.z;
    if (sb && cut.min.z < -st.thicknessMm - sb.cutThroughAllowanceMm - 1e-6) {
      push({
        severity: 'error',
        code: 'CUT_BEYOND_SPOILBOARD_ALLOWANCE',
        message: `Cuts reach Z ${fmt(cut.min.z)}, ${fmt(intoSpoilboard)} mm into the spoilboard; the cut-through allowance is ${fmt(sb.cutThroughAllowanceMm)} mm (deepest allowed Z −${fmt(st.thicknessMm + sb.cutThroughAllowanceMm)})`,
      });
    } else if (sb && cut.min.z < -st.thicknessMm - 1e-6) {
      push({
        severity: 'warning',
        code: 'CUT_INTO_SPOILBOARD',
        message: `Cuts go through the stock and ${fmt(intoSpoilboard)} mm into the spoilboard (allowance ${fmt(sb.cutThroughAllowanceMm)} mm). Check that clamps and screws are clear of the cut`,
      });
    } else if (cut.min.z < -st.thicknessMm - 1e-6) {
      push({
        severity: 'error',
        code: 'CUT_THROUGH_STOCK',
        message: `Cuts reach Z ${fmt(cut.min.z)}, below the stock bottom (−${fmt(st.thicknessMm)}); cutting through needs a spoilboard with a cut-through allowance`,
      });
    } else if (cut.min.z <= -st.thicknessMm + 0.5) {
      push({
        severity: 'warning',
        code: 'CUT_NEAR_STOCK_BOTTOM',
        message: `Cuts reach Z ${fmt(cut.min.z)}, within 0.5 mm of the stock bottom`,
      });
    }
    const outside =
      st.widthMm !== null &&
      st.depthMm !== null &&
      (cut.min.x - toolRadius < (st.xMm ?? 0) - 1e-6 ||
        cut.min.y - toolRadius < (st.yMm ?? 0) - 1e-6 ||
        cut.max.x + toolRadius > (st.xMm ?? 0) + st.widthMm + 1e-6 ||
        cut.max.y + toolRadius > (st.yMm ?? 0) + st.depthMm + 1e-6);
    const cutsMaterial = cut.min.z < 0;
    if (outside && cutsMaterial) {
      push({
        severity: 'warning',
        code: 'CUT_OUTSIDE_STOCK',
        message: 'Cutting moves (incl. tool radius) extend beyond the stock outline',
      });
    }
  }

  // Machine envelope.
  let machineBounds: Bounds3 | null = null;
  const work = result.bounds;
  if (!context.workOffset) {
    push({
      severity: 'error',
      code: 'WORK_OFFSET_UNKNOWN',
      message:
        'Work offset unknown — set the work zero before validating against the machine envelope',
    });
  } else if (work) {
    const o = context.workOffset;
    machineBounds = {
      min: { x: work.min.x + o.x, y: work.min.y + o.y, z: work.min.z + o.z },
      max: { x: work.max.x + o.x, y: work.max.y + o.y, z: work.max.z + o.z },
    };
    // The switch side keeps the pull-off distance (workingEnvelope); the far side the margin.
    const env = workingEnvelope(profile);
    const margin = profile.safety.envelopeMarginMm;
    for (const axis of AXES) {
      if (axis === 'Z' && !profile.safety.zEnvelopeTrusted) continue;
      const k = axisKey(axis);
      // Machine coordinates are the spindle axis, and the travel limits the spindle axis: the tool
      // radius only matters against the stock outline (checked above), not against the travel.
      const lo = machineBounds.min[k];
      const hi = machineBounds.max[k];
      const side = switchSide(profile, axis);
      const min = env[axis].min + (side === 'min' ? 0 : margin);
      const max = env[axis].max - (side === 'max' ? 0 : margin);
      if (lo < min || hi > max) {
        push({
          severity: 'error',
          code: 'OUT_OF_ENVELOPE',
          message: `${axis} travel ${fmt(lo)}..${fmt(hi)} (machine) exceeds the allowed ${fmt(min)}..${fmt(max)}${side ? ` (${profile.homing.pullOffMm} mm from the limit switch, ${margin} mm from the other end)` : ` (${margin} mm margin)`}`,
        });
      }
    }
    if (!profile.safety.zEnvelopeTrusted) {
      push({
        severity: 'info',
        code: 'Z_ENVELOPE_UNTRUSTED',
        message:
          'Z travel is not verified on this machine (no Z switch); check clearance above the stock manually',
      });
    }
  }

  return {
    ok: !diagnostics.some((d) => d.severity === 'error'),
    diagnostics,
    workBounds: work,
    cutBounds: cut,
    machineBounds,
    stats: {
      lines: result.lineCount,
      segments: result.segments.length,
      feedLengthMm: result.feedLengthMm,
      rapidLengthMm: result.rapidLengthMm,
      estimatedSeconds,
    },
    segments: result.segments,
  };
}
