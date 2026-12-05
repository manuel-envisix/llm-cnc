import { describe, expect, it } from 'vitest';
import { fetchServerStatus } from './health.ts';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('fetchServerStatus', () => {
  it('returns online with a valid health response', async () => {
    const fake = async () =>
      jsonResponse({
        status: 'ok',
        name: 'Envisix CNC',
        version: '0.0.0',
        mode: 'simulation',
        hardwareArmed: false,
        uptimeSeconds: 3,
      });
    const status = await fetchServerStatus(fake as typeof fetch);
    expect(status.kind).toBe('online');
  });

  it('returns offline on HTTP errors', async () => {
    const status = await fetchServerStatus((async () => jsonResponse({}, 502)) as typeof fetch);
    expect(status).toEqual({ kind: 'offline', error: 'HTTP 502' });
  });

  it('returns offline on malformed payloads', async () => {
    const status = await fetchServerStatus((async () =>
      jsonResponse({ status: 'ok' })) as typeof fetch);
    expect(status.kind).toBe('offline');
  });

  it('returns offline when the network fails', async () => {
    const status = await fetchServerStatus((async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch);
    expect(status).toEqual({ kind: 'offline', error: 'fetch failed' });
  });
});
