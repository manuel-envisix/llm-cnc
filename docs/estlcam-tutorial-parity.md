# Estlcam 12 tutorial (Tic Tac Toe) step by step in Envisix CAM

Source: the Estlcam 12 beginner tutorial by the author of Estlcam
(YouTube `IJD_d1TBbxQ`, 1:09:11, transcript in German). The operator's goal: everything done by
hand in the video works the same way on the Envisix CAM page, and from chat and MCP.

Status per step: **same** (works like the video), **other way** (possible, different handling),
**missing**. Since ADR-0013 the steps are replayed in Estlcam 12 in the lab
(`scripts/estlcam-lab`) and compared with Envisix; "replayed" marks a step checked that way, and
`docs/estlcam-parity.md` lists what was seen. The video itself was not watched again: its steps
come from the transcript. Machine control parts of the video (jogging, touch-off, pause, broken tool) are
listed at the end; this page is about CAM.

## Tool list (1:42–9:00)

| Step in the video | Envisix | Status |
|---|---|---|
| New tool in an empty row: name, diameter | Tools: add tool | same |
| Z+ depth per pass, Fxy feed, Fz plunge feed, S speed | tool fields, per material rows | same |
| Detail view: rounded tabs ("Anbindungen verrunden") | `tabs.round` on the job | other way |
| Detail view: V-bit with tip angle | tool type V-bit, `angleDeg` | same |
| Räumzustellung in % or as "0,5mm" | stepover % in the tool and per job (B-41); "0,5mm" is turned into % of the diameter | same |
| Number fields calculate ("0,5/12,7*100") | calculating number fields, comma or point | same, replayed |
| Help on hover, F1 only as option | tooltips | other way |

## Spielfiguren (9:15–17:56)

The parts of this section run end to end on the simulated machine (`apps/server/src/tutorial-run.test.ts`): all nine Spielfiguren of the drawing as parts with two tabs each, a 20° plunge angle and G2/G3 arcs, a job without blocking diagnostics, approval, start, and the program completes.

| Step | Envisix | Status |
|---|---|---|
| Part: click a contour, path outside | Part → Auto: the contour nearest the pointer | same, replayed |
| Cut-out: path inside | Cut-out → Auto | same, replayed |
| Select by rectangle, Ctrl+A, Shift for more | Select; Ctrl+A takes the objects with an operation | same, replayed (Ctrl+A; the lab cannot drag a box) |
| Tabs: click on the path, length 8, height 4 | Tabs tool with the green dot on the path, tab length and height | same, replayed (tab height "Full": any height at or above the cut depth) |
| Delete an object (Entf) | Delete: the contour loses its operation; with the Drawing filter the drawing lines go too | same, replayed |
| Drill → Kreistasche, click the circle | Drill → Circular pocket (B-41); circles are taken from a distance | same, replayed |
| Stamp copies of the selection | Stamp with the point column; the copy snaps onto drawing points | same, replayed |
| Work area 200 × 150, Zero point → Centre | workpiece size, origin `stock`; the white area shows where the G-code lies | same, replayed (the two fields under the grid: the white area runs from the zero point to the right and upwards, grey elsewhere) |
| Move objects on the work area; it stays where it is | the workpiece is pinned once objects move; "Centre on workpiece" centres it again | same |
| Zero point in the work area's centre | origin `stock-centre` | same |
| Save CNC program asks for the depth of objects without one (20 mm on 19 mm) | Preview and Create job ask for the job depth when objects have none; it may reach into the spoilboard allowance (B-41) | same, replayed |
| Preview, simulation | Preview panel: toolpaths, machining time, objects per tool change in cutting order, rapids on or off | same, replayed; Play draws the cut as it goes, faster, slower and step by step |
| Save project (.E12) | every change is stored at once (B-33) | other way |

## Unterteil inside (28:35–36:55)

| Step | Envisix | Status |
|---|---|---|
| Cut-out, then "Pocket" button | Cut-out, Pocket; Pocketing per object with Estlcam's list (Linear, at an angle, Parallel, Peel, Halfpipe) | same, replayed |
| Manual contour along helper lines, jump gaps, Backspace | Part/Cut-out → Manual (B-29) | same |
| Tile 3 × 3 at 44 mm | Tile with count and spacing per axis, blue preview | same, replayed |
| Depth 10.5 for 9 selected pockets; yellow = no depth, blue = depth | depth field for the selection; yellow without depth, green to blue by depth | same, replayed |
| Finishing −0.3 makes pockets bigger | Finishing field, negative | same, replayed |
| Part + Cut-out, both selected, "Island" | Island; with objects inside selected only those stay standing | same, replayed |
| Circular pockets for magnets: depth 10, start depth 5 | Circular pocket, depth and start; the path edits are greyed out | same, replayed |
| Engrave 4 lines, select them, depth 1 mm | Engrave: click the lines; Select with Shift; depth in the line panel (`lineDepths`) | same, replayed (the flyout also offers right and left of the line, now in Envisix too) |
| Part 20 mm deep, 4 tabs | Part, its depth field, four tabs clicked on the path; a new part has no tabs, as in Estlcam | same, replayed |

