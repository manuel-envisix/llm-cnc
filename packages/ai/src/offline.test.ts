import { generateJob, type MachiningSpec } from '@envisix/cam';
import { describe, expect, it } from 'vitest';
import { extractDepth, extractEngraveText, OfflineAssistant } from './offline.ts';
import { TOOL_DEFINITIONS, type AssistantBackend, type CreateJobOutcome } from './tools.ts';

function fakeBackend() {
  const created: MachiningSpec[] = [];
  const requested: string[] = [];
  const backend: AssistantBackend = {
    getMachineStatus: async () => ({
      mode: 'simulation',
      state: 'IDLE',
      ready: true,
      notReadyReasons: [],
      alarm: null,
      job: null,
    }),
    getMachinePosition: async () => ({}),
    getMachineSettings: async () => ({}),
    getMachineCapabilities: async () => ({}),
    listTools: async () => [],
    getCurrentTool: async () => ({
      id: 'em-3',
      name: '3 mm flat end mill',
      type: 'flat-end-mill',
      diameterMm: 3,
      feedRateMmPerMin: 800,
      plungeRateMmPerMin: 200,
      depthPerPassMm: 1,
    }),
    getWorkpiece: async () => ({ widthMm: 235, depthMm: 145, thicknessMm: 19, material: 'wood' }),
    listJobs: async () => [],
    captureCameraSnapshot: async () => ({
      id: 's',
      mimeType: 'image/png',
      base64: '',
      width: 1,
      height: 1,
      source: 'simulated',
      description: '',
    }),
    createJob: async (spec): Promise<CreateJobOutcome> => {
      created.push(spec);
      const cam = generateJob(spec);
      return {
        ok: cam.ok,
        saved: cam.ok,
        jobId: 'job-1',
        revisionId: 'rev-1',
        name: spec.name,
        camDiagnostics: cam.diagnostics,
        validation: { ok: true, diagnostics: [] },
        summary: cam.summary,
      };
    },
    generateCamJob: async () => ({ ok: true, saved: false, camDiagnostics: [] }),
    importGcode: async () => ({ ok: true, saved: true, camDiagnostics: [] }),
    validateJob: async () => ({}),
    getJobPreview: async () => ({}),
    requestJobExecution: async (revisionId) => {
      requested.push(revisionId);
      return { ok: true, approvalId: 'appr-1', status: 'pending' };
    },
    getJobProgress: async () => ({}),
    getProbeStatus: async () => ({}),
    requestZProbe: async () => ({ message: 'Run the guided probe in the Setup panel.' }),
  };
  return { backend, created, requested };
}

describe('OfflineAssistant', () => {
  it('turns the JONAS request into a structured spec and requests execution on "run it"', async () => {
    const { backend, created, requested } = fakeBackend();
    const assistant = new OfflineAssistant(backend);
    const reply = await assistant.respond(
      [],
      'Engrave the name JONAS into this wooden board, centered, with a depth of 3 mm.',
    );
    expect(created).toHaveLength(1);
    const spec = created[0];
    expect(spec?.operations[0]).toMatchObject({
      type: 'engrave-text',
      text: 'JONAS',
      depthMm: 3,
      placement: { anchor: 'center' },
    });
    expect(spec?.stock).toMatchObject({ widthMm: 235, depthMm: 145, thicknessMm: 19 });
    expect(spec?.tool.diameterMm).toBe(3);
    expect(reply.text).toMatch(/Created job/);
    expect(reply.toolCalls.map((c) => c.name)).toEqual([
      'get_current_tool',
      'get_workpiece',
      'create_job',
    ]);

    const run = await assistant.respond([], 'run it');
    expect(requested).toEqual(['rev-1']);
    expect(run.text).toMatch(/approve/i);
  });

  it('asks for a missing depth and continues with the answer', async () => {
    const { backend, created } = fakeBackend();
    const assistant = new OfflineAssistant(backend);
    expect((await assistant.respond([], 'Please engrave "Hello"')).text).toMatch(/How deep/);
    expect(created).toHaveLength(0);
    await assistant.respond([], '2 mm');
    expect(created[0]?.operations[0]).toMatchObject({ text: 'Hello', depthMm: 2 });
  });

  it('extracts parameters from varied phrasing', () => {
    expect(extractEngraveText('engrave "Envisix" on the plate')).toBe('Envisix');
    expect(extractEngraveText('Graviere den Namen JONAS mittig, 3 mm tief')).toBe('JONAS');
    expect(extractDepth('Graviere JONAS, 3 mm tief')).toBe(3);
    expect(extractDepth('depth of 1,5 mm')).toBe(1.5);
  });

  it('exposes no tool that can move the machine or bypass approval', () => {
    const names: string[] = TOOL_DEFINITIONS.map((t) => t.name);
    for (const forbidden of [
      'send_gcode',
      'write_serial',
      'start_job',
      'approve_job',
      'jog',
      'home',
    ]) {
      expect(names).not.toContain(forbidden);
    }
  });
});
