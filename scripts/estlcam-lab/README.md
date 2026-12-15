# Estlcam lab

These scripts run Estlcam 12, the free version, on a virtual screen in a Linux container. An agent
or a developer can then click through Estlcam, take screenshots and compare each step with the
Envisix CAM page. Estlcam itself is downloaded from www.estlcam.de and stays outside the
repository.

## Setup

```sh
scripts/estlcam-lab/setup.sh                      # once per container, about 3 minutes
scripts/estlcam-lab/start.sh packages/cam/fixtures/spielfiguren.dxf
export DISPLAY=:99
xdotool mousemove 97 142 click 1                  # OK in the units dialog of a DXF
import -window root shot.png                      # screenshot
```

The network must allow www.estlcam.de and archive.ubuntu.com. Estlcam runs on Mono with three
bridges:

- `Launch.cs` calls the startup handler of Estlcam, which the Visual Basic runtime of Mono does
  not call. It also enables the main window again after a dialog closes, because under Mono it
  stays disabled and gets no mouse input.
- `winstub.c` answers the Windows calls of Estlcam for window placement, keys and the joystick.
- `setup.sh` copies the data files of Estlcam to the paths Mono makes from its backslash paths,
  for example `/usr/share\Estlcam\V12\LNG\lng_en.dat`.

## Screen positions at 1600 x 1000

| Element | x, y |
|---|---|
| Palette: Select, Part, Hole, Engraving, Carve, Drill, Text, Zero, Preview | 65, 85 + 65 per row |
| Zero flyout: Automatic, Intersection, Circle centre | 140, 568 / 633 / 698 |
| Zero: Margin field, Center button | 265, 551 / 248, 583 |
| Work area width and depth fields | 85, 888 / 180, 888 |
| Grid fields | 85, 863 / 180, 863 |

Keyboard input goes to the focused field. Click into the drawing before pressing Escape, or the
key clears the field that still has the focus.

## Known gaps

- Hover and clicks work. Drag and drop has not been tried yet.
- Estlcam tries to reach www.estlcam.de for updates. The attempt fails without harm when the host
  is blocked.
