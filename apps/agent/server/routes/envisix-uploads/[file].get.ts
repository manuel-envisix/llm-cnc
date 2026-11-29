import { defineEventHandler, getRouterParam, HTTPError } from "h3";

import { readLocalUpload } from "../../envisix/local-uploads.js";

/** Serves chat attachments stored by the local upload provider. */
export default defineEventHandler(async (event) => {
  const file = await readLocalUpload(getRouterParam(event, "file") ?? "");
  if (!file) throw new HTTPError({ status: 404, message: "Not found" });
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      "Content-Type": file.contentType,
      "X-Content-Type-Options": "nosniff",
      // Uploaded SVG/HTML-like content must never run as a page on this origin.
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
});
