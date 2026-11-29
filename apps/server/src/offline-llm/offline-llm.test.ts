import { describe, expect, it } from 'vitest';
import { AGENT_TOKEN, harness } from '../test-harness.ts';
import { operatorText, toPlannerInput } from './openai-endpoint.ts';
import { extractDepth, extractEngraveText, plan } from './planner.ts';

const SCREEN =
  '\n\n<current-time>\ncurrentUtc: x\n</current-time>\n\n<current-screen>\n{"route": "/chat/1"}\n</current-screen>';
const TOOLS = [
  'get_current_tool',
  'get_workpiece',
  'create_job',
  'get_machine_status',
  'connect_machine',
  'home_machine',
  'request_job_execution',
].map((name) => ({
  type: 'function',
  function: { name },
}));

describe('offline planner', () => {
  it('extracts engraving parameters', () => {
    expect(extractEngraveText('Engrave the name JONAS into this wooden board')).toBe('JONAS');
    expect(extractEngraveText('engrave "Envisix" on the plate')).toBe('Envisix');
    expect(extractDepth('with a depth of 3 mm')).toBe(3);
    expect(extractDepth('Graviere JONAS, 1,5 mm tief')).toBe(1.5);
  });

  it('strips framework context from operator text', () => {
    expect(operatorText(`status${SCREEN}`)).toBe('status');
  });

  it('keeps pasted artwork context and engraves it (composer <context> block)', () => {
    const id = '0b8f9a52-6f1e-4c5b-9d3a-2f6e8c1a7b44';
    // As Agent-Native's appendAgentChatContextToMessage encodes a composer context item.
    const message =
      'Graviere dieses Logo 0,5 mm tief.\n\n<context data-agentkit-context-encoding="entities-v1">\n' +
      `## Engraving artwork: logo\nPasted engraving artwork. Its artworkId is ${id}. When asked to generate G-code from this image, use create_engraving_job with that artworkId.\n</context>${SCREEN}`;
    const input = toPlannerInput([{ role: 'user', content: message }]);
    expect(input.userText).toContain(`artworkId is ${id}`);
    expect(input.userText).not.toContain('current-screen');
    expect(plan(input)).toEqual({
      kind: 'tools',
      calls: [{ name: 'create_engraving_job', input: { artworkId: id, depthMm: 0.5 } }],
    });
  });

  it('continues the operator request after an approval continuation turn', () => {
    const input = toPlannerInput([
      { role: 'user', content: `Please set up the machine${SCREEN}` },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'a', function: { name: 'get_machine_status', arguments: '{}' } }],
      },
      {
        role: 'tool',
        tool_call_id: 'a',
        content: JSON.stringify({ mode: 'simulation', state: 'DISCONNECTED', flags: {} }),
      },
      {
        role: 'assistant',
        content: 'Next setup step',
        tool_calls: [{ id: 'b', function: { name: 'connect_machine', arguments: '{}' } }],
      },
      { role: 'tool', tool_call_id: 'b', content: JSON.stringify({ state: 'CONNECTED_UNKNOWN' }) },
      {
        role: 'user',
        content: `The approved action has run. Do not repeat it; use its result in your reply.${SCREEN}`,
      },
    ]);
    expect(input.userText).toBe('Please set up the machine');
    expect(input.turnResults.map((r) => r.name)).toEqual(['get_machine_status', 'connect_machine']);
    const decision = plan(input);
    expect(decision).toMatchObject({ kind: 'tools', calls: [{ name: 'home_machine' }] });
  });

  it('asks for a missing depth and builds a structured spec once tools answered', () => {
    expect(
      plan({
        userText: 'Please engrave "Hello"',
        turnResults: [],
        allResults: [],
        assistantTexts: [],
      }),
    ).toMatchObject({
      kind: 'reply',
      text: expect.stringMatching(/How deep/),
    });
    const decision = plan({
      userText: '2 mm',
      turnResults: [
        {
          name: 'get_current_tool',
          ok: true,
          data: {
            id: 'em-3',
            name: '3 mm',
            type: 'flat-end-mill',
            diameterMm: 3,
            depthPerPassMm: 1,
          },
        },
        {
          name: 'get_workpiece',
          ok: true,
          data: { widthMm: 235, depthMm: 145, thicknessMm: 19, material: 'wood' },
        },
      ],
      allResults: [],
      assistantTexts: ['How deep should "Hello" be engraved (in mm)?'],
    });
    expect(decision).toMatchObject({ kind: 'tools', calls: [{ name: 'create_job' }] });
    if (decision.kind === 'tools') {
      expect(decision.calls[0]?.input).toMatchObject({
        operations: [{ text: 'Hello', depthMm: 2 }],
      });
    }
  });
});

describe('offline OpenAI-compatible endpoint', () => {
  const chat = (h: ReturnType<typeof harness>, body: object, token = AGENT_TOKEN) =>
    h.app.inject({
      method: 'POST',
      url: '/api/offline-llm/v1/chat/completions',
      payload: body,
      headers: { authorization: `Bearer ${token}` },
    });

  it('requires the agent token', async () => {
    const h = harness();
    expect((await chat(h, { messages: [] }, 'wrong-token-0000000000000')).statusCode).toBe(401);
  });

  it('returns tool calls for the JONAS request, then the job summary', async () => {
    const h = harness();
    const user = {
      role: 'user',
      content: `Engrave the name JONAS into this wooden board, centered, with a depth of 3 mm.${SCREEN}`,
    };
    const first = (await chat(h, { model: 'x', messages: [user], tools: TOOLS })).json();
    expect(first.choices[0].finish_reason).toBe('tool_calls');
    const calls = first.choices[0].message.tool_calls as {
      id: string;
      function: { name: string };
    }[];
    expect(calls.map((c) => c.function.name)).toEqual(['get_current_tool', 'get_workpiece']);

    // Execute the tools like the agent loop would, through the action API.
    const toolMessages = [];
    for (const c of calls) {
      const r = await h.act(c.function.name, {}, { as: 'agent' });
      toolMessages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(r.json) });
    }
    const second = (
      await chat(h, {
        messages: [user, { role: 'assistant', content: null, tool_calls: calls }, ...toolMessages],
        tools: TOOLS,
      })
    ).json();
    const create = second.choices[0].message.tool_calls[0];
    expect(create.function.name).toBe('create_job');
    const spec = JSON.parse(create.function.arguments);
    expect(spec.operations[0]).toMatchObject({ type: 'engrave-text', text: 'JONAS', depthMm: 3 });
    const created = await h.act('create_job', spec, { as: 'agent' });
    expect(created.status).toBe(200);
  });

  it('streams Server-Sent Events when asked', async () => {
    const h = harness();
    const res = await chat(h, {
      stream: true,
      messages: [{ role: 'user', content: 'status' }],
      tools: TOOLS,
    });
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    expect(res.body).toContain('"name":"get_machine_status"');
    expect(res.body.trim().endsWith('data: [DONE]')).toBe(true);
  });
});
