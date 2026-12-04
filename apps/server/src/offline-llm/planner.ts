/**
 * Deterministic "model" for the offline engine: decides the next tool calls or the final reply from
 * the conversation, using the same Envisix actions an LLM would. Pure function, no framework deps.
 */

export interface PlannerToolResult {
  name: string;
  ok: boolean;
  data: unknown;
}

export interface PlannerInput {
  /** The operator's latest message. */
  userText: string;
  /** Tool results produced since that message (this turn), in order. */
  turnResults: PlannerToolResult[];
  /** All tool results of the conversation, oldest first (including this turn). */
  allResults: PlannerToolResult[];
  /** Previous assistant texts, oldest first. */
  assistantTexts: string[];
}

export type PlannerDecision =
  | { kind: 'tools'; calls: { name: string; input: Record<string, unknown> }[]; preface?: string }
  | { kind: 'reply'; text: string };

const NUMBER = String.raw`(\d+(?:[.,]\d+)?)`;
const num = (s: string | undefined) => (s === undefined ? null : Number(s.replace(',', '.')));

export function extractEngraveText(message: string): string | null {
  const quoted = /["“”'‘’„]([^"“”'‘’„]{1,40})["“”'‘’]/.exec(message);
  if (quoted?.[1]) return quoted[1].trim();
  const named =
    /\b(?:name|text|word|words|namen|wort|schriftzug)\s+([A-Za-zÄÖÜäöü0-9&!.-]+(?:\s+[A-Z0-9&!.-]+)*)/.exec(
      message,
    );
  if (named?.[1] && !/^(into|in|on|auf|the|a|an|den|die|das)$/i.test(named[1]))
    return named[1].trim();
  const caps = message
    .match(/\b[A-Z][A-Z0-9&!-]{1,}\b/g)
    ?.filter((w) => !/^(MM|CNC|SVG|AI|OK|XY|G\d+|M\d+)$/.test(w));
  return caps && caps.length > 0 ? caps.join(' ') : null;
}

export function extractDepth(message: string): number | null {
  const patterns = [
    new RegExp(String.raw`depth\s*(?:of|=|:)?\s*${NUMBER}\s*mm`, 'i'),
    new RegExp(String.raw`${NUMBER}\s*mm\s*(?:deep|depth|tief)`, 'i'),
    new RegExp(String.raw`tiefe\s*(?:von|=|:)?\s*${NUMBER}\s*mm`, 'i'),
  ];
  for (const p of patterns) {
    const m = p.exec(message);
    if (m?.[1]) return num(m[1]);
  }
  return null;
}

export function extractHeight(message: string): number | null {
  const m =
    new RegExp(String.raw`${NUMBER}\s*mm\s*(?:high|tall|hoch)`, 'i').exec(message) ??
    new RegExp(String.raw`(?:height|letter height|höhe)\s*(?:of|=|:)?\s*${NUMBER}\s*mm`, 'i').exec(
      message,
    );
  return m?.[1] ? num(m[1]) : null;
}

const has = (t: string, re: RegExp) => re.test(t);
const ENGRAVE = /\b(engrave|engraving|carve|gravier\w*|eingravier\w*|beschrift\w*)\b/i;
const SETUP =
  /\b(set ?up|prepare|vorbereit\w*|einricht\w*)\b.*\b(machine|maschine)\b|\b(machine|maschine)\b.*\b(set ?up|prepare|vorbereit\w*|einricht\w*)\b/i;
