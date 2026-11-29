import { timingSafeEqual } from 'node:crypto';
import { runTool, TOOL_DEFINITIONS, type AssistantBackend } from '@envisix/ai';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import pkg from '../package.json' with { type: 'json' };
import type { AppContext } from './context.ts';
import { createBackend } from './services/backend.ts';

export const MCP_ACTOR = { kind: 'mcp', id: 'mcp-client' } as const;

/** Builds an MCP server exposing the shared tool layer (same restrictions as the assistant). */
export function createMcpServer(backend: AssistantBackend): McpServer {
  const server = new McpServer({ name: 'envisix-cnc', version: pkg.version });
  for (const def of TOOL_DEFINITIONS) {
    const schema = def.inputSchema as unknown as z.ZodObject;
    server.registerTool(
      def.name,
      {
        description: def.description,
        inputSchema: schema.shape,
        annotations: { readOnlyHint: def.readOnly, destructiveHint: false },
      },
      async (input: unknown) => {
        const r = await runTool(backend, def.name, input);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(r.result, null, 2) }],
          isError: !r.ok,
        };
      },
    );
  }
  return server;
}

function authorized(ctx: AppContext, req: FastifyRequest): boolean {
  const token = ctx.config.mcpToken;
  const remote = req.socket.remoteAddress ?? '';
  const local = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  if (!token) return local;
  const header = req.headers.authorization ?? '';
  const given = Buffer.from(header.replace(/^Bearer\s+/i, ''));
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * MCP over Streamable HTTP at /mcp (stateless), plus /api/mcp/call used by the stdio bridge.
 * Without ENVISIX_MCP_TOKEN only loopback clients are accepted.
 */
export function registerMcpRoutes(app: FastifyInstance, ctx: AppContext): void {
  const backend = createBackend(ctx.backendDeps, MCP_ACTOR);

  app.post('/mcp', async (req, reply) => {
    if (!authorized(ctx, req)) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    const server = createMcpServer(backend);
    // Stateless mode: no session id generator.
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    } as unknown as ConstructorParameters<typeof StreamableHTTPServerTransport>[0]);
    reply.hijack();
    reply.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });
  app.get('/mcp', async (_req, reply) =>
    reply.code(405).send({ error: 'Use POST (stateless Streamable HTTP)' }),
  );

  app.post('/api/mcp/call', async (req, reply) => {
    if (!authorized(ctx, req)) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    const body = z.object({ name: z.string(), input: z.unknown().optional() }).parse(req.body);
    return runTool(backend, body.name, body.input ?? {});
  });
}
