"""Generates and checks the DXF for four spiral cam clamps (pure Python, no dependencies).

Frame of one part: pivot at the origin, angles counter-clockwise, millimetres.
Spiral r(t) = R0 * exp(t * tan(ALPHA)), t = 0 .. T_END. The outward normal of the spiral at t
points to t - ALPHA, so a straight workpiece edge touches it at distance r(t) * cos(ALPHA).

Run: python generate.py            (uses the stored layout)
     python generate.py --nest     (searches a new layout first, takes some minutes)
"""
import json
import math
import random
import struct
import sys
import time
import zlib
from pathlib import Path

HERE = Path(__file__).parent

ALPHA = math.radians(9.8)  # spiral pitch angle
STROKE = 29.0              # clamping range between t = 0 and t = T_NOM
T_NOM = math.radians(226)  # nominal usable spiral angle
T_OVER = math.radians(5)   # extra spiral beyond T_NOM before the nose
HOLE_D = 8.0
LEVER = 85.0               # pivot to lever tip
KNOB_R = 9.5
ROOT_W = 14.0              # half width of the lever flank lines at the pivot
PSI = math.radians(277.0)  # lever direction
NOSE_R = 6.0               # rounding of the spiral end
FILLET_END = 18.0          # concave radius nose -> lever
FILLET_START = 18.0        # concave radius lever -> spiral
CUTTER_D = 3.0
GAP = 4.0                  # minimum distance between parts and to the plate edge

T = math.tan(ALPHA)
R0 = STROKE / math.cos(ALPHA) / (math.exp(T_NOM * T) - 1.0)
T_END = T_NOM + T_OVER


def add(a, b): return (a[0] + b[0], a[1] + b[1])
def sub(a, b): return (a[0] - b[0], a[1] - b[1])
def mul(a, k): return (a[0] * k, a[1] * k)
def dot(a, b): return a[0] * b[0] + a[1] * b[1]
def unit(a): return (math.cos(a), math.sin(a))
def norm(a): return math.hypot(a[0], a[1])
def ang(a): return math.atan2(a[1], a[0])
def radius(t): return R0 * math.exp(t * T)
def spiral(t): return mul(unit(t), radius(t))
def normal(t): return unit(t - ALPHA)
def support(t): return radius(t) * math.cos(ALPHA)


def arc_seg(p0, p1, centre, ccw, tag):
    """Segment as (start, bulge, tag); the end is the next segment's start."""
    a0, a1 = ang(sub(p0, centre)), ang(sub(p1, centre))
    sweep = (a1 - a0) % (2 * math.pi) if ccw else -((a0 - a1) % (2 * math.pi))
    return (p0, math.tan(sweep / 4), tag)


def build_outline():
    u = unit(PSI)
    v = unit(PSI + math.pi / 2)
    d_knob = LEVER - KNOB_R
    knob = mul(u, d_knob)
    c = (ROOT_W - KNOB_R) / d_knob
    s = math.sqrt(1 - c * c)
    m_end = add(mul(u, c), mul(v, -s))    # outward normal of the flank facing the spiral end
    m_start = add(mul(u, c), mul(v, s))   # outward normal of the flank facing the spiral start
    d_end = add(mul(u, s), mul(v, c))     # direction of that flank, away from the pivot

    # Fillet between nose circle and the end flank.
    nose = sub(spiral(T_END), mul(normal(T_END), NOSE_R))
    base = mul(m_end, ROOT_W + FILLET_END)
    q = sub(base, nose)
    b = dot(q, d_end)
    disc = b * b - (dot(q, q) - (NOSE_R + FILLET_END) ** 2)
    assert disc > 0, "end fillet does not fit"
    fe = add(base, mul(d_end, -b + math.sqrt(disc)))
    p_nose_end = add(nose, mul(sub(fe, nose), NOSE_R / (NOSE_R + FILLET_END)))
    t_end_line = sub(fe, mul(m_end, FILLET_END))

    # Fillet between the start flank and the spiral: bisection on the spiral angle.
    def f(t):
        return dot(add(spiral(t), mul(normal(t), FILLET_START)), m_start) - (ROOT_W + FILLET_START)

    grid = [math.radians(a) for a in range(40, -101, -1)]
    t_start = None
    for hi, lo in zip(grid, grid[1:]):
        if f(hi) * f(lo) <= 0:
            for _ in range(80):
                mid = (hi + lo) / 2
                if f(hi) * f(mid) <= 0:
                    lo = mid
                else:
                    hi = mid
            t_start = (hi + lo) / 2
            break
    assert t_start is not None, "start fillet does not fit"
    fs = add(spiral(t_start), mul(normal(t_start), FILLET_START))
    t_start_line = sub(fs, mul(m_start, FILLET_START))

    segs = []
    n = math.ceil((T_END - t_start) / math.radians(5))
    dt = (T_END - t_start) / n
    for i in range(n):  # spiral as tangent-continuous arcs: sweep = tangent rotation = dt
        segs.append((spiral(t_start + i * dt), math.tan(dt / 4), "spiral"))
    segs.append(arc_seg(spiral(T_END), p_nose_end, nose, True, "nose"))
    segs.append(arc_seg(p_nose_end, t_end_line, fe, False, "lever"))
    k_end = add(knob, mul(m_end, KNOB_R))
    k_start = add(knob, mul(m_start, KNOB_R))
    segs.append((t_end_line, 0.0, "lever"))
    segs.append(arc_seg(k_end, k_start, knob, True, "lever"))
    segs.append((k_start, 0.0, "lever"))
    segs.append(arc_seg(t_start_line, spiral(t_start), fs, False, "lever"))
    return segs, t_start


