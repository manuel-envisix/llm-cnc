import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText, isStepCount, tool, type ModelMessage, type ToolSet } from 'ai';
import { compact } from './offline.ts';
import { runTool, SYSTEM_PROMPT, TOOL_DEFINITIONS, type AssistantBackend } from './tools.ts';
import type { Assistant, AssistantReply, ChatMessage, ToolCallRecord } from './types.ts';

export type ProviderId = 'anthropic' | 'openai' | 'openai-compatible';

export interface LlmProviderConfig {
  provider: ProviderId;
  /** Model id, e.g. claude-sonnet-5-5 or gpt-5. */
  model?: string;
  apiKey?: string;
  /** Required for openai-compatible (e.g. a local Ollama or LM Studio endpoint). */
  baseUrl?: string;
}

/** Defaults; override with ENVISIX_AI_MODEL. */
export const DEFAULT_MODELS: Record<ProviderId, string> = {
  anthropic: 'claude-sonnet-5-5',
  openai: 'gpt-5',
  'openai-compatible': 'llama3.1',
};

function languageModel(config: LlmProviderConfig) {
  const model = config.model ?? DEFAULT_MODELS[config.provider];
  switch (config.provider) {
    case 'anthropic':
      return createAnthropic(config.apiKey ? { apiKey: config.apiKey } : {})(model);
    case 'openai':
      return createOpenAI(config.apiKey ? { apiKey: config.apiKey } : {})(model);
    case 'openai-compatible':
      if (!config.baseUrl) throw new Error('openai-compatible provider requires a base URL');
      return createOpenAICompatible({
        name: 'local',
        baseURL: config.baseUrl,
        ...(config.apiKey ? { apiKey: config.apiKey } : {}),
      })(model);
  }
}

/**
 * LLM-backed assistant via the Vercel AI SDK. Tools are the shared definitions in tools.ts, so the
 * model has exactly the same (restricted) capabilities as MCP clients.
 *
 * Authentication uses API keys. Subscription plans (ChatGPT, Claude) are not assumed to provide API
 * access; see docs/open-questions.md P3.
 */
export class LlmAssistant implements Assistant {
  readonly id: string;
  readonly label: string;
  private readonly model: ReturnType<typeof languageModel>;

  constructor(
    private readonly backend: AssistantBackend,
    config: LlmProviderConfig,
  ) {
    this.model = languageModel(config);
    this.id = config.provider;
    this.label = `${config.provider} · ${config.model ?? DEFAULT_MODELS[config.provider]}`;
  }

  async respond(history: readonly ChatMessage[], userText: string): Promise<AssistantReply> {
    const calls: ToolCallRecord[] = [];
    const tools: ToolSet = {};
    for (const def of TOOL_DEFINITIONS) {
      tools[def.name] = tool({
        description: def.description,
        inputSchema: def.inputSchema,
        execute: async (input: unknown) => {
          const r = await runTool(this.backend, def.name, input);
          calls.push({ name: def.name, input, ok: r.ok, result: compact(r.result) });
          return r.result;
        },
      });
    }
    const messages: ModelMessage[] = [
      ...history.slice(-20).map((m) => ({ role: m.role, content: m.text }) as ModelMessage),
      { role: 'user', content: userText },
    ];
    const result = await generateText({
      model: this.model,
      system: SYSTEM_PROMPT,
      messages,
      tools,
      stopWhen: isStepCount(8),
    });
    return { text: result.text || '(no answer)', toolCalls: calls };
  }
}
