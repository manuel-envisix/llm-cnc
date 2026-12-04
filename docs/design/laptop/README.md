# Laptop drafts, 1280 × 680

Drafts for the Paper artboards 10 to 13, written as HTML while Paper's MCP limit was reached.
`docs/design-migration.md` section 9 describes them. Paper stays the source of the design; delete
this folder once the artboards exist there.

| File | Artboard |
|---|---|
| `operate.png` | 10 Operate |
| `cam.png` | 11 CAM |
| `popover.png` | 12 Machine menu with the switch to Live |
| `drawer.png` | 13 Console and simulation drawer |

Rebuild the previews: `python3 operate.py && python3 cam.py && python3 overlays.py`, then
`node shot.cjs operate cam popover drawer` (Playwright, 1280 × 680).
