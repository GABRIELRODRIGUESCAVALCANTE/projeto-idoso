import { isApiKeyConfigured } from '../config/env.js';
import { safeLogger, type SafeLogger } from '../utils/safeLogger.js';
import type {
  AIChatRequest,
  AIChatResponse,
  AIModelInfo,
  AIProvider,
  AIProviderStatus,
  AIStreamChunk,
  AIUsage
} from './AIProvider.js';
import { AIProviderError } from './errors.js';
import type { UsageController } from './UsageController.js';

export interface OpenAICompatibleProviderConfig {
  providerName: string;
  apiKey: string;
  baseUrl: string;
  defaultModel: string;
  maxTokens: number;
  timeoutMs: number;
  temperature: number;
}

export interface OpenAICompatibleProviderDeps {
  usageController?: UsageController;
  logger?: SafeLogger;
  fetch?: typeof globalThis.fetch;
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function parseRetryAfterMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const sec = Number(headerVal);
  if (!Number.isNaN(sec) && sec > 0) return Math.ceil(sec * 1000);
  return undefined;
}

/**
 * Adaptador HTTP OpenAI-compatível para provedores alternativos/reserva
 * (Gemini via https://generativelanguage.googleapis.com/v1beta/openai,
 *  NVIDIA NIM via https://integrate.api.nvidia.com/v1 ou compatível).
 */
export class OpenAICompatibleProvider implements AIProvider {
  readonly name: string;
  readonly defaultModel: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly logger: SafeLogger;

  constructor(
    private readonly config: OpenAICompatibleProviderConfig,
    private readonly deps: OpenAICompatibleProviderDeps = {}
  ) {
    this.name = config.providerName;
    this.defaultModel = config.defaultModel;
    this.baseUrl = normalizeBaseUrl(config.baseUrl);
    this.fetchImpl = deps.fetch ?? globalThis.fetch;
    this.logger = deps.logger ?? safeLogger;
  }

  private assertConfigured(): void {
    if (!isApiKeyConfigured(this.config.apiKey) || !this.baseUrl) {
      throw new AIProviderError({
        code: 'AUTH_ERROR',
        provider: this.name,
        statusCode: 503,
        retryable: false,
        message: `Chave de API ou URL do provedor ${this.name} não configurada.`,
        userMessage: 'O serviço de inteligência artificial reserva não está configurado.'
      });
    }
  }

  private mapHttpError(status: number, retryAfterMs?: number): AIProviderError {
    if (status === 401 || status === 403) {
      return new AIProviderError({
        code: 'AUTH_ERROR',
        provider: this.name,
        statusCode: status,
        retryable: false,
        message: `Falha de autenticação HTTP ${status} no provedor ${this.name}.`,
        userMessage: 'O serviço de inteligência artificial está temporariamente indisponível.'
      });
    }
    if (status === 429) {
      return new AIProviderError({
        code: 'RATE_LIMIT',
        provider: this.name,
        statusCode: 429,
        retryable: true,
        retryAfterMs,
        message: `Limite de requisições HTTP 429 atingido no provedor ${this.name}.`,
        userMessage: 'Muitas perguntas foram enviadas em pouco tempo. Aguarde alguns instantes.'
      });
    }
    if (status === 404) {
      return new AIProviderError({
        code: 'MODEL_UNAVAILABLE',
        provider: this.name,
        statusCode: 404,
        retryable: false,
        message: `Modelo não disponível no provedor ${this.name}.`,
        userMessage: 'O modelo de IA configurado não está disponível no momento.'
      });
    }
    if (status === 400) {
      return new AIProviderError({
        code: 'INVALID_REQUEST',
        provider: this.name,
        statusCode: 400,
        retryable: false,
        message: `Requisição inválida (HTTP 400) para ${this.name}.`,
        userMessage: 'Não foi possível processar a solicitação. Reformule sua pergunta.'
      });
    }
    return new AIProviderError({
      code: 'PROVIDER_UNAVAILABLE',
      provider: this.name,
      statusCode: status,
      retryable: status >= 500,
      message: `Erro HTTP ${status} no provedor ${this.name}.`,
      userMessage: 'O assistente está temporariamente indisponível. Tente novamente em instantes.'
    });
  }

  private createTimeoutSignal(parentSignal?: AbortSignal): {
    signal: AbortSignal;
    cleanup: () => void;
    wasTimedOut: () => boolean;
  } {
    const controller = new AbortController();
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.config.timeoutMs);

    const onParentAbort = () => controller.abort();
    if (parentSignal) {
      if (parentSignal.aborted) controller.abort();
      else parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }

