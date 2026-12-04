import { describe, expect, it } from "vitest";

import {
  isAllowedMachinePath,
  machinePath,
  operatorHeaders,
  sseMessage,
} from "./machine-proxy";

describe("machine proxy", () => {
  it("strips agent credentials from browser requests", () => {
    const headers = operatorHeaders(
      new Headers({
        authorization: "Bearer secret",
        "X-Envisix-Human-Approved": "1",
        cookie: "session=1",
        host: "127.0.0.1:4200",
        "content-type": "application/json",
        accept: "application/json",
      }),
    );
    expect(headers.get("authorization")).toBeNull();
    expect(headers.get("x-envisix-human-approved")).toBeNull();
    expect(headers.get("cookie")).toBeNull();
    expect(headers.get("host")).toBeNull();
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("accept")).toBe("application/json");
  });

  it("maps /machine/api paths and refuses anything outside /api", () => {
    expect(machinePath(new URL("http://x/machine/api/actions/jog?a=1"))).toBe(
      "/api/actions/jog?a=1",
    );
    expect(isAllowedMachinePath("/api/actions/jog")).toBe(true);
    expect(isAllowedMachinePath("/health")).toBe(false);
    expect(isAllowedMachinePath("/api/../secret")).toBe(false);
  });

  it("formats server-sent events", () => {
    expect(sseMessage('{"type":"hello"}')).toBe('data: {"type":"hello"}\n\n');
  });
});