## Unterteil outside (43:08–46:15)

| Step | Envisix | Status |
|---|---|---|
| Circular pockets for felt pads, depth 1 | Circular pocket: like Estlcam's Helical drill it enters on a helix in the middle, clears ring by ring outwards and finishes the wall; Drill makes a hole of the tool size in the centre | same, replayed |
| Text along a line: 18 mm, centred, italic, font Estlcam Geo1, depth 1 | a click on the line puts the text along it from the nearer end; Centre, italic, six single-stroke fonts (Sans is close to Geo1) | same, replayed |
| QR code from a PNG | the Text panel's QR code section: a PNG is read into its modules; Pocket joins the dark modules of a row, Drill makes a hole per module as wide as the tool; size, overlap, invert and depth as in Estlcam's QR dialog | same, replayed (the help texts and the dialog fields; the code is made by another program; the engrave and carve styles are not built) |
| Drag with Move, snapping to the centre mark | Move: green frame with centre cross, borders and corner circles; snaps to centres and corners of other objects, else to the grid; X, Y and turn fields | same, replayed (the lab cannot drag; frame and fields compared) |
| Zero at the crossing of the left and front edge | Zero → Crossing, or origin `front-left` | same, replayed |

## Deckel inside (51:10–57:48)

| Step | Envisix | Status |
|---|---|---|
| Tool 8 mm, depth per pass 8 | Tools | same |
| Big pocket 14 mm with the 8 mm tool | Pocket, tool per object | same |
| Circular pocket with 8 mm on a 5 mm circle: Estlcam complains at once | a warning over the drawing as soon as the mode or tool is set; the job refuses it | same, replayed (Estlcam writes "too tight for the selected tool" at the object and cuts along the line uncompensated; Envisix refuses) |
| Click the 3.175 mm tool: "apply to the selected circular pocket?" | a tool click with objects selected asks: selected objects or whole drawing | same, replayed (Estlcam asks "change tool for selected objects?") |
| Grip pockets through a helper contour beyond the edge | Cut-out, Pocket on the helper contour | same, replayed through its parts (Cut-out, Pocket and Island each replayed on their own; the combination was not run in one drawing) |
| Manual contour with a 1 × 1 mm grid | manual contour snaps to the drawing, elsewhere to the grid set in the edit panel | same, replayed: typing 1 mm into both grid fields draws a dotted 1 mm grid over the whole canvas; clicking points to draw a contour was not completed in the lab |
| Drawing update keeps the objects | replace the drawing (B-32) | same |
| One program with a tool change; Estlcam pauses and asks for the next tool | one program of the jobs per tool on the same zero; the Jobs page guides each change (spindle off, tool, Z, approval, start) | same, sender-managed (ADR-0005) |

## Deckel outside (1:00:00–1:07:31)

| Step | Envisix | Status |
|---|---|---|
| V-bit 12.7 mm, 90° | V-bit tool | same |
| Carve: click letters and logo | Carve | same, replayed |
| Side view shows the maximum carve depth (4.85 mm) | Side view under the drawing: the G-code from the front or the side with workpiece, spoilboard, safety height, tabs and the deepest cut; depth per object, a click selects it (`get_side_view`). A carve goes no deeper than the cone of the bit, as in Estlcam | same, replayed (the depth limit) |
| Depth 2 mm caps the carve; the floor is cleared | V-carve depth cap | same, replayed (the floor in Linear rows and a wall pass, then the V) |
| Räumzustellung 0.5 mm for the cleared floor | the stepover of the job or tool spaces the floor rings | same |
| Engrave lines with the V-bit at 1 mm; the shown width follows the depth | depth per line as in the Unterteil | same, replayed (the angle edited in the tool table; the band of the line halves when the depth halves; the absolute width was not measured): the band of a line is as wide as the V-bit cuts at the line's own depth |
| Safety height in the basic settings | Job panel, Cutting data: safety height per job, empty = machine profile | same |
| Tool lists saved with the project | one tool library for all drawings | other way |

## Machine part of the video, for reference

Jogging by mouse, keyboard, gamepad and handwheel, touch-off at edges with tool radius and paper,
corner with angle correction, pause and resume, resume after a broken tool from an object,
command line `XY`, `AZ1`. Envisix covers jogging, touch-off (B-32), angle correction (B-37) and
resume from a line; the safety rules in `docs/safety.md` apply.

## Order of the remaining work

1. Done: floor spacing of V-carves from the stepover, stepover input in mm.
2. Done: grid snapping for manual contours.
3. Done: warning while placing a circular pocket that the tool is too big; tool click applies to the
   selection.
4. Done: text in italic and more fonts (the operator does not need the QR code).
5. Done: move by dragging with snap points; safety height on the CAM page.
6. Done: one program with a guided tool change (ADR-0005).
