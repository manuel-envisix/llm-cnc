import { defineEventHandler, getRequestURL, readRawBody, setResponseHeader, setResponseStatus } from "h3";

import {
  isAllowedMachinePath,
  machineBaseUrl,
  machinePath,
  operatorHeaders,
} from "../../../envisix/machine-proxy";

/** Browser to machine server, every method. Strips agent credentials (ADR-0011 decision 3). */
export default defineEventHandler(async (event) => {
  const url = getRequestURL(event);
  const path = machinePath(url);
  if (!isAllowedMachinePath(path.split("?")[0] ?? "")) {
    setResponseStatus(event, 404);
    return { error: "NOT_FOUND" };
  }
  const method = event.method;
  const body = method === "GET" || method === "HEAD" ? undefined : await readRawBody(event, false);
  let res: Response;
  try {
    res = await fetch(`${machineBaseUrl()}${path}`, {
      method,
      headers: operatorHeaders(event.req.headers),
      ...(body ? { body: body as BodyInit } : {}),
    });
  } catch {
    setResponseStatus(event, 502);
    return { error: "MACHINE_SERVER_UNREACHABLE", message: "The machine server does not answer." };
  }
  setResponseStatus(event, res.status);
  const type = res.headers.get("content-type");
  if (type) setResponseHeader(event, "content-type", type);
  return new Uint8Array(await res.arrayBuffer());
});
