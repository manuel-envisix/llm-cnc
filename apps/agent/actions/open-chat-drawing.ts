import { defineAction, fail } from "@agent-native/core/action";
import { z } from "zod";

import { callEnvisix } from "../server/envisix/client.js";
import { drawingFromAttachments } from "../server/envisix/chat-drawing.js";

/**
 * Opens a DXF drawing the operator attached to the chat on the CAM page (Estlcam: File → Open).
 * The file text comes from the chat attachment or the local upload store, never from the model:
 * the agent only names the file. Returns the shapes so the agent can set up the CAM objects.
 */
export default defineAction({
  description:
    "Open a DXF drawing that the operator attached to this chat on the CAM page (like File → Open in Estlcam). Pass fileName when several files are attached; omit it for the last DXF. The drawing keeps its real size in mm; its closed contours become shapes, cut out as parts until you choose other operations with update_artwork. Returns the shapes with their holes. Does not create the job.",
  schema: z.object({
    fileName: z.string().max(255).optional(),
    name: z.string().trim().min(1).max(100).optional(),
  }),
  run: async ({ fileName, name }, ctx) => {
    const drawing = await drawingFromAttachments(ctx?.attachments ?? [], fileName);
    if (!drawing) {
      fail("No DXF drawing found. Attach the .dxf file to this chat, then ask again.", {
        errorCode: "drawing_missing",
        statusCode: 400,
      });
    }
    const staged = (await callEnvisix("stage_engraving_artwork", {
      name: name ?? drawing.name,
      dxf: drawing.text,
    })) as { artworkId: string };
    await callEnvisix("navigate_ui", { tab: "cam" });
    return callEnvisix("get_artwork", { artworkId: staged.artworkId });
  },
});
