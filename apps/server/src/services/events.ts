export type ServerEvent =
  | { type: 'mode' }
  | { type: 'machine'; snapshot: unknown }
  | { type: 'jobs'; reason: string; jobId?: string }
  | { type: 'approvals'; reason: string; approvalId?: string }
  | { type: 'execution'; execution: unknown }
  | { type: 'simulation'; state: unknown }
  | { type: 'assistant'; message: unknown }
  | { type: 'console'; line: string; direction: 'in' | 'out' | 'info' }
  | { type: 'workspace'; state: unknown }
  /** Agent → GUI: show a tab / select a job (navigate_ui, new jobs). */
  | {
      type: 'ui';
      command: {
        tab?: string | undefined;
        jobId?: string | undefined;
        /** CAM page: select these shapes (agent → page). */
        camSelection?: number[] | undefined;
      };
    }
  | { type: 'artwork'; artworkId: string };

type Listener = (event: ServerEvent) => void;

/** In-process pub/sub feeding the WebSocket stream. */
export class EventHub {
  private readonly listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  publish(event: ServerEvent): void {
    for (const l of this.listeners) {
      try {
        l(event);
      } catch {
        // A broken subscriber must not break machine control.
      }
    }
  }
}
