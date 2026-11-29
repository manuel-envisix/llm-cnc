import { useEffect, useState } from 'react';
import { fetchServerStatus, type ServerStatus } from '@/lib/health';

/** Polls the server health endpoint. Replaced by the WebSocket event stream in Phase 5. */
export function useServerStatus(intervalMs = 5000): ServerStatus {
  const [status, setStatus] = useState<ServerStatus>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    const poll = async () => {
      const next = await fetchServerStatus(fetch, controller.signal);
      if (!controller.signal.aborted) setStatus(next);
    };
    void poll();
    const id = setInterval(() => void poll(), intervalMs);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, [intervalMs]);

  return status;
}
