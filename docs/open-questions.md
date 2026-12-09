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

## Implementation status to verify

| # | Item |
|---|---|
| V5 | The chat's model picker shows the OpenAI engine's default model name (e.g. "GPT-6 Luna") while the offline endpoint answers, and the approval card does not show `approvalLabel`. The page must show what really answers; a pinned model is not the fix, because it overrides the operator's provider choice. Work in B-38. |
| V6 | Agent-Native is pinned (`core 0.235.0`, toolkit `0.231.0`). Check the update path and template drift in B-38. |
| V7 | The framework's prompt composer logs "Maximum update depth exceeded" while the JONAS test types the prompt into the chat sidebar (tiptap `onUpdate` in `PromptComposer`, dev server log of `e2e/jonas.spec.ts`). The test passes and the chat works. Check it with the update in B-38. |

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
| E7 | Compared on 2026-12-08: `Spielfiguren_9mm.nc` from Estlcam 13.021 against a job from the same DXF (3 mm end mill, 3 mm passes, 9.5 mm deep, 2 rounded tabs 8 mm long and 4 mm high, ramp 20°, all shapes as parts). Same: depth steps −3, −6, −9, −9.5; tab top −5.5; size of the cut 124 mm wide. Cut length 7058 mm here, 7137 mm in Estlcam (−1.1 %). Rapid moves 1249 mm here, 1032 mm in Estlcam (+21 %), with 41 against 53 rapid lines. Estlcam cuts with 596 G2 and G3 arcs; this job had arcs off. Estlcam treats the round holes as circle pockets ("Kreistasche") and some inner shapes as cut-outs; here all shapes were parts, so the hole passes differ. Still open: a run with the same modes as the `.E12` project. The shorter rapid way is work in B-35. |
