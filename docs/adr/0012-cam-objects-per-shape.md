# ADR-0012: CAM page as an object workbench with per-object depth and tabs

Status: accepted, 2026-12-08.

## Context

The CAM page was one 814-line component. A click on a shape cycled its mode, a table listed the
shapes, and a long column held the job settings. Depth and tabs existed only once per job, so a
pocket 4 mm deep next to a 1 mm engraving needed two jobs.

The operator knows Estlcam. A local analysis of Estlcam's CAM editor (kept outside the repository)
describes its model: a palette of operations on the left, contours that become objects when an
operation tool is clicked on them, a Select tool, a property panel for the selected objects, a
tool row above the drawing, and contour colours that show the state of each object.

## Decision

1. Each shape of a staged artwork can carry its own settings: `shapeSettings` on
   `update_artwork`, `{"<shape index>": {depthMm, tabs: {count, widthMm, heightMm}}}`, with
   `null` to clear a value. The CAM core resolves a value in this order: the shape's own value,
   then the value of the shape it was copied from, then the job value. Through cuts keep the
   stock thickness plus overcut as their depth.
2. A job is blocked only while an engraving object has neither its own depth nor a job depth
   (`DEPTH_REQUIRED` names the shapes).
3. The CAM page (`apps/agent/app/envisix/components/cam/`) has the Estlcam layout: tool row, palette,
   drawing, property panel, job panel and object list. The palette (`operations.ts`) and the
   property fields (`properties.ts`) are registries. A new feature is a registry entry plus its
   handling; features Estlcam has and Envisix does not yet have are listed as `planned` and show
   disabled in their place.
4. Labels are English with the Estlcam term in the tooltip ("Part (Teil)"). Hotkeys follow
   Estlcam's defaults: T, A, G, R, C, B, W, U, Z, L, H, Escape, Ctrl+A, Backspace.
5. No Estlcam icons, images or texts are copied. Icons come from lucide, colours from the Envisix
   tokens; only the meaning of the colours follows Estlcam (yellow = depth missing).

## Consequences

- Chat and MCP get per-object depth and tabs through the same contract entry; no new action.
- Undo covers operations and per-object settings. It stays in the page, not in the server.
- Start depth, finishing allowance, chamfer, clearing strategy, tool per object, text, mirror,
  scale, tile, stamp, reference points, islands, lead-in points and corner overcuts are planned.
  Each needs CAM core support before its registry entry switches to `ready`.

## Amendment, 2026-12-08: layout without a side column, flyouts, editable tabs

- The drawing fills the page. The palette floats on the left with flyouts that follow the main
  tool, the edit panel (grid, work area, copy, delete, undo, redo) below it, the tool table with
  the parameter set top right, and the properties of the selection with the path edits bottom
  right, shown only while something is selected. Job-wide settings moved into a Job dialog.
- `operations.ts` entries carry their place: `main`, `flyout` (with `parent` and column) or
  `path` (the path edits). `properties.ts` lists the fields in Estlcam's two-column order with
  a colour per field kind.
- Placed tabs are authoritative: the tab count applies only to evenly spaced tabs. The first
  edit of a part turns its calculated tabs into placed ones; then a click adds, a click on a tab
  removes it and a drag moves it. Removing the last tab sets the part's count to 0.
- The page reports the selection and the active tool to the agent (`set_ui_context`, read by
  `view_screen`), and `select_cam_objects` lets the agent select shapes on the page.

## Amendment, 2026-12-08: Auto and Manual as in Estlcam, drawn contours, stamping

The analysis in `estlcam_rea/tool-mode-ui-map.md` and `estlcam_rea/manual-contours.md` showed
that Estlcam's gear and hand are two ways to build a contour, not "all at once" and "one click".

- Auto (gear) recognises the contour under the pointer: it lights up, a click gives it the
  operation of the main tool, a box gives it to every contour inside. Giving every contour its
  suggested operation stays in the edit panel.
- Manual (hand) draws a new contour along the drawing. A click sets the start, the page then
  suggests the way along the drawing lines from the last point to the pointer (shortest way, at
  most five times the straight distance, lines that end on another line connect there). A left
  click takes the suggestion, a right click a straight line. Back at the start the contour
  closes; Enter closes it straight, Backspace takes back a step, Escape drops it.
- A drawn contour is an added shape: `copies` on `update_artwork` takes a shape index (a copy)
  or `{points}` (a closed contour in drawing millimetres). Both get index N + k, so undo, modes,
  settings and placement work the same for both. The page receives the open lines of the drawing
  (`lines`) and every shape's placement pivot for this.
