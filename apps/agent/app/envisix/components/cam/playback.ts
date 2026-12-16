// Preview playback as in Estlcam: the toolpath is drawn as far as the tool has come, with the
// tool as a red dot. Play starts and pauses; while it plays the arrows make it faster or slower,
// while it is paused they step one move forward or back.

const STRIDE = 8;
/** Rapids count this much of their length in time (they run several times the feed). */
const RAPID_WEIGHT = 0.2;

export interface Timeline {
  /** Time at the end of each segment, in seconds of machining. */
  ends: number[];
  total: number;
}

/**
 * Times of the moves (stride 8: kind, from xyz, to xyz, line), scaled so the whole program takes
 * `seconds` (the estimated machining time); without it a millimetre of cut takes a second.
 */
export function timeline(segments: readonly number[], seconds?: number): Timeline {
  const ends: number[] = [];
  let sum = 0;
  for (let i = 0; i + STRIDE <= segments.length; i += STRIDE) {
    const len = Math.hypot(
      segments[i + 4]! - segments[i + 1]!,
      segments[i + 5]! - segments[i + 2]!,
      segments[i + 6]! - segments[i + 3]!,
    );
    sum += segments[i] === 0 ? len * RAPID_WEIGHT : len;
    ends.push(sum);
  }
  const k = seconds && sum > 0 ? seconds / sum : 1;
  return { ends: ends.map((e) => e * k), total: sum * k };
}

/** The moves done at time `t` (the last one cut short) and where the tool is. */
export function playedAt(
  segments: readonly number[],
  line: Timeline,
  t: number,
): { segments: number[]; at: [number, number, number] | null } {
  if (!line.ends.length) return { segments: [], at: null };
  let n = line.ends.findIndex((e) => e >= t);
  if (n < 0) n = line.ends.length - 1;
  const done = segments.slice(0, n * STRIDE);
  const start = n > 0 ? line.ends[n - 1]! : 0;
  const span = line.ends[n]! - start;
  const f = span > 0 ? Math.min(1, Math.max(0, (t - start) / span)) : 1;
  const s = segments.slice(n * STRIDE, (n + 1) * STRIDE);
  const at: [number, number, number] = [
    s[1]! + (s[4]! - s[1]!) * f,
    s[2]! + (s[5]! - s[2]!) * f,
    s[3]! + (s[6]! - s[3]!) * f,
  ];
  done.push(s[0]!, s[1]!, s[2]!, s[3]!, at[0], at[1], at[2], s[7]!);
  return { segments: done, at };
}

/** One move forward (+1) or back (−1) from `t`: the time at the end of that move. */
export function stepFrom(line: Timeline, t: number, direction: 1 | -1): number {
  if (!line.ends.length) return 0;
  if (direction > 0) return line.ends.find((e) => e > t + 1e-9) ?? line.total;
  const before = line.ends.filter((e) => e < t - 1e-9);
  return before.length ? before[before.length - 1]! : 0;
}

/** Playback speeds: real time up to 512 times, down to a quarter. */
export const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256, 512] as const;
