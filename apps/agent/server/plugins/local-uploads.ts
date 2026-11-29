import { registerFileUploadProvider } from "@agent-native/core/file-upload";
import { defineNitroPlugin } from "@agent-native/core/server";

import { localUploadProvider } from "../envisix/local-uploads.js";

/** Chat attachments are stored on local disk (see server/envisix/local-uploads.ts). */
export default defineNitroPlugin(() => {
  registerFileUploadProvider(localUploadProvider());
});
