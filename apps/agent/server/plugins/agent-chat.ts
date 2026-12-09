import { getOrgContext } from "@agent-native/core/org";
import {
  createAgentChatPlugin,
  loadActionsFromStaticRegistry,
} from "@agent-native/core/server";

import actionsRegistry from "../../.generated/actions-registry.js";
import {
  searchConversationReferences,
  validateConversationReferences,
} from "../lib/composer-references.js";
import { ENVISIX_INITIAL_TOOLS, envisixActionModules } from "../envisix/actions.js";
import { ENVISIX_SYSTEM_PROMPT } from "../envisix/prompt.js";
import { holdOnStopRequest } from "../envisix/stop-intent.js";

const INITIAL_TOOL_NAMES = [
  "view-screen",
  "navigate",
  "ask-question",
  "engrave-chat-image",
  "open-chat-drawing",
  ...ENVISIX_INITIAL_TOOLS,
];

/**
 * AI engines are Agent-Native's own: choose one in Settings → Model (ChatGPT plan access,
 * OpenAI/Anthropic keys, OpenRouter, Ollama, …). Without one, `pnpm dev` / Docker point the native
 * OpenAI-compatible engine at the Envisix offline model through OPENAI_BASE_URL.
 *
 * Never pin `model` here: a mount-level model outranks the model stored for the engine the
 * operator chose, so every provider (ChatGPT plan access in particular, which accepts any model
 * id) would be asked for the offline model and fail. The offline endpoint answers to any model id.
 */

export default createAgentChatPlugin({
  appId: "envisix-agent",
  mentionProviders: {
    chats: {
      label: "composerSources.group",
      search: searchConversationReferences,
    },
  },
  prepareRequest: async ({ references, message, internalContinuation }) => {
    // "stop" in the chat holds the machine at once, before the model runs (see stop-intent.ts).
    if (!internalContinuation) await holdOnStopRequest(message);
    await validateConversationReferences(references);
  },
  // One registry: the chat app's own actions plus every Envisix domain action from the shared
  // contract. Chat tools, MCP (/mcp), HTTP and CLI are all derived from it.
  actions: {
    ...loadActionsFromStaticRegistry(actionsRegistry),
    ...loadActionsFromStaticRegistry(envisixActionModules()),
  },
  mcp: { connectorCatalog: [], appApprovalPage: true },
  initialToolNames: INITIAL_TOOL_NAMES,
  resolveOrgId: async (event) => (await getOrgContext(event)).orgId,
  systemPrompt: ENVISIX_SYSTEM_PROMPT,
});
