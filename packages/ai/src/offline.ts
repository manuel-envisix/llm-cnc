import type { MachiningSpec } from '@envisix/cam';
import {
  runTool,
  type AssistantBackend,
  type CreateJobOutcome,
  type DiagnosticInfo,
} from './tools.ts';
import type { Assistant, AssistantReply, ChatMessage, ToolCallRecord } from './types.ts';

interface EngraveDraft {
  text: string | null;
  depthMm: number | null;
  heightMm: number | null;
}

const NUMBER = String.raw`(\d+(?:[.,]\d+)?)`;
const num = (s: string | undefined) => (s === undefined ? null : Number(s.replace(',', '.')));

/** Extracts the text to engrave: quoted text, "the name X", or a word in capitals. */
export function extractEngraveText(message: string): string | null {
  const quoted = /["“”'‘’]([^"“”'‘’]{1,40})["“”'‘’]/.exec(message);
  if (quoted?.[1]) return quoted[1].trim();
  const named =
    /\b(?:name|text|word|words|namen|wort|schriftzug)\s+([A-Za-zÄÖÜäöü0-9&!.\-]+(?:\s+[A-Z0-9&!.\-]+)*)/.exec(
      message,
    );
  if (named?.[1] && !/^(into|in|on|auf|the|a|an)$/i.test(named[1])) return named[1].trim();
  const caps = message
    .match(/\b[A-Z][A-Z0-9&!\-]{1,}\b/g)
    ?.filter((w) => !/^(MM|CNC|SVG|AI|OK|G\d+|M\d+)$/.test(w));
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
    new RegExp(String.raw`${NUMBER}\s*mm\s*(?:high|tall|hoch|height)`, 'i').exec(message) ??
    new RegExp(String.raw`(?:height|letter height|höhe)\s*(?:of|=|:)?\s*${NUMBER}\s*mm`, 'i').exec(
      message,
    );
  return m?.[1] ? num(m[1]) : null;
}

const isEngraveRequest = (m: string) =>
  /\b(engrave|engraving|carve|gravier\w*|eingravier\w*|beschrift\w*)\b/i.test(m);
const isRunRequest = (m: string) =>
  /\b(run|start|execute|go ahead|yes|yep|ok(?:ay)?|ja|los|ausführen|starte\w*|request execution)\b/i.test(
    m,
  );
const isStatusRequest = (m: string) => /\b(status|state|ready|bereit|zustand)\b/i.test(m);
const isProbeRequest = (m: string) => /\b(probe|probing|touch ?plate|antasten)\b/i.test(m);
const fmt = (v: number) => (Math.round(v * 10) / 10).toString();

/**
 * Deterministic, offline assistant used when no AI provider is configured. It understands simple
 * engraving requests, asks for missing parameters, and uses exactly the same tool layer as the
 * LLM assistant and MCP clients. It is intentionally limited and says so.
 */
export class OfflineAssistant implements Assistant {
  readonly id = 'offline';
  readonly label = 'Offline assistant (rule-based, no AI provider configured)';
  private draft: EngraveDraft | null = null;
  private lastRevisionId: string | null = null;
  private lastJobName: string | null = null;

  constructor(private readonly backend: AssistantBackend) {}

