# Target machine: custom three-axis router

This document records the facts about the first target machine. They become the seed data of a
**machine profile** (Phase 3); they must never be hard-coded as global constants.

## Controller

| Item | Value |
|---|---|
| Controller board | Cyclne GRBL Controller v1.1 (≈2013) — https://github.com/secures92/CyclneGRBLCtrl |
| Firmware | GRBL 1.1h |
| Serial | 115200 baud 8N1, no flow control, currently `COM3` on Windows (9600: no response) |
| MCU | ATmega328 family (exact variant not read from the chip) |
| USB-UART | FTDI FT230X, VID:PID `0403:6015` (FTDI driver 2.12.36.20) |
| Bootloader | Probably **AVR FastBoot (Peter Dannegger)**, not Arduino/STK500; settings unknown. Waits briefly after reset, then starts GRBL |
| Stepper drivers | 4 pluggable StepStick modules, A4988-style (MS1–MS3); type and microstepping unconfirmed; Y has two motors |
| Spindle switching | Separate relay module (Songle SRD-05VDC-SL-C) present; wiring and load unknown |
| ISP header | MOSI/MISO/SCK/RST/GND/VCC; RST at right end of the lower header next to D13 |

Firmware policy (agreed with the board designer): keep GRBL. Do **not** reflash (e.g. Estlcam
firmware) until flash, EEPROM and fuses are backed up via ISP. Estlcam is used as CAM only (GRBL
post-processor, mm, mm/min); Estlcam's "program controller" fails because its bootloader handshake
(57600 baud) gets no answer.

## Mechanics and I/O

- X and Y belt driven, Z lead screw.
- X and Y limit switches; **no Z limit switch**. X/Y homing works.
- Homing position: **front right**.
- Orientation: X+ right, Y+ back, Z+ up.
- Nominal travel: 270 × 300 × 100 mm (X × Y × Z).
- Spindle is **manually controlled**; `M3`/`M5` have no physical effect.
- Z probe input on A5, electrically tested OK. The Ottertools XYZ plate is present; the capacitor
  and resistor on its input are missing, as on the probe (open question H2).
- Hardware emergency stop installed and verified by the operator (2026-12-06). It cuts power to
  motors and spindle. With USB connected the controller stays on, so GRBL sees no reset; the
  motors lose holding torque, so home again after an E-stop.

The digital twin shows the front-right X/Y homing position after the configured 5 mm pull-off.
The front-left corner of the virtual stock is the intended G54 work origin. Its position in the
simulation comes from the virtual setup. The digital twin's tool tip and the GRBL machine and work
coordinates are shown separately so a controller reset or lost steps can be seen without moving the
virtual bed. The exact machine coordinates and mechanical clearances remain open measurements.

## Consequences for the software

- After start-up there is no reliable absolute Z reference; Z must be referenced by probe or manual
  zeroing for each installed tool.
- GRBL soft limits are disabled (`$20=0`): envelope checks happen in validation only, and the
  configured Z travel is not a verified collision-free envelope.
- Hard limits are enabled (`$21=1`): the simulator must reproduce hard-limit alarms on X/Y.
- Homing direction mask `$23=2` (invert Y) — with homing at front-right, machine coordinates after
  homing are expected to be negative-space; to be confirmed on the machine (see open questions).
- Status report mask `$10=19` — to be decoded and verified in the simulator (bit meanings per GRBL 1.1).

## GRBL settings (`$$`, as provided)

```
$0=10       step pulse, µs
$1=255      step idle delay (255 = keep motors enabled)
$2=0        step port invert mask
$3=0        direction port invert mask
$4=0        step enable invert
$5=0        limit pins invert
$6=0        probe pin invert
$10=19      status report mask
$11=0.010   junction deviation, mm
$12=0.002   arc tolerance, mm
$13=0       report inches (0 = mm)
$20=0       soft limits disabled
$21=1       hard limits enabled
$22=1       homing cycle enabled
$23=2       homing direction invert mask
$24=50      homing feed, mm/min
$25=1000    homing seek, mm/min
$26=250     homing debounce, ms
$27=5       homing pull-off, mm
$30=1000    max spindle speed
$31=0       min spindle speed
$32=0       laser mode off
$100=66.880 X steps/mm
$101=66.880 Y steps/mm
$102=2540   Z steps/mm
$110=2000   X max rate, mm/min
$111=2000   Y max rate, mm/min
$112=250    Z max rate, mm/min
$120=500    X acceleration, mm/s²
$121=500    Y acceleration, mm/s²
$122=500    Z acceleration, mm/s²
$130=270    X max travel, mm
$131=300    Y max travel, mm
$132=100    Z max travel, mm
```

### X travel: profile 278.5 mm, controller 270 mm

The machine setup page measured the X travel at 278.5 mm and saved it in the machine profile.
The controller still has `$130=270`. Envisix validates jobs against the profile, so jobs may use
the measured 278.5 mm. "Compare settings" (`compare_machine_settings`) reports the difference
until both values agree. Soft limits are off (`$20=0`), so GRBL itself does not stop at `$130`.
`$130` only sets how far the homing cycle searches for the X switch, which is 1.5 × `$130`.

Envisix never writes GRBL settings. To make both agree, the operator does this at the machine:

1. Back up the settings first: `$$` in the Console, save the output.
2. Measure again if in doubt: home, jog X to the far end by hand in 1 mm steps, read machine X.
   The travel is that distance plus the 5 mm pull-off (`$27`).
3. Type `$130=278.5` in the Console. GRBL stores it in its EEPROM.
4. Run "Compare settings" again: it must report no mismatch for X.
5. Home again before the next job.

Y needs no calibration (operator, 2026-12-09).
