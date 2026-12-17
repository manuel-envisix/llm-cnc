import {
  AddedShapeSchema,
  FONT_IDS,
  MachiningSpecSchema,
  OUTLINE_FRAMES,
  OUTLINE_TEXT_STYLES,
  QR_STYLES,
  POCKET_STRATEGIES,
  TEXT_ALIGNS,
} from '@envisix/cam';
import {
  ProbeProfileSchema,
  JobBundleSchema,
  WorkpieceSchema,
  ToolSchema,
  MaterialSchema,
} from '@envisix/shared';
import { z } from 'zod';

/**
 * Envisix domain action contract — the single registry of everything the workspace can do.
 *
 * - The server implements one handler per action (`apps/server/src/actions.ts`).
 * - The web UI calls actions by name (`POST /api/actions/:name`).
 * - The Agent-Native sidecar exposes each action as a native `defineAction` (chat tools, MCP,
 *   HTTP, CLI) — see AGENTS.md "Agent-native principle".
 *
 * Safety classes:
 * - `read`      — no side effects on the machine.
 * - `write`     — changes application data only (jobs, workpiece, UI), never machine motion.
 * - `safety`    — reduces risk (feed hold, software stop); always allowed, never needs approval.
 * - `guarded`   — moves the machine or changes machine references/state. Agents may only run
 *                 these after a human approved the specific call (Agent-Native approval card);
 *                 the server re-checks every precondition regardless.
 */
export type ActionSafety = 'read' | 'write' | 'safety' | 'guarded';

export interface ActionContract<S extends z.ZodType = z.ZodType> {
  name: string;
  title: string;
  description: string;
  safety: ActionSafety;
  schema: S;
  /** Only meaningful in simulation mode. */
  simulationOnly?: boolean;
  /** UI plumbing that agents should not call (still available over HTTP to the web UI). */
  uiOnly?: boolean;
}

const none = z.object({});
/** Kept with the revision for reproducibility (B-09). */
const request = z
  .string()
  .trim()
  .max(2000)
  .optional()
  .describe("The operator's request that led to this job, in their words (kept with the job)");
const regionMode = z.enum([
  'outline',
  'pocket',
  'vcarve',
  'skip',
  'island',
  'part',
  'part-open',
  'cutout',
  'drill',
  'circle-pocket',
  'thread',
]);
const axis = z.enum(['X', 'Y', 'Z']);
const axisValues = z
  .object({ X: z.number().finite(), Y: z.number().finite(), Z: z.number().finite() })
  .partial();
const revision = z.object({ revisionId: z.string().min(1).describe('Job revision id') });
const approval = z.object({ approvalId: z.string().min(1).describe('Approval id') });

function action<S extends z.ZodType>(c: ActionContract<S>): ActionContract<S> {
  return c;
}

