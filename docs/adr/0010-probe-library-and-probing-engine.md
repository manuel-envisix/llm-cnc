# ADR-0010: Probe library and one probing engine for all probe types

Status: proposed, 2026-12-02. Backlog: B-01 … B-05 in [backlog.md](../backlog.md).

## Context

Probing today is one operation: `probe_z` with a single "touch plate thickness". The simulator
treats the plate as an infinite slab under the tool. The operator will use a conventional Z touch
plate and an XYZ corner touch plate (Ottertools 90 × 90 × 8 mm), so probes need dimensions,
calibrated offsets, X/Y probing, a 3D representation and the same behaviour in simulation and on
the machine.

## Decision

### 1. Probe profiles (data, not code)
A `ProbeProfile` (Zod schema in `packages/shared`, persisted like tools) holds:

| Group | Fields |
|---|---|
| Identity | id, name, type `z-round` / `z-rect` / `xyz-corner` |
| Physical geometry (drawing, simulation) | diameter or width × length, total height, recess depth, X/Y/Z overhang |
| Effective offsets (calibrated, used for zeroing) | effective X, Y, Z offset |
| Probing | feed, max probing distance, retract distance, supported axes, contact NO/NC |
| Placement (3D and simulation) | under the tool (loose plate) / on stock top / at a stock corner or edge / fixed on the bed, position, rotation |

No dimension or offset is hard-coded in the engine; presets are ordinary profiles.

### 2. Coordinate convention (offsets applied exactly once)
- An **effective offset** is the signed distance from the probe's *contact face* to the *work
  origin* it establishes, measured along the probed axis, for a zero-diameter tool tip. For a Z
  plate on the stock: effective Z = plate height (the work Z0 is that far below the contact).
- The engine computes `work origin = contact position − direction × (effective offset + tool
  radius)` for X/Y and `contact Z − effective Z` for Z. The tool radius is added by the engine
  and never stored in a profile.
- Physical geometry is only used to draw the probe and to compute simulated contact. Defaults
  for effective offsets are derived from it, but once calibrated they win; the two are never
  added together.

### 3. One engine, capabilities from the profile
- `packages/machine-core` gets a pure probing module: build probe moves for an operation
  (Z, X, Y, XYZ, rotation) from profile + tool + approach direction, and compute work offsets
  from contact results. The controller runs the moves through the existing `adapter.probe()`
  (G38.2) and writes offsets through the existing `setWorkOffset` path.
- Operations a profile cannot do are refused by the engine (not only hidden in the UI): a
  Z-only probe never offers X/Y.
- **Workpiece referencing** (writes G54) and **tool length measurement** on a fixed bed probe
  (keeps G54, compensates the new tool's length) are separate operations with separate actions,
  so a tool change never moves the workpiece origin.

### 4. Simulation
The simulated probe is a solid in the machine frame built from the profile geometry and
placement. Contact is the first intersection of the tool cylinder (from the tool geometry) moving
along the probed axis; no contact within the max distance → probe miss (GRBL alarm 5).
A loose Z plate is placed "under the tool" (the operator slides it under the tool before probing),
so it is always found; fixed placements use the real footprint. The same
offset calculation runs in simulation and on the machine; only the contact point comes from the
twin or from the GRBL `PRB` report.

### 4b. Corner probing sequence (B-03)
`probe_corner` (guarded, one approval for the whole sequence) with operations `xyz`, `xy` and
`rotation`. The tool starts above the middle of the plate: Z on the top, lift to contact + retract
plus 5 mm, move beside the plate, lower to half the plate height, touch X, back off, lift; the same
for Y; return to the start XY. Work offsets are set at each contact
(`packages/machine-core/src/probing.ts`). `rotation` touches the Y edge twice and only reports the angle. The work origin stays at the
stock's front-left corner whichever corner is probed. All probe cycles are incremental (G91).

### 4c. One layout for the 3D view and the twin (B-04)
`probeLayout(profile, stock)` in `@envisix/shared` turns a profile into footprint, heights and
placement. The simulator's contact geometry and the 3D mesh both come from it, so what is drawn is
what the twin touches. A loose under-tool plate is drawn as a ghost under the tool only while
positioning or probing, not during a job.

### 4d. Tool length on a fixed tool setter (B-05)
The tool setter is a library probe with placement "Fixed on the bed" (machine X/Y, so X/Y must be
homed). `measure_tool_length` (guarded) has two cases:

- **Z referenced on the workpiece:** measure the tool on the setter and record the setter's work Z.
  No offset is written.
- **After a tool change (Z not referenced):** measure the new tool and write work Z = the recorded
  setter work Z at the contact. The workpiece surface stays Z0, X/Y are never written.

The recorded value belongs to the Z reference it was measured under. A new Z reference made by
other means (probe on the stock, manual Z zero), homing, an alarm, a reset or a console command
makes it stale; the tool is then measured again after referencing Z on the workpiece.

We re-derive the G54 Z offset instead of using a GRBL tool length offset (`G43.1`): GRBL drops the
TLO on reset and at program end, and jobs may contain `G49`. The effect on the workpiece origin is
the same: its physical position does not move.

The tool travels to the setter at its current height and never lowers before it arrives: without
a Z switch the top of the Z travel is unknown, so the operator raises the tool above clamps and
the stock first (stated in the UI and the action description).

In the simulator every tool has its own stick-out (−5…+5 mm, fixed per tool id), so a tool
change really moves the tip.

### 5. Agent-native
Library management, selection, placement and probing are contract actions (ADR-0009). Probing
actions that move the machine are `guarded`; library edits are `write`. A change publishes a
workspace event so the GUI and the 3D view update at once.

## Consequences
- The single "touch plate thickness" setting becomes the Z offset of the active probe (migration).
- The simulator's probe model changes from "slab under the tool" to real geometry: tests that
  probe off the plate now get a probe miss, which matches the machine.
- NO/NC is GRBL `$6` (invert probe pin). Envisix compares it with the controller setting and
  warns; it never writes `$6` itself.
- Rotation detection reports an angle; applying it (G68-style rotation) is not supported by GRBL
  and is out of scope.

## Open questions
Exact Ottertools geometry (wall thickness, recess, lip overhang, which faces are contact faces),
its NO/NC behaviour and the controller's `$6` value — to be measured; see
[open-questions.md](../open-questions.md).
