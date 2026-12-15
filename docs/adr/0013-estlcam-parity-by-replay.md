# ADR-0013: Estlcam parity is checked by replaying Estlcam, and each row needs a test

Status: accepted, 2026-12-15.

## Context

The CAM page follows Estlcam (ADR-0012). The tutorial table in
`docs/estlcam-tutorial-parity.md` marked almost every step as "same", but the operator found
tools that behave differently: the white work area did not move with the zero point, the zero
tool lacked Estlcam's point functions, Margin and Center, and Part took a whole shape with its
holes where Estlcam takes the one contour that was clicked. The table had been filled in from
notes about Estlcam, not from Estlcam itself, and nothing tied a row to a check.

## Decision

1. Estlcam 12 runs in a container on a virtual screen (`scripts/estlcam-lab/`). An agent clicks
   through it, takes screenshots and records what Estlcam does. Estlcam stays outside the
   repository; texts and images are paraphrased, not copied (ADR-0012, point 5).
2. `docs/estlcam-parity.md` lists every tool of the Envisix CAM page with Estlcam's behaviour as
   seen in the lab, the Envisix behaviour and a status: **same**, **differs on purpose**,
   **differs** or **not replayed yet**.
3. A row is **same** only when a test checks that behaviour: a Playwright test for what the
   operator sees and clicks, a server test for what the action computes. The row names it.
4. A deliberate difference is written down with its reason. Everything else that differs is a
   bug of the CAM page.

## Consequences

- New CAM work starts in the lab: replay the step in Estlcam, write the row, write the test,
  then change Envisix until it passes.
- Things the lab cannot do yet (dragging with the mouse, a V-bit for Carve) stay "not replayed
  yet" until it can.
