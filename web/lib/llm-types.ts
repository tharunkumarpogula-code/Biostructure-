export interface LlmToolCall {
  id?: string;
  function: {
    name: string;
    arguments: Record<string, unknown> | string;
  };
}

export interface LlmMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: LlmToolCall[];
}

export interface LlmUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface LlmChunk {
  message?: {
    role?: string;
    content?: string;
    thinking?: string;
    tool_calls?: LlmToolCall[];
  };
  done?: boolean;
  error?: string;
  usage?: LlmUsage;
}
