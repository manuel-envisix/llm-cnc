import { fail } from '@agent-native/core/action';

/**
 * Bridge from the Agent-Native sidecar to the Envisix server. Every agent, chat, MCP, HTTP and CLI
 * call ends up here and is executed by the Envisix server's action runner, which owns the machine
 * and re-checks every safety precondition.
 */
const baseUrl = () => (process.env.ENVISIX_URL ?? 'http://127.0.0.1:4100').replace(/\/$/, '');

export async function callEnvisix(
  name: string,
  input: unknown,
  options: { humanApproved?: boolean } = {},
): Promise<unknown> {
  const token = process.env.ENVISIX_AGENT_TOKEN;
  if (!token) {
    fail('ENVISIX_AGENT_TOKEN is not set for the agent; it cannot reach the Envisix server.', {
      errorCode: 'envisix_not_configured',
      statusCode: 503,
    });
  }
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}/api/actions/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        ...(options.humanApproved ? { 'x-envisix-human-approved': '1' } : {}),
      },
      body: JSON.stringify(input ?? {}),
    });
  } catch (err) {
    fail(
      `Envisix server not reachable at ${baseUrl()}: ${err instanceof Error ? err.message : String(err)}`,
      {
        errorCode: 'envisix_unreachable',
        statusCode: 503,
      },
    );
  }
  const text = await res.text();
  const body: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const e = (body ?? {}) as { error?: string; message?: string; details?: unknown };
    fail(e.message ?? `Envisix action ${name} failed (${res.status})`, {
      errorCode: (e.error ?? 'envisix_error').toLowerCase(),
      statusCode: res.status,
      ...(e.details !== undefined && e.details !== null
        ? { details: { envisix: e.details } as Record<string, unknown> }
        : {}),
    });
  }
  return body;
}
