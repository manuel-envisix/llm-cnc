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
