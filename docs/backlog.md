# Envisix CNC — Implementation backlog

Prioritised work, sized for one agent and one reviewable change each. Every item has acceptance
criteria; an item is done only when the [definition of done](#definition-of-done) holds. Keep this
file current: mark items done with the commit, add new items where they belong.

Status 2026-12-02. Source: the "Engineering, agent collaboration and quality requirements" and the
"Configurable multi-probe support" briefs, compared with the repository.

## Already in place (no work needed)

| Requirement | Where |
|---|---|
| AGENTS.md canonical, CLAUDE.md references it | `AGENTS.md`, `CLAUDE.md` |
| ADRs, package responsibilities | `docs/adr/`, `docs/architecture.md` |
| Simulation is the default; JONAS vertical slice incl. E2E | `pnpm dev`, `e2e/jonas.spec.ts` |
| Shared Zod contract for UI, chat and MCP; no duplicated business logic | `packages/actions`, ADR-0009 |
| Typed WebSocket events | `apps/server/src/services/events.ts` |
| Mock AI without credentials (deterministic offline planner) | `apps/server/src/offline-llm` |
| Local approval bound to revision and context; agents cannot bypass it | `docs/safety.md`, ADR-0004 |
| Audit log (append-only) incl. agent actions | `audit_log`, `action.<name>` entries |
| CI: lint, typecheck, unit/integration, E2E, Docker build | `.github/workflows/ci.yml` (Docker job red, see B-11) |

## P0 — Probing (requested next)

Design: [ADR-0010](adr/0010-probe-library-and-probing-engine.md).

### B-01 Probe library (persistence, contract, GUI) — done

Done 2026-12-02: `packages/shared/src/probe.ts`, `probes` table, `list_probes` / `save_probe` /
`duplicate_probe` / `delete_probe` / `select_probe`, library in *Workpiece & tools*, active probe in
Setup. Ottertools preset from the manufacturer drawing (Z 5, X/Y 10 mm). Live never gets an
unmeasured default probe. Simulated contact still uses the probe's Z offset as a slab (B-02).

- Probe profiles persisted like tools: create, edit, duplicate, delete, select the active probe.
- Types: round Z plate, rectangular Z plate, XYZ corner plate. Physical dimensions and calibrated
  effective offsets are separate fields; supported axes and NO/NC contact per profile.
- Presets: "Generic Z plate" and "Ottertools XYZ 90 × 90 × 8 mm" (dimensions marked
  *to be measured* until confirmed, see open questions).
- Actions `list_probes`, `save_probe`, `delete_probe`, `select_probe` in the contract; the GUI
  uses them, the agent and MCP get them automatically; changes appear in the GUI at once (event).
- Acceptance: unit tests for the schema and persistence; scenario test creates, duplicates,
  selects and deletes a probe through the action API as UI and as agent; the existing single
  "touch plate thickness" setting migrates to the active probe without changing behaviour.

### B-02 Shared probing engine: Z with any probe — done

Done 2026-12-02: Probe Z uses the active probe (effective Z offset, feed, max distance, retract);
the simulator computes contact from the probe's physical footprint (circle/rectangle, rotation,
corner plate on the stock edges) and the tool's contact radius (V-bit: its tip). New placement
`under-tool` (default for loose Z plates) keeps the familiar "plate under the tool" flow; fixed
placements miss when the tool is beside the plate (alarm 5, no offset written). Tests:
`apps/server/src/probes.test.ts`, `packages/simulator/src/probe-geometry.test.ts`.

- One engine computes the work offset from a probe result and the active probe profile;
  `probe_z` uses it. The simulator computes contact from the probe geometry and its placement
  (not an infinite plate under the tool).
- Acceptance: JONAS E2E unchanged; tests for round/rectangular plates incl. "tool not over the
  plate" (no contact → probe miss, no offset written); hardware-mode test against the emulator.

### B-17 Local JONAS E2E on Windows — obsolete
- The chat frame is gone (ADR-0011): the chat is the framework sidebar in the same page. Check
  `pnpm test:e2e` on Windows once; reopen this item only if it still fails.

### B-03 XYZ corner probing — done
- Operations offered only when the selected probe supports them: Z, X, Y, XYZ, rotation.
- XYZ sequence (Z on the top, then X and Y against the walls, with retracts), using effective
  offsets and the tool radius; one approval for the whole sequence; aborts safely on a miss.