- Stamp (Stempeln) puts a copy of the selection at every click, centred on the pointer and turned
  by the stamp angle; the angle adds up from stamp to stamp, as in Estlcam. Each copy is a
  `copies` entry with a placement.

## Amendment, 2026-12-08: existing CAM functions follow Estlcam's measured behaviour

The analysis in `estlcam_rea/cut-motion.md`, `estlcam_rea/start-lead-and-tabs.md` and
`estlcam_rea/envisix-comparison.md` measured how Estlcam cuts the functions this page already
had. They now work the same way.

- Start point: a contour starts at the point of the contour nearest to the click, also between
  two corners (`Anfahroptimierung`). Before, it started at the nearest corner.
- Without a chosen start, a closed contour that is cut in steps starts where the tool comes from:
  the point of the contour nearest to the last tool position. Pocket rings keep their start, so
  the rings of one hole still join at depth. A start that would fall on a tab moves to the end of
  that tab. Full circles start on the circle, and their G2 or G3 arc gets I and J from the start
  to the centre.
- Depth steps: the last step is added only when the last full step ends more than 0.01 mm above
  the depth; otherwise that step goes to the depth (`Create_Z_Levels`).
- Ramp: besides a fixed length, a plunge angle (`rampAngleDeg`, Estlcam "Eintauchwinkel") sets
  the ramp length as the depth step over the tangent of the angle, at most one lap.
- Tabs:
  - The tab height counts from the bottom of the cut, not from the stock bottom (`Z_Anbindung`).
    With 0.5 mm into the spoilboard, a 3 mm tab is 2.5 mm of stock.
  - A tab may lie across the start of the contour. Before, it was moved away from the start.
  - Rounded tabs (`tabs.round`) raise the tool along a cosine over the whole tab, up to the tab
    top in its middle (`Prog_Sin_Tab_Kontur`).
  - Automatic tabs (`autoTabs` on `update_artwork`, Estlcam "Automatic → Create tabs") place
    the tabs of the selected parts by distance. The spacing is the distance, at least five tool
    diameters. The count is the contour length over the spacing, clamped to the limits and
    rounded. Tab i sits at (i + 0.5) / count of the contour.
  - On the page, a click within twice the tab length of a tab removes it (`Add_Anbindung`).

Existing jobs keep their stored G-code. A new revision of a job with tabs has a tab top that is
lower by the cut into the spoilboard.

## Amendment 2026-12-08: cut order, finishing, ramps, islands, lead-in, placements

The second round follows the same Estlcam traces:

- Order: the holes of all parts and the cut-outs inside a part run before any outer contour
  releases a part. Before, each part was finished before the next began.
- Finishing (`finishMm`, per object in `shapeSettings`, Estlcam "Schlichten"): the walls of
  parts, cut-outs, holes and pockets are roughed `finishMm` away from the line. One pass at full
  depth then cuts them to size, with the tabs.
- Ramps: the innermost ring of each depth of a pocket or hole ramps down from the depth cleared
  before and winds round as often as the plunge angle needs. Contours with tabs ramp too. A ramp
  never runs over a tab below its top, and a deeper pass never starts on a tab.
- Islands (mode `island`, Estlcam "Insel"): the shape is not cut, and pockets and V-carves around
  it leave it standing.
- Lead-in point (`leadPoints`, Estlcam "Anfahrpunkt"): the tool goes down at that point and cuts
  straight to the start of the nearest contour of the shape, on every pass. The page takes two
  clicks: the start on the contour, then the plunge point.
- Placement (`layout`): besides move and turn, `mirror` flips a shape left to right before the
  turn, and `scale` sizes it about its centre. Top to bottom is a mirror plus 180°. The Select
  flyout has Mirror, Scale and Tile for the selection; the stamp can mirror its copies.
  Tile repeats the selection in columns and rows. Estlcam's Kacheln splits a job that is larger
  than the machine into tiles; that is backlog item B-36. Correction 2026-12-09: Estlcam's
  Kacheln is also an array of copies (`estlcam_rea/tiling-and-copying.md`); B-36 splits a large job
  in its own way.

The comparison with the Estlcam export of the Spielfiguren (open question E7) found the same
depth steps and tab top, and a cut length within 1.1 %.

## Amendment 2026-12-09: the Tic Tac Toe tutorial of Estlcam 12

The beginner tutorial of Estlcam 12 ("CAM und Steuerung in Version 12", Tic Tac Toe) cuts a box
in three drawings with two tools. Replaying it found these gaps, now built:

