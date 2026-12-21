import Groq, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
  AuthenticationError,
  BadRequestError,
  InternalServerError,
  NotFoundError,
  PermissionDeniedError,
  RateLimitError,
  UnprocessableEntityError
} from 'groq-sdk';
import { isApiKeyConfigured, normalizeGroqSdkBaseUrl } from '../config/env.js';
import { safeLogger, type SafeLogger } from '../utils/safeLogger.js';
import type {
  AIChatRequest,
  AIChatResponse,
  AIModelInfo,
  AIProvider,
  AIProviderStatus,
  AIRateLimitInfo,
  AIStreamChunk,
  AIUsage
} from './AIProvider.js';
import { AIProviderError, isAIProviderError } from './errors.js';
import { estimateMessageTokens, UsageController } from './UsageController.js';

export interface GroqProviderConfig {
  apiKey: string;
  baseUrl?: string;
  defaultModel: string;
  maxTokens: number;
  timeoutMs: number;
  temperature: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  maxRetryAfterMs: number;
}

export interface GroqProviderDeps {
  usageController?: UsageController;
  logger?: SafeLogger;
  fetch?: typeof globalThis.fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const DEFAULT_GROQ_BASE_URL = 'https://api.groq.com/openai/v1';

/**
 * Sleep cancelável por AbortSignal (evita travar retries quando o usuário cancela).
 */
export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Converte cabeçalhos Retry-After ou x-ratelimit-reset-* para milissegundos.
 */
export function parseRetryAfterMs(headers?: Headers | null): number | undefined {
  if (!headers) return undefined;

  const retryAfter = headers.get('retry-after');
  if (retryAfter) {
    const trimmed = retryAfter.trim();
    const numericSeconds = Number(trimmed);
    if (!Number.isNaN(numericSeconds) && numericSeconds >= 0) {
      return Math.round(numericSeconds * 1000);
    }

    const durationMatch = trimmed.match(/^(\d+(?:\.\d+)?)(ms|s|m)$/i);
    if (durationMatch && durationMatch[1] && durationMatch[2]) {
      const amount = Number(durationMatch[1]);
      const unit = durationMatch[2].toLowerCase();
      if (unit === 'ms') return Math.round(amount);
      if (unit === 's') return Math.round(amount * 1000);
      if (unit === 'm') return Math.round(amount * 60_000);
    }

    const parsedDate = Date.parse(trimmed);
    if (!Number.isNaN(parsedDate)) {
      return Math.max(0, parsedDate - Date.now());
    }
  }

  return undefined;
}

export function extractRateLimitInfo(headers?: Headers | null): AIRateLimitInfo | undefined {
  if (!headers) return undefined;

  const parseIntHeader = (name: string): number | undefined => {
    const raw = headers.get(name);
    if (!raw) return undefined;
    const parsed = Number.parseInt(raw, 10);
    return Number.isNaN(parsed) ? undefined : parsed;
  };

  const info: AIRateLimitInfo = {
    limitRequests: parseIntHeader('x-ratelimit-limit-requests'),
    remainingRequests: parseIntHeader('x-ratelimit-remaining-requests'),
    resetRequests: headers.get('x-ratelimit-reset-requests') ?? undefined,
    limitTokens: parseIntHeader('x-ratelimit-limit-tokens'),
    remainingTokens: parseIntHeader('x-ratelimit-remaining-tokens'),
    resetTokens: headers.get('x-ratelimit-reset-tokens') ?? undefined,
    retryAfterMs: parseRetryAfterMs(headers)
  };

  const hasAnyValue = Object.values(info).some((v) => v !== undefined);
  return hasAnyValue ? info : undefined;
}

/**
 * Remove blocos internos de raciocínio (`<think>...</think>`) caso emitidos por modelos
 * com modo de pensamento (ex.: família Qwen), garantindo que apenas a resposta final
 * chegue ao paciente.
 */
export function stripReasoningTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/**
 * Filtro incremental de streaming para omitir blocos `<think>...</think>` que possam
 * cruzar fronteiras de chunks SSE.
 */
class StreamReasoningFilter {
  private insideThink = false;
  private buffer = '';

