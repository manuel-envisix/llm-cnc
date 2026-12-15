# Estlcam parity of the CAM page

Every tool of the Envisix CAM page next to Estlcam 12, as replayed in the Estlcam lab
(`scripts/estlcam-lab/`). The rules are in [ADR-0013](adr/0013-estlcam-parity-by-replay.md): a
row is **same** only when the test it names checks that behaviour. Other statuses: **differs on
purpose** (with the reason), **differs** (a bug of the CAM page) and **not replayed yet**.

Estlcam's behaviour is described in our own words. The lab drawings are the game pieces of the
tutorial (`packages/cam/fixtures/spielfiguren.dxf`) and small test drawings: an O made of a
60 × 40 outline with a 30 × 20 hole, and a square beside it.

## Drawing and work area

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| A loaded DXF has no operations; every contour is a thin black line | the same; a job asked for before any operation says what is missing | same | `apps/server/src/dxf-artwork.test.ts` |
| X0 Y0 is the front left corner of the white work area, so the area moves with every zero | the same | same | `e2e/cam-zero.spec.ts` |
| A work area of 0 × 0 shows no white area at all | the workpiece of the Prepare page is always shown | differs on purpose: the workpiece size comes from the machine setup, not from the CAM page | – |
| The zero starts at the drawing's origin; the work area sits there until the zero moves | the workpiece is centred on the cut until an object moves or a zero is picked | differs on purpose: a centred workpiece needs no step for the common case | – |

## Operation tools: Part, Hole, Engraving, Drill

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Only the contour line nearest the pointer lights up; inside the material nothing does | the same, for every operation tool | same | `e2e/cam-contours.spec.ts` |
| A click gives the operation to that one contour; the outer outline of an O keeps its hole uncut | the same (`holes: false` on the shape) | same | `e2e/cam-contours.spec.ts` |
| Part on the hole of an O cuts outside that hole, like a part of its own | a click on a hole makes it an object of its own with that operation | same | `e2e/cam-contours.spec.ts` |
| Hole cuts inside the clicked contour, shown as a band, nothing hatched | the same | same | – |
| Part and Hole get no tabs until the operator places them | the same (tab count 0 by default) | same | `apps/server/src/dxf-artwork.test.ts` |
| Drill takes the nearest circle from well away from its line and marks its centre with a dot; the click drills there | the same for any contour: its centre | same | `e2e/cam-contours.spec.ts` |
| Drill has point functions like Zero: Automatic, crossing of two lines, circle through three points | Drill works on contours only | differs | – |
| Drill flyout: Drill, Helical drill, Thread | Drill, Circular pocket, Thread (planned) | differs: Thread missing | – |
| A box dragged with an operation tool gives it to every contour inside | the same | not replayed yet: the lab cannot drag | – |
| Carve on letters and logos | Carve with a V-bit | not replayed yet: the lab has no V-bit | – |

## Tabs

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Tabs button on a selected part; a click on the path places a tab | the same | same | `apps/server/src/zero-and-tabs.test.ts` |
| A green dot follows the pointer along the path while placing | the same | same | `e2e/cam-contours.spec.ts` |
| A tab shows as a gap in the band | the same | same | – |

## Path edits: Pocket and Island

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Pocket on a Hole fills it with clearing lines; the object becomes a pocket and has no tabs | the same | same | – |
| Island: select the outer object; it becomes a pocket and the objects inside it stay standing | the same; contours inside without an operation are cleared over | same | `e2e/cam-contours.spec.ts`, `contour-pick.test.ts` |
| Island with Shift adds or removes islands by clicking them | no Shift variant | differs | – |
| An engraving keeps Tabs and Overcut; Start point, Lead in, Pocket and Island are greyed out | not checked yet | not replayed yet | – |

## Text

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| The start point is picked with Automatic, crossing of two lines or circle centre, as for Zero | the same | same | `e2e/cam-contours.spec.ts` |
| Text styles: outer shape, inner shape, pocket outside or inside, engraving, carve outside or inside, frame | engraving only | differs | – |
| Bold, italic, left, centre, right, justified | italic and alignment | not replayed yet | – |

## Select flyout: Flip and Resize

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Flip draws a horizontal and a vertical green line through the selection; a click on one flips about it | the same; two buttons do the same for the keyboard | same | `e2e/cam-contours.spec.ts` |
| Resize shows width, height and factor of the selection; a new value scales it, the others follow | the same | same | `e2e/cam-contours.spec.ts` |
| Ref sets another centre for flip, turn and stamp | planned | differs | – |

## Select flyout: Tile

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Count and spacing to the right and upwards; the spacing starts at the drawing plus a tool diameter on each side plus 1 mm (33 mm became 40 mm with a 3 mm tool) | the same | same | `e2e/cam-contours.spec.ts`, `transform.test.ts` |
| The copies show in blue before OK | the same | same | `e2e/cam-contours.spec.ts` |
| A circular tile mode, "Machine one by one" and "Group" | grid only | differs | – |

## Defaults of a new object

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Cutting depth "Ask": the depth is asked for when the program is saved | parts go through the stock; other objects need a depth before a job | differs on purpose: a through cut is known from the workpiece, so Envisix does not ask | – |
| Tab length 3 mm, tab height "Full" (as high as the material) | 6 mm long, 3 mm high | differs: the CAM cannot leave a tab of full height yet | – |

## Zero

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Automatic snaps to corners, joints, circle centres and the grid; Ctrl turns snapping off | the same | same | `e2e/cam-zero.spec.ts`, `zero-pick.test.ts` |
| Crossing of two lines, both extended | the same | same | `e2e/cam-zero.spec.ts` |
| Circle centre through three clicked points | the same | same | `e2e/cam-zero.spec.ts` |
| The tool stays active after a pick | the same | same | `e2e/cam-zero.spec.ts` |
| Center places the toolpaths in the middle of the work area | the same | same | `apps/server/src/zero-tool.test.ts` |
| Margin: a number for left and front, L R F B for edges, C for the path centre line, formulas | the same | same | `apps/server/src/zero-tool.test.ts`, `zero-pick.test.ts` |

## Not replayed yet

Select and its filters, Move, Stamp, Preview, Start point, Lead-in point,
the property panel fields, the tool table, the edit panel (grid, work
area, copy, paste, delete, group) and undo. Estlcam's Part flyout holds only Auto and Manual;
the Envisix entry "Open holes" was removed from the palette, since Part on the outline and Hole
on each hole give the same cut. The rows of
`docs/estlcam-tutorial-parity.md` that have no row here have not been replayed in the lab.
