/**
 * Pass-through to the Envisix machine server (ADR-0011). The workspace in this app reaches the
 * machine only through here, as the local operator. The proxy has no business logic.
 */

/** Request headers that mark a call as the agent or as a human approval of an agent call. */
const AGENT_HEADERS = ["authorization", "x-envisix-human-approved"];
/** Hop-by-hop and connection specific headers that must not be forwarded. */
const SKIPPED_HEADERS = [
  ...AGENT_HEADERS,
  "host",
  "connection",
  "content-length",
  "cookie",
  "transfer-encoding",
  "upgrade",
];

export function machineBaseUrl(): string {
  return (process.env.ENVISIX_URL ?? "http://127.0.0.1:4100").replace(/\/$/, "");
}

/**
 * Headers for the machine server. A browser request must never carry agent credentials:
 * without them the machine server records the local operator, with them it would record the agent
 * (or a human-approved agent call, which skips the approval card).
 */
export function operatorHeaders(incoming: Headers): Headers {
  const out = new Headers();
  incoming.forEach((value, key) => {
    if (!SKIPPED_HEADERS.includes(key.toLowerCase())) out.set(key, value);
  });
  return out;
}

/** Paths of the machine server that the workspace may reach. Everything else is refused. */
export function isAllowedMachinePath(path: string): boolean {
  return path.startsWith("/api/") && !path.includes("..");
}

/** `/machine/api/actions/jog` -> `/api/actions/jog`, with the query string kept. */
export function machinePath(url: URL): string {
  return url.pathname.replace(/^\/machine/, "") + url.search;
}

/** One server-sent event with a JSON payload. */
export function sseMessage(data: string): string {
  return `data: ${data}\n\n`;
}