  push(chunk: string): string {
    this.buffer += chunk;
    let output = '';

    while (this.buffer.length > 0) {
      if (this.insideThink) {
        const endIdx = this.buffer.toLowerCase().indexOf('</think>');
        if (endIdx !== -1) {
          this.buffer = this.buffer.slice(endIdx + '</think>'.length);
          this.insideThink = false;
          continue;
        }
        // Mantém somente o sufixo que pode iniciar `</think>`
        if (this.buffer.length > 8) {
          this.buffer = this.buffer.slice(-8);
        }
        break;
      } else {
        const startIdx = this.buffer.toLowerCase().indexOf('<think>');
        if (startIdx !== -1) {
          output += this.buffer.slice(0, startIdx);
          this.buffer = this.buffer.slice(startIdx + '<think>'.length);
          this.insideThink = true;
          continue;
        }

        // Verifica se o fim do buffer pode ser um prefixo parcial de `<think>`
        const partialStart = this.findPartialTagPrefix(this.buffer, '<think>');
        if (partialStart !== -1) {
          output += this.buffer.slice(0, partialStart);
          this.buffer = this.buffer.slice(partialStart);
        } else {
          output += this.buffer;
          this.buffer = '';
        }
        break;
      }
    }

    return output;
  }

  flush(): string {
    if (this.insideThink) {
      this.buffer = '';
      return '';
    }
    const rest = this.buffer;
    this.buffer = '';
    return rest;
  }

  private findPartialTagPrefix(text: string, tag: string): number {
    const lower = text.toLowerCase();
    const maxLen = Math.min(tag.length - 1, lower.length);
    for (let len = maxLen; len >= 1; len--) {
      if (lower.endsWith(tag.slice(0, len))) {
        return text.length - len;
      }
    }
    return -1;
  }
}

export class GroqProvider implements AIProvider {
  readonly name = 'groq';
  readonly defaultModel: string;

  private readonly config: GroqProviderConfig;
  private readonly sdkBaseUrl: string;
  private readonly usageController: UsageController;
  private readonly logger: SafeLogger;
  private readonly customFetch?: typeof globalThis.fetch;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
  private client: Groq | null = null;

  constructor(config: GroqProviderConfig, deps: GroqProviderDeps = {}) {
    this.config = config;
    this.defaultModel = config.defaultModel;
    this.sdkBaseUrl = normalizeGroqSdkBaseUrl(config.baseUrl ?? DEFAULT_GROQ_BASE_URL);
    this.usageController =
      deps.usageController ??
      new UsageController({
        maxRequestsPerMinute: 20,
        maxTokensPerMinute: 6000
      });
    this.logger = deps.logger ?? safeLogger;
    this.customFetch = deps.fetch;
    this.sleepFn = deps.sleep ?? abortableSleep;
  }

  getUsageController(): UsageController {
    return this.usageController;
  }

  private getClient(): Groq {
    if (!isApiKeyConfigured(this.config.apiKey)) {
      throw new AIProviderError({
        code: 'AUTH_ERROR',
        provider: this.name,
        statusCode: 401,
        retryable: false,
        message: 'GROQ_API_KEY não configurada no servidor.',
        userMessage: 'O serviço de inteligência artificial não está configurado no momento.'
      });
    }

    if (!this.client) {
      this.client = new Groq({
        apiKey: this.config.apiKey.trim(),
        baseURL: this.sdkBaseUrl,
        // Retries controlados exclusivamente pela nossa camada para respeitar
        // AbortSignal, rate-limit budget, logs sanitizados e limite de espera em 429.
        maxRetries: 0,
        timeout: this.config.timeoutMs,
        fetch: this.customFetch
      });
    }

    return this.client;
  }

