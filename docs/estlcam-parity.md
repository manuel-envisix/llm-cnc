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

## Colours, selection and Delete

| Behaviour in Estlcam | Envisix | Status | Test |
| --- | --- | --- | --- |
| An object without a depth is yellow; with a depth it is shaded from green (shallowest) to blue (deepest), blue when all are equally deep | the same, parts going through included | same | – |
| The selection is red | the same | same | `e2e/cam-contours.spec.ts` |
| Ctrl+A selects every object with an operation, not the plain drawing lines | the same | same | – |
| Delete takes the operation from the selected objects; the drawing lines stay | the same | same | – |
| Select filter Object: a click or box takes objects with an operation; a plain drawing contour or line is not selected | the same | same | `e2e/cam-estlcam.spec.ts` |
| Select filter Drawing: a click takes the drawing contour or line, with or without an operation, one element at a time | the same | same | `e2e/cam-estlcam.spec.ts` |
| Delete with the Drawing filter removes the drawing lines themselves | the same; they are no longer shown or cut, and undo brings them back with their operation | same | `apps/server/src/machining-order.test.ts`, `e2e/cam-estlcam.spec.ts` |
| Start level: the distance of an object to the top surface when it starts deeper, so the tool does not cut air; the total depth is the cutting depth plus the start level; calculating field | the Start field of the panel: the same total depth, calculating field | same for positive values (from Estlcam's help text, not replayed in the lab) | `packages/cam/src/contour-objects.test.ts` |
| A negative start level lifts the object above the material, to trace its shape in the air with cutting depth 0 | the start depth field takes negative values down to -20 mm; the total depth is cutting depth plus start level, so every cut can stay above the stock top | partly: a cutting depth of 0 is still refused; a start level at or above the safe height is refused | E17 |
| The name box of the object panel renames the object; the name shows in the panel, the preview and the tooltip | the same; an empty name goes back to the automatic label | same | `apps/server/src/machining-order.test.ts`, `e2e/cam-estlcam.spec.ts` |
| Select filter Layer: a click on any element, plain drawings included, selects everything on its layer | the same | same | `e2e/cam-estlcam.spec.ts` |
| Preview first asks for a depth for the yellow objects | the same question before the preview and before the job | same | `e2e/cam-estlcam.spec.ts` |
| Preview shows the toolpaths with dashed rapids, the machining time, and per tool change the operations in cutting order | the same in a Preview panel; a click on an operation selects its object | same | `e2e/cam-estlcam.spec.ts`, `apps/server/src/side-view.test.ts` |
| "Show rapid moves" hides the rapids | the same | same | `e2e/cam-estlcam.spec.ts` |
| Play draws the toolpath as far as the tool has come, the tool as a red dot, at about machining speed; a second click pauses | the same; the moves are timed from the estimated machining time | same | `e2e/cam-estlcam.spec.ts`, `playback.test.ts` |
| While it plays, the arrow buttons make it faster; while paused, the back arrow steps one move back | the same, with the speed shown (¼× to 512×) | same | `e2e/cam-estlcam.spec.ts` |
| Four arrows and a turn button rotate the 3D view | the same arrows in the Preview panel: up and down tilt, left and right turn by 15°, the middle button goes back to the top view; away from the top view the panel draws the toolpaths turned, the drawing keeps the top view | same | `view3d.test.ts`, `e2e/cam-estlcam.spec.ts` |
| Group in the edit bar groups the selection; the panel then names it "Group 1" and a click on any member selects the whole group | the same; a group that touches the selection is merged into the new one | same | `e2e/cam-contours.spec.ts`, `groups.test.ts` |
| Ctrl+click selects one object inside a group; Ungroup dissolves the selected group | the same | same | `e2e/cam-contours.spec.ts` |
| Groups inside groups | one level only | differs | – |

## Operation tools: Part, Hole, Engraving, Drill

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Only the contour line nearest the pointer lights up; inside the material nothing does | the same, for every operation tool | same | `e2e/cam-contours.spec.ts` |
| A click gives the operation to that one contour; the outer outline of an O keeps its hole uncut | the same (`holes: false` on the shape) | same | `e2e/cam-contours.spec.ts` |
| Part on the hole of an O cuts outside that hole, like a part of its own | a click on a hole makes it an object of its own with that operation | same | `e2e/cam-contours.spec.ts` |
| Hole cuts inside the clicked contour, shown as a band, nothing hatched | the same | same | – |
| Part and Hole get no tabs until the operator places them | the same (tab count 0 by default) | same | `apps/server/src/dxf-artwork.test.ts` |
| Drill takes the nearest circle from well away from its line and marks its centre with a dot; the click drills there | the same; only circles are taken this way | same | `e2e/cam-contours.spec.ts` |
| Away from circles Drill snaps to corners and line ends and drills there as an object of its own; the dot is red when free, blue when snapped | the same; the hole is a small ring of the tool's size, drilled at its centre | same | `e2e/cam-contours.spec.ts` |
| Drill has point functions like Zero: Automatic, crossing of two lines, circle through three points | the same | same | `e2e/cam-contours.spec.ts` |
| Drill flyout: Drill, Helical drill, Thread | Drill, Circular pocket, Thread | same | `apps/server/src/thread.test.ts` |
| Engraving flyout: on the line, right, left; next to them Auto and Manual. A selected engraving changes to the side clicked | the same | same | `e2e/cam-contours.spec.ts` |
| Right and left of a closed contour follow its drawn direction: right of a counter-clockwise rectangle is outside with rounded corners, of a clockwise one inside | the same | same | `packages/cam/src/estlcam-parity.test.ts` |
| Right and left of an open line are read from the end nearest the click; a second click from the other end adds a second engraving on the other side | the side is read the same way; a line keeps one engraving, so the second click turns it to the other side | other way | `e2e/cam-contours.spec.ts` |
| A box dragged with an operation tool gives it to every contour inside | the same | not replayed yet: the lab cannot drag | – |
| Carve on letters and logos | Carve with a V-bit | same, replayed (Estlcam takes a flat tool as a 90° bit after a warning) | `estlcam-parity.test.ts` |
| A carve wider than the bit goes only as deep as the cone (3 mm 90° bit on an 8 mm wide shape: 1.5 mm); inside it the floor is cleared, in the preview as Linear pocketing plus a wall pass, and no depth is asked | the same depth limit, also in the suggested depth; the floor first in Linear rows at the floor stepover, then round its wall, then the V in rings | same | `estlcam-parity.test.ts`, `apps/server/src/side-view.test.ts` |
| A carve with a high stepover (75 %) warns that the floor will be rough | no warning | differs (open question E12) | – |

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
| The pocket keeps the corner overcuts the hole had | the same | same | `estlcam-parity.test.ts` |
| Pocketing field of the object: Linear, Linear 0°, 90°, 45° and −45°, Parallel, Peel, Peel from inside, Peel from outside and Halfpipe | the same list; Linear rows at most the stepover apart, joined where the tool can go straight on | same | `e2e/cam-contours.spec.ts`, `estlcam-parity.test.ts` |
| Plain Linear runs its lines along the longer side (a tall rectangle gets vertical lines); the angles are counted clockwise, so 45° falls to the right and −45° rises | the same | same | `estlcam-parity.test.ts` |
| Peel from inside: the tool plunges along the inner boundary (an island with no material left) and works out to the outer boundary like Peel; Peel from outside the other way round | rings at the stepover from the island, or from outside the outline, so each cuts one stepover; rings stop a tool radius from the walls that stay, which get a pass at the end. Without an island Peel from inside warns and clears with Parallel | same | `estlcam-parity.test.ts` |
| Halfpipe: a half round floor along the pocket, as deep as half its width; the depth field is not asked. The preview lists a roughing and a finishing step, and the finishing passes run across the pocket | roughing in depth passes, then finishing in rings along the pocket at a close spacing (Envisix paths keep one depth each, so they cannot run across). A flat end mill stops where its edge meets the round, a ball end mill where its ball does. The object still wants a depth before the job is made, though Halfpipe does not use it | differs: finishing direction, depth asked | `estlcam-parity.test.ts` |
| Peel: the largest circle is cleared on a spiral, then arcs work along the pocket into the corners; the tool never cuts at full width and the stepover is limited to 45 % | the same: arcs about points on the centre line of the pocket, each cutting at most the stepover; a move between arcs stays down where it passes only cleared area. The arcs all run one way (open question E11) | same | `estlcam-parity.test.ts` |
| A new pocket starts with Linear | a new pocket starts with Parallel, so jobs made before keep their paths (open question E8) | differs | – |
| Linear ramps along the line when a plunge angle is set | the lines plunge; only rings ramp | differs | – |
| Island: select the outer object; it becomes a pocket and the objects inside it stay standing | the same; contours inside without an operation are cleared over | same | `e2e/cam-contours.spec.ts`, `contour-pick.test.ts` |
| Islands selected with Shift as well as the outer object: only those stay standing, other objects in the area are not islands | the same | same | `contour-pick.test.ts` |
| Island on an existing pocket breaks it back into its objects: they get their operation from before and stay selected | the same while the page is open; after a reload the objects become holes | same | `e2e/cam-contours.spec.ts`, `contour-pick.test.ts` |
| Drill, Helical drill and Thread grey out every path edit; Helical drill keeps Start and Finishing, Drill has no Finishing | the same | same | `e2e/cam-contours.spec.ts` |
| An engraving keeps Tabs and Overcut; Start point, Lead in, Pocket and Island are greyed out | Start point, Lead in, Pocket and Island are greyed out; tabs are for parts and cut-outs only | differs: no tabs on engravings | `e2e/cam-contours.spec.ts` |

## Path edits: Start point and Lead in

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Start point on a closed contour: the cut starts at the clicked point | the same | same | `e2e/cam-contours.spec.ts` |
| An open engraving takes only one of its ends as start point; it is then cut from there on every pass, back to the start in the air | the same (Start point in the panel of the selected lines) | same | `e2e/cam-contours.spec.ts`, `estlcam-parity.test.ts` |
| An open engraving without start point is cut back and forth | the same | same | `estlcam-parity.test.ts` |
| A closed engraving takes no start point | Start point is greyed out for engravings | same | `e2e/cam-contours.spec.ts` |
| Lead in: first a click on the contour, then where the tool goes down | the same | same | `e2e/cam-contours.spec.ts` |
| A lead-in cannot be combined with tabs: setting one takes the tabs away | the same; tabs placed by hand take the lead-in away again | same | `apps/server/src/lead-in-tabs.test.ts` |

## Path edits: Corner overcut

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| With an object selected, Overcut takes clicks on its corners; a click on an overcut corner removes it | the same; without a selection every part, hole and pocket counts | same | `e2e/cam-contours.spec.ts` |
| The tool runs into the corner along the bisector until its edge reaches the sharp corner (a dog bone), drawn as a red bump past the corner | the same, drawn as the tool circle at that point | same | `estlcam-parity.test.ts`, `contour-pick.test.ts` |
| Works on holes, pockets and the inside corners of parts | the same; outside corners are left alone | same | `estlcam-parity.test.ts` |
| Automatic → Add corner overcuts: a dialog with the smallest and largest corner angle, 70° and 110° by default; it works on the selection and says that nothing is selected without one | a panel with the Overcut tool, the same two angles and defaults; its button stays off and reads "Nothing is selected" without a selection | same | `e2e/cam-contours.spec.ts`, `apps/server/src/corner-overcuts.test.ts` |
| The automatic overcuts go into every inside corner in the range: all four corners of a square hole, none on the outer corners of a part | the same (`autoOvercuts`), added to the overcuts already there | same | `estlcam-parity.test.ts` |
| The dialog previews the corners it will take as green circles | no preview: the overcuts show once added | differs | – |

## Chamfer

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| The panel of a part, hole or pocket has Chamfer and a Tool next to it; a width shows a grey band on the edge, in the material | the same | same | `e2e/cam-contours.spec.ts` |
| A chamfer whose tool is not a chamfering tool: the program warns "has a chamfer but no suitable tool" | a chamfer without a tool warns at the object; a tool that is not a V-bit stops the job | other way: Envisix has no chamfering tool type, a V-bit stands in | `packages/cam/src/estlcam-parity.test.ts` |
| The chamfer is cut with its own tool, so the program changes tools for it | the chamfer is a job of its own in the program, before the parts are cut free | same | `apps/server/src/chamfer.test.ts` |
| Drilled holes and helical drills can be chamfered with their own tool | not yet | missing | – |
| Engravings take a chamfer too | not yet | missing | – |

## Finishing tool

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Next to Finishing the panel has a Tool: the wall is roughed with the object tool and finished with this one | the same; the finishing pass is a job of its own in the program, after the roughing | same | `apps/server/src/finish-tool.test.ts` |

## Pocketing tool

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Next to Pocketing the panel has a Tool: a bigger tool clears the pocket first, at the very start of the program; the object tool then cuts what it could not reach | the same; the object tool leaves out every pass whose tool disk the bigger tool has already cleared | same | `apps/server/src/finish-tool.test.ts` |
| Estlcam allows it only with Linear pocketing and for carves | pockets with any strategy; not for carves yet | other way | `packages/cam/src/estlcam-parity.test.ts` |

## Carve width

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Width in the panel of a carve: the maximum carve width, the tool diameter at first | the width the carve depth gives with its V-bit; typing a width sets that depth. The first value is the job depth, not the tool diameter | other way: one limit, stored as the depth | `e2e/cam-contours.spec.ts` |

## Thread

Replayed on a circle inside a square, with and without a thread mill in the tool list.

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Thread on a round hole with an ordinary end mill gives an "unsuitable tool" message | the same: `THREAD_NEEDS_THREAD_MILL` | same | `estlcam-parity.test.ts` |
| The thread mill is a tool type of its own with pitch and thread diameter | tool type "Thread mill" with Pitch and Thread Ø | same | `apps/server/src/thread.test.ts` |
| The thread object sits at the circle centre; the path goes straight out to the radius, then up a helix, one turn per pitch | the same: G1 to the radius, then one G3 per turn, I set to the thread radius | same | `estlcam-parity.test.ts` |
| A hole smaller than the tool is refused | the same: `THREAD_HOLE_TOO_SMALL`; a hole as big as the thread warns | same | `estlcam-parity.test.ts` |
| The thread is milled before the part around it is cut out | the same, in the program order | same | `apps/server/src/thread.test.ts` |
| Four thread buttons: inside right, outside right, outside left, inside left | the same four variants, chosen in the Thread field of the object; Thread assigns inside right | differs: a field instead of four buttons | `estlcam-parity.test.ts`, `apps/server/src/thread.test.ts` |
| Outside threads cut down to the stud core diameter set in the thread mill | the core is the ISO value d − 1.22687 P, not a tool field | differs | `estlcam-parity.test.ts` |
| Thread mill fields: starts, finish, depth per radial pass, tap hole and stud diameters | pitch and thread diameter only, one radial pass | differs | – |
| The exact G-code: arc direction and where the helix starts | climb milling upward from the bottom, as the preview showed; the saved file was not checked (open question E7) | not verified | – |
| Saved G-code of a 60 × 40 mm part, 3 mm tool, 3 mm deep, 1 mm per pass, 20° plunge angle, GRBL preset (Save CNC program writes a file once the depth question is answered) | the same ramp (about 2.75 mm at 20°), the same counter-clockwise outside path and one lap per pass; rounded corners are G3 arcs now (arcs are on by default and fitted to any run of chords on a circle); Estlcam prints 4 decimals, Envisix 3, and Estlcam puts the zero on the drawing where Envisix puts it on the workpiece corner | same, replayed | – |
| Saved G-code of the Hole object on the same rectangle (3 mm tool, 3 mm deep, 1 mm per pass, 20° plunge angle) | the same inside path 1.5 mm in from the edge, the same ramp along the first side (2.75 mm) and three laps; Estlcam starts in the front-left corner, Envisix starts a little further along because its default cut-out tabs sit there (a hole in Estlcam has no tabs) | same, replayed | – |
| Saved G-code of a Linear pocket of the same rectangle (3 mm tool, 3 mm deep, 1 mm per pass, 20° plunge angle) | both clear the pocket in rows along the long side; the differences: Estlcam enters on a ramp along the first row (out and back, 20°) where Envisix plunges straight down at the row start; Estlcam spaces the rows exactly 0.6 mm (20 % of the tool) while Envisix adapts the spacing a little (0.598 mm); Estlcam keeps 0.225 mm on the walls in the rows and finishes the wall once per depth, where Envisix does that only with a finishing allowance and at full depth; Envisix row ends drift up to 0.03 mm over the 40 mm height | other way, replayed | E18 |
| Saved G-code of a circular pocket (Helical drill) of a 10 mm circle with the 3 mm tool, 3 mm deep, 1 mm per pass | both enter on a helix in the middle, clear ring by ring outwards without lifting, finish the wall and repeat per depth, all as G2/G3; the differences: Estlcam rings run clockwise (climb inside) and Envisix ran counter-clockwise until jobs defaulted to climb (changed on 2026-12-18: contours cut climb unless set otherwise); Estlcam's rings are 0.3 mm apart in radius where Envisix uses the 20 % stepover as 0.6 mm | other way, replayed | E19 |
| Saved G-code of the text "Hi" in the Engraving style, size 10, depth 1 mm, 3 mm tool | one program step per contour (the H, the dot and the stem of the i), each entered on a 20° ramp along its first side and cut as one pass at depth 1; curves as G2; Envisix does the same with its own outline font (Roboto) in the Engraving style, ramp included, so the letters differ in shape but not in the way they are cut; curves of the font come out as short lines unless they lie on a circle within 0.01 mm | same in structure, replayed | – |
| Saved G-code of a carve of a 20 × 8 mm rectangle with the 3 mm example tool (Estlcam treats the flat tool as a 90° bit) | Estlcam writes three program steps for one carve object: Pocketing linear (rows at 0.6 mm clearing the floor, ramped in), Pocket wall machining, Carve machining (the V paths along the sloping edges); Envisix with a 3 mm 90° V-bit gives the floor rows and the carve in one job, with the floor 1.5 mm deep where Estlcam's deepest point is 1.35 mm (and 1.0 mm for the floor rows) and a straight plunge instead of a ramp; a flat tool is refused by Envisix where Estlcam takes it after a warning | other way, replayed | E20 |

## Text

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| The start point is picked with Automatic, crossing of two lines or circle centre, as for Zero | the same | same | `e2e/cam-contours.spec.ts` |
| Text styles for outline fonts: engraving (centred on the letter outline), inner shape, outer shape, pocket, pocket outside, carve, carve outside, drawing layer, and a frame for the two outside styles | the Text panel's Style list has the same eight; the letters become drawn contours, grouped as one text, with the operations of the style: pocket and carve leave the counters standing as islands, the outside styles cut a rounded or plain frame with the letters as islands and their counters cut again, the layer style gives no operation | same in effect; Roboto instead of the system fonts, the size ratio and frame width measured at one point (open question E15) | `packages/cam/src/outline-text.test.ts`, `apps/server/src/machining-order.test.ts`, `e2e/cam-contours.spec.ts` |
| The text styles work on regular fonts only; single stroke fonts are always engraved as lines | the same: the single stroke fonts stay lines, the styles use the outline font | same | – |
| QR code function: a picture of a code is read; styles pocket, drill, engrave and carve, with size (pocket and carve only; drill and engrave follow the tool), overlap, invert and depth | the Text panel's QR code section for a PNG: pocket and drill with the same fields; the objects are grouped | partly: engrave and carve are not built | `packages/cam/src/qr-modules.test.ts`, `apps/server/src/machining-order.test.ts`, `e2e/cam-contours.spec.ts` |
| The objects of one text form a group | the same | same | `apps/server/src/machining-order.test.ts` |
| A click on an open line puts the text along it; it starts at the end of the line nearest to the click, so a click near the far end gives text reading backwards, upside down below the line | the same; the panel shows the line and "From the end" | same | `text-line.test.ts`, `e2e/cam-contours.spec.ts` |
| Left, centre, right, justify; left is chosen at the start. Along a line left starts at the line's start, justify spreads the text over the whole line; free text hangs from its point | the same | same | `contour-objects.test.ts` |
| Italic | the same, 12° | same | – |
| Bold: not available for single-stroke fonts | all Envisix fonts are single-stroke, so there is no bold | same | – |
| A text is a group of objects with its own depth | the strokes are open lines, engraved at the job depth or the depth of each line | differs | – |

## Select flyout: Flip and Resize

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Flip draws a horizontal and a vertical green line through the selection; a click on one flips about it | the same; two buttons do the same for the keyboard | same | `e2e/cam-contours.spec.ts` |
| Resize shows width, height and factor of the selection; a new value scales it, the others follow | the same | same | `e2e/cam-contours.spec.ts` |
| Ref picks a point with the point column (Automatic, Crossing, Circle centre), shown as a green cross; Estlcam goes back to Select | the same | same | `e2e/cam-contours.spec.ts` |
| Flip, turn and stamp go about the reference point; it stays when the selection changes and until another is set (a right click does not clear it) | the same; "Back to the centre" next to the point column clears it | same | `e2e/cam-contours.spec.ts`, `transform.test.ts` |

## Select flyout: Tile

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Count and spacing to the right and upwards; the spacing starts at the drawing plus a tool diameter on each side plus 1 mm (33 mm became 40 mm with a 3 mm tool) | the same | same | `e2e/cam-contours.spec.ts`, `transform.test.ts` |
| The copies show in blue before OK | the same | same | `e2e/cam-contours.spec.ts` |
| Circle mode: the centre is picked with the point column; count, angle (clockwise) and Distribute (evenly round the circle); the copies turn with the circle and show in blue first | the same | same | `e2e/cam-contours.spec.ts`, `transform.test.ts` |
| "Machine one by one" and "Group" (on by default) | not there: Envisix has no groups and cuts copies like other objects | differs | – |

## Select flyout: Move and Stamp

| Behaviour in Estlcam | Envisix | Status | Test |
| --- | --- | --- | --- |
| Move shows X, Y and rotation fields; a typed value moves or turns the selection by that much | the same; the fields go back to 0 after Enter | same | `e2e/cam-contours.spec.ts` |
| A dotted green frame around the selection: the centre cross moves, a border moves along one axis, a corner circle turns about the centre | the same | same | `e2e/cam-contours.spec.ts`, `transform.test.ts` |
| Align to grid (on at the start): grid steps, 1 mm without a grid, turns in 15° steps | the same | same | `e2e/cam-contours.spec.ts` |
| Dragged objects snap onto the centre marks and corners of other objects | the same | same | `e2e/cam-estlcam.spec.ts` |
| Next to Move: the selection filters (object, drawing, layer, file) | the filters sit next to the whole Select flyout | same | – |
| Stamp puts a copy at each click; the angle field turns every further copy by that much | the same, with a Mirror option | same | – |
| Stamp has the point column of Zero; the copy's centre snaps to drawing points, its dot red when free and blue when snapped | the same | same | `e2e/cam-contours.spec.ts` |
| Copy in the edit bar only takes the selection; Paste opens Stamp with the copied objects following the pointer | the same, also with Ctrl+C and Ctrl+V | same | `e2e/cam-contours.spec.ts` |

## Defaults of a new object

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Cutting depth "Ask": the depth is asked for when the program is saved | parts go through the stock, so Envisix does not ask for them | differs on purpose: a through cut is known from the workpiece | – |
| Preview and saving ask for one depth for all yellow objects (no depth of their own); objects with their own depth keep it | the same: Preview and Create job ask, the answer becomes the job depth. Estlcam offered 3 mm, Envisix offers the job depth or else the tool diameter (open question E14) | same | `e2e/cam-estlcam.spec.ts` |
| Tab length 3 mm, tab height "Full" (as high as the material) | 6 mm long, 3 mm high; a height at or above the cut depth gives a tab as high as the material | differs in the default only; full height works | `estlcam-parity.test.ts` |

## Zero

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Automatic snaps to corners, joints, circle centres and the grid; Ctrl turns snapping off | the same | same | `e2e/cam-zero.spec.ts`, `zero-pick.test.ts` |
| Crossing of two lines, both extended | the same | same | `e2e/cam-zero.spec.ts` |
| Circle centre through three clicked points | the same | same | `e2e/cam-zero.spec.ts` |
| The tool stays active after a pick | the same | same | `e2e/cam-zero.spec.ts` |
| Center places the toolpaths in the middle of the work area | the same | same | `apps/server/src/zero-tool.test.ts` |
| Margin: a number for left and front, L R F B for edges, C for the path centre line, formulas | the same | same | `apps/server/src/zero-tool.test.ts`, `zero-pick.test.ts` |

## Tool table

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Every number cell is edited in place | Diameter, angle, depth per pass, feeds and spindle speed are edited in place. Cutting data go to the row of the parameter set, size and angle to the tool | same | `e2e/cam-estlcam.spec.ts`, `tool-edit.test.ts` |
| The magnifier selects all objects using the tool | It also counts objects that use the tool for their chamfer, finishing or pocketing | same | `e2e/cam-estlcam.spec.ts`, `tool-edit.test.ts` |
| A click on a row with objects selected asks whether the tool is for them | the same | same | `e2e/cam-estlcam.spec.ts` |
| The X deletes a tool, the empty last row adds one | Adding and deleting tools stays on the Tools page, which also records the installed tool | differs | |
| Values are the tool's | A depth per pass or feed set for the job in the Job dialog shows with a star and is not edited in the table | differs | |

## Edit panel

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| The grid has a field for X and one for Y; 0 in either turns it off | the same | same | `grid.test.ts` |
| The grid lines run through the workpiece zero and follow it when the zero moves | the same, for drawing, points and moves | same | `grid.test.ts` |
| Delete (button or Del key) removes the machining of the selected objects; the drawing lines stay and can get an operation again | the same | same | – |
| Backspace undoes a move or turn only; a deletion stays | Backspace and Ctrl+Z undo every edit of the drawing, Ctrl+Y redoes | differs on purpose: more undo than Estlcam | – |

## Machining order

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Each object has a "No." field, Auto when empty | the same for objects and engraved lines; Auto is the CAM's own order | same | `apps/server/src/machining-order.test.ts` |
| Positive numbers are cut first from the smallest up, then the Auto objects, then the negative ones from the most negative up; equal numbers leave the order between them to the CAM | the same, within the job of one tool | same | `packages/cam/src/generate.test.ts` |
| Pockets with a pocketing tool come first; finishing with a finishing tool, chamfers and threads come last, whatever the number | these have jobs of their own, in that place of the program | same | – |

## Edit menu

| Behaviour in Estlcam | Envisix | Status | Test |
|---|---|---|---|
| Copy, Paste, Delete, Group, Ungroup | in the edit bar | same | `e2e/cam-contours.spec.ts` |
| Lock / Hide and Unlock all: locked objects are pale and ignored by selection, but still cut | Lock and Unlock all in the edit bar, for objects and lines; clicks go through a locked object to what lies below | same | `apps/server/src/machining-order.test.ts`, `e2e/cam-estlcam.spec.ts` |
| Invert tabs: cut only over the former tab spans (tab length plus tool diameter) and stay above the material elsewhere, to finish a part under clamps; again goes back | the same, as the Invert tabs toggle next to the path edits of selected parts with tabs | same | `estlcam-parity.test.ts`, `e2e/cam-estlcam.spec.ts` |
| Mark tabs: a program that stops above each tab, to place clamps | not built, and not a step of the tutorial video: needs pauses the sender does not handle yet (open question E13) | missing | – |
| Chamfer only: opens the postprocessor dialog and saves a program with the chamfer passes alone | the chamfers already form a job of their own per chamfer tool, so the program with the chamfers alone is that job | same, by job instead of a menu item | `apps/server/src/chamfer.test.ts` |
| Toolpath to drawing: the contour toolpath of each selected object becomes a drawing line and the object goes away; a pocket gives its wall path only | the same: drawn contours without an operation, the object is switched off; for engraving, pocket, part, hole and cut-out | same | `apps/server/src/machining-order.test.ts`, `e2e/cam-estlcam.spec.ts` |

## Not replayed yet

The File select filter (Envisix holds one drawing file per artwork),
Estlcam's Part flyout holds only Auto and Manual;
the Envisix entry "Open holes" was removed from the palette, since Part on the outline and Hole
on each hole give the same cut. The rows of
`docs/estlcam-tutorial-parity.md` that have no row here have not been replayed in the lab.
