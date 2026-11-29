import { defineAction } from "@agent-native/core/action";
import { ACTIONS } from "@envisix/actions";
import { callEnvisix } from "../server/envisix/client.js";

export default defineAction({
  description: ACTIONS.stage_engraving_artwork.description,
  schema: ACTIONS.stage_engraving_artwork.schema,
  mcpTool: false,
  run: (input) => callEnvisix("stage_engraving_artwork", input),
});
