/**
 * stdio MCP bridge for local MCP clients (e.g. Claude Desktop / Claude Code):
 *
 *   node dist/mcp-stdio.js            (or: pnpm --filter @envisix/server mcp:stdio)
 *
 * The machine is owned exclusively by the running Envisix server, so this process does not touch
 * any machine code: it forwards each tool call to the server (ENVISIX_URL, default
 * http://127.0.0.1:4100) with the same restrictions as every other MCP client.
 */
import type { AssistantBackend } from '@envisix/ai';
import { TOOL_DEFINITIONS } from '@envisix/ai';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer } from './mcp.ts';

const baseUrl = process.env.ENVISIX_URL ?? 'http://127.0.0.1:4100';
const token = process.env.ENVISIX_MCP_TOKEN;

async function call(name: string, input: unknown): Promise<unknown> {
  const res = await fetch(`${baseUrl}/api/mcp/call`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ name, input }),
  });
  const body = (await res.json()) as { ok: boolean; result: unknown };
  if (!res.ok || !body.ok) throw new Error(JSON.stringify(body.result ?? body));
  return body.result;
}

// A backend whose every method forwards to the server; runTool validates inputs locally first.
const forwarding = new Proxy({} as AssistantBackend, {
  get: (_t, prop: string) => {
    const def = TOOL_DEFINITIONS.find((d) => d.name === toToolName(prop));
    return (arg?: unknown) =>
      call(def?.name ?? prop, typeof arg === 'string' ? { revisionId: arg } : (arg ?? {}));
  },
});

function toToolName(method: string): string {
  const special: Record<string, string> = {
    createJob: 'create_job',
    generateCamJob: 'generate_cam_job',
    importGcode: 'import_gcode',
  };
  return special[method] ?? method.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

const server = createMcpServer(forwarding);
await server.connect(new StdioServerTransport());
