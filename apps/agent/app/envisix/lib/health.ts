import { HealthResponseSchema, type HealthResponse } from '@envisix/shared';

export type ServerStatus =
  | { kind: 'loading' }
  | { kind: 'online'; health: HealthResponse }
  | { kind: 'offline'; error: string };

/** Fetches and validates the server health endpoint. Never throws. */
export async function fetchServerStatus(
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<ServerStatus> {
  try {
    const res = await fetchImpl('/machine/api/health', signal ? { signal } : {});
    if (!res.ok) return { kind: 'offline', error: `HTTP ${res.status}` };
    const parsed = HealthResponseSchema.safeParse(await res.json());
    if (!parsed.success) return { kind: 'offline', error: 'Unexpected health response' };
    return { kind: 'online', health: parsed.data };
  } catch (err) {
    return { kind: 'offline', error: err instanceof Error ? err.message : String(err) };
  }
}
