#!/usr/bin/env bash
# Starts the CAM program of Estlcam on the virtual screen :99, 1600 x 1000 pixels, with an optional drawing.
# Screenshot: DISPLAY=:99 import -window root shot.png   Click: DISPLAY=:99 xdotool mousemove X Y click 1
set -euo pipefail
LAB="${LAB:-$HOME/estlcam-lab}"
export DISPLAY="${DISPLAY_LAB:-:99}"
pgrep -f "Xvfb $DISPLAY" >/dev/null || { Xvfb "$DISPLAY" -screen 0 1600x1000x24 >/dev/null 2>&1 & sleep 1; }
pkill -f "$LAB/Launch.exe" 2>/dev/null || true
cd "$LAB/app"
ESTLCAM_EXE="$LAB/app/Estlcam12_CAM.exe" nohup mono "$LAB/Launch.exe" "$@" >"$LAB/estlcam.log" 2>&1 &
echo "Estlcam starting on $DISPLAY (log: $LAB/estlcam.log)"
