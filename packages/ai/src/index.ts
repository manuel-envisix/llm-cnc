import { LlmAssistant, type LlmProviderConfig } from './llm.ts';
import { OfflineAssistant } from './offline.ts';
import type { AssistantBackend } from './tools.ts';
import type { Assistant } from './types.ts';

export * from './llm.ts';
export * from './offline.ts';
export * from './tools.ts';
export * from './types.ts';

export type AssistantConfig = { provider: 'offline' } | LlmProviderConfig;

/** Provider abstraction: picks the offline assistant or an LLM provider from configuration. */
export function createAssistant(backend: AssistantBackend, config: AssistantConfig): Assistant {
  if (config.provider === 'offline') return new OfflineAssistant(backend);
  return new LlmAssistant(backend, config);
}
