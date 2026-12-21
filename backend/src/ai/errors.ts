export type AIErrorCode =
  | 'AUTH_ERROR'
  | 'RATE_LIMIT'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'MODEL_UNAVAILABLE'
  | 'PROVIDER_UNAVAILABLE'
  | 'EMPTY_RESPONSE'
  | 'INVALID_REQUEST'
  | 'INVALID_CONFIG'
  | 'TOKEN_LIMIT_EXCEEDED'
  | 'UNKNOWN_ERROR';

export interface AIProviderErrorOptions {
  code: AIErrorCode;
  provider: string;
  message: string;
  userMessage: string;
  statusCode?: number;
  retryable?: boolean;
  retryAfterMs?: number;
  cause?: unknown;
}

/**
 * Erro padronizado da camada de IA, desacoplado do SDK/provedor subjacente.
 * Mantém uma mensagem técnica (sem segredos/dados clínicos) e uma mensagem
 * amigável em português brasileiro pronta para exibição ao paciente.
 */
export class AIProviderError extends Error {
  readonly code: AIErrorCode;
  readonly provider: string;
  readonly statusCode?: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly userMessage: string;
  override readonly cause?: unknown;

  constructor(options: AIProviderErrorOptions) {
    super(options.message);
    this.name = 'AIProviderError';
    this.code = options.code;
    this.provider = options.provider;
    this.statusCode = options.statusCode;
    this.retryable = options.retryable ?? false;
    this.retryAfterMs = options.retryAfterMs;
    this.userMessage = options.userMessage;
    this.cause = options.cause;
  }
}

export function isAIProviderError(err: unknown): err is AIProviderError {
  return err instanceof AIProviderError;
}
