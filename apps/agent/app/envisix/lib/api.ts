import type { ActionInput, ActionName } from '@envisix/actions';

/** The machine server is reached through the pass-through proxy of this app (ADR-0011). */
export const MACHINE_API = '/machine/api';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  const data: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const e = (data ?? {}) as { error?: string; message?: string; details?: unknown };
    throw new ApiError(res.status, e.error ?? 'ERROR', e.message ?? res.statusText, e.details);
  }
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  /**
   * Calls a domain action from the shared contract (@envisix/actions). The agent uses the very
   * same actions through Agent-Native — see AGENTS.md.
   */
  action: <T = unknown, N extends ActionName = ActionName>(
    name: N,
    input: ActionInput<N> | object = {},
  ) => request<T>('POST', `${MACHINE_API}/actions/${name}`, input),
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    const details = Array.isArray(err.details)
      ? err.details
          .map((d) => (typeof d === 'string' ? d : (d as { message?: string }).message))
          .filter(Boolean)
          .join('; ')
      : '';
    return details ? `${err.message}: ${details}` : err.message;
  }
  return err instanceof Error ? err.message : String(err);
}
