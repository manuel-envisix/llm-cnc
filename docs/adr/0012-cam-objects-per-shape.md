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
