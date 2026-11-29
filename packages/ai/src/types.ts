export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  /** Tool calls the assistant made while producing this message. */
  toolCalls?: ToolCallRecord[];
}

export interface ToolCallRecord {
  name: string;
  input: unknown;
  ok: boolean;
  /** Compact result for display (large results truncated). */
  result: unknown;
}

export interface AssistantReply {
  text: string;
  toolCalls: ToolCallRecord[];
}

/** A conversational assistant. Implementations: offline (deterministic) and LLM providers. */
export interface Assistant {
  readonly id: string;
  readonly label: string;
  respond(history: readonly ChatMessage[], userText: string): Promise<AssistantReply>;
}
