# Open questions and assumptions

Items here are unverified. Resolve them by measurement, documentation or a decision. Then move the
answer into the relevant doc or ADR and delete the entry. Numbers are not reused.

The operator answered the list on 2026-12-09. Decided work moved to `docs/backlog.md` (B-33 to
B-40); decisions moved to the ADRs, `docs/architecture.md` and `docs/hardware/`.

## Target machine (verify at the machine, with the user present)

| # | Question |
|---|---|
| H2 | Touch plate: the Ottertools XYZ plate is present, but the capacitor and resistor on its input are missing, as on the probe. Once they are in: contact type (normally open or closed) and `$6`. The preset uses 10 mm for X and Y and 3 mm for Z (plate top above the stock, measured by the operator); each value is editable in the probe library. |
| H3 | Exact machine coordinates after homing with `$23=2` and front-right homing. |
| H14 | Spindle relay (B-40): once it is wired to the spindle enable output, check that `M3 S<$30>` switches it on and `M5` off, also with `S0`, before choosing "by GRBL" in Machine setup. Whether the relay also follows the PWM output is not known. |

## Implementation status to verify

| # | Item |
|---|---|
| V6 | Agent-Native stays on `core 0.235.0` and toolkit `0.231.0` with two patches (`patches/`, B-38). Version 0.239.0 (2026-12-08) moves the chat UI to another component library and still drops `approvalLabel` in the client. Before an update: check whether the patches are still needed, port them, and run the E2E tests. |
| V7 | The framework's prompt composer logs "Maximum update depth exceeded" while the JONAS test types the prompt into the chat sidebar. Checked 2026-12-09 on Agent-Native 0.235 with toolkit 0.231: the loop starts in `onUpdate` of `dist/composer/TiptapComposer.js`, which sets React state on every editor transaction. It appears with `pressSequentially` and not with `fill`, and not when a person types in the browser. The chat still works. Check again with the next Agent-Native update. |

## Simulation

| # | Question |
|---|---|
| S3 | No live-run log with machine dimensions exists in the repository or `data/` (checked 2026-12-09; the real database holds only simulation entries and no session was recorded). The twin's values to replace, measured with the 3 mm end mill at the machine: (1) table or spoilboard top in machine Z after probing on it (twin: table 90 mm below the power-up Z, no spoilboard); (2) spoilboard thickness; (3) the usual front-left stock corner in machine X/Y (twin: X −255, Y −290); (4) free height from the spindle nose at Z top to the table; (5) height under the gantry beam, for clamps (not modelled); (6) stick-out of the 3 mm end mill below the collet nut. |
| S4 | The twin now homes like GRBL 1.1: acceleration per axis ($120, $121), an abrupt stop on the switch, the pull-off at the seek rate, the locate at the feed rate and `$26` after each of the four phases (B-39). Still to compare: one recorded homing on the real machine, time from `$H` to `ok`, against the twin (`simulated-adapter.test.ts`, "times homing like GRBL 1.1"). Switch hysteresis is not modelled. |
| S5 | No real session has been recorded yet. Next live run: set `ENVISIX_GRBL_RECORD_DIR=data/grbl-sessions` before `pnpm dev`, connect, home, jog, probe Z; then copy the file into `packages/grbl-adapter/fixtures/` (see `docs/hardware/simulator-gaps.md`). The same file answers S4. |

## CAM page (Estlcam layout, ADR-0012)

