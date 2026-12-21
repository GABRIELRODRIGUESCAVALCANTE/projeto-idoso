import { safeLogger, type SafeLogger } from '../utils/safeLogger.js';
import type {
  AIChatRequest,
  AIChatResponse,
  AIModelInfo,
  AIProvider,
  AIProviderStatus,
  AIStreamChunk
} from './AIProvider.js';
import { isAIProviderError, type AIErrorCode } from './errors.js';

const FAILOVER_CODES = new Set<AIErrorCode>([
  'RATE_LIMIT',
  'TIMEOUT',
  'PROVIDER_UNAVAILABLE',
  'MODEL_UNAVAILABLE'
]);

function shouldFailover(err: unknown): boolean {
  return isAIProviderError(err) && FAILOVER_CODES.has(err.code);
}

/**
 * Encapsula um provedor primário (ex.: Groq) e um provedor de reserva (ex.: Gemini ou NVIDIA NIM),
 * acionando o reserva automaticamente apenas em falhas operacionais (429, timeout ou indisponibilidade).
 * Deve permanecer sempre envolvido por GuardedAIProvider para que o OutboundDataGuard rode antes de ambos.
 */
export class FallbackAIProvider implements AIProvider {
  readonly name: string;
  readonly defaultModel: string;

  constructor(
    private readonly primary: AIProvider,
    private readonly fallback: AIProvider,
    private readonly logger: SafeLogger = safeLogger
  ) {
    this.name = primary.name;
    this.defaultModel = primary.defaultModel;
  }

  getFallbackProviderName(): string {
    return this.fallback.name;
  }

  async chat(request: AIChatRequest): Promise<AIChatResponse> {
    try {
      return await this.primary.chat(request);
    } catch (err) {
      if (!shouldFailover(err) || request.signal?.aborted) {
        throw err;
      }

      this.logger.warn('ai.provider.failover', {
        fromProvider: this.primary.name,
        toProvider: this.fallback.name,
        reasonCode: isAIProviderError(err) ? err.code : 'UNKNOWN_ERROR'
      });

      return this.fallback.chat({
        ...request,
        model: this.fallback.defaultModel
      });
    }
  }

  async *chatStream(request: AIChatRequest): AsyncGenerator<AIStreamChunk, AIChatResponse, void> {
    let emittedDelta = false;
    try {
      const gen = this.primary.chatStream(request);
      while (true) {
        const next = await gen.next();
        if (next.done) {
          return next.value;
        }
        if (next.value.delta.length > 0) {
          emittedDelta = true;
        }
        yield next.value;
      }
    } catch (err) {
      if (emittedDelta || !shouldFailover(err) || request.signal?.aborted) {
        throw err;
      }

      this.logger.warn('ai.provider.failover', {
        fromProvider: this.primary.name,
        toProvider: this.fallback.name,
        reasonCode: isAIProviderError(err) ? err.code : 'UNKNOWN_ERROR',
        mode: 'stream'
      });

      const fallbackGen = this.fallback.chatStream({
        ...request,
        model: this.fallback.defaultModel
      });
      while (true) {
        const next = await fallbackGen.next();
        if (next.done) {
          return next.value;
        }
        yield next.value;
      }
    }
  }

  async listModels(signal?: AbortSignal): Promise<AIModelInfo[]> {
    try {
      return await this.primary.listModels(signal);
    } catch (err) {
      if (!shouldFailover(err) || signal?.aborted) {
        throw err;
      }
      return this.fallback.listModels(signal);
    }
  }

  async checkStatus(signal?: AbortSignal): Promise<AIProviderStatus> {
    const primaryStatus = await this.primary.checkStatus(signal);
    if (primaryStatus.reachable) {
      return primaryStatus;
    }
    const fallbackStatus = await this.fallback.checkStatus(signal);
    if (fallbackStatus.reachable) {
      return fallbackStatus;
    }
    return primaryStatus;
  }
}
