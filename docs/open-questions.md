# Open questions and assumptions

Items here are unverified. Resolve them by measurement, documentation or a decision — then move the
answer into the relevant doc or ADR and delete the entry.

## Product

| # | Question | Current assumption |
|---|---|---|
| P1 | Repository is named `llm-cnc`, product "Envisix CNC". Rename repo? | Keep repo name; package scope `@envisix/*` |
| P2 | First AI providers? | Anthropic, OpenAI, OpenAI-compatible local (Ollama) |
| P3 | Is subscription-based auth usable? | Agent-Native's "ChatGPT plan access" works only on the built agent on 127.0.0.1 (`pnpm dev` runs it that way); the redirect to OpenAI is verified; a full login with a real account has not been tested here |
| P4 | Single user or multi-user locally? | Single local operator; agent sidecar without login on 127.0.0.1 |

## Target machine (verify at the machine, with the user present)

| # | Question |
|---|---|
| H1 | Hardware emergency stop: installed and verified by the operator (2026-12-06). Still open: what does it cut (motors, spindle, controller power)? Does GRBL see a reset? |
| H2 | Touch plate thickness and wiring polarity (`$6=0`) once installed |
| H3 | Exact machine coordinates after homing with `$23=2` and front-right homing |
| H4 | Real usable Z travel and clearance with the current spindle/tool |
| H5 | Is `$10=19` as intended (which position type and buffer/pin fields are reported)? |
| H6 | Does the controller reset on serial (DTR) open? Affects connection-loss recovery. If yes, the unknown FastBoot bootloader delay precedes the GRBL banner — connect logic must tolerate it. Seen 2026-12-08: not always; with USB only it did not reset on open (see H12) |
| H7 | Is the spindle relay (Songle SRD-05VDC) wired to GRBL spindle-enable, i.e. do `M3`/`M5` switch it? Current assumption: manual spindle, no effect |
| H8 | Microstepping, steps/rev, belt pulley teeth (pitch likely 3 mm), Z lead (≈1 mm?) — `$100`–`$102` not yet calibrated against measured travel |
| H9 | Build info (`$I`), offsets (`$#`) and startup blocks (`$N`) not yet backed up |
| H10 | Ottertools XYZ plate 90 × 90 × 8 mm: wall thickness, recess depth, lip overhang, contact faces; NO or NC; controller `$6` (probe pin invert) |
| H12 | Replies arrive one write late (measured 2026-12-08, USB only, COM3 with the FTDI adapter, `serialport` 13 on Windows): the board's answer to `?` reached the host only when the next byte went out; UGS (jSerialComm) on the same port does not show it. Every successful connect since 2026-12-05 took 4.5–6.4 s, i.e. it got through only when the Ctrl-X after the banner wait released a held banner; when the board did not reset on open, connect failed. Since 2026-12-08 connect polls `?` and accepts a status report. Still open: library or driver (FTDI latency timer, read timeouts in the bindings)? While connected, the 200 ms status poll keeps replies flowing, so `ok`, alarms and status arrive up to 200 ms late; the many "status stale" events during homing may come from this. |
| H13 | X travel: the profile has the measured 278.5 mm, the controller `$130=270`. The operator sets `$130=278.5` in the Console after a `$$` backup (steps in `docs/hardware/target-machine.md`); until then "Compare settings" reports the difference. |
| H11 | Travel calibration for Y: Y homes in the negative direction (`$23=2`), so GRBL puts the homed position at −`$131` + pull-off. A new `$131` shifts every Y machine coordinate and needs re-homing. How should the machine setup page measure and switch Y safely? X (homing toward +) can be calibrated already. |

## CNCjs integration (verify against a running CNCjs, no hardware needed)

| # | Question |
|---|---|
| C1 | Where is the JWT signing secret stored/generated and how should Envisix obtain a token for its own service user? |
| C2 | Exact behaviour of `gcode:stop` vs `reset` for Grbl; does `gcode:stop {force:true}` soft-reset? |
| C3 | How the CNCjs feeder/sender treats `M6`/`T` words and `%wait`; can we fully own tool changes? |
| C4 | Can CNCjs be pointed at a virtual serial port (for integration tests against our simulator)? |
| C5 | Does binding CNCjs to `127.0.0.1` with `--allow-remote-access=false` fully prevent LAN access? |
| C6 | Packaging: run CNCjs from npm (`cncjs` global) or vendored as a pinned dependency of the server? |

## G-code handling (decisions taken in Phase 3, revisit if needed)

| # | Decision / question |
|---|---|
| G1 | Jobs reject `G10`, `G92*`, `G28/G30`, `G53` and `G38.x`: offsets, stored positions and probing are handled by Envisix workflows, not inside programs. Revisit if imported CAM output commonly uses `G53` for safe retracts. |
| G2 | `G93` inverse time is rejected; `G43.1` is a warning. |
| G3 | The interpreter is profile-agnostic; spindle (`M3/M5` no effect), coolant and envelope checks belong to `packages/validation` (Phase 5). |

## Implementation status to verify

| # | Item |
|---|---|
| V1 | Agent-Native providers (API keys, ChatGPT subscription, Ollama) were not exercised with real credentials; only the offline model is tested |
| V2 | Docker image and compose files are checked in CI only (no Docker on the dev machine). The agent container (production build + Postgres + `AUTH_DISABLED`) is unverified until CI runs |
| V5 | Agent chat cosmetics: the model picker shows the OpenAI engine's default model name (e.g. "GPT-6 Luna") while the offline endpoint answers — the agent must not pin a model to hide this, a pinned model overrides the operator's provider choice; the `approvalLabel` text is not shown on the framework's approval card |
| V6 | Agent-Native is pinned (`core 0.235.0`, toolkit `0.231.0`); upgrade path and template drift unreviewed |
| V3 | `GrblMachineAdapter` is tested against the emulator; behaviour on the real Cyclne controller (banner timing with the FastBoot bootloader, `$10=19` report format) must be confirmed at bring-up |
| V4 | Single local operator: all web clients act as `local-ui`; remote access needs authentication before binding beyond 127.0.0.1 |