- Rotation detection: two touches along one edge → angle reported; applying it is out of scope.
- Acceptance: simulated XYZ probe sets X/Y/Z zero to the true stock corner within 0.05 mm
  for 3 mm and 6 mm tools; X/Y probing refused for a Z-only probe (UI and agent); emulator test.

### B-04 Probe in the 3D workspace — done
- Geometry generated from the profile (circle/rectangle/recessed corner), placed on the stock top,
  at a corner/edge or fixed on the bed; rotation; dimensions and effective offsets labelled.
- Edits update the view and the simulated contact geometry immediately.
- Acceptance: E2E changes a dimension and sees the 3D label update; simulated contact follows.

### B-05 Tool length measurement on a fixed probe — done
- Separate operation from workpiece referencing: measures the tool against a fixed bed probe and
  keeps the work Z origin across tool changes; never overwrites the workpiece origin.
- Acceptance: scenario: reference Z on stock, change tool, measure on the fixed probe, Z of the
  surface stays correct with the new tool length.

## P1 — Developer experience and contracts

### B-06 Root commands — done
- `pnpm check` (format, lint, typecheck, test), `pnpm demo` (simulation + seeded demo job).
- One `pnpm dev`: simulation / live and the serial port are chosen at runtime (Switch mode); the
  agent runs as a build so ChatGPT sign-in works (`--agent-hot-reload` for agent work). No
  separate `dev:*` scripts (decided 2026-12-02).
- Acceptance: listed in README and AGENTS.md; `pnpm check` is what CI runs.

### B-07 Seeded demo data — done
- Demo workpiece, tools (incl. V-bit), probe presets and two example jobs (JONAS, an artwork job)
  on first start of an empty database; idempotent.
- Acceptance: fresh `data/` → `pnpm demo` shows the jobs ready to validate.

### B-08 OpenAPI for the action endpoint — done
- Generate an OpenAPI document from the Zod contract (`GET /api/openapi.json`), one operation
  per action; typed client stays `api.action`.
- Acceptance: document validates; a test asserts every contract action is present.

### B-09 Job reproducibility bundle — done
- Store with each revision: original user request, source geometry, CAM parameters, tool and probe
  configuration, machine profile revision, workpiece, work-coordinate assumptions, G-code,
  validations and execution history. Export/import as one bundle file.
- Acceptance: round-trip test (export → import → identical G-code hash and spec).

### B-18 Spoilboard and cut-through allowance — done
- Optional spoilboard (Opferplatte) on the workpiece: thickness and an explicit cut-through
  allowance (> 0, ≤ 3 mm, ≥ 1 mm of spoilboard left). Validation allows cuts down to
  −(thickness + allowance) as a warning and refuses deeper ones; without a spoilboard nothing
  changes. The twin rests the stock on the spoilboard (probing and table height stay right); the
  3D view draws it in simulation and live; the workpiece form edits it; `start_job` re-validates.
- Acceptance: 19 mm stock + 0.5 mm allowance accepts a −19.5 mm job and refuses −20 mm; without a
  spoilboard −19.5 mm is refused; the simulated cut-through completes
  (`apps/server/src/spoilboard.test.ts`, `packages/validation`).
- Open: the twin does not carve the spoilboard itself (the heightmap covers the stock only).

### B-19 DXF import: cut out parts with holes and tabs — done
- DXF (LINE, ARC, CIRCLE, LWPOLYLINE/POLYLINE with bulges, ELLIPSE, SPLINE via fit points) at its
  real size, chained into closed contours; staged as artwork (`stage_engraving_artwork` `dxf`).
- Shape roles next to engraving: `part` (outside + tabs, holes milled out first, tool-sized holes
  drilled), `part-open` (holes along their edge only, loose-piece warning), `cutout` (removed, with
  tabs). Exact tool offsets with Clipper (`clipper-lib`), round joins, 0.01 mm tolerance. Order:
  engraving, then per part holes before its outside. Through depth = stock + overcut (≤ the
  spoilboard allowance); no spoilboard → refused.
- Acceptance: `Spielfiguren.dxf` gives 9 parts / 4 holes, Ø14 holes milled out completely before
  the Ø33 outside (tool path r 18), tabs 3 mm high on the last passes, validation without errors
  on 9 mm MDF with a spoilboard (`packages/cam/src/dxf.test.ts`, `apps/server/src/dxf-artwork.test.ts`).
- Open: arcs are emitted as short lines (no G2/G3 output yet); tab positions are evenly spaced, not
  placed by hand; no lead-in/ramping.