  async respond(_history: readonly ChatMessage[], userText: string): Promise<AssistantReply> {
    const calls: ToolCallRecord[] = [];
    const call = async (name: string, input: unknown = {}) => {
      const r = await runTool(this.backend, name, input);
      calls.push({ name, input, ok: r.ok, result: compact(r.result) });
      return r;
    };
    const text = userText.trim();

    if (this.draft || isEngraveRequest(text)) {
      if (isEngraveRequest(text) || !this.draft)
        this.draft = { text: null, depthMm: null, heightMm: null };
      const d = this.draft;
      d.text = extractEngraveText(text) ?? d.text;
      d.depthMm =
        extractDepth(text) ??
        d.depthMm ??
        (d.text && !isEngraveRequest(text) ? bareNumber(text) : null);
      d.heightMm = extractHeight(text) ?? d.heightMm;
      if (!d.text)
        return {
          text: 'What text should I engrave? Put it in quotes, e.g. "JONAS".',
          toolCalls: calls,
        };
      if (d.depthMm === null) {
        return { text: `How deep should "${d.text}" be engraved (in mm)?`, toolCalls: calls };
      }
      const toolResult = await call('get_current_tool');
      const tool = toolResult.result as Awaited<ReturnType<AssistantBackend['getCurrentTool']>>;
      if (!toolResult.ok || !tool) {
        return {
          text: 'No tool is recorded as installed. Select the installed tool in the Tools panel first.',
          toolCalls: calls,
        };
      }
      const wpResult = await call('get_workpiece');
      const wp = wpResult.result as Awaited<ReturnType<AssistantBackend['getWorkpiece']>>;
      const depthPerPass = Math.min(
        tool.depthPerPassMm ?? tool.diameterMm / 3,
        tool.diameterMm,
        d.depthMm,
      );
      const spec: MachiningSpec = {
        version: 1,
        name: `Engrave ${d.text}`,
        stock: {
          widthMm: wp.widthMm,
          depthMm: wp.depthMm,
          thicknessMm: wp.thicknessMm,
          material: wp.material,
        },
        workOrigin: 'stock-front-left-top',
        tool: {
          id: tool.id,
          name: tool.name,
          type:
            tool.type === 'v-bit' || tool.type === 'ball-end-mill' ? tool.type : 'flat-end-mill',
          diameterMm: tool.diameterMm,
        },
        cutting: {
          feedRateMmPerMin: tool.feedRateMmPerMin ?? 600,
          plungeRateMmPerMin: tool.plungeRateMmPerMin ?? 150,
          depthPerPassMm: Math.round(depthPerPass * 100) / 100,
          safeZMm: 5,
        },
        operations: [
          {
            type: 'engrave-text',
            text: d.text,
            depthMm: d.depthMm,
            ...(d.heightMm ? { heightMm: d.heightMm } : {}),
            placement: { anchor: 'center' },
          },
        ],
      };
      this.draft = null;
      const created = await call('create_job', spec);
      const outcome = created.result as CreateJobOutcome & { error?: string };
      if (!created.ok || !outcome.saved) {
        const problems = [...(outcome.camDiagnostics ?? [])].filter((x) => x.severity === 'error');
        return {
          text: `I could not create the job: ${problems.map((p) => p.message).join('; ') || outcome.error || 'unknown error'}.`,
          toolCalls: calls,
        };
      }
      this.lastRevisionId = outcome.revisionId ?? null;
      this.lastJobName = outcome.name ?? spec.name;
      return { text: describeCreatedJob(outcome, spec, wp, tool.name), toolCalls: calls };
    }

    if (isProbeRequest(text)) {
      const r = await call('request_z_probe');
      const msg = (r.result as { message?: string }).message;
      return { text: msg ?? 'Run the guided Z probe from the Setup panel.', toolCalls: calls };
    }

    if (this.lastRevisionId && isRunRequest(text)) {
      const r = await call('request_job_execution', { revisionId: this.lastRevisionId });
      const outcome = r.result as {
        ok?: boolean;
        approvalId?: string;
        error?: string;
        details?: DiagnosticInfo[];
      };
      if (r.ok && outcome.ok !== false && outcome.approvalId) {
        return {
          text: `I requested execution of "${this.lastJobName}". I cannot start the machine myself: approve and start it in the Jobs panel. Remember to switch the spindle on manually before starting.`,
          toolCalls: calls,
        };
      }
      const detail = outcome.details?.map((x) => x.message).join('; ');
      return {
        text: `Execution could not be requested: ${outcome.error ?? 'unknown error'}${detail ? ` (${detail})` : ''}.`,
        toolCalls: calls,
      };
    }

    if (isStatusRequest(text)) {
      const r = await call('get_machine_status');
      const s = r.result as Awaited<ReturnType<AssistantBackend['getMachineStatus']>>;
      const reasons =
        s.notReadyReasons.length > 0
          ? ` Not ready: ${s.notReadyReasons.join('; ')}.`
          : ' Ready to run.';
      return { text: `Machine (${s.mode}) is ${s.state}.${reasons}`, toolCalls: calls };
    }

    return {
      text: 'I am the offline assistant: I can create engraving jobs (e.g. "Engrave the name JONAS into this board, centered, 3 mm deep"), report machine status, and request execution of the last job ("run it"). Configure an AI provider for free-form requests.',
      toolCalls: calls,
    };
  }
}

function bareNumber(text: string): number | null {
  const m = new RegExp(String.raw`^\s*${NUMBER}\s*(?:mm)?\s*$`, 'i').exec(text);
  return m?.[1] ? num(m[1]) : null;
}

function describeCreatedJob(
  outcome: CreateJobOutcome,
  spec: MachiningSpec,
  wp: { widthMm: number; depthMm: number; thicknessMm: number; material: string },
  toolName: string,
): string {
  const op = spec.operations[0];
  const autoHeight = outcome.camDiagnostics.find((d) => d.code === 'AUTO_TEXT_HEIGHT');
  const parts = [
    `Created job "${outcome.name ?? spec.name}" for the ${fmt(wp.widthMm)} × ${fmt(wp.depthMm)} × ${fmt(wp.thicknessMm)} mm ${wp.material} workpiece with the ${toolName}.`,
  ];
  if (op && op.type === 'engrave-text') {
    parts.push(
      `Text "${op.text}" centred, ${fmt(op.depthMm)} mm deep in ${fmt(spec.cutting.depthPerPassMm)} mm passes.${autoHeight ? ` ${autoHeight.message}.` : ''}`,
    );
  }
  if (outcome.summary)
    parts.push(
      `Estimated cutting time ${Math.max(1, Math.round(outcome.summary.estimatedSeconds / 60))} min.`,
    );
  const errors = outcome.validation?.diagnostics.filter((d) => d.severity === 'error') ?? [];
  const warnings = outcome.validation?.diagnostics.filter((d) => d.severity === 'warning') ?? [];
  if (errors.length === 0) {
    parts.push('Validation passed.');
  } else {
    parts.push(
      `Validation found ${errors.length} problem(s): ${errors.map((e) => e.message).join('; ')}.`,
    );
  }
  if (warnings.length > 0) parts.push(`Warnings: ${warnings.map((w) => w.message).join('; ')}.`);
  parts.push(
    'The toolpath is shown in the workspace. Say "run it" when you want me to request execution.',
  );
  return parts.join(' ');
}

/** Keeps tool results small for the chat transcript. */
export function compact(value: unknown): unknown {
  const s = JSON.stringify(value);
  if (s === undefined) return null;
  if (s.length <= 4000) return value;
  return { truncated: true, preview: s.slice(0, 4000) };
}
