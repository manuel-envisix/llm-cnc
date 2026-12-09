import { interpret, splitLines } from '@envisix/gcode';

/** A place where a cut begins: the tool goes down after a rapid move (Estlcam: resume here). */
export interface ResumePoint {
  /** 1-based line of the program where the cut begins. */
  line: number;
  x: number;
  y: number;
  /** Depth of that cut (work Z). */
  z: number;
}

export class ResumeError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** The lines after a rapid move where the tool starts to cut, in program order. */
export function resumePoints(gcode: string): ResumePoint[] {
  const { segments } = interpret(gcode);
  const points: ResumePoint[] = [];
  let lastLine = -1;
  segments.forEach((s, i) => {
    const before = segments[i - 1];
    if (s.kind !== 'feed' || (before && before.kind !== 'rapid') || s.line === lastLine) return;
    lastLine = s.line;
    points.push({ line: s.line, x: s.from.x, y: s.from.y, z: s.to.z });
  });
  return points;
}

/**
 * A program that continues `gcode` at `fromLine` (1-based). It keeps the comment header, sets the
 * modal state the original had before that line (millimetres, absolute, plane, WCS, feed,
 * spindle), lifts to safe Z, moves above the point where that line starts, goes down at the
 * plunge feed and then runs the original lines from there. The result is a new program: it is
 * validated and needs its own approval like any other job.
 */
export function resumeProgram(
  gcode: string,
  fromLine: number,
  options: { safeZMm: number; plungeRateMmPerMin?: number | undefined; note: string },
): string {
  const lines = splitLines(gcode);
  if (!Number.isInteger(fromLine) || fromLine < 2 || fromLine > lines.length) {
    throw new ResumeError(
      'LINE_OUT_OF_RANGE',
      `The program has ${lines.length} lines; resume from line 2 to ${lines.length}`,
    );
  }
  const before = interpret(lines.slice(0, fromLine - 1));
  const state = before.finalState;
  const pos = before.finalPosition;
  if (before.programEnded) {
    throw new ResumeError(
      'AFTER_PROGRAM_END',
      `Line ${fromLine} lies after the end of the program`,
    );
  }
  if (state.units !== 'G21' || state.distance !== 'G90') {
    throw new ResumeError(
      'RESUME_UNSUPPORTED',
      'Resuming needs millimetres (G21) and absolute coordinates (G90) at that line',
    );
  }
  if (pos.x === null || pos.y === null || pos.z === null) {
    throw new ResumeError(
      'POSITION_UNKNOWN',
      `The position before line ${fromLine} is not known; resume from a later line`,
    );
  }
  const n = (v: number) => String(Math.round(v * 1000) / 1000);
  const header = lines.slice(0, fromLine - 1).filter((l) => /^\s*\(.*\)\s*$/.test(l));
  const safe = Math.max(options.safeZMm, pos.z);
  const out = [
    ...header.slice(0, 8),
    `(${options.note.replace(/[()]/g, '')})`,
    `G21 G90 ${state.plane} ${state.feedMode} ${state.wcs}`,
    `G0 Z${n(safe)}`,
  ];
  if (state.spindle !== 'M5') {
    out.push(`${state.spindle}${state.spindleSpeed ? ` S${n(state.spindleSpeed)}` : ''}`);
  }
  out.push(`G0 X${n(pos.x)} Y${n(pos.y)}`);
  const feed = state.feed;
  if (pos.z < safe) {
    const plunge = options.plungeRateMmPerMin ?? feed;
    if (!plunge) {
      throw new ResumeError('FEED_UNKNOWN', `No feed is set before line ${fromLine}`);
    }
    out.push(`G1 Z${n(pos.z)} F${n(plunge)}`);
  }
  if (feed) out.push(`F${n(feed)}`);
  // A line without its own motion word continues the motion mode in force before it.
  const first = lines[fromLine - 1]!.toUpperCase();
  if (!/G0*[0-3](?!\d)/.test(first)) {
    if (state.motion === 'G0' || state.motion === 'G1') out.push(state.motion);
    else {
      throw new ResumeError(
        'RESUME_UNSUPPORTED',
        `Line ${fromLine} continues an arc; resume from a line with its own G2 or G3`,
      );
    }
  }
  return [...out, ...lines.slice(fromLine - 1)].join('\n');
}