### B-20 Cutting data per tool and material — done
- Each tool has default values: feed, plunge feed, depth per pass, stepover and a spindle speed
  note. Material rows override any of them; an empty value falls back to the tool default. The
  library starts with MDF, Plywood, Softwood, Hardwood, Acrylic and HDPE rows derived from each
  tool. The operator can edit or delete every tool and row; the server seeds the defaults once
  and does not bring back deleted ones.
- An artwork job can override depth per pass and feed (Artwork panel, `update_artwork`).
  Order: job, then the row for the workpiece material, then the tool default
  (`cuttingData` in `packages/shared/src/tool.ts`, action `get_cutting_data`).
- Actions: `save_tool` (whole tool with `materials`), `delete_tool` (not the installed tool),
  `get_cutting_data`; `get_current_tool` includes the values that apply.
- Acceptance: a 3 mm deep artwork job with the 3 mm end mill on MDF takes two passes from the
  MDF row (1.5 mm) and one pass with a job value of 3 mm (`apps/server/src/cutting-data.test.ts`,
  `packages/shared/src/tool.test.ts`).
- Open: the preset values are starting points, not measured on this machine. The spindle speed
  stays a note because the spindle is switched by hand.

### B-21 Machine setup page: travel calibration — done for X
- Page `/machine` (Machine) shows the travel per axis, the seed value, the machine position and the
  matching GRBL setting.
- Calibration jogs for axes that home toward +: up to 50 mm past the far end, at most 5 mm per
  step and 500 mm/min, homed X/Y, operator only. "Save travel" stores the measured value in the
  database (`machine.travel`); the server loads it at start-up and applies it to the profile.
  The page shows the `$13x` line to set on the controller.
- Acceptance: X can be jogged to machine −279.5 in 5 mm steps after homing while an ordinary jog
  is refused; saving 279.5 mm returns `$130=279.5` and ordinary jogs then use it; Y, Z, long
  steps and agent calls are refused; a saved value survives a restart
  (`apps/server/src/machine-travel.test.ts`).
- Y needs no calibration (operator, 2026-12-09). The page does not write `$130` to the
  controller; the operator sets it in the console.

### B-22 Tabs visible, zero point on the drawing — done
- Every tab of parts and cut-outs is drawn: in the CAM drawing (amber dots on the tool path,
  evenly spaced or placed by hand) and in the 3D view (amber blocks from the stock bottom to the
  tab top). The CAM stores the tab positions with each job revision.
- Zero point (Estlcam "Nullpunkt"): X0 Y0 is the workpiece corner with the drawing centred
  (default), the drawing's front-left corner, its centre, or a clicked point. With a zero on the
  drawing the workpiece size no longer places the drawing; the CAM and validation then skip the
  stock outline check and still check the thickness and the spoilboard.
- Acceptance: `apps/server/src/zero-and-tabs.test.ts`.
- Open: with a zero on the drawing the 3D view still draws the workpiece from X0 Y0 to the
  workpiece size, which may not match where the board really lies.

### B-23 Material library — done
- One library of materials for all tools (Tools page → Materials): name, feed factor, depth per
  pass as a share of the diameter, stepover, spindle speed note, notes. It starts from MDF,
  Plywood, Softwood, Hardwood, Acrylic and HDPE once; everything can be changed or deleted.
- "Add presets" in a tool and the material suggestions use the library. Renaming a material
  renames it in every tool row and on the workpiece; deleting removes its tool rows and is
  refused while the workpiece uses it.
- Actions: `list_materials`, `save_material` (`previousName` to change one),
  `delete_material`.
- Acceptance: `apps/server/src/cutting-data.test.ts` (material library).

### B-24 Fewer Z moves while clearing holes — done
- The rings of a hole milled out by "Part" are joined at depth (feed move inside the hole) instead
  of lifting to the safe height, rapid to the next ring, down to Z 1 and plunging from there.
  Spielfiguren (40 holes, 3 mm tool, 1 mm per pass): 419 → 27 lifts, 210 → 14 rapids to a new
  XY position, estimated 30 → 23 min, the same material removed on every 0.25 mm cell.
- `cutting.linkRings` (default on) switches it off.
- Open: engraving pockets with a flat tool still lift between rings; the lift between shapes
  still goes to the safe height.

### B-25 Saved X/Y work zero — done
- Prepare → "Save as default" keeps the current X/Y work zero as machine coordinates (per machine:
  live port or simulator); "Restore saved zero" sets it again after homing without moving
  (`G10 L2`). "Forget" clears it. Z stays a separate step (touch off or probe).