const RUN = /\b(run it|run the job|request execution|execute|ausführen|let'?s go)\b/i;
const APPROVE = /\b(approve|freigeben|genehmig\w*)\b/i;
const START = /\b(start(?: the)? job|start it|start now|starte\w*|go ahead and start)\b/i;
const SPINDLE_ON =
  /\bspindle\b.*\b(on|running|läuft|an|eingeschaltet)\b|\bspindel\b.*\b(an|läuft|eingeschaltet)\b/i;
const AREA_CLEAR = /\b(clear|clamped|frei|gespannt)\b/i;
const HOLD = /\b(hold|pause|halt|anhalten)\b/i;
const STOP = /\b(stop|abort|abbrechen|stopp)\b/i;
const STATUS = /\b(status|state|ready|bereit|zustand)\b/i;

const lastResult = (results: PlannerToolResult[], name: string) =>
  [...results].reverse().find((r) => r.name === name && r.ok);
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const fmt = (v: number) => (Math.round(v * 10) / 10).toString();

function errorText(r: PlannerToolResult): string {
  const d = obj(r.data);
  return String(
    d.message ?? d.error ?? (typeof r.data === 'string' ? r.data : JSON.stringify(r.data)),
  );
}

/** Multi-step machine preparation: each guarded step is approved by the operator in chat. */
const SETUP_STEPS: { name: string; input: Record<string, unknown>; label: string }[] = [
  { name: 'connect_machine', input: {}, label: 'connect' },
  { name: 'home_machine', input: {}, label: 'home X/Y' },
  { name: 'sim_goto_stock_corner', input: {}, label: 'move over the stock corner' },
  { name: 'set_work_zero', input: { axes: ['X', 'Y'] }, label: 'set X/Y work zero' },
  { name: 'probe_z', input: {}, label: 'probe Z' },
];

export function plan(input: PlannerInput): PlannerDecision {
  const text = input.userText.trim();
  const turn = input.turnResults;
  const failed = turn.find((r) => !r.ok);

  // ---- machine setup workflow ----------------------------------------------------------
  if (has(text, SETUP)) {
    if (failed)
      return { kind: 'reply', text: `Setup stopped at ${failed.name}: ${errorText(failed)}` };
    const status = lastResult(turn, 'get_machine_status');
    if (!status) return { kind: 'tools', calls: [{ name: 'get_machine_status', input: {} }] };
    const s = obj(status.data);
    const flags = obj(s.flags);
    const done = new Set(turn.map((r) => r.name));
    const needed = SETUP_STEPS.filter((step) => {
      if (done.has(step.name)) return false;
      if (step.name === 'connect_machine')
        return ['DISCONNECTED', 'CONNECTION_LOST'].includes(String(s.state));
      if (step.name === 'home_machine') return !flags.xyHomed;
      if (step.name === 'sim_goto_stock_corner')
        return s.mode === 'simulation' && !flags.workOffsetValid;
      if (step.name === 'set_work_zero') return !flags.workOffsetValid;
      if (step.name === 'probe_z') return !flags.zReferenced;
      return true;
    });
    const next = needed[0];
    if (!next) {
      return {
        kind: 'reply',
        text: 'The machine is set up: homed, X/Y work zero set and Z referenced. It should now be READY.',
      };
    }
    if (next.name === 'sim_goto_stock_corner' && s.mode !== 'simulation') {
      return {
        kind: 'reply',
        text: "Please jog the tool over the stock's front-left corner, then ask me to continue the setup.",
      };
    }
    return {
      kind: 'tools',
      calls: [{ name: next.name, input: next.input }],
      preface: `Next setup step: ${next.label}. Please approve it when the card appears.`,
    };
  }

  // ---- engraving -------------------------------------------------------------------------
  const lastAssistant = input.assistantTexts[input.assistantTexts.length - 1] ?? '';
  const askedDepthFor = /How deep should "([^"]+)"/.exec(lastAssistant)?.[1];
  const bareNumber = new RegExp(String.raw`^\s*${NUMBER}\s*(?:mm)?\s*$`, 'i').exec(text)?.[1];
  const artworkId = /Pasted engraving artwork\. Its artworkId is ([0-9a-f-]{36})\./i.exec(
    text,
  )?.[1];
  const artworkRequest = text.split('Pasted engraving artwork.')[0] ?? '';
  if (artworkId && /\b(engrave|outline|logo|artwork|g-?code|gravier\w*)\b/i.test(artworkRequest)) {
    const depth = extractDepth(artworkRequest);
    if (depth === null) {
      return {
        kind: 'reply',
        text: 'How deep should the pasted artwork be engraved? For example, say "engrave the logo 0.5 mm deep".',
      };
    }
    const created = turn.find((r) => r.name === 'create_engraving_job');
    if (created) {
      return {
        kind: 'reply',
        text: created.ok
          ? describeJob(created.data, String(obj(created.data).name ?? 'Pasted artwork'), depth)
          : `I could not create the job: ${errorText(created)}`,
      };
    }
    return {
      kind: 'tools',
      calls: [{ name: 'create_engraving_job', input: { artworkId, depthMm: depth } }],
    };
  }
  if (has(text, ENGRAVE) || (askedDepthFor && bareNumber)) {
    const engraveText = has(text, ENGRAVE) ? extractEngraveText(text) : (askedDepthFor ?? null);
    const depth = extractDepth(text) ?? num(bareNumber);
    const height = extractHeight(text);
    if (!engraveText)
      return { kind: 'reply', text: 'What text should I engrave? Put it in quotes, e.g. "JONAS".' };
    if (depth === null)
      return { kind: 'reply', text: `How deep should "${engraveText}" be engraved (in mm)?` };
    const created = turn.find((r) => r.name === 'create_job');
    if (created) {
      if (!created.ok)
        return { kind: 'reply', text: `I could not create the job: ${errorText(created)}` };
      return { kind: 'reply', text: describeJob(created.data, engraveText, depth) };
    }
    const tool = lastResult(turn, 'get_current_tool');
    const wp = lastResult(turn, 'get_workpiece');
    if (!tool || !wp) {
      return {
        kind: 'tools',
        calls: [
          { name: 'get_current_tool', input: {} },
          { name: 'get_workpiece', input: {} },
        ],
      };
    }
    const t = obj(tool.data);
    if (!t.id)
      return {
        kind: 'reply',
        text: 'No tool is recorded as installed. Install one in Workpiece & tools first.',
      };
    const w = obj(wp.data);
    const diameter = Number(t.diameterMm);
    // The values for the workpiece material when the tool has them, else the tool defaults.
    const c = {
      ...t,
      ...Object.fromEntries(Object.entries(obj(t.cutting)).filter(([, v]) => v !== null)),
    };
    const dpp = Math.min(Number(c.depthPerPassMm ?? diameter / 3) || diameter / 3, diameter, depth);
    const type = t.type === 'v-bit' || t.type === 'ball-end-mill' ? t.type : 'flat-end-mill';
    const spec = {
      version: 1,
      name: `Engrave ${engraveText}`,
      stock: {
        widthMm: w.widthMm,
        depthMm: w.depthMm,
        thicknessMm: w.thicknessMm,
        material: w.material ?? 'wood',
      },
      workOrigin: 'stock-front-left-top',
      tool: { id: t.id, name: t.name, type, diameterMm: diameter },
      cutting: {
        feedRateMmPerMin: Number(c.feedRateMmPerMin ?? 600),
        plungeRateMmPerMin: Number(c.plungeRateMmPerMin ?? 150),
        depthPerPassMm: Math.round(dpp * 100) / 100,
        safeZMm: 5,
      },
      operations: [
        {
          type: 'engrave-text',
          text: engraveText,
          depthMm: depth,
          ...(height ? { heightMm: height } : {}),
          placement: { anchor: 'center' },
        },
      ],
    };
    return { kind: 'tools', calls: [{ name: 'create_job', input: spec }] };
  }

  // ---- job lifecycle ---------------------------------------------------------------------
  const lastJob = obj(
    [...input.allResults]
      .reverse()
      .find((r) => r.ok && (r.name === 'create_job' || r.name === 'create_engraving_job'))?.data,
  );
  const lastApproval = obj(lastResult(input.allResults, 'request_job_execution')?.data);

  if (has(text, START)) {
    if (!lastApproval.id)
      return {
        kind: 'reply',
        text: 'There is no approved job to start yet. Say "run it" after creating a job.',
      };
    const done = turn.find((r) => r.name === 'start_job');
    if (done)
      return {
        kind: 'reply',
        text: done.ok
          ? 'The job is running. I\'ll keep the workspace updated; say "hold" or "stop" any time.'
          : `The job did not start: ${errorText(done)}`,
      };
    if (!has(text, SPINDLE_ON) || !has(text, AREA_CLEAR)) {
      return {
        kind: 'reply',
        text: 'Before starting: the spindle is manual. Switch it on, make sure the work area is clear and the workpiece is clamped, then tell me e.g. "spindle is on, area clear, start the job".',
      };
    }
    return {
      kind: 'tools',
      calls: [
        {
          name: 'start_job',
          input: { approvalId: lastApproval.id, spindleConfirmed: true, areaClear: true },
        },
      ],
      preface: 'Starting the job — please approve.',
    };
  }

  if (has(text, APPROVE)) {
    if (!lastApproval.id)
      return { kind: 'reply', text: 'There is no execution request to approve yet.' };
    const done = turn.find((r) => r.name === 'approve_job');
    if (done) {
      return {
        kind: 'reply',
        text: done.ok
          ? 'Approved for the current setup. Switch the spindle on, then say "spindle is on, area clear, start the job".'
          : `Approval failed: ${errorText(done)}`,
      };
    }
    return {
      kind: 'tools',
      calls: [{ name: 'approve_job', input: { approvalId: lastApproval.id } }],
    };
  }

  if (has(text, RUN) || /^(yes|ja|ok|okay)\b/i.test(text)) {
    if (!lastJob.revisionId)
      return { kind: 'reply', text: 'There is no job yet. Ask me to engrave something first.' };
    const done = turn.find((r) => r.name === 'request_job_execution');
    if (done) {
      return {
        kind: 'reply',
        text: done.ok
          ? `Execution requested for "${String(lastJob.name)}". Approve it here ("approve") or in the Jobs panel; the machine must be READY.`
          : `Execution could not be requested: ${errorText(done)}`,
      };
    }
    return {
      kind: 'tools',
      calls: [{ name: 'request_job_execution', input: { revisionId: lastJob.revisionId } }],
    };
  }

  // ---- direct machine commands -----------------------------------------------------------
  if (has(text, HOLD) || has(text, STOP)) {
    const name = has(text, HOLD) ? 'feed_hold' : 'software_stop';
    const done = turn.find((r) => r.name === name);
    if (done)
      return {
        kind: 'reply',
        text: done.ok
          ? name === 'feed_hold'
            ? 'Feed hold sent.'
            : 'Software stop sent (not an emergency stop). Re-home before continuing.'
          : errorText(done),
      };
    return { kind: 'tools', calls: [{ name, input: {} }] };
  }
  const simple: [RegExp, string, Record<string, unknown>][] = [
    [/\b(connect|verbind\w*)\b/i, 'connect_machine', {}],
    [/\b(home|homing|referenzfahrt)\b/i, 'home_machine', {}],
    [/\b(probe|antast\w*)\b/i, 'probe_z', {}],
    [/\b(zero|nullpunkt)\b/i, 'set_work_zero', { axes: ['X', 'Y'] }],
  ];
  for (const [re, name, args] of simple) {
    if (!has(text, re)) continue;
    const done = turn.find((r) => r.name === name);
    if (done)
      return {
        kind: 'reply',
        text: done.ok ? `Done: ${name.replace(/_/g, ' ')}.` : `${name} failed: ${errorText(done)}`,
      };
    return { kind: 'tools', calls: [{ name, input: args }] };
  }

  if (has(text, STATUS)) {
    const status = lastResult(turn, 'get_machine_status');
    if (!status) return { kind: 'tools', calls: [{ name: 'get_machine_status', input: {} }] };
    const s = obj(status.data);
    const reasons = Array.isArray(s.notReadyReasons) ? (s.notReadyReasons as string[]) : [];
    return {
      kind: 'reply',
      text: `Machine (${String(s.mode)}) is ${String(s.state)}. ${reasons.length > 0 ? `Not ready: ${reasons.join('; ')}.` : 'Ready to run.'}`,
    };
  }

  return {
    kind: 'reply',
    text: 'I am the offline Envisix agent (no AI model configured). I can: "set up the machine", "engrave \\"JONAS\\" centered, 3 mm deep", "run it", "approve", "start the job", "status", "hold", "stop". For free-form requests connect ChatGPT or another AI: the "Connect AI" link at the top of this chat, or Settings → Model (http://127.0.0.1:4200/settings/model), then pick that model in the chat.',
  };
}

