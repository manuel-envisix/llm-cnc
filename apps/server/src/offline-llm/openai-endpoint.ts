import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { verifyAgentToken } from '../actions.ts';
import type { ServerConfig } from '../config.ts';
import { plan, type PlannerInput, type PlannerToolResult } from './planner.ts';

/**
 * Offline fallback "model": a minimal OpenAI-compatible Chat Completions endpoint backed by the
 * deterministic Envisix planner. Agent-Native talks to it with its native OpenAI-compatible engine
 * (OPENAI_BASE_URL), exactly like a local Ollama model, so the native chat, tool loop and approval
 * cards work without any cloud AI. Configure a real provider (API key, ChatGPT subscription, …)
 * in the agent's Settings and it takes over.
 */
export const OFFLINE_MODEL_ID = 'envisix-offline';

const ContentSchema = z.union([
  z.string(),
  z.array(z.object({ type: z.string(), text: z.string().optional() }).passthrough()),
  z.null(),
]);

const MessageSchema = z
  .object({
    role: z.enum(['system', 'developer', 'user', 'assistant', 'tool']),
    content: ContentSchema.optional(),
    tool_calls: z
      .array(
        z.object({
          id: z.string(),
          type: z.literal('function').optional(),
          function: z.object({ name: z.string(), arguments: z.string() }),
        }),
      )
      .optional(),
    tool_call_id: z.string().optional(),
  })
  .passthrough();

const RequestSchema = z
  .object({
    model: z.string().optional(),
    messages: z.array(MessageSchema),
    tools: z
      .array(z.object({ type: z.string(), function: z.object({ name: z.string() }).passthrough() }))
      .optional(),
    stream: z.boolean().optional(),
  })
  .passthrough();

type ChatRequest = z.infer<typeof RequestSchema>;

const textOf = (content: z.infer<typeof ContentSchema> | undefined): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map((p) => (p.type === 'text' || p.type === 'input_text' ? (p.text ?? '') : ''))
          .join('\n')
      : '';

/**
 * What the operator typed. Agent-Native adds context to user turns (e.g. `<current-screen>`
 * blocks); strip tagged blocks so the planner only reads the operator's words.
 */
export function operatorText(content: z.infer<typeof ContentSchema> | undefined): string {
  // Composer context items (e.g. pasted engraving artwork) come from the operator: keep their
  // text, entity-decoded as Agent-Native encodes it, after the operator's own words.
  const contexts: string[] = [];
  const typed = textOf(content)
    .replace(/<context(?=[\s>])[^>]*>([\s\S]*?)<\/context>/gi, (_m, body: string) => {
      contexts.push(decodeEntities(body.trim()));
      return ' ';
    })
    .replace(/<([a-z][\w-]*)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[a-z][\w-]*[^>]*\/>/gi, ' ')
    .trim();
  return [typed, ...contexts].join('\n\n').trim();
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&#x0*27;/gi, "'")
    .replace(/&amp;/g, '&');
}

const parse = (s: string): unknown => {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
};

/**
 * Turns the agent loop injects as "user" messages (approval continuations, housekeeping). They
 * continue the operator's last request rather than starting a new one.
 */
const FRAMEWORK_TURN =
  /^(The approved action has run|The final reply above has already been delivered|<user-request>)/i;

/** Converts an OpenAI-style conversation into the planner's view of it. */
export function toPlannerInput(messages: ChatRequest['messages']): PlannerInput {
  const callNames = new Map<string, string>();
  const results: { index: number; result: PlannerToolResult }[] = [];
  let lastUserIdx = -1;
  const assistantTexts: string[] = [];
  messages.forEach((m, i) => {
    if (m.role === 'user') {
      const t = operatorText(m.content);
      if (t !== '' && !FRAMEWORK_TURN.test(t)) lastUserIdx = i;
    }
    if (m.role === 'assistant') {
      const t = textOf(m.content).trim();
      if (t) assistantTexts.push(t);
      for (const c of m.tool_calls ?? []) callNames.set(c.id, c.function.name);
    }
    if (m.role === 'tool') {
      const data = parse(textOf(m.content));
      const d = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
      const isError =
        typeof d.error === 'string' ||
        d.ok === false ||
        (typeof data === 'string' && /^(error|failed)/i.test(data));
      results.push({
        index: i,
        result: { name: callNames.get(m.tool_call_id ?? '') ?? 'unknown', ok: !isError, data },
      });
    }
  });
  return {
    userText: lastUserIdx >= 0 ? operatorText(messages[lastUserIdx]?.content) : '',
    turnResults: results.filter((r) => r.index > lastUserIdx).map((r) => r.result),
    allResults: results.map((r) => r.result),
    assistantTexts,
  };
}

