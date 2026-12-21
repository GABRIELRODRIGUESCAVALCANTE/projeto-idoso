import { AIProviderError } from './errors.js';
import type { AIUsage } from './AIProvider.js';

export interface UsageLimits {
  maxRequestsPerMinute: number;
  maxTokensPerMinute: number;
}

export interface ModelUsageStats {
  requests: number;
  succeeded: number;
  failed: number;
  rateLimited: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  averageLatencyMs: number;
}

export interface UsageSummary {
  windowRequestsLastMinute: number;
  windowTokensLastMinute: number;
  limits: UsageLimits;
  totals: {
    requests: number;
    succeeded: number;
    failed: number;
    rateLimited: number;
    aborted: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  byModel: Record<string, ModelUsageStats>;
  startedAt: string;
}

interface WindowEntry {
  timestamp: number;
  tokens: number;
}

export interface RecordUsageInput {
  model: string;
  usage?: AIUsage;
  latencyMs: number;
  outcome: 'success' | 'error' | 'rate_limit' | 'aborted';
}

const ONE_MINUTE_MS = 60_000;

/**
 * Controlador de consumo e rate limiting interno da camada de IA.
 * Mantém apenas métricas técnicas agregadas (zero conteúdo clínico).
 */
export class UsageController {
  private readonly limits: UsageLimits;
  private readonly nowFn: () => number;
  private readonly startedAt: string;
  private readonly windowEntries: WindowEntry[] = [];

  private totalRequests = 0;
  private totalSucceeded = 0;
  private totalFailed = 0;
  private totalRateLimited = 0;
  private totalAborted = 0;
  private totalPromptTokens = 0;
  private totalCompletionTokens = 0;
  private totalTokens = 0;

  private readonly byModel = new Map<
    string,
    {
      requests: number;
      succeeded: number;
      failed: number;
      rateLimited: number;
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
      latencySumMs: number;
    }
  >();

  constructor(limits: UsageLimits, nowFn: () => number = () => Date.now()) {
    this.limits = limits;
    this.nowFn = nowFn;
    this.startedAt = new Date(this.nowFn()).toISOString();
  }

  private pruneWindow(now: number): void {
    const cutoff = now - ONE_MINUTE_MS;
    while (this.windowEntries.length > 0 && (this.windowEntries[0]?.timestamp ?? 0) <= cutoff) {
      this.windowEntries.shift();
    }
  }

  /**
   * Verifica preventivamente se a janela de 1 minuto comporta uma nova chamada,
   * protegendo a cota da conta antes de disparar requisições ao provedor externo.
   */
  assertWithinBudget(provider: string, estimatedTokens = 0): void {
    const now = this.nowFn();
    this.pruneWindow(now);

    const usedRequests = this.windowEntries.length;
    const usedTokens = this.windowEntries.reduce((sum, entry) => sum + entry.tokens, 0);

    if (usedRequests >= this.limits.maxRequestsPerMinute) {
      const oldest = this.windowEntries[0]?.timestamp ?? now;
      const retryAfterMs = Math.max(1000, ONE_MINUTE_MS - (now - oldest));
      throw new AIProviderError({
        code: 'RATE_LIMIT',
        provider,
        statusCode: 429,
        retryable: true,
        retryAfterMs,
        message: `Limite interno de requisições por minuto atingido (${usedRequests}/${this.limits.maxRequestsPerMinute}).`,
        userMessage:
          'Muitas perguntas foram enviadas em pouco tempo. Por favor, aguarde alguns segundos e tente novamente.'
      });
    }

    if (usedTokens + estimatedTokens > this.limits.maxTokensPerMinute && usedTokens > 0) {
      const oldest = this.windowEntries[0]?.timestamp ?? now;
      const retryAfterMs = Math.max(1000, ONE_MINUTE_MS - (now - oldest));
      throw new AIProviderError({
        code: 'RATE_LIMIT',
        provider,
        statusCode: 429,
        retryable: true,
        retryAfterMs,
        message: `Limite interno de tokens por minuto atingido (${usedTokens}/${this.limits.maxTokensPerMinute}).`,
        userMessage:
          'O limite temporário de uso do assistente foi atingido. Por favor, aguarde um instante e tente novamente.'
      });
    }
  }

  record(input: RecordUsageInput): void {
    const now = this.nowFn();
    this.pruneWindow(now);

    const promptTokens = Math.max(0, input.usage?.promptTokens ?? 0);
    const completionTokens = Math.max(0, input.usage?.completionTokens ?? 0);
    const totalTokens = Math.max(0, input.usage?.totalTokens ?? promptTokens + completionTokens);

    this.windowEntries.push({ timestamp: now, tokens: totalTokens });

    this.totalRequests += 1;
    this.totalPromptTokens += promptTokens;
    this.totalCompletionTokens += completionTokens;
    this.totalTokens += totalTokens;

    if (input.outcome === 'success') this.totalSucceeded += 1;
    else if (input.outcome === 'rate_limit') {
      this.totalFailed += 1;
      this.totalRateLimited += 1;
    } else if (input.outcome === 'aborted') {
      this.totalAborted += 1;
    } else {
      this.totalFailed += 1;
    }

    const current = this.byModel.get(input.model) ?? {
      requests: 0,
      succeeded: 0,
      failed: 0,
      rateLimited: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      latencySumMs: 0
    };

    current.requests += 1;
    current.promptTokens += promptTokens;
    current.completionTokens += completionTokens;
    current.totalTokens += totalTokens;
    current.latencySumMs += Math.max(0, input.latencyMs);

    if (input.outcome === 'success') current.succeeded += 1;
    else if (input.outcome === 'rate_limit') {
      current.failed += 1;
      current.rateLimited += 1;
    } else if (input.outcome === 'error') {
      current.failed += 1;
    }

    this.byModel.set(input.model, current);
  }

  getSummary(): UsageSummary {
    const now = this.nowFn();
    this.pruneWindow(now);

    const byModelObj: Record<string, ModelUsageStats> = {};
    for (const [model, stats] of this.byModel.entries()) {
      byModelObj[model] = {
        requests: stats.requests,
        succeeded: stats.succeeded,
        failed: stats.failed,
        rateLimited: stats.rateLimited,
        promptTokens: stats.promptTokens,
        completionTokens: stats.completionTokens,
        totalTokens: stats.totalTokens,
        averageLatencyMs: stats.requests > 0 ? Math.round(stats.latencySumMs / stats.requests) : 0
      };
    }

    return {
      windowRequestsLastMinute: this.windowEntries.length,
      windowTokensLastMinute: this.windowEntries.reduce((sum, entry) => sum + entry.tokens, 0),
      limits: { ...this.limits },
      totals: {
        requests: this.totalRequests,
        succeeded: this.totalSucceeded,
        failed: this.totalFailed,
        rateLimited: this.totalRateLimited,
        aborted: this.totalAborted,
        promptTokens: this.totalPromptTokens,
        completionTokens: this.totalCompletionTokens,
        totalTokens: this.totalTokens
      },
      byModel: byModelObj,
      startedAt: this.startedAt
    };
  }
}

export function estimateMessageTokens(messages: Array<{ content: string }>): number {
  const totalChars = messages.reduce((sum, msg) => sum + msg.content.length, 0);
  return Math.max(1, Math.ceil(totalChars / 4));
}