- Actions `save_work_zero` (`write`, `clear: true` to forget) and `restore_work_zero`
  (`guarded`). Needs homed X/Y and an idle machine; refused outside the travel.
- Acceptance: `apps/server/src/saved-zero.test.ts`.
- Open: the workpiece must lie where it did; a fixture or stop block that makes this repeatable
  is the operator's job.

### B-26 Feed override that follows the clicks — done
- Feed +/- sends a change (`set_feed_override` `deltaPercent`); the server adds it to the override
  it knows (commanded last, or reported once 3 s after a command) and steps GRBL there directly
  with coarse (10 %) and fine (1 %) steps. 100 % is an exact reset. The workspace shows that
  value (`feedOverridePercent` in the machine snapshot) and it updates at once.
- Before, the target came from the displayed value, which lags GRBL's occasional report: the
  audit log of one job shows 170, 130, 140, 150, 120, 130, 120, 120 for ten clicks on +/-. Every
  command also reset to 100 % first, so the feed dipped to 100 % on each click during the job.
- Acceptance: `packages/machine-core/src/controller.test.ts`, `apps/server/src/feed-override.test.ts`.

### B-27 CAM workbench with per-object depth and tabs — done
- The CAM page has the Estlcam layout: tool row, palette, drawing, properties of the selected
  objects, job settings and an object list (ADR-0012). Pick an operation (Part T, Cutout A,
  Engrave G, Pocket R, Carve C, Drill B) and click contours; Select (W) selects, Shift adds.
- Each object can have its own depth and tabs (`shapeSettings` on `update_artwork`); copies
  inherit them. Objects without a depth are yellow and block the job until they or the job get one.
- Planned tools and fields show disabled in their place (`operations.ts`, `properties.ts`).
- Acceptance: `packages/cam/src/region-settings.test.ts`, `apps/server/src/shape-settings.test.ts`.

### B-28 CAM page in the Estlcam layout, editable tabs, shared selection — done
- No side column: palette with flyouts per main tool, edit panel, tool table with parameter set,
  selection panel with the path edits, Job dialog (ADR-0012 amendment).
- Tabs: click a part's contour to add, click a tab to remove, drag to move; placed tabs ignore
  the tab count.
- The agent reads the CAM selection with `view_screen` and selects with `select_cam_objects`.
- Acceptance: `packages/cam/src/region-settings.test.ts` (placed tabs),
  `apps/server/src/cam-selection.test.ts`.
- Done: the analysis in `estlcam_rea/tool-mode-ui-map.md` settled the flyout behaviour per mode (ADR-0012).

### B-29 Auto and Manual contours, stamping — done
- Auto lights up the contour under the pointer and gives it the operation on a click; Manual
  draws a new contour along the drawing (suggested way, right click straight, Enter, Backspace,
  Escape). Stamp puts copies of the selection at clicked points, turned by the stamp angle.
- Drawn contours are `copies` entries `{points}` (ADR-0012 amendment).
- Acceptance: `apps/agent/app/envisix/components/cam/trace.test.ts`,
  `packages/cam/src/generate.test.ts` (drawn contour cut), `apps/server/src/scenarios.test.ts`.
- Open: open manual engravings (C4), mirror while stamping and Ref (C5).

### B-30 Existing CAM functions as Estlcam measured them — done
- The start point lies on the contour; without one, a contour starts where the tool comes from.
- The last depth step follows the 0.01 mm rule. The ramp can be set by plunge angle.
- Tab height counts from the bottom of the cut. Tabs may lie across the contour start.
  Rounded tabs are optional. Automatic tabs place tabs by distance. A click near a tab removes it.
- Acceptance: `packages/cam/src/estlcam-parity.test.ts`, `apps/server/src/scenarios.test.ts`
  (autoTabs, rampAngleDeg, round), `apps/server/src/zero-and-tabs.test.ts` (tab top).
- Compared with the Estlcam export of the Spielfiguren (C7): same depth steps and tab top.

### B-31 Further Estlcam CAM functions — done
- Holes and inner cut-outs of all parts before any part is released.
- Finishing allowance with one finishing pass at full depth, per job and per object.
- Pockets and holes enter on a ramp that winds down; contours with tabs ramp too.
- Island mode, lead-in point, mirror, scale and tile of the selection, mirrored stamps.
- Feed override warning above 100 % while the running job cuts deep passes.
- Acceptance: `packages/cam/src/estlcam-parity.test.ts`, `packages/cam/src/generate.test.ts`
  (mirror, scale), `apps/agent/app/envisix/components/cam/transform.test.ts`,
  `apps/server/src/feed-override.test.ts`.