## Simulation

| # | Question |
|---|---|
| S1 | Reuse `grbl-sim` (C) or cncjs-org `gcode-interpreter`/`gcode-toolpath` vs own TypeScript twin? |
| S2 | Heightmap resolution vs performance for a 270 × 300 mm bed in the browser |
| S3 | Measure the spoilboard height, stock position and clearances, and the actual spindle and gantry geometry. The digital twin currently uses virtual fixture clearances, a virtual start position, and generic spindle geometry. |
| S4 | Compare a timed X/Y homing trace to the twin's seek, locate and pull-off phases. The phase motion uses an idealized constant rate per axis and does not model acceleration or switch hysteresis. |
| S5 | Record a session on the real machine (`ENVISIX_GRBL_RECORD_DIR`) and add it to `packages/grbl-adapter/fixtures/`. B-10 replays the emulator recording; a real-machine fixture is still missing. |
| V2 | Why does the framework's prompt composer log "Maximum update depth exceeded" while the JONAS test types the prompt into the chat sidebar? | Seen in the dev server log of `e2e/jonas.spec.ts` (tiptap `onUpdate` in `PromptComposer`). The test passes and the chat works. Not yet checked whether it also happens without the Envisix layout around `AgentSidebar`. |
| V3 | Does "Sign in with ChatGPT" work in the agent app after the move of the workspace into it? | The redirect to OpenAI worked in the spike. A login with a real account is not tested (see P3). |

## CAM page (Estlcam layout, ADR-0012)

| # | Question |
|---|---|
| C1 | What each flyout of Estlcam's palette does in each work mode. The page follows the operator's screenshots: Select with Move, Mirror, Scale, Tile, Stamp, Ref and the selection filters; Part, Cutout and Engrave with Auto and Manual; Drill with drill, helical and thread. A second analysis of the Estlcam CAM editor is running; adjust `operations.ts` when it reports. |
| C2 | Answered by the analysis (`estlcam_rea/tool-mode-ui-map.md`): the gear recognises the contour under the pointer; the dialog with diameter ranges is the separate Automatik menu. Built that way. |
| C4 | Manual contours close; an open manual engraving (Estlcam's checkmark for Engraving and Carve) is not built, because shapes are closed regions. |
| C5 | Answered: placements can mirror now, and the Stamp panel has a Mirror box. Estlcam mirrors while H or V is held; the page uses the box instead. The Ref tool (another reference point than the selection centre) is still planned. |
| C6 | Estlcam's manual route search is time-limited and branches from both ends; the page uses a shortest-way search with the same five-times limit. Check with a drawing that has gaps and crossings without shared points whether the suggestions match. |
| C3 | Answered by `estlcam_rea/start-lead-and-tabs.md` (`Add_Anbindung`): a click within twice the tab length of a tab removes it. Built that way; the page measures the straight distance, Estlcam the distance along the contour. |
| C7 | Compared on 2026-12-08: `Spielfiguren_9mm.nc` from Estlcam 13.021 against a job from the same DXF (3 mm end mill, 3 mm passes, 9.5 mm deep, 2 rounded tabs 8 mm long and 4 mm high, ramp 20°, all shapes as parts). Same: depth steps −3, −6, −9, −9.5; tab top −5.5; size of the cut 124 mm wide. Cut length 7058 mm here, 7137 mm in Estlcam (−1.1 %). Rapid moves 1249 mm here, 1032 mm in Estlcam (+21 %), with 41 against 53 rapid lines. Estlcam cuts with 596 G2 and G3 arcs; this job had arcs off. Estlcam treats the round holes as circle pockets ("Kreistasche") and some inner shapes as cut-outs; here all shapes were parts, so the hole passes differ. Still open: the shorter rapid way of Estlcam (its contour order), and a run with the same modes as the `.E12` project. |
| C8 | Estlcam's Kacheln splits a job larger than the machine into tiles that are cut one after another, with the stock moved between them. The Tile tool here repeats the selection in columns and rows instead. Real tiling needs a measured way to move the stock and set the zero again; not built. |
| C9 | Answered and built: `create_resume_job` makes a new job from a line where a cut begins (`list_resume_points`). Check on the machine that the plunge into the existing groove at the start point is gentle enough with the plunge feed. |
| C10 | Answered: GRBL 1.1 accepts jog commands only in Idle or Jog, not in Hold, so a paused job cannot be jogged and continued. Stop, jog and resume from a line (C9). |
| C11 | Built: `rotationDeg` turns the job about X0 Y0; the job dialog measures it from two touches on the front edge. Not built: a turn about another point than X0 Y0. |
| C12 | Built: text at a point or along an open line (`texts`); the QR image of the tutorial traces into 28 shapes. Open: whether a traced QR code of 40 mm stays readable after pocketing with a 3 mm tool. |
| C13 | Built: drawings are kept 30 days (`list_artworks`, `open_artwork`), and `replaceArtworkId` keeps the objects of a new drawing version. Open: a project file to move between computers; the job bundle covers jobs only. |
| C14 | Built: number fields on the CAM page calculate (`19-10,5`). |