| # | Question |
|---|---|
| E6 | The route search now follows Estlcam's order (2026-12-09, `trace.ts`): shared end points first, then lines that cross without a shared point (`Schnittpunkt`), then the smallest gap (`Nahpunkt`), within five times the straight distance. Not modelled: Estlcam's time budget (150 ms, 50 ms on fast pointer moves), its turn-angle check of 179°, and the extrapolated point at a dead end. Compare live on the verification drawings of `estlcam_rea/manual-contours.md` (Y branch, crossing, dead end, gaps). |
| E7 | Thread (2026-12-16): Estlcam's "Save CNC program" wrote no file in the lab, so only the preview was compared. Envisix plunges to the thread depth at the centre, moves out to the thread radius and climbs one counterclockwise turn (G3) per pitch, which gives a right-hand inside thread in climb milling. The other variants follow from climb milling: inside G3, outside G2; a right-hand thread rises inside and falls outside, a left-hand one the other way. Check against a G-code file from Estlcam with each thread variant: arc direction, start angle, the move out (straight or an arc) and the passes. |
| E8 | Pocketing (2026-12-16): Estlcam gives a new pocket Linear; Envisix starts with Parallel, so the pockets of existing drawings keep their offset rings. Decide with the operator whether new pockets should start with Linear. |
| E9 | Engraving side (2026-12-16): Estlcam reads right and left of an open line from the end nearest the click and remembers that per object. Envisix stores the side in the drawn direction; the Right and Left tiles change a selected line in its drawn direction, which can be the other side than in Estlcam when the line was clicked from its far end. |
| E10 | Chamfer (2026-12-16): the depth Estlcam uses for a chamfer was not measured, because saving the program writes no file in the lab. Envisix puts the V-bit tip at the wall and goes as deep as the cone needs for the width (1 mm deep for 1 mm with 90°). Compare the G-code once a file can be saved. |
| E11 | Peel (2026-12-16): the lab image shows the arcs but not the direction they are cut in, nor how Estlcam moves between them. Envisix cuts every arc counter-clockwise and moves straight to the next one at depth when that move passes only cleared area, else it lifts. Compare the G-code once a file can be saved. |
| E12 | Carve floor (2026-12-16): Estlcam warns "High carve stepover" at 75 %, but its help gives no limit. Envisix gives no warning yet. Find the limit by trying stepovers in the lab. |
| E13 | Mark tabs (2026-12-16): Estlcam writes a program that moves to the middle of each tab and waits there, so clamps can be placed under the tabs. Envisix has no such program: it needs a pause the operator ends (M0 on GRBL), and the sender, the job state and the approval rules do not handle M0 yet. Decide whether to support M0 pauses (docs/safety.md) before building it. |
| E14 | Depth question (2026-12-16): Estlcam offered 3.00 mm in the depth question of the preview, with a 3 mm tool and 1 mm depth per pass. Whether that is the tool diameter, a fixed default or the last answer was not found out. Envisix offers the job depth, else the tool diameter. |
| E15 | Outline text (2026-12-17): the size field is not the em. In the lab a capital O of a 10 mm text with DejaVu Sans measured 13.7 mm, so Envisix scales its font to that ratio (1.37 of the size for the capital O), and the frame of the outside styles was 7.5 mm wider on each side at size 10 (Envisix: 0.75 of the size). Both come from one reading each. Not compared: the toolpaths of the outside styles with the counters, the frame options behind Estlcam's frame button, character width and spacing fields, justified text. The font is Roboto Regular (SIL Open Font License 1.1) converted by `scripts/font-outlines/build.mjs`; Estlcam uses the system fonts. |
| E16 | QR code (2026-12-17): Estlcam's QR function also has Engrave and Carve styles. Its help says only that the size of Drill and Engrave follows the tool diameter and that size is adjustable for Pocket and Carve. What an engraved module looks like (a dot, a square outline, a line) was not replayed. Envisix builds Pocket and Drill. Replay Engrave and Carve with a QR picture in the lab before building them. Lab attempt (2026-12-17): File, Open with a PNG shows a chooser with QR Code, Carve, Halftone and Laser. The chooser did not react to clicks or keys under Xvfb, so the QR dialog was not reached. Halftone and Laser are picture functions Envisix does not have either. |
| E17 | Negative start level (2026-12-17): Estlcam lifts an object above the material with a negative start level and cutting depth 0, to trace its shape in the air. Envisix refuses a cutting depth of 0 and treats start levels at or below 0 as none. Building it means allowing cuts at or above the stock top in the job validation (docs/safety.md). Decide whether a job with air-only paths is wanted. Built on 2026-12-17 after the user said to continue: startDepthMm may be negative down to -20 mm, the total depth is cutting depth plus start level, and validation already treats Z at or above the stock top as no cut. Differences: Envisix still needs a cutting depth above 0 (Estlcam takes 0),; a start level at or above the safe height is refused. |
| E18 | Linear pocket G-code (2026-12-18): compared with Estlcam's saved file for a 60 × 40 mm pocket. Open: whether to ramp into the first row like Estlcam (Envisix plunges), to space the rows exactly at the stepover, to rough with 0.225 mm left on the walls and finish the wall at every depth, and to stop the 0.03 mm drift of the row ends. All of them cut the same pocket; none blocks milling. Circular pockets, text and carving were not compared in saved files yet. |
| E19 | Circular pocket ring spacing (2026-12-18): Estlcam's Helical drill rings of a 10 mm circle with a 3 mm tool were 0.3 mm apart in radius (diameter steps of 0.6 mm); Envisix steps the radius by the stepover (20 % = 0.6 mm). Unknown whether Estlcam halves the stepover for rings or uses a hidden tool value of 10 %. Envisix cuts less material per ring, so its rings are safe, but they are fewer. |
