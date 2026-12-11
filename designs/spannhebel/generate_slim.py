"""One slim clamp: small spiral cam head with a long curved tail (helpers from generate.py)."""
import math

import generate as g
from generate import add, sub, mul, dot, unit, norm

R_BACK = 15.0                     # spiral radius where it starts, behind the bore
TH0 = math.radians(100)           # spiral start; the tangent is horizontal here
TH1 = math.radians(305)           # spiral end, under the tail
TIP = (83.0, 2.0)                 # centre of the tip rounding
TIP_R = 7.0                       # bore to tip end = TIP.x + TIP_R
NOSE_R = 14.0
NECK_R = 70.0                     # concave sweep between cam head and tip
T = g.T


def r(t): return R_BACK * math.exp((t - TH0) * T)
def spiral(t): return mul(unit(t), r(t))
def normal(t): return unit(t - g.ALPHA)
def support(t): return r(t) * math.cos(g.ALPHA)


def outline():
    segs = []
    n = math.ceil((TH1 - TH0) / math.radians(5))
    dt = (TH1 - TH0) / n
    for i in range(n):
        segs.append((spiral(TH0 + i * dt), math.tan(dt / 4), "spiral"))

    nose = sub(spiral(TH1), mul(normal(TH1), NOSE_R))
    # Concave arc, outside both the nose circle and the tip circle (below the line between them).
    a, b = NECK_R + NOSE_R, NECK_R + TIP_R
    d = sub(TIP, nose)
    L = norm(d)
    x = (a * a - b * b + L * L) / (2 * L)
    y = math.sqrt(a * a - x * x)
    ex = mul(d, 1 / L)
    neck = add(add(nose, mul(ex, x)), mul((ex[1], -ex[0]), y))
    p_nose = add(nose, mul(sub(neck, nose), NOSE_R / a))
    p_tip = add(TIP, mul(sub(neck, TIP), TIP_R / b))
    segs.append(g.arc_seg(spiral(TH1), p_nose, nose, True, "nose"))
    segs.append(g.arc_seg(p_nose, p_tip, neck, False, "tail"))

    # Back edge: one convex arc, tangent to the spiral start and to the tip circle.
    start = spiral(TH0)
    dx, dy = TIP[0] - start[0], TIP[1] - start[1]
    big = (TIP_R ** 2 - dx * dx - dy * dy) / (2 * (dy + TIP_R))
    assert big > 0, "back edge would be concave"
    centre = (start[0], start[1] - big)
    p_back = add(TIP, mul(sub(TIP, centre), TIP_R / norm(sub(TIP, centre))))
    segs.append(g.arc_seg(p_tip, p_back, TIP, True, "tail"))
    segs.append(g.arc_seg(p_back, start, centre, True, "tail"))
    return segs


def main():
    segs = outline()
    pts, tags = g.flatten(segs)
    assert g.area(pts) > 0 and g.self_intersections(pts[::2]) == 0

    ok = []
    for i in range(801):
        t = TH0 + (TH1 - TH0) * i / 800
        n, h = normal(t), support(t)
        over = max(dot(n, p) for p in pts) - h
        tail = h - max(dot(n, p) for p, tag in zip(pts, tags) if tag == "tail")
        ok.append((t, over < 0.002 and tail >= 1.5))
    good = [t for t, k in ok if k]
    t0, t1 = good[0], good[-1]
    assert all(k for t, k in ok if t0 <= t <= t1), "usable range has a gap"

    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    shift = (g.GAP - min(xs), g.GAP - min(ys))
    plate = (max(xs) + shift[0] + g.GAP, max(ys) + shift[1] + g.GAP)
    moved = [(add(p, shift), bulge, tag) for p, bulge, tag in segs]
    g.write_dxf(g.HERE / "spannhebel_1x.dxf", [moved], [shift], plate)
    g.write_png(g.HERE / "vorschau_1x.png", [[add(p, shift) for p in pts[::3]]], [shift], plate, scale=7)

    print(f"size {max(xs) - min(xs):.1f} x {max(ys) - min(ys):.1f} mm")
    print(f"bore to tip {max(xs):.1f}")
    print(f"usable spiral {math.degrees(t0):.1f} .. {math.degrees(t1):.1f} deg")
    print(f"bore-to-edge {support(t0):.2f} .. {support(t1):.2f}  stroke {support(t1) - support(t0):.2f}")
    print(f"min wall at bore {min(norm(p) for p in pts) - g.HOLE_D / 2:.2f}")


if __name__ == "__main__":
    main()
