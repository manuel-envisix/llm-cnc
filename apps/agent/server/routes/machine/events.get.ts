import { defineEventHandler, setResponseHeaders } from "h3";
import WebSocket from "ws";

import { machineBaseUrl, sseMessage } from "../../envisix/machine-proxy";

/**
 * Machine state events for the browser as server-sent events. The machine server speaks
 * WebSocket on /api/events; this route reads it and relays each message unchanged, so the browser
 * needs no WebSocket proxy and no credentials (ADR-0011).
 */
export default defineEventHandler(async (event) => {
  setResponseHeaders(event, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const target = `${machineBaseUrl().replace(/^http/, "ws")}/api/events`;
  const encoder = new TextEncoder();
  let socket: WebSocket | null = null;
  let keepAlive: ReturnType<typeof setInterval> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      socket = new WebSocket(target);
      socket.on("message", (data) => controller.enqueue(encoder.encode(sseMessage(data.toString()))));
      socket.on("close", () => {
        if (keepAlive) clearInterval(keepAlive);
        try {
          controller.close();
        } catch {
          // The browser already left.
        }
      });
      socket.on("error", () => socket?.close());
      keepAlive = setInterval(() => controller.enqueue(encoder.encode(": keep-alive\n\n")), 20_000);
    },
    cancel() {
      if (keepAlive) clearInterval(keepAlive);
      socket?.close();
    },
  });
  return stream;
});