    return {
      signal: controller.signal,
      wasTimedOut: () => timedOut,
      cleanup: () => {
        clearTimeout(timer);
        parentSignal?.removeEventListener('abort', onParentAbort);
      }
    };
  }

  async chat(request: AIChatRequest): Promise<AIChatResponse> {
    this.assertConfigured();
    const model = request.model || this.defaultModel;
    const maxTokens = Math.min(request.maxTokens ?? this.config.maxTokens, this.config.maxTokens);
    const temperature = request.temperature ?? this.config.temperature;
    const startedAt = Date.now();

    const { signal, cleanup, wasTimedOut } = this.createTimeoutSignal(request.signal);

    try {
      const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.apiKey.trim()}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          messages: request.messages,
          max_tokens: maxTokens,
          temperature,
          stream: false
        }),
        signal
      });

      if (!response.ok) {
        throw this.mapHttpError(response.status, parseRetryAfterMs(response.headers.get('retry-after')));
      }

      const data = (await response.json()) as {
        id?: string;
        model?: string;
        choices?: Array<{
          message?: { content?: string | null };
          finish_reason?: string | null;
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };

      const content = data.choices?.[0]?.message?.content?.trim() ?? '';
      if (!content) {
        throw new AIProviderError({
          code: 'EMPTY_RESPONSE',
          provider: this.name,
          statusCode: 502,
          retryable: false,
          message: `Resposta vazia do provedor ${this.name}.`,
          userMessage: 'Não foi possível gerar uma resposta agora. Tente novamente.'
        });
      }

      const usage: AIUsage = {
        promptTokens: data.usage?.prompt_tokens ?? 0,
        completionTokens: data.usage?.completion_tokens ?? 0,
        totalTokens: data.usage?.total_tokens ?? 0
      };

      const latencyMs = Date.now() - startedAt;
      this.deps.usageController?.record({
        model: data.model || model,
        usage,
        latencyMs,
        outcome: 'success'
      });
      this.logger.info('ai.chat.success', {
        provider: this.name,
        model: data.model || model,
        latencyMs,
        totalTokens: usage.totalTokens
      });

      return {
        id: data.id || `${this.name}-${Date.now()}`,
        provider: this.name,
        model: data.model || model,
        content,
        finishReason: data.choices?.[0]?.finish_reason ?? 'stop',
        usage,
        latencyMs
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      if (err instanceof AIProviderError) {
        this.deps.usageController?.record({
          model,
          latencyMs,
          outcome: err.code === 'RATE_LIMIT' ? 'rate_limit' : 'error'
        });
        throw err;
      }
      if (request.signal?.aborted) {
        this.deps.usageController?.record({ model, latencyMs, outcome: 'aborted' });
        throw new AIProviderError({
          code: 'ABORTED',
          provider: this.name,
          statusCode: 499,
          retryable: false,
          message: 'Requisição cancelada pelo cliente.',
          userMessage: 'A geração da resposta foi cancelada.'
        });
      }
      if (wasTimedOut()) {
        this.deps.usageController?.record({ model, latencyMs, outcome: 'error' });
        throw new AIProviderError({
          code: 'TIMEOUT',
          provider: this.name,
          statusCode: 504,
          retryable: true,
          message: `Timeout após ${this.config.timeoutMs}ms em ${this.name}.`,
          userMessage: 'O assistente demorou mais que o esperado. Tente novamente.'
        });
      }
      this.deps.usageController?.record({ model, latencyMs, outcome: 'error' });
      throw new AIProviderError({
        code: 'PROVIDER_UNAVAILABLE',
        provider: this.name,
        statusCode: 503,
        retryable: true,
        message: `Falha de comunicação com ${this.name}.`,
        userMessage: 'O assistente está temporariamente indisponível. Tente novamente em instantes.',
        cause: err
      });
    } finally {
      cleanup();
    }
  }

  async *chatStream(request: AIChatRequest): AsyncGenerator<AIStreamChunk, AIChatResponse, void> {
    // Emite resposta via chat() de forma compatível com SSE e validação pós-geração
    const response = await this.chat(request);
    yield {
      delta: response.content,
      done: true,
      finishReason: response.finishReason,
      usage: response.usage,
      model: response.model,
      provider: response.provider
    };
    return response;
  }

  async listModels(signal?: AbortSignal): Promise<AIModelInfo[]> {
    this.assertConfigured();
    const { signal: effectiveSignal, cleanup } = this.createTimeoutSignal(signal);
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/models`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.config.apiKey.trim()}`
        },
        signal: effectiveSignal
      });
      if (!response.ok) {
        throw this.mapHttpError(response.status);
      }
      const data = (await response.json()) as { data?: Array<{ id: string; owned_by?: string }> };
      return (data.data ?? []).map((m) => ({
        id: m.id,
        provider: this.name,
        label: m.id,
        ownedBy: m.owned_by,
        availableOnAccount: true,
        tier: m.id === this.defaultModel ? 'primary' : 'discovered'
      }));
    } finally {
      cleanup();
    }
  }

  async checkStatus(signal?: AbortSignal): Promise<AIProviderStatus> {
    const checkedAt = new Date().toISOString();
    if (!isApiKeyConfigured(this.config.apiKey) || !this.baseUrl) {
      return {
        provider: this.name,
        configured: false,
        reachable: false,
        activeModel: this.defaultModel,
        activeModelAvailable: null,
        checkedAt,
        errorCode: 'AUTH_ERROR'
      };
    }

    try {
      const models = await this.listModels(signal);
      const found = models.some((m) => m.id === this.defaultModel);
      return {
        provider: this.name,
        configured: true,
        reachable: true,
        activeModel: this.defaultModel,
        activeModelAvailable: models.length > 0 ? found : null,
        checkedAt
      };
    } catch (err) {
      return {
        provider: this.name,
        configured: true,
        reachable: false,
        activeModel: this.defaultModel,
        activeModelAvailable: null,
        checkedAt,
        errorCode: err instanceof AIProviderError ? err.code : 'PROVIDER_UNAVAILABLE'
      };
    }
  }
}