- Open: open manual engraving (C4), thread drilling, Ref point, Kacheln (C8). Circular pocket:
  B-41.

### B-32 Estlcam 12 tutorial (Tic Tac Toe) from the page and the chat — done
- CAM tool and tool per object, one job per tool with a shared zero.
- Objects per contour, outline-only parts, start depth, negative allowance.
- Open lines one by one; the work area starts centred on what is cut and stays put once objects move (B-41).
- Touch-off at the left or front edge with tool radius and paper.
- A DXF attached in the chat opens on the CAM page.
- Acceptance: `apps/server/src/tutorial-workflow.test.ts`,
  `packages/cam/src/contour-objects.test.ts`, `apps/agent/server/envisix/chat-drawing.test.ts`,
  the touch-off test in `packages/machine-core/src/controller.test.ts`.
- Also built: resume from a line, angle correction, text along a line, saved drawings and
  drawing replacement, calculating number fields (`apps/server/src/resume-job.test.ts`,
  `apps/agent/app/envisix/lib/calc.test.ts`).
- Saved drawings move to B-33 (kept in the database without expiry).

### B-33 Drawings stay in the database — done
- The operator decided on 2026-12-09: every drawing and its CAM settings stay in the database
  without expiry and without a save or load step. This replaces the 30-day expiry.
  `delete_artwork` removes one; the page has a delete button next to the saved drawings.
- Acceptance: a drawing past its old expiry still loads; every edit is stored at once; delete
  opens the drawing used last (`apps/server/src/tutorial-workflow.test.ts`).

### B-34 Open manual engraving — done
- Estlcam's checkmark for Engraving and Carve: a contour drawn by hand stays open and is engraved
  along its line.
- `drawnLines` on `update_artwork`; the page ends a manual contour open with Shift+Enter or
  "End open" when Engrave or Carve is the main tool.
- Acceptance: an open drawn contour becomes an engraved line in the job, from the page and the chat
  (`apps/server/src/tutorial-workflow.test.ts`).

### B-35 Shorter rapid moves, no air cuts over cleared areas — done
- Order the contours so the rapid way is no longer than Estlcam's for the Spielfiguren (1032 mm,
  Envisix 1249 mm on 2026-12-08). Use `estlcam_rea/machining-order.md`.
- A contour inside an area that a pocket or the surround of an island already cleared starts its
  passes at the cleared depth, not at Z0.
- Acceptance: rapid length of the Spielfiguren job at or below Estlcam's (1013 mm against 1032 mm,
  `packages/cam/src/part-order.test.ts`); a contour, hole or pocket inside a pocket has no pass
  above the pocket floor (`packages/cam/src/contour-objects.test.ts`).

### B-36 Tiling of jobs larger than the machine — done
- Split a job into tiles that are cut one after another. Between tiles the operator moves the
  stock and sets the zero again. Estlcam's `Kacheln` is an array of copies (the Tile tool here,
  `estlcam_rea/tiling-and-copying.md`); splitting a large job has no Estlcam counterpart.
- `create_tile_jobs` (pitch default: X travel minus 10 mm); the Job dialog has "Tiles". Every
  object goes whole into one tile; one across a tile edge is refused (TILE_SPLITS_OBJECT).
- Acceptance: a drawing wider than the X travel becomes tile jobs that each pass validation, with
  the stock move and the new zero as operator steps (`apps/server/src/tile-jobs.test.ts`,
  `packages/cam/src/contour-objects.test.ts`).

### B-37 Angle correction about a chosen point — done
- `rotationDeg` turns the job about X0 Y0 today. The operator picks another pivot.
- `rotationCenterMm` on `update_artwork`; the Job dialog has the pivot fields and "Tool position".
- Acceptance: a job turned about a chosen point keeps that point fixed, from the page and the chat
  (`packages/cam/src/contour-objects.test.ts`).

### B-38 The chat shows the real model and the approval text — done
- The model picker names the provider that answers, and the approval card shows `approvalLabel`
  (open question V5).
- Check an Agent-Native update past `core 0.235.0` / toolkit `0.231.0` (V6) and whether the
  composer warning of V7 remains.
- Agent-Native drops `approvalLabel` in the client, also in 0.239.0. Two pnpm patches
  (`patches/`) keep it in the live event, the stored thread and both approval cards. The OpenAI
  engine's default model comes from `AGENT_NATIVE_OPENAI_DEFAULT_MODEL`; `pnpm dev`, Docker and
  the E2E setup set `envisix-offline` together with the offline endpoint. A model stored in
  Settings still wins. The update to 0.239.0 waits (V6); V7 stays open.

