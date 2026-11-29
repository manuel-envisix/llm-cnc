import { defineAction, fail } from "@agent-native/core/action";
import { z } from "zod";

import { callEnvisix } from "../server/envisix/client.js";
import { LOCAL_UPLOAD_ROUTE, readLocalUpload } from "../server/envisix/local-uploads.js";

/**
 * Engraves the outline of an image the operator put into the chat (pasted, attached with + or
 * dropped). The image bytes come from the chat attachment or the local upload store, never from
 * the model: the agent only names the image. Tracing and CAM run on the Envisix server.
 */
export default defineAction({
  description:
    "Turn an image (logo, lettering, line drawing) that the operator pasted or attached in this chat into an engraving: traces its shapes, opens the Artwork view in the workspace and creates the job. Pass imageUrl from its <chat-image-attachment> tag, or omit it for the image of the current message. depthMm is needed for flat end mills (ask the operator if missing); with a V-bit it defaults to the suggested depth. Returns the shape analysis (stroke widths, what the tool loses, suggested modes, recommendations): explain it briefly and offer to change modes with update_artwork. Does not run the job.",
  schema: z.object({
    imageUrl: z.string().max(2048).optional(),
    depthMm: z.number().positive().max(20).optional(),
    widthMm: z.number().positive().optional(),
    name: z.string().trim().min(1).max(100).optional(),
  }),
  run: async ({ imageUrl, depthMm, widthMm, name }, ctx) => {
    const image = await findImage(imageUrl, ctx?.attachments ?? []);
    const staged = (await callEnvisix("stage_engraving_artwork", {
      name: name ?? image.name,
      image: image.base64,
    })) as { artworkId: string; name: string };
    await callEnvisix("navigate_ui", { tab: "artwork" });
    if (depthMm === undefined) {
      const artwork = (await callEnvisix("get_artwork", { artworkId: staged.artworkId })) as {
        depthMm: number | null;
      };
      if (artwork.depthMm === null) {
        return {
          artworkId: staged.artworkId,
          jobCreated: false,
          nextStep:
            "Ask the operator for the engraving depth, then call create_engraving_job with this artworkId and depthMm.",
          artwork,
        };
      }
    }
    return callEnvisix("create_engraving_job", {
      artworkId: staged.artworkId,
      ...(depthMm ? { depthMm } : {}),
      ...(widthMm ? { widthMm } : {}),
      name: name ?? staged.name,
    });
  },
});

interface Attachment {
  type: string;
  name: string;
  data?: string;
  url?: string;
}

async function findImage(
  imageUrl: string | undefined,
  attachments: Attachment[],
): Promise<{ name: string; base64: string }> {
  const images = attachments.filter((a) => a.type === "image");
  const match =
    images.find((a) => imageUrl && a.url === imageUrl) ??
    (imageUrl ? undefined : images[images.length - 1]);
  const inline = match?.data ? /^data:[^;,]+;base64,(.+)$/s.exec(match.data)?.[1] : undefined;
  if (match && inline) return { name: baseName(match.name), base64: inline };

  const url = imageUrl ?? match?.url;
  const stored = url?.includes(LOCAL_UPLOAD_ROUTE)
    ? await readLocalUpload(url.split(LOCAL_UPLOAD_ROUTE)[1]!.split(/[?#]/)[0]!)
    : null;
  if (stored) return { name: baseName(match?.name ?? "Logo"), base64: stored.bytes.toString("base64") };

  fail("No image found. Paste or attach the logo (PNG or JPEG) in this chat, then ask again.", {
    errorCode: "image_missing",
    statusCode: 400,
  });
}

function baseName(file: string): string {
  return file.replace(/\.[^.]+$/, "").trim().slice(0, 100) || "Logo";
}