  private validateRequest(request: AIChatRequest): {
    model: string;
    maxTokens: number;
    temperature: number;
    estimatedPromptTokens: number;
  } {
    if (!Array.isArray(request.messages) || request.messages.length === 0) {
      throw new AIProviderError({
        code: 'INVALID_REQUEST',
        provider: this.name,
        statusCode: 400,
        retryable: false,
        message: 'A requisição para a IA deve conter ao menos uma mensagem.',
        userMessage: 'Não foi possível processar sua mensagem. Tente novamente.'
      });
    }

    const hasEmptyContent = request.messages.some(
      (m) => typeof m.content !== 'string' || m.content.trim().length === 0
    );
    if (hasEmptyContent) {
      throw new AIProviderError({
        code: 'INVALID_REQUEST',
        provider: this.name,
        statusCode: 400,
        retryable: false,
        message: 'Mensagens com conteúdo vazio não são permitidas.',
        userMessage: 'Por favor, digite sua pergunta antes de enviar.'
      });
    }

    const model = request.model?.trim() || this.defaultModel;
    const requestedMax = request.maxTokens ?? this.config.maxTokens;
    // Teto rígido configurado em AI_MAX_TOKENS para evitar estouro de consumo
    const maxTokens = Math.max(1, Math.min(requestedMax, this.config.maxTokens));
    const temperature =
      request.temperature !== undefined
        ? Math.min(1, Math.max(0, request.temperature))
        : this.config.temperature;

    const estimatedPromptTokens = estimateMessageTokens(request.messages);
    return { model, maxTokens, temperature, estimatedPromptTokens };
  }