function respond(req: ChatRequest) {
  const available = new Set((req.tools ?? []).map((t) => t.function.name));
  const input = toPlannerInput(req.messages);
  // Framework housekeeping turns (follow-up suggestions etc.): nothing to add.
  const lastUser = [...req.messages].reverse().find((m) => m.role === 'user');
  if (/^The final reply above has already been delivered/i.test(operatorText(lastUser?.content))) {
    return { text: '', toolCalls: [], finish: 'stop' };
  }
  const decision = plan(input);
  let text: string;
  const toolCalls: {
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }[] = [];
  if (decision.kind === 'reply') {
    text = decision.text;
  } else {
    const missing = decision.calls.find((c) => !available.has(c.name));
    if (missing) {
      text = `The action ${missing.name} is not available to me right now.`;
    } else {
      text = decision.preface ?? '';
      for (const c of decision.calls) {
        toolCalls.push({
          id: `call_${randomUUID().replace(/-/g, '').slice(0, 24)}`,
          type: 'function',
          function: { name: c.name, arguments: JSON.stringify(c.input) },
        });
      }
    }
  }
  return { text, toolCalls, finish: toolCalls.length > 0 ? 'tool_calls' : 'stop' };
}

export function registerOfflineLlm(app: FastifyInstance, config: ServerConfig): void {
  const authorize = (header: string | undefined, reply: FastifyReply) => {
    if (verifyAgentToken(config.agentToken, header)) return true;
    void reply
      .code(401)
      .send({ error: { message: 'Invalid API key', type: 'invalid_request_error' } });
    return false;
  };

  app.get('/api/offline-llm/v1/models', async (req, reply) => {
    if (!authorize(req.headers.authorization, reply)) return reply;
    return {
      object: 'list',
      data: [{ id: OFFLINE_MODEL_ID, object: 'model', created: 0, owned_by: 'envisix' }],
    };
  });

  app.post('/api/offline-llm/v1/chat/completions', async (req, reply) => {
    if (!authorize(req.headers.authorization, reply)) return reply;
    const parsed = RequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { message: z.prettifyError(parsed.error), type: 'invalid_request_error' } });
    }
    const body = parsed.data;
    const { text, toolCalls, finish } = respond(body);
    const id = `chatcmpl-${randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);
    const model = body.model ?? OFFLINE_MODEL_ID;
    const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };

    if (!body.stream) {
      return {
        id,
        object: 'chat.completion',
        created,
        model,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: text || null,
              ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
            },
            finish_reason: finish,
          },
        ],
        usage,
      };
    }

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    const send = (
      choiceDelta: Record<string, unknown>,
      finishReason: string | null,
      extra: object = {},
    ) =>
      raw.write(
        `data: ${JSON.stringify({
          id,
          object: 'chat.completion.chunk',
          created,
          model,
          choices: [{ index: 0, delta: choiceDelta, finish_reason: finishReason }],
          ...extra,
        })}\n\n`,
      );
    send({ role: 'assistant', content: '' }, null);
    if (text) send({ content: text }, null);
    toolCalls.forEach((c, index) => send({ tool_calls: [{ index, ...c }] }, null));
    send({}, finish);
    raw.write(
      `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [], usage })}\n\n`,
    );
    raw.write('data: [DONE]\n\n');
    raw.end();
    return reply;
  });
}