### B-39 Digital twin from the real machine — partly done
- Take spoilboard height, stock position, spindle and gantry sizes from the live-run logs where
  they are recorded; the operator measures the rest (S3).
- Fit the homing phases to timed homing runs from the logs (S4).
- Turn a recorded real session into a replay fixture in `packages/grbl-adapter/fixtures/` (S5).
- Done 2026-12-09: homing follows GRBL 1.1 (acceleration, abrupt stop on the switch, `$26` after
  every phase). Open: no real log or recording exists yet; the measurements and the recording
  steps are listed in S3 to S5.

### B-40 Spindle on and off through the relay — done
- The spindle is switched by hand today. The operator may wire the relay to GRBL later; then
  `M3`/`M5` switch it and the machine profile says so.
- `set_spindle_control` (workspace only, operator, machine idle) sets `spindle.control` to
  `manual` or `grbl`, stored across restarts, and withdraws all approvals. Machine setup has the
  "Spindle" panel. With `grbl`, engraving jobs start with `M3 S<$30>` and end with `M5`, and the
  start dialog does not ask about the spindle (`apps/server/src/spindle-control.test.ts`).
- Before switching to `grbl` the operator checks on the machine that `M3 S<$30>` switches the
  relay and `M5` releases it (open question H14).

### B-42 CAM page works like Estlcam, checked by replay (ADR-0013) — in progress
Every CAM tool is replayed in Estlcam 12 in the lab (`scripts/estlcam-lab`) and compared with
Envisix; `docs/estlcam-parity.md` holds the result per behaviour.
- Done: Zero with its point column, Center and Margin; Part, Hole and Engraving per contour;
  tabs placed by hand with a dot on the path; Drill on circles and on picked points; Pocket and
  Island (selected islands too); Text start point; Flip, Resize, Tile, Move (frame and fields),
  Stamp with snapping; colours by depth; engravings grey out the edits they cannot use; Ref;
  Tile in a circle; tab height "Full"; Island on an existing pocket breaks it up again; corner
  overcut by click (`cornerOvercuts`); Preview with machining time, cutting order and rapids;
  start point on open engravings (`lineStarts`); a lead-in takes the tabs away; Thread with a
  thread mill (inside, right-hand); automatic corner overcuts by angle; Pocketing Linear or
  Parallel per object; Preview playback; Group and Ungroup; Copy and Paste through Stamp; outside and left-hand threads;
  engraving right or left of the line; chamfer with a V-bit per object; a finishing tool per object; a pocketing tool for pockets; the carve Width field; the tool table edits its cells in place and its magnifier selects the objects using a tool; Peel pocketing, also from inside and outside; the Linear angles; Halfpipe; the grid in X and Y through the zero; the machining order field (No.); Invert tabs; Lock and Unlock all; Toolpath to drawing; text alignment and text on a clicked line; the depth question of Preview and Create job; the turned preview; the Object and Drawing select filters, and Delete of drawing elements with the Drawing filter.
- Done as well: text styles with an outline font (the eight styles, the frame, grouped letters), the name box of the object panel, the Layer select filter, QR code from a PNG (pocket and drill).
- Open: Mark tabs (open question E13), the open points of E15, the engrave and carve styles of the QR function. Chamfer only is the chamfer job of its own.
- Acceptance: each row of `docs/estlcam-parity.md` says same or why it differs, with a test.

### B-41 DXF to G-code like Estlcam: the operator's own drawings — partly done
Comparison of five of the operator's DXF files with the G-code Estlcam made from them
(Exzenterspanner, Spannhebel ×4, Deckel, Unterteil, Grundplatte Lochraster).
- Done: open lines next to closed shapes are left out at import until they get an operation
  (lineModes), as Estlcam ignores objects without one. Before, the job stopped with
  `DEPTH_REQUIRED` (Deckel, Unterteil). A drawing of lines only keeps its lines.
- Done: a contour inside a shape on another DXF layer (a bore inside a part) defaults to
  `cutout` instead of `part` with tabs (Spannhebel, Exzenterspanner).
- Done: with `arcs` on, round paths of drawings are cut as G2/G3, and with a ramp they enter on
  a helix of whole laps. Before, `arcs` only reached the simple circle operations (Grundplatte:
  3172 instead of 94648 lines).