function describeJob(data: unknown, text: string, depth: number): string {
  const d = obj(data);
  const validation = obj(d.validation);
  const diags = Array.isArray(validation.diagnostics)
    ? (validation.diagnostics as Record<string, unknown>[])
    : [];
  const errors = diags.filter((x) => x.severity === 'error').map((x) => String(x.message));
  const warnings = diags.filter((x) => x.severity === 'warning').map((x) => String(x.message));
  const cam = Array.isArray(d.camDiagnostics)
    ? (d.camDiagnostics as Record<string, unknown>[])
    : [];
  const autoHeight = cam.find((x) => x.code === 'AUTO_TEXT_HEIGHT');
  const summary = obj(d.summary);
  const minutes = Number(summary.estimatedSeconds ?? 0) / 60;
  const parts = [
    `Created job "${String(d.name)}": "${text}" centred, ${fmt(depth)} mm deep.${autoHeight ? ` ${String(autoHeight.message)}.` : ''}`,
  ];
  if (minutes > 0) parts.push(`Estimated cutting time ${Math.max(1, Math.round(minutes))} min.`);
  parts.push(
    errors.length === 0 ? 'Validation passed.' : `Validation found problems: ${errors.join('; ')}.`,
  );
  if (warnings.length > 0) parts.push(`Warnings: ${warnings.join('; ')}.`);
  parts.push('The toolpath is shown in the workspace. Say "run it" to request execution.');
  return parts.join(' ');
}