def flatten(segs, step=0.1):
    """Dense points of a closed bulge polyline, with the tag of each point."""
    pts, tags = [], []
    for i, (p0, bulge, tag) in enumerate(segs):
        p1 = segs[(i + 1) % len(segs)][0]
        chord = norm(sub(p1, p0))
        if abs(bulge) < 1e-12:
            n = max(1, math.ceil(chord / step))
            for k in range(n):
                pts.append(add(p0, mul(sub(p1, p0), k / n)))
                tags.append(tag)
            continue
        theta = 4 * math.atan(bulge)
        r = chord / (2 * math.sin(abs(theta) / 2))
        mid = mul(add(p0, p1), 0.5)
        left = mul((-(p1[1] - p0[1]), p1[0] - p0[0]), 1 / chord)
        h = math.sqrt(max(0.0, r * r - chord * chord / 4)) * math.copysign(1, bulge)
        if abs(theta) > math.pi:
            h = -h
        centre = add(mid, mul(left, h))
        a0 = ang(sub(p0, centre))
        n = max(2, math.ceil(abs(theta) * r / step))
        for k in range(n):
            pts.append(add(centre, mul(unit(a0 + theta * k / n), r)))
            tags.append(tag)
    return pts, tags


def seg_dist(p, a, b):
    ab, ap = sub(b, a), sub(p, a)
    L = dot(ab, ab)
    k = 0.0 if L == 0 else max(0.0, min(1.0, dot(ap, ab) / L))
    return norm(sub(ap, mul(ab, k)))


def area(poly):
    return 0.5 * sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(poly, poly[1:] + poly[:1]))


