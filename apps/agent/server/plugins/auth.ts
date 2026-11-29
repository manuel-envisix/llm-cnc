import { configureAgentNativeEmbeddedEnvironment } from "@agent-native/core/server";
import { createToolkitAuthPlugin } from "@agent-native/toolkit/app/auth/server";

const authPlugin = createToolkitAuthPlugin({
  workspaceAppPublicPaths: ["/"],
  rootAuth: true,
  // Remove this option to use built-in marketing, or supply an object for custom copy.
  marketing: false,
});

const localDatabase = "pglite:./data/pglite-chatgpt-local";

export default function auth(...args: Parameters<typeof authPlugin>) {
  // The standalone desktop sidecar must listen directly on IPv4 loopback for OAuth.
  if (
    process.env.NITRO_HOST === "127.0.0.1" &&
    process.env.AGENT_NATIVE_DEPLOYMENT_ENVIRONMENT === "local" &&
    process.env.DATABASE_URL === localDatabase
  ) {
    configureAgentNativeEmbeddedEnvironment({ databaseUrl: localDatabase });
  }
  return authPlugin(...args);
}