- CAM tool (`toolId` of `update_artwork`, the tool table on the page): the drawing is planned
  with a tool from the list, installed or not. Validation refuses the job with TOOL_MISMATCH
  until `install_tool` records that tool.
- Tool per object (`shapeSettings.toolId`, Estlcam "Wkz."): a drawing whose objects use two
  tools becomes one job per tool (`create_engraving_job` with `toolId`). Both jobs share one
  zero. A job still runs with one tool (ADR-0005).
- Objects per contour (`copies` entry `{shape, loop}`): one hole or the outline of a shape
  becomes an object of its own, as Estlcam treats every closed contour. The page adds one when
  an operation is clicked on a hole.
- Outline only (`shapeSettings.holes: false`): a part whose holes hold other objects is cut
  along its outside only.
- Start depth (`startDepthMm`, Estlcam "Start"): the object is cut from that depth down, e.g.
  magnet holes in the floor of a ledge.
- Negative allowance (`finishMm` down to −3): the wall moves out, e.g. pockets 0.3 mm larger
  so the game pieces fit.
- Open lines one by one (`lineModes`, `allLines`): construction lines and the other side of the
  part are left out. `get_artwork` lists them as `openLines`.
- Work area: origin `stock` centres what is cut on the board, not the whole drawing.
- Touch-off at an edge (`set_work_zero` with `edges` and `paperMm`): the zero is set one tool
  radius and the paper thickness off the edge the tool touches.
- Chat: a DXF attached to the chat opens on the CAM page (`open-chat-drawing`).

The rest of the tutorial, built after that:

- Resume after a broken tool (`list_resume_points`, `create_resume_job`): a new job continues
  the old one at a line where a cut begins. It sets the modal state of that line, lifts to safe
  Z, moves above the start and goes down at the plunge feed. It is a new program, so it is
  validated and needs its own approval.
- Jogging while paused is not built: GRBL 1.1 takes `$J=` only in Idle or Jog, never in Hold.
  The operator stops, jogs and resumes from a line instead.
- Angle correction (`rotationDeg`): the job turns about X0 Y0 by up to 45° either way. The stock
  checks run before the turn; validation checks the turned program against the machine travel.
- Text (`texts`): stroke-font text at a point and angle, or along an open line of the drawing.
  The strokes become open lines after the lines of the drawing. A QR code is imported as an
  image and traced like any logo.
- Saved drawings (`list_artworks`, `open_artwork`, `delete_artwork`) stay in the database until the
  operator deletes them; every change is stored at once (B-33). A new
  version of a drawing (`replaceArtworkId`) keeps the settings of shapes and lines in the same
  place with the same size, within 2 %.
- Number fields calculate (`19-10,5`).

## Amendment 2026-12-09: answers to the open questions

- Shorter rapid way (B-35): without a hand-set order, parts and cut-outs go along the nearest
  next shape, inner shapes still first. The Spielfiguren job has 1013 mm of rapid moves, Estlcam
  1032 mm (open question E7, closed).
- No air cuts (B-35): a path inside a pocket cut before it starts at the pocket floor. Every tool
  centre point must keep a tool radius from the pocket's loops, holes and islands. Only pockets
  cut earlier count: through cuts come after all pockets, other shapes after pockets with a lower
  index. The tool rapids to 1 mm above the floor and goes down at the plunge feed; the same holds
  for the operator's start depth.
- Angle correction about a chosen point (B-37): `rotationCenterMm` in work coordinates, X0 Y0
  by default. The Job dialog takes it from the tool position. The program still ends above X0 Y0.
- Open manual engraving (B-34): `drawnLines` are open lines drawn by hand. They come after the
  drawing's own lines and before the text lines, so text can follow them. Engrave and Carve end a
  manual contour open with Shift+Enter or "End open".
- Tiles (B-36): `create_tile_jobs` makes one job per tile of a drawing wider than the X travel.
  An object belongs to the tile its whole cut lies in; one across a tile edge is refused, because
  two halves would leave a step where they meet. Tile k is moved by k times the pitch; the
  operator moves the board that far in -X and sets the zero at the marked board point. Each tile
  job is validated and approved on its own.
- Manual route search (E6): if no way along shared end points exists, the page also changes
  lines where they cross and then bridges the smallest gap, in Estlcam's order. A way over
  shared points always wins, because Estlcam only tries the others when the first search fails.
- Tabs are drawn as the bridge they keep: as long as the tab, as wide as the tool, along the
  tool path.
