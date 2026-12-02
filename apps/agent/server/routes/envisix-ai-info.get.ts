import { defineEventHandler } from "h3";

/**
 * Which AI engine is the Envisix offline model, so the chat can say when it answers instead of a
 * real AI. `pnpm dev` and Docker point Agent-Native's OpenAI-compatible engine at the Envisix
 * server's deterministic planner when no provider is configured. Reveals no keys or URLs.
 */
export default defineEventHandler(() => ({
  offlineEngine: (process.env.OPENAI_BASE_URL ?? "").includes("/api/offline-llm")
    ? "ai-sdk:openai"
    : null,
}));
