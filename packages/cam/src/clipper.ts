// @ts-expect-error -- clipper-lib (Clipper 6.4.2, plain JavaScript) ships no types; typed below.
import ClipperLibUntyped from 'clipper-lib';

export interface IntPoint {
  X: number;
  Y: number;
}
type Path = IntPoint[];
type Paths = Path[];

/** The part of the clipper-lib API that `offset.ts` uses. */
interface ClipperLibApi {
  JoinType: { jtSquare: number; jtRound: number; jtMiter: number };
  EndType: { etClosedPolygon: number; etClosedLine: number; etOpenRound: number };
  ClipperOffset: new (
    miterLimit?: number,
    arcTolerance?: number,
  ) => {
    AddPath(path: Path, joinType: number, endType: number): void;
    Execute(solution: Paths, delta: number): void;
  };
  Clipper: { Area(path: Path): number };
}

export const ClipperLib = ClipperLibUntyped as ClipperLibApi;