- Done: plunge feed and stepover (Estlcam "Räumzustellung", for example 75 % instead of the
  tool's 40 %) per job on the CAM page and in `update_artwork`, next to depth per pass and feed
  (`apps/server/src/cutting-data.test.ts`).
- Done: circular pocket (Estlcam "Kreistasche", mode `circle-pocket`, CAM page Drill → Circular
  pocket): rings from the centre outwards, helix entry, no lift between rings, start depth and
  finishing allowance; at the stock thickness it goes through, a hole smaller than the tool is
  refused. A drawing's job depth may reach into the spoilboard allowance (Estlcam: 20 mm on
  19 mm stock). Grundplatte: about 81 min, as in Estlcam (`packages/cam/src/generate.test.ts`,
  `apps/server/src/dxf-artwork.test.ts`).
- Done: the stepover takes "0,5mm" as well as percent, and on a V-bit it spaces the rings of a
  carve's flat floor (Estlcam: Räumzustellung 0.5 mm on the Deckel). Without a stepover the CAM
  keeps its own spacing (`packages/cam/src/artwork.test.ts`, `apps/agent/app/envisix/lib/calc.test.ts`).
- Done: with a grid spacing set in the edit panel, manual contour points land on the grid where
  no drawing point is in reach (Estlcam: Raster 1 × 1 mm on the Deckel)
  (`apps/agent/app/envisix/components/cam/trace.test.ts`).
- Done: the workpiece lies fixed in the drawing (Estlcam Arbeitsbereich). It starts centred on
  what is cut and stays put once an object moves or a contour is drawn; the objects then move on
  it and the zero stays. `stockAtMm` in `update_artwork` places it, `null` and the CAM button
  "Centre on workpiece" centre it again. The zero can sit at the workpiece's front-left corner
  (`stock`), its centre (`stock-centre`) or on the drawing, and the outline check
  (`OUTSIDE_STOCK`, `CUT_OUTSIDE_STOCK`) holds for every zero (`apps/server/src/dxf-artwork.test.ts`,
  `e2e/cam-estlcam.spec.ts`).
- Done: side view (Estlcam Seitenansicht) under the drawing on the CAM page. It shows the
  G-code the drawing gives now, every tool, from the front (X) or the side (Y): workpiece,
  spoilboard with its allowance, safety height, tabs and the deepest cut, with the selected
  objects highlighted and a list of the depth per object. The toolpath preview in the drawing
  uses the same G-code and no longer needs a job. Chat and MCP read it with `get_side_view`
  (`apps/server/src/side-view.test.ts`, `e2e/cam-estlcam.spec.ts`).
- Done: a circular pocket smaller than its tool carries a `warning` in `get_artwork` and shows it
  over the drawing at once; a tool click in the tool table with objects selected asks whether the
  tool is for them or for the whole drawing (`apps/server/src/dxf-artwork.test.ts`,
  `e2e/cam-estlcam.spec.ts`).
- Done: text in six single-stroke fonts (the own stroke font plus EMS and Hershey fonts with
  lower case and umlauts, licences in `packages/cam/src/fonts/LICENSES.md`) and italic, on the
  CAM page and in `update_artwork texts` (`packages/cam/src/fonts.test.ts`,
  `apps/server/src/tutorial-workflow.test.ts`). Fixed on the way: text along a line was refused
  right after the import, because the line check read a stale cache.
- Done: safety height per job (Estlcam "Sicherheitshöhe", `update_artwork safeZMm`, 1 to 50 mm)
  in the job panel; empty uses the machine profile (`apps/server/src/dxf-artwork.test.ts`).
- Done: with Move open, the selection is dragged with the mouse; its centre and corners snap to
  the centres and corners of the other objects (and of the workpiece when it does not follow the
  drawing), else to the grid (`apps/agent/app/envisix/components/cam/transform.test.ts`,
  `e2e/cam-estlcam.spec.ts`).
- Done: one program with tool changes (Estlcam: one CNC program that pauses for the next tool).
  The jobs per tool run in a row, cutting through last; the Jobs page and `get_program` guide
  each change: raise Z, spindle off by hand, record the tool, set Z again, approve, start. Never
  M6 (`apps/server/src/program.test.ts` runs a whole program in the simulation,
  `e2e/cam-estlcam.spec.ts`).
- Next: the remaining steps of the Estlcam 12 tutorial video (Tic Tac Toe), compared step by
  step in [estlcam-tutorial-parity.md](estlcam-tutorial-parity.md), in the order listed there.