  private createAttemptSignal(externalSignal?: AbortSignal): {
    signal: AbortSignal;
    wasTimedOut: () => boolean;
    cleanup: () => void;
  } {
    const controller = new AbortController();
    let timedOut = false;

    const onExternalAbort = () => {
      controller.abort(externalSignal?.reason);
    };

    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort(externalSignal.reason);
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error('AI_REQUEST_TIMEOUT'));
    }, this.config.timeoutMs);

    return {
      signal: controller.signal,
      wasTimedOut: () => timedOut,
      cleanup: () => {
        clearTimeout(timer);
        externalSignal?.removeEventListener('abort', onExternalAbort);
      }
    };
  }

  private mapError(err: unknown, externalSignal?: AbortSignal, timedOut = false): AIProviderError {
    if (isAIProviderError(err)) {
      return err;
    }

    if (externalSignal?.aborted) {
      return new AIProviderError({
        code: 'ABORTED',
        provider: this.name,
        retryable: false,
        message: 'Requisição cancelada pelo chamador.',
        userMessage: 'A geração da resposta foi cancelada.',
        cause: err
      });
    }

    if (timedOut || err instanceof APIConnectionTimeoutError) {
      return new AIProviderError({
        code: 'TIMEOUT',
        provider: this.name,
        statusCode: 504,
        retryable: true,
        message: `Tempo limite excedido ao aguardar resposta do provedor (${this.config.timeoutMs}ms).`,
        userMessage:
          'O assistente demorou mais do que o esperado para responder. Por favor, tente novamente em instantes.',
        cause: err
      });
    }

    if (err instanceof APIUserAbortError || (err instanceof Error && err.name === 'AbortError')) {
      return new AIProviderError({
        code: 'ABORTED',
        provider: this.name,
        retryable: false,
        message: 'Requisição abortada.',
        userMessage: 'A geração da resposta foi cancelada.',
        cause: err
      });
    }

    if (err instanceof AuthenticationError || err instanceof PermissionDeniedError) {
      return new AIProviderError({
        code: 'AUTH_ERROR',
        provider: this.name,
        statusCode: err.status ?? 401,
        retryable: false,
        message: `Falha de autenticação ou permissão na API Groq (HTTP ${err.status ?? 401}).`,
        userMessage: 'O serviço de inteligência artificial está temporariamente indisponível por configuração.',
        cause: err
      });
    }

    if (err instanceof RateLimitError) {
      const retryAfterMs = parseRetryAfterMs(err.headers) ?? this.config.retryBaseDelayMs * 2;
      return new AIProviderError({
        code: 'RATE_LIMIT',
        provider: this.name,
        statusCode: 429,
        retryable: true,
        retryAfterMs,
        message: `Limite de requisições da GroqCloud atingido (HTTP 429, retryAfterMs=${retryAfterMs}).`,
        userMessage:
          'O serviço atingiu o limite temporário de perguntas. Aguarde alguns instantes e tente novamente.',
        cause: err
      });
    }

    if (err instanceof NotFoundError) {
      return new AIProviderError({
        code: 'MODEL_UNAVAILABLE',
        provider: this.name,
        statusCode: 404,
        retryable: false,
        message: 'Modelo solicitado não encontrado ou não liberado nesta conta Groq (HTTP 404).',
        userMessage: 'O modelo de inteligência artificial configurado não está disponível no momento.',
        cause: err
      });
    }

    if (err instanceof BadRequestError || err instanceof UnprocessableEntityError) {
      const rawMessage = err.message || '';
      const isModelIssue = /model.*(not found|decommissioned|does not exist|not supported)/i.test(
        rawMessage
      );
      return new AIProviderError({
        code: isModelIssue ? 'MODEL_UNAVAILABLE' : 'INVALID_REQUEST',
        provider: this.name,
        statusCode: err.status ?? 400,
        retryable: false,
        message: isModelIssue
          ? `Modelo incompatível ou descontinuado na GroqCloud (HTTP ${err.status ?? 400}).`
          : `Requisição rejeitada pelo provedor de IA (HTTP ${err.status ?? 400}).`,
        userMessage: isModelIssue
          ? 'O modelo de inteligência artificial configurado não está disponível no momento.'
          : 'Não foi possível processar sua pergunta no momento. Tente reformulá-la.',
        cause: err
      });
    }

    if (err instanceof InternalServerError) {
      return new AIProviderError({
        code: 'PROVIDER_UNAVAILABLE',
        provider: this.name,
        statusCode: err.status ?? 503,
        retryable: true,
        message: `Erro transitório no servidor GroqCloud (HTTP ${err.status ?? 503}).`,
        userMessage:
          'O serviço de inteligência artificial passa por instabilidade momentânea. Tente novamente em instantes.',
        cause: err
      });
    }

    if (err instanceof APIConnectionError) {
      return new AIProviderError({
        code: 'PROVIDER_UNAVAILABLE',
        provider: this.name,
        statusCode: 503,
        retryable: true,
        message: 'Falha de conexão de rede com a GroqCloud.',
        userMessage:
          'Não foi possível conectar ao assistente no momento. Verifique a conexão e tente novamente.',
        cause: err
      });
    }

    if (err instanceof APIError) {
      const status = err.status ?? 500;
      const retryable = status === 408 || status === 429 || status >= 500;
      return new AIProviderError({
        code: status === 429 ? 'RATE_LIMIT' : retryable ? 'PROVIDER_UNAVAILABLE' : 'UNKNOWN_ERROR',
        provider: this.name,
        statusCode: status,
        retryable,
        retryAfterMs: status === 429 ? parseRetryAfterMs(err.headers) : undefined,
        message: `Erro retornado pela GroqCloud (HTTP ${status}).`,
        userMessage: 'Não foi possível gerar a resposta agora. Por favor, tente novamente em instantes.',
        cause: err
      });
    }

    return new AIProviderError({
      code: 'UNKNOWN_ERROR',
      provider: this.name,
      retryable: false,
      message: 'Erro inesperado durante chamada à camada de IA.',
      userMessage: 'Ocorreu um erro inesperado ao processar sua pergunta. Por favor, tente novamente.',
      cause: err
    });
  }

  private computeRetryDelayMs(error: AIProviderError, attempt: number): number | null {
    if (!error.retryable || attempt >= this.config.maxRetries) {
      return null;
    }

    if (error.code === 'RATE_LIMIT') {
      const retryAfter = error.retryAfterMs ?? this.config.retryBaseDelayMs * 2 ** attempt;
      // Não bloqueia a requisição HTTP por tempos excessivos; devolve 429 amigável ao cliente
      if (retryAfter > this.config.maxRetryAfterMs) {
        return null;
      }
      return retryAfter;
    }

    return this.config.retryBaseDelayMs * 2 ** attempt;
  }

  async chat(request: AIChatRequest): Promise<AIChatResponse> {
    if (request.signal?.aborted) {
      throw new AIProviderError({
        code: 'ABORTED',
        provider: this.name,
        retryable: false,
        message: 'Requisição cancelada antes do envio.',
        userMessage: 'A geração da resposta foi cancelada.'
      });
    }

    const { model, maxTokens, temperature, estimatedPromptTokens } = this.validateRequest(request);
    this.usageController.assertWithinBudget(this.name, estimatedPromptTokens);

    const client = this.getClient();
    const startedAt = Date.now();
    let lastError: AIProviderError | null = null;

    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      const attemptControl = this.createAttemptSignal(request.signal);

      try {
        this.logger.info('ai.chat.request', {
          provider: this.name,
          model,
          attempt: attempt + 1,
          messageCount: request.messages.length,
          maxTokens,
          requestId: request.requestId
        });

        const { data, response } = await client.chat.completions
          .create(
            {
              model,
              messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
              max_tokens: maxTokens,
              temperature,
              stream: false
            },
            {
              signal: attemptControl.signal,
              timeout: this.config.timeoutMs
            }
          )
          .withResponse();

        const rawContent = data.choices[0]?.message?.content ?? '';
        const cleanedContent = stripReasoningTags(rawContent);

        if (!cleanedContent) {
          throw new AIProviderError({
            code: 'EMPTY_RESPONSE',
            provider: this.name,
            statusCode: 502,
            retryable: true,
            message: 'O provedor retornou resposta vazia.',
            userMessage:
              'Não consegui formular uma resposta agora. Por favor, tente perguntar novamente.'
          });
        }

        const usage: AIUsage = {
          promptTokens: data.usage?.prompt_tokens ?? estimatedPromptTokens,
          completionTokens:
            data.usage?.completion_tokens ?? Math.max(1, Math.ceil(cleanedContent.length / 4)),
          totalTokens:
            data.usage?.total_tokens ??
            (data.usage?.prompt_tokens ?? estimatedPromptTokens) +
              (data.usage?.completion_tokens ?? Math.max(1, Math.ceil(cleanedContent.length / 4)))
        };

        const latencyMs = Date.now() - startedAt;
        const rateLimit = extractRateLimitInfo(response.headers);

        this.usageController.record({
          model: data.model || model,
          usage,
          latencyMs,
          outcome: 'success'
        });

        this.logger.info('ai.chat.success', {
          provider: this.name,
          model: data.model || model,
          latencyMs,
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
          totalTokens: usage.totalTokens,
          remainingRequests: rateLimit?.remainingRequests,
          remainingTokens: rateLimit?.remainingTokens,
          requestId: request.requestId
        });

        return {
          id: data.id,
          provider: this.name,
          model: data.model || model,
          content: cleanedContent,
          finishReason: data.choices[0]?.finish_reason ?? null,
          usage,
          latencyMs,
          rateLimit
        };
      } catch (err) {
        const mapped = this.mapError(err, request.signal, attemptControl.wasTimedOut());
        lastError = mapped;

        const retryDelayMs = this.computeRetryDelayMs(mapped, attempt);
        if (retryDelayMs !== null && !request.signal?.aborted) {
          this.logger.warn('ai.chat.retry', {
            provider: this.name,
            model,
            attempt: attempt + 1,
            errorCode: mapped.code,
            statusCode: mapped.statusCode,
            retryDelayMs,
            requestId: request.requestId
          });

          try {
            await this.sleepFn(retryDelayMs, request.signal);
            continue;
          } catch {
            lastError = this.mapError(new DOMException('Aborted', 'AbortError'), request.signal);
            break;
          }
        }

        break;
      } finally {
        attemptControl.cleanup();
      }
    }

    const finalError =
      lastError ??
      new AIProviderError({
        code: 'UNKNOWN_ERROR',
        provider: this.name,
        message: 'Falha desconhecida na chamada de chat.',
        userMessage: 'Não foi possível obter resposta no momento. Tente novamente.'
      });

    const latencyMs = Date.now() - startedAt;
    this.usageController.record({
      model,
      latencyMs,
      outcome:
        finalError.code === 'RATE_LIMIT'
          ? 'rate_limit'
          : finalError.code === 'ABORTED'
            ? 'aborted'
            : 'error'
    });

    this.logger.error('ai.chat.failure', {
      provider: this.name,
      model,
      errorCode: finalError.code,
      statusCode: finalError.statusCode,
      latencyMs,
      requestId: request.requestId
    });

    throw finalError;
  }

  async *chatStream(request: AIChatRequest): AsyncGenerator<AIStreamChunk, AIChatResponse, void> {
    if (request.signal?.aborted) {
      throw new AIProviderError({
        code: 'ABORTED',
        provider: this.name,
        retryable: false,
        message: 'Streaming cancelado antes do envio.',
        userMessage: 'A geração da resposta foi cancelada.'
      });
    }

    const { model, maxTokens, temperature, estimatedPromptTokens } = this.validateRequest(request);
    this.usageController.assertWithinBudget(this.name, estimatedPromptTokens);

    const client = this.getClient();
    const startedAt = Date.now();
    let streamResult: Awaited<
      ReturnType<ReturnType<typeof client.chat.completions.create>['withResponse']>
    > | null = null;
    let activeAttemptControl: ReturnType<GroqProvider['createAttemptSignal']> | null = null;
    let lastError: AIProviderError | null = null;

    // Retries apenas para estabelecer a conexão inicial do stream (antes de emitir tokens)
    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      const attemptControl = this.createAttemptSignal(request.signal);
      try {
        this.logger.info('ai.stream.request', {
          provider: this.name,
          model,
          attempt: attempt + 1,
          messageCount: request.messages.length,
          maxTokens,
          requestId: request.requestId
        });

        streamResult = await client.chat.completions
          .create(
            {
              model,
              messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
              max_tokens: maxTokens,
              temperature,
              stream: true
            },
            {
              signal: attemptControl.signal,
              timeout: this.config.timeoutMs
            }
          )
          .withResponse();

        activeAttemptControl = attemptControl;
        break;
      } catch (err) {
        const mapped = this.mapError(err, request.signal, attemptControl.wasTimedOut());
        attemptControl.cleanup();
        lastError = mapped;

        const retryDelayMs = this.computeRetryDelayMs(mapped, attempt);
        if (retryDelayMs !== null && !request.signal?.aborted) {
          this.logger.warn('ai.stream.retry', {
            provider: this.name,
            model,
            attempt: attempt + 1,
            errorCode: mapped.code,
            retryDelayMs,
            requestId: request.requestId
          });
          try {
            await this.sleepFn(retryDelayMs, request.signal);
            continue;
          } catch {
            lastError = this.mapError(new DOMException('Aborted', 'AbortError'), request.signal);
            break;
          }
        }
        break;
      }
    }

    if (!streamResult || !activeAttemptControl) {
      const finalError =
        lastError ??
        new AIProviderError({
          code: 'PROVIDER_UNAVAILABLE',
          provider: this.name,
          message: 'Não foi possível iniciar o streaming com a GroqCloud.',
          userMessage: 'Não foi possível iniciar a resposta agora. Tente novamente.'
        });

      this.usageController.record({
        model,
        latencyMs: Date.now() - startedAt,
        outcome:
          finalError.code === 'RATE_LIMIT'
            ? 'rate_limit'
            : finalError.code === 'ABORTED'
              ? 'aborted'
              : 'error'
      });
      throw finalError;
    }

    const rateLimit = extractRateLimitInfo(streamResult.response.headers);
    const filter = new StreamReasoningFilter();
    let fullContent = '';
    let responseId = `stream_${Date.now()}`;
    let resolvedModel = model;
    let finishReason: string | null = null;
    let reportedUsage: AIUsage | undefined;

    try {
      const asyncStream = streamResult.data as AsyncIterable<{
        id?: string;
        model?: string;
        choices?: Array<{
          delta?: { content?: string | null };
          finish_reason?: string | null;
        }>;
        x_groq?: {
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
          };
        };
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      }>;

      for await (const part of asyncStream) {
        if (request.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        if (part.id) responseId = part.id;
        if (part.model) resolvedModel = part.model;

        const choice = part.choices?.[0];
        if (choice?.finish_reason) {
          finishReason = choice.finish_reason;
        }

        const rawDelta = choice?.delta?.content ?? '';
        if (rawDelta) {
          const safeDelta = filter.push(rawDelta);
          if (safeDelta) {
            fullContent += safeDelta;
            yield {
              delta: safeDelta,
              done: false,
              model: resolvedModel,
              provider: this.name
            };
          }
        }

        const rawUsage = part.x_groq?.usage ?? part.usage;
        if (rawUsage) {
          reportedUsage = {
            promptTokens: rawUsage.prompt_tokens ?? estimatedPromptTokens,
            completionTokens: rawUsage.completion_tokens ?? 0,
            totalTokens:
              rawUsage.total_tokens ??
              (rawUsage.prompt_tokens ?? estimatedPromptTokens) + (rawUsage.completion_tokens ?? 0)
          };
        }
      }

      const trailing = filter.flush();
      if (trailing) {
        fullContent += trailing;
        yield {
          delta: trailing,
          done: false,
          model: resolvedModel,
          provider: this.name
        };
      }

      const cleanedFinal = fullContent.trim();
      if (!cleanedFinal) {
        throw new AIProviderError({
          code: 'EMPTY_RESPONSE',
          provider: this.name,
          statusCode: 502,
          retryable: false,
          message: 'Streaming finalizado sem conteúdo textual.',
          userMessage: 'Não consegui formular uma resposta agora. Por favor, tente novamente.'
        });
      }

      const usage: AIUsage = reportedUsage ?? {
        promptTokens: estimatedPromptTokens,
        completionTokens: Math.max(1, Math.ceil(cleanedFinal.length / 4)),
        totalTokens: estimatedPromptTokens + Math.max(1, Math.ceil(cleanedFinal.length / 4))
      };

      const latencyMs = Date.now() - startedAt;

      this.usageController.record({
        model: resolvedModel,
        usage,
        latencyMs,
        outcome: 'success'
      });

      this.logger.info('ai.stream.success', {
        provider: this.name,
        model: resolvedModel,
        latencyMs,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        totalTokens: usage.totalTokens,
        requestId: request.requestId
      });

      yield {
        delta: '',
        done: true,
        finishReason,
        usage,
        model: resolvedModel,
        provider: this.name
      };

      return {
        id: responseId,
        provider: this.name,
        model: resolvedModel,
        content: cleanedFinal,
        finishReason,
        usage,
        latencyMs,
        rateLimit
      };
    } catch (err) {
      const mapped = this.mapError(err, request.signal, activeAttemptControl.wasTimedOut());
      this.usageController.record({
        model: resolvedModel,
        latencyMs: Date.now() - startedAt,
        outcome:
          mapped.code === 'RATE_LIMIT'
            ? 'rate_limit'
            : mapped.code === 'ABORTED'
              ? 'aborted'
              : 'error'
      });

      this.logger.error('ai.stream.failure', {
        provider: this.name,
        model: resolvedModel,
        errorCode: mapped.code,
        statusCode: mapped.statusCode,
        requestId: request.requestId
      });

      throw mapped;
    } finally {
      activeAttemptControl.cleanup();
    }
  }

  async listModels(signal?: AbortSignal): Promise<AIModelInfo[]> {
    const client = this.getClient();
    const attemptControl = this.createAttemptSignal(signal);

    try {
      const response = await client.models.list({
        signal: attemptControl.signal,
        timeout: Math.min(this.config.timeoutMs, 15_000)
      });

      const items = Array.isArray(response.data) ? response.data : [];

      return items.map((item) => {
        const extended = item as unknown as {
          id: string;
          owned_by?: string;
          active?: boolean;
          context_window?: number;
          max_completion_tokens?: number;
        };
        return {
          id: extended.id,
          provider: this.name,
          label: extended.id,
          ownedBy: extended.owned_by,
          contextWindow: extended.context_window,
          maxCompletionTokens: extended.max_completion_tokens,
          availableOnAccount: extended.active !== false,
          tier: 'discovered'
        };
      });
    } catch (err) {
      throw this.mapError(err, signal, attemptControl.wasTimedOut());
    } finally {
      attemptControl.cleanup();
    }
  }

  async checkStatus(signal?: AbortSignal): Promise<AIProviderStatus> {
    const checkedAt = new Date().toISOString();
    const configured = isApiKeyConfigured(this.config.apiKey);

    if (!configured) {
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
      const activeModelAvailable = models.some(
        (m) => m.id === this.defaultModel && m.availableOnAccount
      );

      return {
        provider: this.name,
        configured: true,
        reachable: true,
        activeModel: this.defaultModel,
        activeModelAvailable,
        checkedAt
      };
    } catch (err) {
      const mapped = this.mapError(err, signal);
      return {
        provider: this.name,
        configured: true,
        reachable: false,
        activeModel: this.defaultModel,
        activeModelAvailable: null,
        checkedAt,
        errorCode: mapped.code
      };
    }
  }
}
