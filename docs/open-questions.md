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
| V7 | The framework's prompt composer logs "Maximum update depth exceeded" while the JONAS test types the prompt into the chat sidebar (tiptap `onUpdate` in `PromptComposer`, dev server log of `e2e/jonas.spec.ts`). The test passes and the chat works. Not updated in B-38 (see V6); check again with the next Agent-Native update. |

## Simulation

| # | Question |
|---|---|
| S3 | Spoilboard height, stock position and clearances, spindle and gantry sizes of the real machine. The twin uses virtual values. Take what the live-run logs record and list the rest for the operator to measure (B-39). |
| S4 | Compare a timed X/Y homing run from the logs to the twin's seek, locate and pull-off phases; the twin moves at a constant rate per axis without acceleration or switch hysteresis (B-39). |
| S5 | A recorded real-machine session as a replay fixture in `packages/grbl-adapter/fixtures/` (B-10, B-39). |

## CAM page (Estlcam layout, ADR-0012)

| # | Question |
|---|---|
| E6 | Estlcam's manual route search is time-limited and branches from both ends; the page uses a shortest-way search with the same five-times limit. Check with a drawing that has gaps and crossings without shared points, against `estlcam_rea/manual-contours.md`, whether the suggestions match. |