- Open: a small cut-out gets a tab, so its slug stays and it is not cut as an arc.
- Open: Estlcam-like defaults for DXF (arcs on, plunge angle), layer names as hints
  ("Senkung_4mm"), closing small gaps between contour ends (Unterteil: 0.73 mm).
- Open: pockets clear in rings at 40 % stepover; Estlcam cleared the Deckel in lines at 75 %
  (30 m against 19.6 m of cut).

## P2 — Hardware fidelity and diagnostics

### B-10 GRBL session recorder and replay — done (real-machine fixture pending, open question S5)
- Record outgoing lines, responses, status reports, alarms, timestamps and connection events in
  hardware mode (opt-in, local files). Replay transport for tests without hardware.
- Acceptance: a recorded session from the real machine replays through `GrblMachineAdapter` in a
  test; documented list of behaviours the simulator cannot reproduce.

### B-11 CI: Docker build green, images to GHCR — in progress
- Done: build toolchain for node-pty in the Docker build stage (the cause since the agent
  sidecar); `release.yml` publishes versioned images to GHCR on tags and smoke-tests the pulled
  images in simulation; CodeQL; `pnpm audit` reported (non-blocking) in CI.
- Open: confirm green CI on main; first tagged release; B-11a.

### B-11a Remediate dependency advisories in the agent sidecar
- `pnpm audit`: 4 critical / 29 high, almost all in the Agent-Native dependency tree (better-auth,
  tinypool, react-router, @modelcontextprotocol/server, tar via node-pty/node-gyp, cross-spawn) and
  happy-dom (tests only). Update Agent-Native or pin patched versions; then make the audit blocking.
- Acceptance: `pnpm audit --audit-level high` clean or every remaining advisory documented as
  not reachable; audit job blocking in CI.
- Find why `docker compose build` fails since the agent sidecar; publish versioned images to
  GHCR on tags; dependency/security scan (e.g. `pnpm audit` + CodeQL).
- Acceptance: green CI on main; image pull from GHCR runs in simulation.

### B-12 Diagnostics workspace and bundle
- One tab: communication log, command history, state transitions, active job, validations,
  agent/MCP tool calls, versions (app, GRBL). Export a bundle with secrets removed.
- Acceptance: export contains no token, key or password (test with planted secrets).

## P3 — Security, frontend, extensibility

### B-13 Authentication and roles (remote readiness)
- Login when bound beyond loopback; roles (viewer, operator, admin); machine ownership and
  exclusive control session; rate limiting on the action endpoint; authenticated MCP.
- Acceptance: non-loopback bind refuses to start without auth configured; tests for role checks.

### B-14 Preferences, shortcuts help
- Panel sizes and choices persisted; shortcut overview. The light and dark switch is dropped: the
  new design is light only (decided 2026-12-04, `docs/design-migration.md`).

### UI-00 to UI-12, CAM-01 to CAM-10 New design in the Agent-Native app
- Plan, phases and acceptance criteria: [design-migration.md](design-migration.md), architecture in
  [ADR-0011](adr/0011-workspace-inside-the-agent-native-app.md).
- Done: UI-00 (spike), UI-03 (shell, routes, drawer), `apps/web` removed, one URL. Status of each
  phase in section 8 of the plan.
- CAM done: CAM-01 (toolpath preview), CAM-02 (cutting order of parts), CAM-03 (tabs by hand),
  CAM-04 (cut direction, start point), CAM-05 (drill mode), CAM-06 (DXF layers), CAM-07 (ramp, lead-in), CAM-08
  (circles as G2/G3 arcs), CAM-09 (move, rotate, copy by number), CAM-10 (one job per tool). Limits are listed in section 5 of
  the plan.
- Done: a drawing with several tools runs as one program with the guided tool change between
  (ADR-0005, B-41). Open: imported G-code with `M6` split into program steps;
  the artboards 10 to 13 in Paper (Paper's weekly limit was still reached on 2026-12-04, the
  scheduled transfer follows). The chat approval card is amber through CSS.

### B-15 Storybook for complex components
- Stories for jog pad, artwork panel, approval card, probe editor.

### B-16 Extension points review
- Document how grblHAL/FluidNC, automatic spindle, tool changers, more probes, cameras and rotary
  axes would plug in (adapter capabilities, profile fields); no implementation.

## Definition of done

The implementation works; relevant tests pass; `pnpm typecheck`, `pnpm lint` and formatting pass;
documentation is updated; simulation compatibility is verified; errors are handled; safety
implications are evaluated (and `docs/safety.md` updated when relevant); nothing else breaks.