export const ACTIONS = {
  // ---- observation ------------------------------------------------------------------------
  get_machine_status: action({
    name: 'get_machine_status',
    title: 'Machine status',
    description:
      'Mode (simulation/hardware), machine state, readiness and why it is not ready, alarms, reference flags and current job progress.',
    safety: 'read',
    schema: none,
  }),
  get_machine_position: action({
    name: 'get_machine_position',
    title: 'Machine position',
    description:
      'Machine and work coordinates of the tool (mm). Machine Z is not absolute on this machine.',
    safety: 'read',
    schema: none,
  }),
  get_machine_settings: action({
    name: 'get_machine_settings',
    title: 'GRBL settings',
    description: 'GRBL $$ settings read from the controller.',
    safety: 'read',
    schema: none,
  }),
  compare_machine_settings: action({
    name: 'compare_machine_settings',
    title: 'Compare settings with profile',
    description:
      'Differences between the controller $$ settings and the machine profile. Must be empty before work.',
    safety: 'read',
    schema: none,
  }),
  get_machine_capabilities: action({
    name: 'get_machine_capabilities',
    title: 'Machine capabilities',
    description:
      'Machine profile: travel, feeds, homing, manual spindle, probe and safety limitations.',
    safety: 'read',
    schema: none,
  }),
  get_workspace_state: action({
    name: 'get_workspace_state',
    title: 'Workspace state',
    description:
      'Full workspace snapshot used by the UI: machine, workpiece, tools, simulation and execution.',
    safety: 'read',
    schema: none,
    uiOnly: true,
  }),
  view_screen: action({
    name: 'view_screen',
    title: 'View screen',
    description:
      "What the operator currently sees in the Envisix workspace: open tab, selected job and its validation, machine readiness, and on the CAM page the selected shapes (cam.selection, shape indexes) and the active tool. Call this first when 'this job', 'here' or 'the selected objects' is ambiguous.",
    safety: 'read',
    schema: none,
  }),
  get_audit_log: action({
    name: 'get_audit_log',
    title: 'Audit log',
    description: 'Most recent audit log entries (append-only record of machine-relevant actions).',
    safety: 'read',
    schema: z.object({ limit: z.number().int().min(1).max(500).default(50) }),
  }),
  list_serial_ports: action({
    name: 'list_serial_ports',
    title: 'Serial ports',
    description:
      'Discover serial ports on this computer and suggest a match for the machine profile. Does not open any port.',
    safety: 'read',
    schema: none,
  }),

  // ---- UI synchronisation -----------------------------------------------------------------
  navigate_ui: action({
    name: 'navigate_ui',
    title: 'Navigate workspace',
    description:
      'Show something to the operator: open a workspace page (prepare, operate, manual, jobs, cam, tools) and/or select a job. The old names artwork (cam) and setup (tools) still work; assistant and camera keep the current page.',
    safety: 'write',
    schema: z.object({
      tab: z
        .enum([
          'prepare',
          'operate',
          'manual',
          'jobs',
          'cam',
          'tools',
          'artwork',
          'setup',
          'assistant',
          'camera',
        ])
        .optional(),
      jobId: z.string().optional(),
    }),
  }),
  set_ui_context: action({
    name: 'set_ui_context',
    title: 'Report UI context',
    description:
      'The web UI reports what the operator is looking at (tab, selected job, CAM selection).',
    safety: 'write',
    schema: z.object({
      tab: z.string().max(40).optional(),
      jobId: z.string().nullable().optional(),
      cam: z
        .object({
          artworkId: z.string().max(100).nullable(),
          selection: z.array(z.number().int().min(0)).max(10_000),
          tool: z.string().max(40),
        })
        .optional(),
    }),
    uiOnly: true,
  }),
  select_cam_objects: action({
    name: 'select_cam_objects',
    title: 'Select CAM objects',
    description:
      'Select shapes of the artwork on the CAM page so the operator sees which ones are meant (shape indexes from get_artwork, 0-based; an empty list clears the selection). Changes nothing in the artwork. view_screen returns the current selection.',
    safety: 'write',
    schema: z.object({
      shapes: z.array(z.number().int().min(0)).max(10_000),
    }),
  }),

  // ---- workspace, tools -------------------------------------------------------------------
  get_workpiece: action({
    name: 'get_workpiece',
    title: 'Workpiece',
    description:
      'Workpiece (stock): width X, depth Y, thickness, material and the optional spoilboard (Opferplatte) under it with its cut-through allowance. Work origin is the front-left top corner.',
    safety: 'read',
    schema: none,
  }),
  set_workpiece: action({
    name: 'set_workpiece',
    title: 'Set workpiece',
    description:
      "Set the workpiece dimensions, material and optional spoilboard (Opferplatte). Cutting through the stock (e.g. cutting parts out) needs a spoilboard with a cut-through allowance: validation then allows cuts down to −(thickness + allowance) and refuses anything deeper. The allowance is the operator's setting: ask for the spoilboard thickness and allowance, never invent them, and never fake a cut-through by entering a wrong stock thickness. Omitting spoilboard removes it.",
    safety: 'write',
    schema: WorkpieceSchema,
  }),
  list_tools: action({
    name: 'list_tools',
    title: 'Tool library',
    description: 'Tool library with diameters and recommended cutting parameters.',
    safety: 'read',
    schema: none,
  }),
  get_current_tool: action({
    name: 'get_current_tool',
    title: 'Installed tool',
    description: 'The tool recorded as installed in the spindle.',
    safety: 'read',
    schema: none,
  }),
  save_tool: action({
    name: 'save_tool',
    title: 'Save tool',
    description:
      'Add or update a tool in the library: default cutting values (feed, plunge feed, depth per pass, stepover, spindle speed note) and per material overrides in materials [{material, …}], where an empty value falls back to the tool default. V-bits need angleDeg (the current setting of an adjustable bit) and tipDiameterMm (0 = sharp). Send the whole tool: fields left out are cleared.',
    safety: 'write',
    schema: ToolSchema,
  }),
  list_materials: action({
    name: 'list_materials',
    title: 'Material library',
    description:
      'The material library: the names that the workpiece and the material rows of the tools use, with starting values (feedFactor of the tool feed, depthPerPassOfDiameter, stepoverPercent, spindleRpm note, notes) that "Add presets" turns into tool rows.',
    safety: 'read',
    schema: z.object({}),
  }),
  save_material: action({
    name: 'save_material',
    title: 'Save material',
    description:
      'Add a material to the library or change one. To change one, give previousName (its current name; the same as name unless it is renamed): every tool row and the workpiece follow a new name. Without previousName an existing name is refused. Values are starting points relative to the defaults of a tool; the cutting data that applies stays in the tool rows.',
    safety: 'write',
    schema: MaterialSchema.extend({
      previousName: z.string().trim().min(1).max(50).optional(),
    }),
  }),
  delete_material: action({
    name: 'delete_material',
    title: 'Delete material',
    description:
      'Remove a material from the library and its rows from every tool. Refused while the workpiece uses it.',
    safety: 'write',
    schema: z.object({ name: z.string().trim().min(1).max(50) }),
  }),
  delete_tool: action({
    name: 'delete_tool',
    title: 'Delete tool',
    description: 'Remove a tool from the library. The installed tool cannot be deleted.',
    safety: 'write',
    schema: z.object({ id: z.string().min(1) }),
  }),
  get_cutting_data: action({
    name: 'get_cutting_data',
    title: 'Cutting data',
    description:
      'The cutting values that apply for a tool (default: the installed one) and material (default: the workpiece material): feed, plunge feed, depth per pass, stepover and spindle speed note, each with its source (tool default, material row). Use these for jobs instead of the bare tool defaults.',
    safety: 'read',
    schema: z.object({ toolId: z.string().optional(), material: z.string().max(50).optional() }),
  }),
  install_tool: action({
    name: 'install_tool',
    title: 'Record tool change',
    description:
      'Record that the operator physically installed a different tool. Invalidates the Z reference and approvals.',
    safety: 'guarded',
    schema: z.object({ toolId: z.string().nullable() }),
  }),
  set_touch_plate_thickness: action({
    name: 'set_touch_plate_thickness',
    title: 'Touch plate thickness',
    description:
      'Set the effective Z offset (mm) of the active probe, i.e. the measured thickness of a Z touch plate, used for Z probing.',
    safety: 'write',
    schema: z.object({ thicknessMm: z.number().positive().max(50) }),
  }),
  list_probes: action({
    name: 'list_probes',
    title: 'Probe library',
    description:
      'The probe library (Z touch plates, XYZ corner plates) with physical geometry, calibrated effective offsets, probing feed/distance/retract, supported axes, NO/NC contact and placement, plus the active probe.',
    safety: 'read',
    schema: none,
  }),
  save_probe: action({
    name: 'save_probe',
    title: 'Save probe',
    description:
      'Create or update a probe profile. Types: z-round (diameterMm), z-rect and xyz-corner (widthMm × lengthMm). Physical geometry draws and simulates the probe; offsets are the calibrated effective contact offsets: the distance from the contact face to the work origin (Z plate: its thickness; corner plate: lip width for X/Y, body thickness for Z) — the tool radius is added by the probing engine, never stored. Z plates can only probe Z.',
    safety: 'write',
    schema: ProbeProfileSchema,
  }),
  duplicate_probe: action({
    name: 'duplicate_probe',
    title: 'Duplicate probe',
    description: 'Copy a probe profile (e.g. to calibrate a second plate of the same type).',
    safety: 'write',
    schema: z.object({
      id: z.string(),
      newId: z
        .string()
        .regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
        .optional(),
      name: z.string().trim().min(1).max(80).optional(),
    }),
  }),
  delete_probe: action({
    name: 'delete_probe',
    title: 'Delete probe',
    description: 'Remove a probe profile from the library.',
    safety: 'write',
    schema: z.object({ id: z.string() }),
  }),
  select_probe: action({
    name: 'select_probe',
    title: 'Select probe',
    description:
      'Choose the probe that is on the machine (null: none). Probing uses its offsets. Does not move the machine or change references.',
    safety: 'write',
    schema: z.object({ id: z.string().nullable() }),
  }),

  // ---- machine (guarded unless noted) -----------------------------------------------------
  set_machine_mode: action({
    name: 'set_machine_mode',
    title: 'Switch simulation / live',
    description:
      'Switch between simulation and live with the controller disconnected. Live requires an explicitly chosen serial port or the configured port. Switching does not connect or arm it.',
    safety: 'guarded',
    schema: z.object({
      mode: z.enum(['simulation', 'hardware']),
      serialPort: z.string().trim().min(1).max(255).optional(),
    }),
  }),
  arm_hardware: action({
    name: 'arm_hardware',
    title: 'Arm / disarm hardware',
    description:
      'Hardware mode only: allow (or forbid) connecting to the physical machine in this server session.',
    safety: 'guarded',
    schema: z.object({ armed: z.boolean() }),
  }),
  connect_machine: action({
    name: 'connect_machine',
    title: 'Connect',
    description:
      'Connect to the controller (simulated or physical). The machine starts with an unknown position.',
    safety: 'guarded',
    schema: none,
  }),
  disconnect_machine: action({
    name: 'disconnect_machine',
    title: 'Disconnect',
    description: 'Disconnect from the controller.',
    safety: 'guarded',
    schema: none,
  }),
  home_machine: action({
    name: 'home_machine',
    title: 'Home X/Y',
    description: 'Run the homing cycle (X/Y only on this machine). Moves the machine.',
    safety: 'guarded',
    schema: none,
  }),
  unlock_machine: action({
    name: 'unlock_machine',
    title: 'Unlock ($X)',
    description: 'Clear an alarm without homing. Position stays unknown.',
    safety: 'guarded',
    schema: none,
  }),
  jog_machine: action({
    name: 'jog_machine',
    title: 'Jog',
    description:
      'Jog the machine: either `distance` (incremental mm) or `machineTarget` (absolute machine mm, needs homing). Moves the machine.',
    safety: 'guarded',
    schema: z
      .object({
        distance: axisValues.optional(),
        machineTarget: axisValues.optional(),
        feedRateMmPerMin: z.number().positive().max(5000),
      })
      .refine((v) => (v.distance === undefined) !== (v.machineTarget === undefined), {
        message: 'Give either distance or machineTarget',
      }),
  }),
  cancel_jog: action({
    name: 'cancel_jog',
    title: 'Cancel jog',
    description: 'Stop a running jog.',
    safety: 'safety',
    schema: none,
  }),
  jog_hold_start: action({
    name: 'jog_hold_start',
    title: 'Hold-to-jog',
    description:
      'Workspace only: move while the operator holds a jog button or keys. One axis (axis + direction) or several at once (directions, e.g. {"X": -1, "Y": 1} for a diagonal; the feed is the path feed). The motion stops on cancel_jog (released) or when keep-alives stop arriving (dead-man, 350 ms). The distance per press is capped (time, Z, travel envelope per axis).',
    safety: 'guarded',
    uiOnly: true,
    schema: z
      .object({
        axis: axis.optional(),
        direction: z.union([z.literal(1), z.literal(-1)]).optional(),
        directions: z
          .object({
            X: z.union([z.literal(1), z.literal(-1)]).optional(),
            Y: z.union([z.literal(1), z.literal(-1)]).optional(),
            Z: z.union([z.literal(1), z.literal(-1)]).optional(),
          })
          .optional(),
        feedRateMmPerMin: z.number().positive().max(20_000),
      })
      .refine(
        (v) =>
          (v.axis !== undefined && v.direction !== undefined) ||
          (v.directions !== undefined && Object.values(v.directions).some((d) => d !== undefined)),
        { message: 'Give axis and direction, or directions for at least one axis' },
      ),
  }),
  get_machine_travel: action({
    name: 'get_machine_travel',
    title: 'Machine travel',
    description:
      'Travel per axis that jobs and jogs are checked against (from the machine profile, after any calibration), the seed values, the GRBL setting each one matches ($130 to $132) and how far a calibration jog may go past the far end.',
    safety: 'read',
    schema: none,
  }),
  calibration_jog: action({
    name: 'calibration_jog',
    title: 'Calibration jog',
    description:
      'Workspace only: one short X or Y step (at most 5 mm, at most 500 mm/min) that may go up to 50 mm past the far end of the profile travel, to find the real end of the axis. Needs homed X/Y. The agent cannot call it.',
    safety: 'guarded',
    uiOnly: true,
    schema: z.object({
      axis: z.enum(['X', 'Y']),
      distanceMm: z
        .number()
        .min(-5)
        .max(5)
        .refine((v) => v !== 0, 'Distance must not be 0'),
      feedRateMmPerMin: z.number().positive().max(500),
    }),
  }),
  set_machine_travel: action({
    name: 'set_machine_travel',
    title: 'Set machine travel',
    description:
      'Workspace only: save the measured travel of X or Y. Jobs and jogs are checked against it from then on; approvals become invalid. Set the matching GRBL value ($130 or $131) on the controller yourself. The agent cannot call it.',
    safety: 'guarded',
    uiOnly: true,
    schema: z.object({
      axis: z.enum(['X', 'Y']),
      travelMm: z.number().min(10).max(2000),
    }),
  }),
  set_spindle_control: action({
    name: 'set_spindle_control',
    title: 'How the spindle is switched',
    description:
      'Workspace only: manual (switched by hand, M3/M5 have no effect) or grbl (the spindle relay is wired to the GRBL spindle enable output; jobs switch it with M3 and M5). Approvals become invalid. The agent cannot call it.',
    safety: 'guarded',
    uiOnly: true,
    schema: z.object({ control: z.enum(['manual', 'grbl']) }),
  }),
  jog_hold_keepalive: action({
    name: 'jog_hold_keepalive',
    title: 'Hold-to-jog keep-alive',
    description: 'Workspace only: the jog button is still held (sent every 100 ms).',
    safety: 'write',
    uiOnly: true,
    schema: none,
  }),
  go_to_work_zero: action({
    name: 'go_to_work_zero',
    title: 'Go to X/Y work zero',
    description:
      'Raise the tool to the safe height above the work Z zero (if it is lower), then move to X/Y work zero. Never lowers Z. Needs a READY machine. Without a Z reference (right after homing and restoring the zero) there is no safe height: the operator must have raised the tool clear of the workpiece and clamps and confirms it with confirmToolClear; the machine then moves in X and Y only. Moves the machine.',
    safety: 'guarded',
    schema: z.object({
      feedRateMmPerMin: z.number().positive().max(5000).optional(),
      confirmToolClear: z.boolean().optional(),
    }),
  }),
  trace_job_outline: action({
    name: 'trace_job_outline',
    title: 'Trace job outline',
    description:
      'Frame check before cutting: at the safe height (never lower than the tool is now), drive once around the rectangle the job cuts in X/Y and end above its first corner, so the operator can see the job fits on the workpiece and clamps. Needs a READY machine and a job revision without validation errors. Moves the machine.',
    safety: 'guarded',
    schema: revision.extend({
      feedRateMmPerMin: z.number().positive().max(5000).optional(),
    }),
  }),
  save_work_zero: action({
    name: 'save_work_zero',
    title: 'Save work zero',
    description:
      'Keep the current X/Y work zero as the default for this machine (stored as machine coordinates). Needs a valid X/Y work zero. After homing, restore_work_zero sets it again without moving. clear: true forgets the saved zero.',
    safety: 'write',
    schema: z.object({ clear: z.boolean().optional() }),
  }),
  restore_work_zero: action({
    name: 'restore_work_zero',
    title: 'Restore work zero',
    description:
      'Set the X/Y work zero at the saved default (machine coordinates) without moving the machine. Needs X/Y homed and an idle machine. Valid only if the workpiece still lies where it did when the zero was saved. Z stays unreferenced: touch off or probe it afterwards.',
    safety: 'guarded',
    schema: z.object({}),
  }),
  set_work_zero: action({
    name: 'set_work_zero',
    title: 'Set work zero',
    description:
      'Set the work zero of the given axes at the current tool position (G54). To set Z manually, the operator must confirm that the installed tool tip is at the intended Z zero. This changes the offset without moving the tool. Touching off by hand (Estlcam Antasten): with edges, the tool touches that edge of the stock from outside, so the zero lies a tool radius (plus paperMm) further in, e.g. {"axes": ["X"], "edges": {"X": "left"}} with the tool at the left edge; paperMm is a sheet held between tool and stock (about 0.1 mm), also for Z: the tool rests on the paper, so Z0 lies paperMm lower.',
    safety: 'guarded',
    schema: z
      .object({
        axes: z.array(axis).min(1).max(3),
        confirmToolAtZZero: z.literal(true).optional(),
        edges: z
          .object({
            X: z.enum(['left', 'right']).optional(),
            Y: z.enum(['front', 'back']).optional(),
          })
          .optional()
          .describe('Which edge of the stock the tool touches from outside, per axis'),
        paperMm: z
          .number()
          .min(0)
          .max(5)
          .optional()
          .describe('Thickness of a sheet held between tool and stock (Estlcam Hilfsmitteldicke)'),
      })
      .refine(
        ({ axes, confirmToolAtZZero }) => !axes.includes('Z') || confirmToolAtZZero === true,
        {
          message: 'Confirm that the installed tool tip is at the intended Z zero.',
          path: ['confirmToolAtZZero'],
        },
      ),
  }),
  probe_z: action({
    name: 'probe_z',
    title: 'Probe Z',
    description:
      'Guided Z probe with the touch plate under the tool: probes down, sets Z work zero, retracts. Moves the machine.',
    safety: 'guarded',
    schema: z.object({
      touchPlateThicknessMm: z.number().positive().max(50).optional(),
      maxTravelMm: z.number().positive().max(100).optional(),
    }),
  }),
  probe_corner: action({
    name: 'probe_corner',
    title: 'Probe corner (XYZ)',
    description:
      'XYZ corner probing with the active corner plate (e.g. the Ottertools plate) resting on the stock corner of its placement. operation xyz sets X, Y and Z zero; xy sets X and Y (touches Z only for height); rotation measures the angle of the stock edge and sets nothing. The tool (an end mill, not a V-bit) must be roughly above the middle of the plate (±5 mm) and within the max probing distance of the probe above it. Refused for Z-only probes. Moves the machine.',
    safety: 'guarded',
    schema: z.object({ operation: z.enum(['xyz', 'xy', 'rotation']).default('xyz') }),
  }),
  measure_tool_length: action({
    name: 'measure_tool_length',
    title: 'Measure tool length (tool setter)',
    description:
      'Measures the installed tool on the tool setter: a probe in the library placed fixed on the bed (probeId, or the only one). With Z referenced on the workpiece it records the setter height for that tool. After a tool change it measures the new tool and sets work Z so the workpiece surface stays Z0, without re-probing the workpiece. Never changes X/Y. Needs X/Y homed. The tool travels to the setter at its current height: raise it above clamps and the stock first. Moves the machine.',
    safety: 'guarded',
    schema: z.object({ probeId: z.string().optional() }),
  }),
  feed_hold: action({
    name: 'feed_hold',
    title: 'Feed hold',
    description:
      'GRBL feed hold: decelerate and pause motion (resumable). Does not stop the manual spindle.',
    safety: 'safety',
    schema: none,
  }),
  resume: action({
    name: 'resume',
    title: 'Resume',
    description: 'Cycle start after a feed hold. Moves the machine.',
    safety: 'guarded',
    schema: none,
  }),
  software_stop: action({
    name: 'software_stop',
    title: 'Software stop',
    description:
      'Feed hold then soft reset: ends the job; references must be re-established. NOT an emergency stop.',
    safety: 'safety',
    schema: none,
  }),
  soft_reset: action({
    name: 'soft_reset',
    title: 'Soft reset',
    description: 'GRBL soft reset (Ctrl-X). Clears references.',
    safety: 'guarded',
    schema: none,
  }),
  set_feed_override: action({
    name: 'set_feed_override',
    title: 'Feed override',
    description:
      'Set the feed override (10–200 %): either to a value (percent) or by a change from the current value (deltaPercent, for example 10 or -10). A change is computed on the server from the override it knows, so it stays right while the displayed value lags. The feed steps there directly and never dips to 100 % on the way. warning is set when the override is above 100 % while the running job cuts deep passes (depth per pass at least half the tool diameter); tell the operator.',
    safety: 'guarded',
    schema: z
      .object({
        percent: z.number().min(10).max(200).optional(),
        deltaPercent: z.number().min(-190).max(190).optional(),
      })
      .refine((v) => (v.percent === undefined) !== (v.deltaPercent === undefined), {
        message: 'Give either percent or deltaPercent',
      }),
  }),
  console_command: action({
    name: 'console_command',
    title: 'Console command',
    description:
      'Send one raw line to the controller console (e.g. $$, $#, $G). Non-query lines invalidate references. Not allowed while running. Operator console only: raw lines are never exposed to the agent or MCP (AGENTS.md rule 3).',
    safety: 'guarded',
    uiOnly: true,
    schema: z.object({ line: z.string().min(1).max(256) }),
  }),

  // ---- jobs -------------------------------------------------------------------------------
  stage_engraving_artwork: action({
    name: 'stage_engraving_artwork',
    title: 'Prepare artwork (image or DXF)',
    description:
      'Turn a drawing into an artwork reference. Send a PNG/JPEG file (image, base64; traced into outlines for engraving), a small RGBA bitmap (width, height, rgba), or a DXF drawing (dxf, the file text; kept at its real size in mm, its closed contours become shapes with no operation yet, as in Estlcam: give them modes, allModes or useSuggestions, and tabs, which start at 0).',
    safety: 'write',
    schema: z
      .object({
        name: z.string().trim().min(1).max(100),
        image: z.base64().max(12_000_000).optional(),
        width: z.number().int().min(1).max(384).optional(),
        height: z.number().int().min(1).max(384).optional(),
        rgba: z.base64().max(786432).optional(),
        dxf: z.string().min(10).max(10_000_000).optional(),
        replaceArtworkId: z
          .string()
          .min(1)
          .optional()
          .describe(
            'Replace the drawing of this artwork and keep its objects (Estlcam: update the drawing): shapes and open lines in the same place with the same size keep their operation and settings. The answer lists what was kept and lost.',
          ),
      })
      .refine(
        (a) =>
          [a.image, a.rgba, a.dxf].filter(Boolean).length === 1 &&
          (!a.rgba || Boolean(a.width && a.height)),
        {
          message:
            'Send one of: an encoded PNG/JPEG image, width + height + rgba pixels, or a DXF drawing',
        },
      ),
  }),
  list_artworks: action({
    name: 'list_artworks',
    title: 'Saved drawings',
    description:
      'The drawings kept with their objects and settings (a project in Estlcam terms), newest use first. Every change is stored at once; a drawing stays until delete_artwork removes it.',
    safety: 'read',
    schema: z.object({}),
  }),
  delete_artwork: action({
    name: 'delete_artwork',
    title: 'Delete a saved drawing',
    description:
      'Delete a kept drawing with its objects and settings. Jobs made from it stay. Ask the operator first.',
    safety: 'write',
    schema: z.object({ artworkId: z.string().min(1) }),
  }),
  open_artwork: action({
    name: 'open_artwork',
    title: 'Open a saved drawing',
    description: 'Make a kept drawing the current one and show it on the CAM page.',
    safety: 'write',
    schema: z.object({ artworkId: z.string().min(1) }),
  }),
  get_artwork: action({
    name: 'get_artwork',
    title: 'Artwork shapes',
    description:
      'The staged engraving artwork (current one if artworkId is omitted): every shape with its mode (outline / pocket / vcarve / skip), stroke width, gaps, what the installed tool would lose, suggested mode, notes, overall recommendations and the suggested depth. Use it before advising the operator on how to cut a logo.',
    safety: 'read',
    schema: z.object({
      artworkId: z.uuid().optional(),
      /** Include outline coordinates for drawing (the workspace uses this). */
      includeGeometry: z.boolean().default(false),
    }),
  }),
  update_artwork: action({
    name: 'update_artwork',
    title: 'Set artwork shape modes',
    description:
      'Choose how each shape of the artwork is cut: outline (tool follows the line), pocket (inside cleared, exact outer edge), vcarve (V-bit; depth follows the shape width, sharp corners), skip, or cut through the stock (needs a spoilboard): part (cut out along the outside with tabs; its holes are milled out completely first so no waste comes loose), part-open (holes only cut along their edge; the waste falls out) or cutout (remove the shape from the stock, with tabs). drill makes a round hole of the tool diameter at the centre of the shape, down to the depth, in pecks. circle-pocket (Estlcam Kreistasche) mills a hole bigger than the tool out completely, ring by ring from the centre, entering on a helix; at or below the stock thickness it goes through (needs a spoilboard); a hole smaller than the tool is refused. island leaves a shape standing inside the pocket or V-carve around it (Estlcam Insel); it is not cut itself. tabs {count, widthMm, heightMm, round} and overcutMm (how far into the spoilboard) apply to cutting through; heightMm is measured from the bottom of the cut, round makes the tool rise and fall along a curve over the tab. direction (as-drawn, climb or conventional, for a clockwise spindle) sets the cut direction of part, cut-out and hole contours. rampMm lets the tool ramp down along closed contours instead of plunging straight (0 = plunge); pockets and holes then enter on a spiral round their innermost ring. arcs cuts circles as one G2 or G3 arc instead of short lines. leadInMm approaches a closed contour in a straight line from the waste side instead of plunging on the line (0 = off). startPoints {"<shape index>": [[x, y]]} makes the contours of a shape start at the point of the contour nearest to that drawing point (an empty list goes back to the automatic start, where the tool comes from). partOrder lists shape indexes in the order their parts and cut-outs are cut (the holes of a part are always cut before its outside). tabPoints {"<shape index>": [[x, y], ...]} places the tabs of a part by hand at those drawing points in millimetres (an empty list goes back to evenly spaced tabs); autoTabs places them by spacing. copies lists added shapes: a shape index duplicates that drawing shape (it starts on top of its source: move it with layout), {points: [[x, y], ...]} adds a closed contour through those drawing points in millimetres (a manual contour). The k-th entry becomes shape N + k, N being the number of shapes of the drawing. layout {"<shape index>": {dxMm, dyMm, rotateDeg, mirror, scale}} places a shape about its own centre: mirror flips it left to right (top to bottom is mirror plus rotateDeg 180), scale multiplies its size (1 = as drawn), then it turns by rotateDeg and moves by dxMm, dyMm. Set all shapes at once with allModes, all shapes of a DXF layer with layerModes {"<layer>": mode} (layers are listed by get_artwork), apply the suggestions with useSuggestions, or set single shapes with modes {"<shape index>": mode} (indexes from get_artwork, 0-based). origin sets where X0 Y0 lies (see the field). Also sets the depth (max depth for V-carving) and width. Does not create the job: call create_engraving_job afterwards.',
    safety: 'write',
    schema: z.object({
      tabs: z
        .object({
          count: z.number().int().min(0).max(20).optional(),
          widthMm: z.number().positive().max(50).optional(),
          heightMm: z.number().positive().max(50).optional(),
          round: z.boolean().optional(),
        })
        .optional(),
      autoTabs: z
        .object({
          shapes: z.array(z.number().int().min(0)).max(2000).optional(),
          distanceMm: z.number().min(0).max(1000).default(50),
          minCount: z.number().int().min(1).max(50).default(3),
          maxCount: z.number().int().min(1).max(50).default(10),
        })
        .optional()
        .describe(
          'Places tabs like Automatic → Create tabs in Estlcam, replacing the tabs placed so far on those parts: per part contour the spacing is distanceMm, at least five tool diameters; the count is the contour length over that spacing, kept within minCount and maxCount (a maxCount below minCount lowers minCount). shapes lists the parts (all parts and cut-outs when omitted).',
        ),
      layerModes: z.record(z.string().min(1).max(255), regionMode).optional(),
      overcutMm: z.number().min(0).max(3).optional(),
      finishMm: z
        .number()
        .min(-3)
        .max(3)
        .optional()
        .describe(
          'Finishing allowance in mm (Estlcam Schlichten): walls of parts, cut-outs, holes and pockets are roughed this far from the line, then cut to size in one pass at full depth. 0 = no finishing pass. A negative value takes that much more off every wall instead (pockets, holes and cut-outs get bigger, parts smaller), e.g. -0.3 for a pocket a part must fit into.',
        ),
      direction: z.enum(['as-drawn', 'climb', 'conventional']).optional(),
      rampMm: z.number().min(0).max(100).optional(),
      rotationDeg: z
        .number()
        .min(-45)
        .max(45)
        .optional()
        .describe(
          'Angle correction (Estlcam Winkelkorrektur): the job turns about rotationCenterMm (X0 Y0 unless set) by this angle, counter-clockwise positive, for a board that lies askew. Measure it by touching the front edge at two X positions (get_machine_position each time): angle = atan2(y2 − y1, x2 − x1). 0 turns it off.',
        ),
      rotationCenterMm: z
        .tuple([z.number().min(-2000).max(2000), z.number().min(-2000).max(2000)])
        .nullable()
        .optional()
        .describe(
          'Pivot of the angle correction in work coordinates [x, y] (mm), e.g. the first touched point on the edge. null or [0, 0] turns about X0 Y0.',
        ),
      rampAngleDeg: z
        .number()
        .min(0)
        .max(90)
        .optional()
        .describe(
          'Plunge angle of the ramp in degrees (Estlcam Eintauchwinkel): the ramp is the depth step over tan(angle) long, at most one lap. Above 0 it replaces rampMm; 0 = use rampMm.',
        ),
      arcs: z.boolean().optional(),
      leadInMm: z.number().min(0).max(50).optional(),
      startPoints: z
        .record(z.string().min(1).max(8), z.array(z.tuple([z.number(), z.number()])).max(1))
        .optional(),
      partOrder: z.array(z.number().int().min(0)).max(2000).optional(),
      leadPoints: z
        .record(z.string().min(1).max(8), z.array(z.tuple([z.number(), z.number()])).max(1))
        .optional()
        .describe(
          'Lead-in point per shape (Estlcam Anfahrpunkt), {"<shape index>": [[x, y]]} in drawing mm: the tool goes down there, away from the line, and cuts straight to the start of the contour nearest to it (set the start with startPoints). An empty list removes it. Use it to enter through a drilled hole or from outside the material.',
        ),
      copies: z.array(AddedShapeSchema).max(100).optional(),
      layout: z
        .record(
          z.string().min(1).max(8),
          z.object({
            dxMm: z.number().min(-1000).max(1000),
            dyMm: z.number().min(-1000).max(1000),
            rotateDeg: z.number().min(-360).max(360),
            mirror: z.boolean().optional(),
            scale: z.number().min(0.01).max(100).optional(),
          }),
        )
        .optional(),
      tabPoints: z
        .record(z.string().min(1).max(8), z.array(z.tuple([z.number(), z.number()])).max(50))
        .optional(),
      cornerOvercuts: z
        .record(z.string().min(1).max(8), z.array(z.tuple([z.number(), z.number()])).max(200))
        .optional()
        .describe(
          'Corner overcuts (Estlcam Freifräsen) per shape, {"<shape index>": [[x, y], ...]}: inside corners of the drawing in mm. At each one the tool runs into the corner along its bisector until its edge reaches the sharp corner, so a square counterpart fits into a hole or pocket. Works on parts, cut-outs, holes and pockets; outside corners are left alone. The list replaces the shape\'s corners; an empty list removes them.',
        ),
      groups: z
        .array(z.array(z.number().int().min(0)).min(2).max(2000))
        .max(500)
        .optional()
        .describe(
          'Groups of objects (Estlcam Gruppieren), the whole list: in the workspace a click on one object selects its whole group, Ctrl+click one object inside it. Each object belongs to one group at most; an empty list ungroups everything.',
        ),
      autoOvercuts: z
        .object({
          shapes: z.array(z.number().int().min(0)).min(1).max(2000),
          minAngleDeg: z.number().min(1).max(179).default(70),
          maxAngleDeg: z.number().min(1).max(179).default(110),
        })
        .optional()
        .describe(
          'Adds corner overcuts like Automatic → Add corner overcuts in Estlcam: on the listed shapes (the selection; Estlcam refuses without one) every inside corner whose angle lies between minAngleDeg and maxAngleDeg gets one, added to cornerOvercuts. Parts, cut-outs, holes and pockets only; outside corners are left alone.',
        ),
      depthPerPassMm: z
        .number()
        .positive()
        .max(20)
        .nullable()
        .optional()
        .describe(
          'How far the tool goes down per pass for this job (mm); null = the tool and material setting',
        ),
      feedRateMmPerMin: z
        .number()
        .positive()
        .max(20_000)
        .nullable()
        .optional()
        .describe('Cutting feed for this job (mm/min); null = the tool and material setting'),
      plungeRateMmPerMin: z
        .number()
        .positive()
        .max(5_000)
        .nullable()
        .optional()
        .describe('Plunge feed for this job (mm/min); null = the tool and material setting'),
      safeZMm: z
        .number()
        .min(1)
        .max(50)
        .nullable()
        .optional()
        .describe(
          'Travel height above the stock top between cuts for this job (mm, Estlcam "Sicherheitshöhe"). Lower saves time, but clamps and screws must stay below it. null = the safe Z of the machine profile',
        ),
      stepoverPercent: z
        .number()
        .min(1)
        .max(95)
        .nullable()
        .optional()
        .describe(
          'Stepover when clearing pockets and holes, in % of the tool diameter (Estlcam "Räumzustellung"); with a V-bit also the spacing of the passes on the flat floor of V-carves below their depth cap (0.5 mm on a 12.7 mm bit = 3.9). null = the tool and material setting',
        ),
      origin: z
        .enum(['stock', 'stock-centre', 'front-left', 'centre', 'point'])
        .optional()
        .describe(
          "Where the job's X0 Y0 lies. stock (default, as in Estlcam) = the workpiece's front-left corner: X0 Y0 and the workpiece move together, set them with stockAtMm, zeroCentre or zeroMargin. The older values put X0 Y0 apart from the workpiece corner: stock-centre = the workpiece's centre; front-left or centre = that point of the drawing; point = originPoint. The operator sets the machine's work zero at that point. The workpiece lies where stockAtMm says in every case, and the cut is checked against its outline.",
        ),
      stockAtMm: z
        .tuple([z.number().min(-5000).max(5000), z.number().min(-5000).max(5000)])
        .nullable()
        .optional()
        .describe(
          'Front-left corner of the workpiece in drawing mm, as get_artwork stockAtMm gives it. With origin stock it is X0 Y0. In Estlcam, clicking the zero moves the white work area with it, and objects move on the workpiece without moving it. It is pinned when objects are first moved, copied, drawn or texts added. null centres the workpiece on what is cut again, and it follows what is cut until the next move.',
        ),
      originPoint: z
        .tuple([z.number().min(-5000).max(5000), z.number().min(-5000).max(5000)])
        .optional()
        .describe('X0 Y0 at this drawing point (mm, drawing coordinates); sets origin to point'),
      zeroCentre: z
        .literal(true)
        .optional()
        .describe(
          'Estlcam Nullpunkt → Center: puts X0 Y0, the front-left corner of the workpiece, so that the toolpaths of all objects with an operation sit centred on the workpiece. Pins the workpiece there and sets origin to stock.',
        ),
      zeroMargin: z
        .object({
          leftMm: z.number().min(0).max(1000).optional(),
          rightMm: z.number().min(0).max(1000).optional(),
          frontMm: z.number().min(0).max(1000).optional(),
          backMm: z.number().min(0).max(1000).optional(),
          centreLine: z.boolean().optional(),
        })
        .optional()
        .describe(
          'Estlcam Nullpunkt → Margin: puts X0 Y0, the front-left corner of the workpiece, so that the workpiece edge keeps this distance to the outermost toolpath edge: leftMm and frontMm directly, rightMm and backMm through the workpiece size. Left wins over right, front over back. centreLine measures to the toolpath centre line instead, for clamps near a short tool. An axis without a margin keeps its zero. Estlcam "10" is leftMm 10 and frontMm 10; "R5 F10" is rightMm 5 and frontMm 10. Pins the workpiece and sets origin to stock.',
        ),
      shapeSettings: z
        .record(
          z.string(),
          z.object({
            depthMm: z.number().positive().max(50).nullable().optional(),
            finishMm: z.number().min(-3).max(3).nullable().optional(),
            startDepthMm: z.number().min(-20).max(50).nullable().optional(),
            order: z
              .number()
              .int()
              .min(-9999)
              .max(9999)
              .nullable()
              .optional()
              .describe(
                'Machining order (Estlcam Nr.): positive numbers are cut first from the smallest up, then the objects without a number, then negative ones from the most negative up. Count 10, 20, 30 to leave room. null or 0 = automatic. Works within the job of one tool.',
              ),
            name: z
              .string()
              .max(40)
              .nullable()
              .optional()
              .describe(
                'Name of the object (Estlcam: the name box of the object panel), shown as its label in the panel and the preview. Empty or null goes back to the automatic label.',
              ),
            locked: z
              .boolean()
              .nullable()
              .optional()
              .describe(
                'Estlcam Sperren: a locked object is drawn pale and the page leaves it out of selection and edits; it is still cut. false or null unlocks it.',
              ),
            holes: z.boolean().nullable().optional(),
            toolId: z.string().min(1).max(40).nullable().optional(),
            pocketing: z
              .enum(POCKET_STRATEGIES)
              .nullable()
              .optional()
              .describe(
                'How a pocket is cleared (Estlcam Ausräumstrategie): linear in lines along its longer side, then along the wall; linear-0, linear-90, linear-45 and linear-m45 in lines at that angle, counted clockwise as in Estlcam (45 falls to the right, m45 is −45 and rises); parallel (the default) in offset rings from the inside out; peel in arcs that never cut wider than the stepover (for hard materials, allows a bigger depth per pass). peel-inside starts in the island of the pocket (it must be cut through already) and works out in rings one stepover apart; peel-outside starts outside the outline and works in. halfpipe gives the pocket a half round floor along its length, as deep as half its width (the depth of the object is not used), for round parts or holes drilled from the side in two halves.',
              ),
            thread: z
              .enum(['inside-right', 'inside-left', 'outside-right', 'outside-left'])
              .nullable()
              .optional()
              .describe(
                "Thread variant of a thread object (Estlcam's four thread buttons): inside-right (the default, a tapped hole), inside-left, outside-right or outside-left (a stud: the circle is its outside, the thread mill cuts down to the ISO core diameter).",
              ),
            pocketToolId: z
              .string()
              .min(1)
              .max(40)
              .nullable()
              .optional()
              .describe(
                'Pockets only (Estlcam Räumwerkzeug): a bigger tool clears the pocket first, in a job at the start of the program; the object tool then cuts only what it could not reach, in the corners and narrow places. null: the object tool clears all.',
              ),
            finishToolId: z
              .string()
              .min(1)
              .max(40)
              .nullable()
              .optional()
              .describe(
                'Tool of the finishing pass (Estlcam: Tool next to Schlichten), e.g. a thin end mill for the wall after a thick one roughed. Needs a finishing allowance (finishMm). It becomes a job of its own in the program; null: the object tool finishes.',
              ),
            chamferMm: z
              .number()
              .min(0)
              .max(20)
              .nullable()
              .optional()
              .describe(
                'Chamfer width in mm (Estlcam Fase): a V-bit cuts the top edge of a part, hole or pocket off this wide, in the waste. 0 or null: none. Needs chamferToolId.',
              ),
            chamferToolId: z
              .string()
              .min(1)
              .max(40)
              .nullable()
              .optional()
              .describe(
                'The V-bit from list_tools that cuts the chamfer. The chamfer becomes a job of its own in the program, before the parts are cut free.',
              ),
            side: z
              .enum(['centre', 'right', 'left'])
              .nullable()
              .optional()
              .describe(
                'Engraving object only (Estlcam Gravur): centre (the default) puts the tool centre on the contour; right or left puts the tool beside it, its edge on the contour, as seen in the direction the contour was drawn.',
              ),
            tabs: z
              .object({
                count: z.number().int().min(0).max(20).optional(),
                widthMm: z.number().positive().max(50).optional(),
                heightMm: z.number().positive().max(50).optional(),
                round: z.boolean().optional(),
                inverted: z
                  .boolean()
                  .optional()
                  .describe(
                    'Estlcam Invert tabs: the tool cuts only where the tabs were and leaves tabs where it cut. For finishing a part whose clamps sat on generous tabs; false goes back.',
                  ),
              })
              .nullable()
              .optional(),
          }),
        )
        .optional()
        .describe(
          'Settings of single objects by shape index (0-based), like the properties of a CAM object: depthMm is the depth of an engraving object (outline, pocket, drill, circle-pocket; V-carve: its depth cap) instead of the job depth; finishMm is its own finishing allowance (negative: bigger pocket, smaller part); startDepthMm is where its cut starts below the stock top (Estlcam Starttiefe, e.g. holes in the floor of a 5 mm pocket: startDepthMm 5, depthMm 10 cuts from 5 to 15 mm); holes false cuts a shape along its outer outline only and leaves its holes alone (a part whose holes hold other objects); toolId gives the object its own tool (Estlcam: a big pocket with an 8 mm end mill, small holes with a 3 mm one; each tool becomes its own job); tabs {count, widthMm, heightMm, round} are the tabs of a part or cut-out instead of the job tabs (missing fields keep the job value). null clears a value. Example: {"3": {"depthMm": 4}} pockets shape 4 four millimetres deep while the rest keeps the job depth.',
        ),
      artworkId: z.uuid().optional(),
      toolId: z
        .string()
        .min(1)
        .max(40)
        .nullable()
        .optional()
        .describe(
          'Tool the drawing is planned with (Estlcam tool list), a tool id from list_tools; null = the installed tool. Plan the job before the tool is in the spindle: the machine refuses to run it until install_tool records this tool.',
        ),
      drawnLines: z
        .array(
          z
            .array(z.tuple([z.number(), z.number()]))
            .min(2)
            .max(2000),
        )
        .max(100)
        .optional()
        .describe(
          'Open lines drawn by hand (Estlcam: manual engraving with the checkmark), in drawing mm; replaces the list. Each is engraved along the line at the job depth like the open lines of the drawing and is listed in openLines with fromHand.',
        ),
      texts: z
        .array(
          z.object({
            text: z.string().min(1).max(200),
            heightMm: z.number().min(1).max(500),
            xMm: z.number().min(-5000).max(5000).optional(),
            yMm: z.number().min(-5000).max(5000).optional(),
            angleDeg: z.number().min(-360).max(360).optional(),
            line: z.number().int().min(0).optional(),
            offsetMm: z.number().min(-500).max(500).optional(),
            font: z
              .enum(FONT_IDS)
              .optional()
              .describe(
                'Engraving font (Estlcam Schriftart), all single-stroke: stroke = Envisix Stroke Sans, capitals only (default); sans, tech, script, serif, gothic have lower case and umlauts.',
              ),
            italic: z.boolean().optional().describe('Slanted by 12° (Estlcam kursiv).'),
            align: z
              .enum(TEXT_ALIGNS)
              .optional()
              .describe(
                "Estlcam's alignment buttons. Free text: left (default), centre or right of xMm yMm. Along a line: left starts at the line's start, centre (default) sits in the middle, right ends at its end, justify spreads the characters over the whole line.",
              ),
            reverse: z
              .boolean()
              .optional()
              .describe(
                "Along a line: run from the line's end backwards, so the text reads the other way and sits on the other side. Estlcam starts at the end nearest to the click.",
              ),
          }),
        )
        .max(50)
        .optional()
        .describe(
          'Text in an engraving font (Estlcam Text), replaces the list: starts at xMm yMm (drawing mm, baseline left) at angleDeg, or with line follows that open line of the drawing, placed by align (offsetMm moves it off the line). The strokes become open lines after the lines of the drawing and are engraved at the job depth. [] removes all.',
        ),
      lineModes: z
        .record(z.string().regex(/^\d+$/), z.enum(['outline', 'skip']))
        .optional()
        .describe(
          'Open lines of a DXF (indexes from get_artwork openLines): outline engraves the line at the job depth (default), skip leaves it out, e.g. construction lines or the lines of the other side of the part. "*" is not allowed: list the indexes.',
        ),
      allLines: z
        .enum(['outline', 'skip'])
        .optional()
        .describe(
          'Engrave or leave out every open line of the drawing at once (lineModes then changes single ones); text lines keep their choice',
        ),
      lineDepths: z
        .record(z.string().regex(/^\d+$/), z.number().positive().max(50).nullable())
        .optional()
        .describe(
          'Own engraving depth per open line in mm (Estlcam: select lines, set Frästiefe), {"<line index>": depth}; null goes back to the job depth. A line with its own depth needs no job depth.',
        ),
      lineSides: z
        .record(z.string().regex(/^\d+$/), z.enum(['centre', 'right', 'left']).nullable())
        .optional()
        .describe(
          'Engraving side per open line (Estlcam Gravur rechts, links), {"<line index>": side}: centre (the default) runs the tool centre on the line; right or left runs the tool beside it, its edge on the line, as seen in the direction the line was drawn. null goes back to centre.',
        ),
      lineLocks: z
        .record(z.string().regex(/^\d+$/), z.boolean())
        .optional()
        .describe(
          'Lock (true) or unlock (false) open lines, {"<line index>": true} (Estlcam Sperren): locked lines are pale and left out of selection; they are still engraved.',
        ),
      unlockAll: z
        .boolean()
        .optional()
        .describe('Estlcam Alle entsperren: unlocks every object and open line.'),
      qrCode: z
        .object({
          pngBase64: z.string().min(20).max(4_000_000),
          style: z.enum(QR_STYLES),
          sizeMm: z.number().min(5).max(1000),
          overlapMm: z.number().min(0).max(10).optional(),
          invert: z.boolean().optional(),
          xMm: z.number(),
          yMm: z.number(),
          depthMm: z.number().positive().max(100).optional(),
        })
        .optional()
        .describe(
          'Adds a QR code from a PNG picture of one (Estlcam QR function): the picture is read into its modules and each dark module (light with invert) becomes an area to cut, grouped as one object set; xMm, yMm is the lower left corner. style pocket: neighbouring modules of a row join into one pocket, sizeMm is the width of the code, overlapMm makes them overlap so the code reads better. style drill: one hole per module as wide as the tool; the size follows from the tool diameter (sizeMm is ignored), overlapMm brings the holes closer. Create the code with another program first; this tool does not make QR codes.',
        ),
      outlineText: z
        .object({
          text: z.string().min(1).max(200),
          sizeMm: z.number().min(1).max(500),
          xMm: z.number(),
          yMm: z.number(),
          style: z.enum(OUTLINE_TEXT_STYLES),
          align: z.enum(['left', 'centre', 'right']).optional(),
          frame: z.enum(OUTLINE_FRAMES).optional(),
          depthMm: z.number().positive().max(100).optional(),
        })
        .optional()
        .describe(
          'Adds text in an outline font as drawn contours with the operation of a style (Estlcam text tool, regular fonts), grouped as one text; it starts at xMm, yMm on its baseline (align: where that point lies on the text). Styles: engraving (tool centre on the letter outlines, the letters stay hollow), inner and outer (the tool beside the outline, inside or outside the letter), pocket (letters cleared), carve (V-carve, needs a pointed tool), pocket-outside and carve-outside (a negative: the frame area is cut and the letters stand; frame: rectangle or rounded, 0.75 of the size round the text), layer (only drawn contours without an operation). sizeMm: the size field of Estlcam, a capital O is 1.37 times as tall. depthMm: the depth of the cutting objects. Single stroke fonts use texts instead.',
        ),
      erase: z
        .object({
          shapes: z.record(z.string().regex(/^\d+$/), z.boolean()).optional(),
          lines: z.record(z.string().regex(/^\d+$/), z.boolean()).optional(),
        })
        .optional()
        .describe(
          'Erase drawing elements (Estlcam Delete with the Drawing filter), {"shapes": {"<shape index>": true}, "lines": {"<line index>": true}}: they are no longer shown and never cut, whatever their operation. false brings one back with the operation it had. To take only the operation away, set the mode to skip instead.',
        ),
      toolpathToDrawing: z
        .array(z.number().int().min(0))
        .max(100)
        .optional()
        .describe(
          'Estlcam Toolpath to drawing: the contour toolpath of each listed shape (moved by the tool radius to the side the tool runs on; a pocket gives its wall path) becomes a new drawn contour without an operation, and the shape itself gets no operation. For offset outlines at a set distance: a tool twice as wide as the distance.',
        ),
      lineOrders: z
        .record(z.string().regex(/^\d+$/), z.number().int().min(-9999).max(9999).nullable())
        .optional()
        .describe(
          'Machining order per open line (Estlcam Nr.), {"<line index>": number}, the same as order in shapeSettings: positive first, then automatic, then negative. null or 0 = automatic.',
        ),
      lineStarts: z
        .record(z.string().regex(/^\d+$/), z.tuple([z.number(), z.number()]).nullable())
        .optional()
        .describe(
          'Start point per open line (Estlcam Startpunkt), {"<line index>": [x, y]} in drawing mm: the end of the line nearest to the point. Such a line is cut from there on every pass, going back in the air; without one the passes run back and forth. null removes it.',
        ),
      allModes: regionMode.optional(),
      useSuggestions: z.boolean().optional(),
      modes: z.record(z.string().regex(/^\d+$/), regionMode).optional(),
      depthMm: z.number().positive().max(20).optional(),
      widthMm: z.number().positive().optional(),
      name: z.string().trim().min(1).max(100).optional(),
    }),
  }),
  create_engraving_job: action({
    name: 'create_engraving_job',
    title: 'Generate G-code from artwork',
    description:
      'Create (or update with a new revision) the engraving job of an artwork with its shape modes, the workspace stock and the tool chosen for the drawing (toolId of update_artwork, else the installed tool), centred on the stock, and select it. depthMm/widthMm override the artwork settings; without a depth set anywhere, ask the operator. Omit widthMm to fit the stock. Returns validation and the shape analysis; does not run the job. group (vcarve or through) creates the job for one tool only when the drawing needs two (get_artwork toolPlan.needsTwoTools): vcarve cuts only the V-carved shapes, through cuts all others; the other shapes are skipped. Create both jobs, run one, change the tool, run the other.',
    safety: 'write',
    schema: z.object({
      artworkId: z.uuid().optional(),
      name: z.string().trim().min(1).max(100).optional(),
      depthMm: z.number().positive().max(20).optional(),
      widthMm: z.number().positive().optional(),
      group: z.enum(['vcarve', 'through']).optional(),
      toolId: z
        .string()
        .min(1)
        .max(40)
        .optional()
        .describe(
          'With a tool per object (get_artwork tools lists more than one): the job for this tool only ("installed" = the installed tool). Create one job per tool and run them one after the other with a tool change between.',
        ),
      request,
    }),
  }),
  get_program: action({
    name: 'get_program',
    title: 'Program with tool changes',
    description:
      'The program of a drawing with several tools (Estlcam: one CNC program with tool changes): its jobs per tool in the order they run (cutting through last), which step is done, and next: the one thing to do now (create_jobs, start_program, change_tool, set_z, request_execution, approve, start, running, not_ready, done) with its message. A tool change is sender-managed: raise Z by jogging, spindle off by hand, change the tool and record it with install_tool, set Z again with probe_z or set_work_zero Z (X/Y stay), then a new approval and start. Never M6.',
    safety: 'read',
    schema: z.object({ artworkId: z.uuid().optional() }),
  }),
  get_side_view: action({
    name: 'get_side_view',
    title: 'Side view',
    description:
      "Side view of the drawing's G-code as it would be made now, without creating a job (Estlcam Seitenansicht): the workpiece thickness, spoilboard and its allowance, safety height, the deepest cut (maxDepthMm), and the machining time (estimatedSeconds, in total and per tool), per tool in program order its deepest cut, tabs (top Z) and per object (in cutting order) (key s<shape> or l<line>, label) how deep it cuts and whether tabs hold it. Use it to tell the operator how deep a carve goes or whether a part is cut through. includeSegments adds the moves (stride 8: kind 0 rapid / 1 feed, from xyz, to xyz, G-code line; work coordinates) for drawing.",
    safety: 'read',
    schema: z.object({
      artworkId: z.uuid().optional(),
      includeSegments: z.boolean().default(false),
    }),
  }),
  start_program: action({
    name: 'start_program',
    title: 'Start program run',
    description:
      "Begin a new run of the drawing's program: every step counts as not done until it runs again. Moves nothing; each step still needs its own approval and start.",
    safety: 'write',
    schema: z.object({ artworkId: z.uuid().optional() }),
  }),
  create_tile_jobs: action({
    name: 'create_tile_jobs',
    title: 'Split a large job into tiles',
    description:
      'For a drawing wider than the machine reaches in X (Estlcam: a job larger than the machine): one job per tile of pitchMm (default: X travel minus 10 mm). Every object goes into the tile its whole cut lies in; an object across a tile edge is refused (TILE_SPLITS_OBJECT). Between the jobs the operator moves the board by the pitch in -X and sets the zero again; each job returns that step. Each job is validated and needs its own approval. Same group and toolId as create_engraving_job.',
    safety: 'write',
    schema: z.object({
      artworkId: z.uuid().optional(),
      pitchMm: z.number().min(20).max(2000).optional(),
      group: z.enum(['vcarve', 'through']).optional(),
      toolId: z.string().min(1).max(40).optional(),
      request,
    }),
  }),
  list_resume_points: action({
    name: 'list_resume_points',
    title: 'Where a job can resume',
    description:
      'The lines of a job where a cut begins (after a rapid move), with their position. Use one as fromLine of create_resume_job, e.g. after a broken tool.',
    safety: 'read',
    schema: z.object({ jobId: z.string().min(1) }),
  }),
  create_resume_job: action({
    name: 'create_resume_job',
    title: 'Resume a job from a line',
    description:
      'Make a new job that continues a job at fromLine (Estlcam: resume after a broken tool). It sets the modal state of that line, lifts to safe Z, moves above the start point and goes down at the plunge feed. The new job is validated and needs its own approval like any other; set the work zero again first if it was lost.',
    safety: 'write',
    schema: z.object({
      jobId: z.string().min(1),
      fromLine: z.number().int().min(2),
      request,
    }),
  }),
  list_jobs: action({
    name: 'list_jobs',
    title: 'Jobs',
    description: 'Jobs with their current revision, validation state and last execution.',
    safety: 'read',
    schema: none,
  }),
  get_job: action({
    name: 'get_job',
    title: 'Job details',
    description: 'Job details including revisions, G-code, spec and executions.',
    safety: 'read',
    schema: z.object({ jobId: z.string().min(1) }),
  }),
  archive_job: action({
    name: 'archive_job',
    title: 'Archive job',
    description:
      'Remove a job from the job list (e.g. a failed import or an old version). Its revisions, executions and audit entries are kept; open execution requests for it are withdrawn. A running job cannot be archived.',
    safety: 'write',
    schema: z.object({ jobId: z.string().min(1).describe('Job id') }),
  }),
  generate_cam_job: action({
    name: 'generate_cam_job',
    title: 'CAM dry run',
    description:
      'Run deterministic CAM on a machining specification without saving a job; returns diagnostics and a summary.',
    safety: 'read',
    schema: MachiningSpecSchema,
  }),
  create_job: action({
    name: 'create_job',
    title: 'Create job',
    description:
      'Create a job from a structured machining specification. Deterministic CAM generates the G-code, then it is validated. Never invent dimensions: ask when stock, depth or tool are unknown. Work origin: front-left top corner. Pass what the operator asked for in request.',
    safety: 'write',
    schema: MachiningSpecSchema.extend({ request }),
  }),
  import_gcode: action({
    name: 'import_gcode',
    title: 'Import G-code',
    description: 'Import G-code text as a new job and validate it.',
    safety: 'write',
    schema: z.object({
      name: z.string().max(100),
      gcode: z.string().min(1).max(5_000_000),
      request,
    }),
  }),
  export_job_bundle: action({
    name: 'export_job_bundle',
    title: 'Export job bundle',
    description:
      'One JSON file with every revision of a job: G-code and its hash, spec, CAM summary, the context it was made in (request, source geometry, tool, probe, workpiece, machine profile, work coordinates), validations and executions.',
    safety: 'read',
    uiOnly: true,
    schema: z.object({ jobId: z.string().min(1) }),
  }),
  import_job_bundle: action({
    name: 'import_job_bundle',
    title: 'Import job bundle',
    description:
      'Import a job bundle as a new job: same G-code (hash-checked) and spec per revision, original history kept as read-only context, validated again against this machine. Does not run it.',
    safety: 'write',
    uiOnly: true,
    schema: z.object({ bundle: JobBundleSchema }),
  }),
  validate_job: action({
    name: 'validate_job',
    title: 'Validate',
    description:
      'Validate a job revision against the profile, work offset, stock and installed tool.',
    safety: 'write',
    schema: revision,
  }),
  get_job_preview: action({
    name: 'get_job_preview',
    title: 'Preview',
    description:
      'Toolpath preview of a revision: segments (UI), bounds, lengths, time and diagnostics.',
    safety: 'read',
    schema: revision.extend({ includeSegments: z.boolean().default(false) }),
  }),
  request_job_execution: action({
    name: 'request_job_execution',
    title: 'Request execution',
    description:
      'Create an execution approval request for a validated revision. It must then be approved before starting.',
    safety: 'write',
    schema: revision,
  }),
  list_approvals: action({
    name: 'list_approvals',
    title: 'Approvals',
    description: 'Execution approval requests and their status.',
    safety: 'read',
    schema: none,
  }),
  approve_job: action({
    name: 'approve_job',
    title: 'Approve execution',
    description:
      'Approve an execution request. Requires the machine to be READY; binds the approval to the current setup. A human must confirm.',
    safety: 'guarded',
    schema: approval,
  }),
  reject_job: action({
    name: 'reject_job',
    title: 'Reject execution',
    description: 'Reject or withdraw an execution request.',
    safety: 'safety',
    schema: approval.extend({ reason: z.string().max(500).optional() }),
  }),
  start_job: action({
    name: 'start_job',
    title: 'Start job',
    description:
      'Start an approved job. The human must confirm that the spindle was switched on manually and the work area is clear. Moves the machine.',
    safety: 'guarded',
    schema: approval.extend({
      spindleConfirmed: z.boolean().describe('Operator switched the manual spindle on'),
      areaClear: z.boolean().describe('Work area clear and workpiece clamped'),
    }),
  }),
  list_executions: action({
    name: 'list_executions',
    title: 'Executions',
    description: 'Execution history.',
    safety: 'read',
    schema: none,
  }),
  get_job_progress: action({
    name: 'get_job_progress',
    title: 'Job progress',
    description: 'Progress of the running or last execution.',
    safety: 'read',
    schema: none,
  }),

  // ---- probe & camera ---------------------------------------------------------------------
  get_probe_status: action({
    name: 'get_probe_status',
    title: 'Probe status',
    description:
      'Probe input, touch plate thickness and whether Z is referenced for the installed tool.',
    safety: 'read',
    schema: none,
  }),
  capture_camera_snapshot: action({
    name: 'capture_camera_snapshot',
    title: 'Camera snapshot',
    description:
      'Capture a still image (simulated camera in simulation; latest webcam/uploaded image otherwise).',
    safety: 'read',
    schema: z.object({ source: z.enum(['simulated', 'latest']).default('simulated') }),
  }),
  upload_camera_image: action({
    name: 'upload_camera_image',
    title: 'Upload camera image',
    description: 'Store a webcam frame or uploaded image as a snapshot.',
    safety: 'write',
    schema: z.object({
      source: z.enum(['webcam', 'uploaded']),
      dataUrl: z.string().max(12 * 1024 * 1024),
      width: z.number().int().nonnegative().optional(),
      height: z.number().int().nonnegative().optional(),
    }),
    uiOnly: true,
  }),

  // ---- simulation -------------------------------------------------------------------------
  get_simulation_state: action({
    name: 'get_simulation_state',
    title: 'Simulation state',
    description:
      'Simulation speed, virtual time, stock, virtual touch plate and simulator warnings.',
    safety: 'read',
    schema: none,
    simulationOnly: true,
  }),
  set_sim_speed: action({
    name: 'set_sim_speed',
    title: 'Simulation speed',
    description: 'Set the simulation speed.',
    safety: 'write',
    schema: z.object({ speed: z.enum(['paused', 'realtime', 'x2', 'x5', 'x10', 'max']) }),
    simulationOnly: true,
  }),
  sim_step: action({
    name: 'sim_step',
    title: 'Single step',
    description: 'Advance a paused simulation to the end of the current motion block (or by ms).',
    safety: 'write',
    schema: z.object({ ms: z.number().positive().max(600_000).optional() }),
    simulationOnly: true,
  }),
  reset_sim_stock: action({
    name: 'reset_sim_stock',
    title: 'Reset stock',
    description: 'Restore the virtual workpiece (undo simulated material removal).',
    safety: 'write',
    schema: none,
    simulationOnly: true,
  }),
  sim_goto_stock_corner: action({
    name: 'sim_goto_stock_corner',
    title: 'Go to stock corner (sim)',
    description:
      'Simulation helper: move the tool over the virtual stock front-left corner, 10 mm above the touch plate.',
    safety: 'guarded',
    schema: none,
    simulationOnly: true,
  }),
  inject_sim_failure: action({
    name: 'inject_sim_failure',
    title: 'Inject failure (sim)',
    description:
      'Simulation only: inject a failure (limit switch, connection loss, stalled status, probe miss, homing failure).',
    safety: 'guarded',
    schema: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('connection-loss') }),
      z.object({ kind: z.literal('stall-status'), stalled: z.boolean() }),
      z.object({ kind: z.literal('limit-switch'), axis: z.enum(['X', 'Y']) }),
      z.object({ kind: z.literal('probe-miss'), enabled: z.boolean() }),
      z.object({ kind: z.literal('homing-failure'), enabled: z.boolean() }),
    ]),
    simulationOnly: true,
  }),
} as const satisfies Record<string, ActionContract>;

export type ActionName = keyof typeof ACTIONS;
export type ActionInput<N extends ActionName> = z.input<(typeof ACTIONS)[N]['schema']>;
export type ActionArgs<N extends ActionName> = z.output<(typeof ACTIONS)[N]['schema']>;

export const ACTION_LIST: readonly ActionContract[] = Object.values(ACTIONS);

export function getAction(name: string): ActionContract | undefined {
  return (ACTIONS as Record<string, ActionContract>)[name];
}

/** Whether a call by an agent needs a human approval before it runs. */
export const requiresHumanApproval = (c: Pick<ActionContract, 'safety'>) => c.safety === 'guarded';

/** Description including the safety note shown to agents. */
export function agentDescription(c: ActionContract): string {
  const notes: string[] = [];
  if (c.safety === 'guarded')
    notes.push('Requires the operator to approve this call before it runs.');
  if (c.simulationOnly) notes.push('Simulation mode only.');
  return notes.length > 0 ? `${c.description} ${notes.join(' ')}` : c.description;
}
