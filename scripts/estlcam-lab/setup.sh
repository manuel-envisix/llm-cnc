#!/usr/bin/env bash
# Installs the free version of Estlcam 12 under Mono on a virtual screen, for comparing Envisix CAM
# with Estlcam by hand or by script. Linux only; needs www.estlcam.de and archive.ubuntu.com.
# Nothing of Estlcam is stored in the repository. It goes to $LAB, by default ~/estlcam-lab.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
LAB="${LAB:-$HOME/estlcam-lab}"
VERSION="${ESTLCAM_VERSION:-12155}"
mkdir -p "$LAB"

if ! command -v mono >/dev/null || ! command -v xdotool >/dev/null; then
  sudo_cmd=""; [ "$(id -u)" -ne 0 ] && sudo_cmd="sudo"
  $sudo_cmd apt-get update -qq
  DEBIAN_FRONTEND=noninteractive $sudo_cmd apt-get install -y -qq \
    mono-complete libgdiplus xvfb xdotool imagemagick p7zip-full gcc fonts-dejavu >/dev/null
fi

# Mono no longer ships Microsoft.VisualBasic 10.0; take it from the old mono-basic package.
if [ ! -f "$LAB/vb/Microsoft.VisualBasic.dll" ]; then
  mkdir -p "$LAB/vb" && cd "$LAB/vb"
  curl -fsSLO http://archive.ubuntu.com/ubuntu/pool/universe/m/mono-basic/libmono-microsoft-visualbasic10.0-cil_4.0.1-3_all.deb
  dpkg-deb -x libmono-microsoft-visualbasic10.0-cil_4.0.1-3_all.deb x
  cp x/usr/lib/mono/4.5/Microsoft.VisualBasic.dll .
fi
gacutil -l Microsoft.VisualBasic | grep -q 10.0.0.0 || gacutil -i "$LAB/vb/Microsoft.VisualBasic.dll" >/dev/null

if [ ! -f "$LAB/app/Estlcam12_CAM.exe" ]; then
  curl -fsSL -o "$LAB/estlcam.exe" "https://www.estlcam.de/downloads/Estlcam_64_${VERSION}.exe"
  mkdir -p "$LAB/app" && (cd "$LAB/app" && 7z x -y ../estlcam.exe >/dev/null)
fi

# Estlcam builds its data paths with backslashes, for example "<CommonApplicationData>\Estlcam\V12\LNG".
# Under Mono, CommonApplicationData is /usr/share, so these become plain names in /usr.
DATA="$LAB/app/\$APPDATA/Estlcam/V12"
if [ ! -e "/usr/share\\Estlcam\\V12\\LNG\\lng_en.dat" ]; then
  (cd "$DATA" && find . -type d | while read -r d; do p="${d#.}"; mkdir -p "/usr/share\\Estlcam\\V12${p//\//\\}"; done
   find . -type f | while read -r f; do p="${f#./}"; cp "$f" "/usr/share\\Estlcam\\V12\\${p//\//\\}"; done)
fi

gcc -shared -fPIC -o "$LAB/libwinstub.so" "$HERE/winstub.c"
cat >"$LAB/app/Estlcam12_CAM.exe.config" <<CFG
<configuration>
  <dllmap dll="user32" target="$LAB/libwinstub.so"/>
  <dllmap dll="user32.dll" target="$LAB/libwinstub.so"/>
  <dllmap dll="kernel32" target="$LAB/libwinstub.so"/>
  <dllmap dll="winmm.dll" target="$LAB/libwinstub.so"/>
  <dllmap dll="ntdll.dll" target="$LAB/libwinstub.so"/>
</configuration>
CFG
mcs -nologo -r:"$LAB/vb/Microsoft.VisualBasic.dll" -r:System.Windows.Forms.dll -r:System.Drawing.dll \
  "$HERE/Launch.cs" -out:"$LAB/Launch.exe"
echo "Estlcam lab ready in $LAB. Start it with: scripts/estlcam-lab/start.sh [drawing.dxf]"