def self_intersections(poly):
    cell, grid, n, count = 3.0, {}, len(poly), 0

    def cross(a, b, c): return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        keys = {(int(p[0] // cell), int(p[1] // cell)) for p in (a, b)}
        seen = set()
        for key in keys:
            for j in grid.get(key, []):
                if j in seen or abs(i - j) <= 1 or abs(i - j) >= n - 1:
                    continue
                seen.add(j)
                c, d = poly[j], poly[(j + 1) % n]
                if cross(a, b, c) * cross(a, b, d) < 0 and cross(c, d, a) * cross(c, d, b) < 0:
                    count += 1
        for key in keys:
            grid.setdefault(key, []).append(i)
    return count


def clamp_check(pts, tags, t):
    """Edge touching the spiral at t: how far the part sticks past it, and the lever clearance."""
    n, h = normal(t), support(t)
    over = max(dot(n, p) for p in pts) - h
    lever = h - max(dot(n, p) for p, tag in zip(pts, tags) if tag == "lever")
    return over, lever


def usable_range(pts, tags, t_start):
    ok = []
    steps = 600
    for i in range(steps + 1):
        t = t_start + (T_END - t_start) * i / steps
        over, lever = clamp_check(pts, tags, t)
        ok.append((t, over < 0.002 and lever >= 3.0))
    best, run = (0, 0.0, 0.0), []
    for t, good in ok + [(0.0, False)]:
        if good:
            run.append(t)
        elif run:
            if run[-1] - run[0] > best[0]:
                best = (run[-1] - run[0], run[0], run[-1])
            run = []
    return best[1], best[2]


# ---------------------------------------------------------------- nesting

def transform(poly, rot, pos):
    c, s = math.cos(rot), math.sin(rot)
    return [(p[0] * c - p[1] * s + pos[0], p[0] * s + p[1] * c + pos[1]) for p in poly]


class Shape:
    """Segment hash of one placed outline for exact distance queries."""
    CELL = 8.0

    def __init__(self, poly):
        self.poly = poly
        self.grid = {}
        for a, b in zip(poly, poly[1:] + poly[:1]):
            for key in {(int(p[0] // self.CELL), int(p[1] // self.CELL)) for p in (a, b)}:
                self.grid.setdefault(key, []).append((a, b))
        xs, ys = [p[0] for p in poly], [p[1] for p in poly]
        self.box = (min(xs), min(ys), max(xs), max(ys))

    def inside(self, p):
        hit = False
        for a, b in zip(self.poly, self.poly[1:] + self.poly[:1]):
            if (a[1] > p[1]) != (b[1] > p[1]):
                if p[0] < a[0] + (p[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0]):
                    hit = not hit
        return hit

    def distance(self, other, limit=8.0):
        """Minimum outline distance, capped at `limit`; 0 if they overlap."""
        a, b = self.box, other.box
        if a[0] > b[2] + limit or b[0] > a[2] + limit or a[1] > b[3] + limit or b[1] > a[3] + limit:
            return limit
        best = limit
        for p in self.poly:
            cx, cy = int(p[0] // self.CELL), int(p[1] // self.CELL)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for s0, s1 in other.grid.get((cx + dx, cy + dy), ()):
                        d = seg_dist(p, s0, s1)
                        if d < best:
                            best = d
        if best > 1.0 and (other.inside(self.poly[0]) or self.inside(other.poly[0])):
            return 0.0
        return best


RES = 1.0


def raster(poly, grow):
    """Row bitmasks of the polygon grown by `grow`; returns (rows, offset of cell 0)."""
    xs, ys = [p[0] for p in poly], [p[1] for p in poly]
    x0, y0 = min(xs) - grow, min(ys) - grow
    w = int((max(xs) + grow - x0) / RES) + 1
    h = int((max(ys) + grow - y0) / RES) + 1
    rows = [0] * h
    for j in range(h):
        y = y0 + (j + 0.5) * RES
        cuts = sorted(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])
                      for a, b in zip(poly, poly[1:] + poly[:1]) if (a[1] > y) != (b[1] > y))
        for l, r in zip(cuts[::2], cuts[1::2]):
            i0 = max(0, int((l - x0) / RES))
            i1 = int((r - x0) / RES)
            rows[j] |= ((1 << (i1 - i0 + 1)) - 1) << i0
    r = int(math.ceil(grow / RES))
    disc = [(dx, dy) for dy in range(-r, r + 1) for dx in range(-r, r + 1)
            if math.hypot(dx, dy) * RES <= grow + 0.01]
    for p in poly[::4]:
        i, j = int((p[0] - x0) / RES), int((p[1] - y0) / RES)
        for dx, dy in disc:
            if 0 <= j + dy < h and 0 <= i + dx < w:
                rows[j + dy] |= 1 << (i + dx)
    runs = []
    for row in rows:
        rr, x = [], 0
        while row:
            skip = (row & -row).bit_length() - 1
            row >>= skip
            x += skip
            length = (~row & (row + 1)).bit_length() - 1
            rr.append((x, length))
            row >>= length
            x += length
        runs.append(rr)
    return runs, rows, w, (x0, y0)


def smear(m, length):
    done = 1
    while done < length:
        step = min(done, length - done)
        m |= m >> step
        done += step
    return m


def place(masks, width_cells):
    """Bottom-left greedy in a strip. Returns cell positions and the used size."""
    occ, out, used_w, used_h = [], [], 0, 0
    for runs, rows, w, _ in masks:
        if w > width_cells:
            return None
        allowed = (1 << (width_cells - w + 1)) - 1
        y = 0
        while True:
            forbidden = 0
            for i, rr in enumerate(runs):
                if y + i >= len(occ):
                    break
                line = occ[y + i]
                if not line:
                    continue
                for a, length in rr:
                    forbidden |= smear(line >> a, length)
                if forbidden & allowed == allowed:
                    break
            free = allowed & ~forbidden
            if free:
                x = (free & -free).bit_length() - 1
                break
            y += 1
        while len(occ) < y + len(rows):
            occ.append(0)
        for i, row in enumerate(rows):
            occ[y + i] |= row << x
        out.append((x, y))
        used_w, used_h = max(used_w, x + w), max(used_h, y + len(rows))
    return out, used_w, used_h


def nest(outline, seconds=420, seed=7):
    rng = random.Random(seed)
    coarse = outline[::3]
    cache = {}

    def mask(deg):
        if deg not in cache:
            cache[deg] = raster(transform(coarse, math.radians(deg), (0, 0)), GAP / 2 + 0.35)
        return cache[deg]

    best = None
    start = time.time()
    tries = 0
    while time.time() - start < seconds:
        tries += 1
        if best is None or rng.random() < 0.55:
            a = rng.randrange(0, 360, 5)
            mode = rng.random()
            if mode < 0.4:
                b = rng.randrange(0, 360, 5)
                degs = [a, (a + 180) % 360, b, (b + 180) % 360]
            elif mode < 0.7:
                degs = [a, (a + 180) % 360, a, (a + 180) % 360]
            else:
                degs = [a] + [rng.randrange(0, 360, 5) for _ in range(3)]
            width = rng.randrange(150, 420, 2)
        else:
            degs, width = list(best[1]), best[2]
            k = rng.randrange(4)
            degs[k] = (degs[k] + rng.choice([-15, -5, 5, 15, 180])) % 360
            width = max(110, width + rng.choice([-4, -2, 0, 2, 4]))
        res = place([mask(d) for d in degs], width)
        if res is None:
            continue
        cells, w, h = res
        score = w * h + 40 * max(w, h)
        if best is None or score < best[0]:
            best = (score, degs, width, cells, w, h)
            print(f"  try {tries}: {w} x {h} mm  rotations {degs}", flush=True)
    _, degs, _, cells, _, _ = best
    parts = []
    for d, (x, y) in zip(degs, cells):
        x0, y0 = mask(d)[3]
        parts.append([d, x * RES - x0, y * RES - y0])
    return compact(outline, parts)


def compact(outline, parts):
    """Slides every part left and down while the exact distance stays >= GAP."""
    coarse = outline[::3]
    need = GAP + 0.05

    def shape(p): return Shape(transform(coarse, math.radians(p[0]), (p[1], p[2])))
    shapes = [shape(p) for p in parts]
    min_x = min(s.box[0] for s in shapes)
    min_y = min(s.box[1] for s in shapes)
    for step in (1.0, 0.25, 0.05):
        moved = True
        while moved:
            moved = False
            for i, p in enumerate(parts):
                for axis, low in ((1, min_x), (2, min_y)):
                    q = list(p)
                    q[axis] -= step
                    s = shape(q)
                    if s.box[axis - 1] < low - 1e-9:
                        continue
                    if all(s.distance(o) >= need for j, o in enumerate(shapes) if j != i):
                        parts[i], shapes[i], p = q, s, q
                        moved = True
    return parts


# ---------------------------------------------------------------- output

def write_dxf(path, parts_segs, holes, extent):
    out = []

    def g(code, value): out.extend([str(code), str(value)])
    def f(x): return f"{x:.6f}"
    g(0, "SECTION"); g(2, "HEADER")
    g(9, "$ACADVER"); g(1, "AC1015")
    g(9, "$INSUNITS"); g(70, 4)
    g(9, "$MEASUREMENT"); g(70, 1)
    g(9, "$EXTMIN"); g(10, f(0)); g(20, f(0))
    g(9, "$EXTMAX"); g(10, f(extent[0])); g(20, f(extent[1]))
    g(0, "ENDSEC")
    g(0, "SECTION"); g(2, "TABLES")
    g(0, "TABLE"); g(2, "LAYER"); g(70, 2)
    for name, colour in (("AUSSENKONTUR", 7), ("BOHRUNG", 1)):
        g(0, "LAYER"); g(2, name); g(70, 0); g(62, colour); g(6, "CONTINUOUS")
    g(0, "ENDTAB"); g(0, "ENDSEC")
    g(0, "SECTION"); g(2, "ENTITIES")
    for segs in parts_segs:
        g(0, "LWPOLYLINE"); g(100, "AcDbEntity"); g(8, "AUSSENKONTUR")
        g(100, "AcDbPolyline"); g(90, len(segs)); g(70, 1)
        for p, bulge, _ in segs:
            g(10, f(p[0])); g(20, f(p[1]))
            if abs(bulge) > 1e-12:
                g(42, f"{bulge:.9f}")
    for c in holes:
        g(0, "CIRCLE"); g(100, "AcDbEntity"); g(8, "BOHRUNG"); g(100, "AcDbCircle"); g(10, f(c[0])); g(20, f(c[1])); g(40, f(HOLE_D / 2))
    g(0, "ENDSEC"); g(0, "EOF")
    # write_bytes: text mode on Windows turns CRLF into CR CR LF, which Estlcam reads as empty
    path.write_bytes(("\r\n".join(out) + "\r\n").encode("ascii"))


def write_png(path, polys, holes, size, scale=4):
    w, h = int(size[0] * scale) + 1, int(size[1] * scale) + 1
    img = [bytearray([255]) * (w * 3) for _ in range(h)]

    def dot_px(x, y, col):
        i, j = int(x * scale), h - 1 - int(y * scale)
        if 0 <= i < w and 0 <= j < h:
            img[j][3 * i:3 * i + 3] = bytes(col)
    for poly in polys:
        for j in range(h):
            y = (h - 1 - j + 0.5) / scale
            cuts = sorted(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])
                          for a, b in zip(poly, poly[1:] + poly[:1]) if (a[1] > y) != (b[1] > y))
            for l, r in zip(cuts[::2], cuts[1::2]):
                for i in range(int(l * scale), int(r * scale)):
                    img[j][3 * i:3 * i + 3] = bytes((232, 205, 160))
        for a, b in zip(poly, poly[1:] + poly[:1]):
            for k in range(4):
                p = add(a, mul(sub(b, a), k / 4))
                for ox in (0, 0.2):
                    dot_px(p[0] + ox, p[1], (60, 40, 20))
    for c in holes:
        for k in range(400):
            a = 2 * math.pi * k / 400
            dot_px(c[0] + 4 * math.cos(a), c[1] + 4 * math.sin(a), (200, 0, 0))
    for k in range(w):
        img[0][3 * k:3 * k + 3] = img[h - 1][3 * k:3 * k + 3] = bytes((120, 120, 120))
    for row in img:
        row[0:3] = row[-3:] = bytes((120, 120, 120))
    raw = b"".join(b"\x00" + bytes(row) for row in img)

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def main():
    segs, t_start = build_outline()
    pts, tags = flatten(segs)
    assert area(pts) > 0, "outline must be counter-clockwise"
    t0, t1 = usable_range(pts, tags, t_start)

    print("--- part")
    print(f"R0 {R0:.2f}  r(T_END) {radius(T_END):.2f}  pitch {math.degrees(ALPHA):.1f} deg")
    print(f"spiral drawn from {math.degrees(t_start):.1f} to {math.degrees(T_END):.1f} deg")
    print(f"usable {math.degrees(t0):.1f} .. {math.degrees(t1):.1f} deg")
    print(f"pivot-to-edge {support(t0):.2f} .. {support(t1):.2f}  stroke {support(t1) - support(t0):.2f}")
    levers = [clamp_check(pts, tags, t0 + (t1 - t0) * i / 100)[1] for i in range(101)]
    print(f"lever clearance to workpiece edge, min {min(levers):.2f}")
    print(f"min wall at bore {min(norm(p) for p in pts) - HOLE_D / 2:.2f}")
    print(f"mu needed (no pivot friction) {math.tan(ALPHA):.3f}")
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    print(f"part bbox {max(xs) - min(xs):.1f} x {max(ys) - min(ys):.1f}")
    print(f"self intersections {self_intersections(pts[::2])}")

    store = HERE / "layout.json"
    if "--nest" in sys.argv or not store.exists():
        parts = nest(pts)
        store.write_text(json.dumps(parts))
    parts = json.loads(store.read_text())

    placed = [transform(pts, math.radians(d), (x, y)) for d, x, y in parts]
    shift = (GAP + 0.01 - min(p[0] for poly in placed for p in poly),
             GAP + 0.01 - min(p[1] for poly in placed for p in poly))
    placed = [[add(p, shift) for p in poly] for poly in placed]
    holes = [add((x, y), shift) for _, x, y in parts]
    plate = (math.ceil(max(p[0] for poly in placed for p in poly) + GAP),
             math.ceil(max(p[1] for poly in placed for p in poly) + GAP))

    parts_segs = []
    for d, x, y in parts:
        a = math.radians(d)
        moved = transform([s[0] for s in segs], a, add((x, y), shift))
        parts_segs.append([(p, s[1], s[2]) for p, s in zip(moved, segs)])
    write_dxf(HERE / "spannhebel_4x.dxf", parts_segs, holes, plate)
    write_png(HERE / "vorschau.png", [p[::3] for p in placed], holes, plate)

    shapes = [Shape(p) for p in placed]
    gaps = [shapes[i].distance(shapes[j], 20) for i in range(4) for j in range(i + 1, 4)]
    print("--- layout")
    print(f"plate {plate[0]} x {plate[1]} mm, rotations {[p[0] for p in parts]}")
    print(f"min part distance {min(gaps):.3f}")
    print(f"min edge distance {min(min(s.box[0], s.box[1], plate[0] - s.box[2], plate[1] - s.box[3]) for s in shapes):.3f}")


if __name__ == "__main__":
    main()
