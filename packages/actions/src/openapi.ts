import { z } from 'zod';
import { ACTIONS, type ActionContract, type ActionSafety } from './contract.ts';

const SAFETY_NOTE: Record<ActionSafety, string> = {
  read: 'Reads state; no side effects.',
  write: 'Changes workspace data (jobs, tools, probes); never moves the machine.',
  safety: 'Stopping action (feed hold, software stop, …); always allowed.',
  guarded:
    'Moves the machine, changes references, approves or starts jobs. Agent calls are refused unless the operator approved them in the chat (the sidecar then sends `x-envisix-human-approved: 1`). In live mode hardware must be armed.',
};

/** JSON Schema of an action's input, as accepted by `POST /api/actions/:name`. */
function inputSchema(contract: ActionContract): Record<string, unknown> {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(contract.schema, {
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  return schema;
}

/**
 * OpenAPI 3.1 document of the shared action endpoint (B-08), generated from the Zod contract:
 * one operation per action at `POST /api/actions/{name}`. Responses are not typed in the
 * contract, so they are documented as JSON objects; errors share one shape.
 */
export function openApiDocument(options: { version?: string; serverUrl?: string } = {}) {
  const contracts = Object.values(ACTIONS) as ActionContract[];
  const paths: Record<string, unknown> = {};
  for (const c of contracts) {
    paths[`/api/actions/${c.name}`] = {
      post: {
        operationId: c.name,
        summary: c.title,
        description: `${c.description}\n\nSafety class \`${c.safety}\`: ${SAFETY_NOTE[c.safety]}${
          c.uiOnly ? '\n\nWorkspace only: not offered to the agent or MCP.' : ''
        }${c.simulationOnly ? '\n\nSimulation mode only.' : ''}`,
        tags: [c.safety],
        'x-envisix-safety': c.safety,
        'x-envisix-ui-only': c.uiOnly ?? false,
        'x-envisix-simulation-only': c.simulationOnly ?? false,
        requestBody: {
          required: false,
          content: { 'application/json': { schema: inputSchema(c) } },
        },
        responses: {
          '200': {
            description: 'Action result',
            content: { 'application/json': { schema: {} } },
          },
          '400': { $ref: '#/components/responses/Error' },
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
          '409': { $ref: '#/components/responses/Error' },
        },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Envisix CNC actions',
      version: options.version ?? '0.0.0',
      description:
        'The one action contract shared by the workspace, the chat agent and MCP (ADR-0009). Calls without a bearer token come from the local workspace; the Agent-Native sidecar authenticates with `ENVISIX_AGENT_TOKEN`. There is no raw G-code or serial endpoint.',
    },
    ...(options.serverUrl ? { servers: [{ url: options.serverUrl }] } : {}),
    tags: (['read', 'write', 'safety', 'guarded'] as const).map((name) => ({
      name,
      description: SAFETY_NOTE[name],
    })),
    paths: {
      '/api/actions': {
        get: {
          operationId: 'list_actions',
          summary: 'Action catalog',
          description: 'Every action with its title, description and safety class.',
          responses: {
            '200': {
              description: 'Catalog',
              content: {
                'application/json': {
                  schema: { type: 'array', items: { $ref: '#/components/schemas/CatalogEntry' } },
                },
              },
            },
          },
        },
      },
      ...paths,
    },
    components: {
      securitySchemes: {
        agentToken: {
          type: 'http',
          scheme: 'bearer',
          description: 'ENVISIX_AGENT_TOKEN of the Agent-Native sidecar (agent calls only).',
        },
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error', 'message'],
          properties: {
            error: { type: 'string', description: 'Machine-readable code, e.g. NOT_ARMED' },
            message: { type: 'string' },
            state: { type: 'string', description: 'Machine state, for refused machine commands' },
            details: {},
          },
        },
        CatalogEntry: {
          type: 'object',
          required: ['name', 'title', 'description', 'safety'],
          properties: {
            name: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            safety: { type: 'string', enum: ['read', 'write', 'safety', 'guarded'] },
            simulationOnly: { type: 'boolean' },
            uiOnly: { type: 'boolean' },
          },
        },
      },
      responses: {
        Error: {
          description: 'Refused or failed',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
        },
      },
    },
  };
}
