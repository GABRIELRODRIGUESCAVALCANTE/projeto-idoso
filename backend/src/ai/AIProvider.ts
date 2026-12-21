export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface AIUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AIRateLimitInfo {
  limitRequests?: number;
  remainingRequests?: number;
  resetRequests?: string;
  limitTokens?: number;
  remainingTokens?: number;
  resetTokens?: string;
  retryAfterMs?: number;
}

export interface AIChatRequest {
  messages: ChatMessage[];
  model?: string;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  requestId?: string;
}

export interface AIChatResponse {
  id: string;
  provider: string;
  model: string;
  content: string;
  finishReason: string | null;
  usage: AIUsage;
  latencyMs: number;
  rateLimit?: AIRateLimitInfo;
}

export interface AIStreamChunk {
  delta: string;
  done: boolean;
  finishReason?: string | null;
  usage?: AIUsage;
  model?: string;
  provider?: string;
}

export type ModelTier = 'primary' | 'candidate' | 'safeguard' | 'discovered';

export interface AIModelInfo {
  id: string;
  provider: string;
  label: string;
  ownedBy?: string;
  contextWindow?: number;
  maxCompletionTokens?: number;
  availableOnAccount: boolean;
  tier: ModelTier;
  notes?: string;
}

export interface AIProviderStatus {
  provider: string;
  configured: boolean;
  reachable: boolean;
  activeModel: string;
  activeModelAvailable: boolean | null;
  checkedAt: string;
  errorCode?: string;
}

/**
 * Interface independente de provedor para geração conversacional de texto.
 * Permite substituir GroqCloud por NVIDIA NIM, Gemini ou outro provedor compatível
 * sem alterar rotas, RAG ou interface.
 */
export interface AIProvider {
  readonly name: string;
  readonly defaultModel: string;

  chat(request: AIChatRequest): Promise<AIChatResponse>;

  chatStream(request: AIChatRequest): AsyncGenerator<AIStreamChunk, AIChatResponse, void>;

  listModels(signal?: AbortSignal): Promise<AIModelInfo[]>;

  checkStatus(signal?: AbortSignal): Promise<AIProviderStatus>;
}
