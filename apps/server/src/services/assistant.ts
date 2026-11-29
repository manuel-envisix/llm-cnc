import { randomUUID } from 'node:crypto';
import { createAssistant, type Assistant, type ChatMessage } from '@envisix/ai';
import type { ServerConfig } from '../config.ts';
import type { BackendDeps } from './backend.ts';
import { createBackend } from './backend.ts';
import type { EventHub } from './events.ts';

export const AI_ACTOR = { kind: 'ai', id: 'assistant' } as const;

/** One local conversation for the MVP. */
export class AssistantService {
  private readonly assistant: Assistant;
  private readonly messages: ChatMessage[] = [];
  private busy = false;

  constructor(
    deps: BackendDeps,
    config: ServerConfig,
    private readonly hub: EventHub,
  ) {
    const backend = createBackend(deps, AI_ACTOR);
    this.assistant =
      config.ai.provider === 'offline'
        ? createAssistant(backend, { provider: 'offline' })
        : createAssistant(backend, {
            provider: config.ai.provider,
            ...(config.ai.model ? { model: config.ai.model } : {}),
            ...(config.ai.apiKey ? { apiKey: config.ai.apiKey } : {}),
            ...(config.ai.baseUrl ? { baseUrl: config.ai.baseUrl } : {}),
          });
  }

  info() {
    return { id: this.assistant.id, label: this.assistant.label, busy: this.busy };
  }

  history(): ChatMessage[] {
    return [...this.messages];
  }

  clear(): void {
    this.messages.length = 0;
  }

  async send(text: string): Promise<ChatMessage> {
    const trimmed = text.trim();
    if (!trimmed) throw new Error('Empty message');
    if (trimmed.length > 4000) throw new Error('Message too long');
    if (this.busy) throw new Error('The assistant is still answering');
    this.busy = true;
    const user: ChatMessage = {
      id: randomUUID(),
      role: 'user',
      text: trimmed,
      createdAt: new Date().toISOString(),
    };
    const history = [...this.messages];
    this.push(user);
    try {
      const reply = await this.assistant.respond(history, trimmed);
      const msg: ChatMessage = {
        id: randomUUID(),
        role: 'assistant',
        text: reply.text,
        createdAt: new Date().toISOString(),
        toolCalls: reply.toolCalls,
      };
      this.push(msg);
      return msg;
    } catch (err) {
      const msg: ChatMessage = {
        id: randomUUID(),
        role: 'assistant',
        text: `The assistant failed: ${err instanceof Error ? err.message : String(err)}`,
        createdAt: new Date().toISOString(),
      };
      this.push(msg);
      return msg;
    } finally {
      this.busy = false;
    }
  }

  private push(m: ChatMessage): void {
    this.messages.push(m);
    if (this.messages.length > 200) this.messages.shift();
    this.hub.publish({ type: 'assistant', message: m });
  }
}
