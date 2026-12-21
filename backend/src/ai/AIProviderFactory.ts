import { isApiKeyConfigured, type EnvConfig } from '../config/env.js';
import type { SafeLogger } from '../utils/safeLogger.js';
import type { AIProvider } from './AIProvider.js';
import { AIProviderError } from './errors.js';
import { FallbackAIProvider } from './FallbackAIProvider.js';
import { GroqProvider, type GroqProviderDeps } from './GroqProvider.js';
import { OpenAICompatibleProvider } from './OpenAICompatibleProvider.js';
import { UsageController } from './UsageController.js';

export type AIProviderBuilder = (
  config: EnvConfig,
  deps: AIProviderFactoryDeps
) => AIProvider;

export interface AIProviderFactoryDeps {
  usageController?: UsageController;
  logger?: SafeLogger;
  fetch?: typeof globalThis.fetch;
  sleep?: GroqProviderDeps['sleep'];
}

/**
 * Fábrica desacoplada de provedores de IA.
 * Suporta GroqCloud como padrão, além de Gemini, NVIDIA NIM e OpenAI-compatible
 * (tanto como provedor principal quanto como reserva de failover automático).
 */
export class AIProviderFactory {
  private readonly builders = new Map<string, AIProviderBuilder>();

  constructor() {
    this.register('groq', (config, deps) => {
      const usageController =
        deps.usageController ??
        new UsageController({
          maxRequestsPerMinute: config.AI_MAX_REQUESTS_PER_MINUTE,
          maxTokensPerMinute: config.AI_MAX_TOKENS_PER_MINUTE
        });

      return new GroqProvider(
        {
          apiKey: config.GROQ_API_KEY,
          baseUrl: config.GROQ_BASE_URL,
          defaultModel: config.GROQ_MODEL,
          maxTokens: config.AI_MAX_TOKENS,
          timeoutMs: config.AI_TIMEOUT,
          temperature: config.AI_TEMPERATURE,
          maxRetries: config.AI_MAX_RETRIES,
          retryBaseDelayMs: config.AI_RETRY_BASE_DELAY_MS,
          maxRetryAfterMs: config.AI_MAX_RETRY_AFTER_MS
        },
        {
          usageController,
          logger: deps.logger,
          fetch: deps.fetch,
          sleep: deps.sleep
        }
      );
    });

    this.register('gemini', (config, deps) =>
      new OpenAICompatibleProvider(
        {
          providerName: 'gemini',
          apiKey: config.GEMINI_API_KEY,
          baseUrl: config.GEMINI_BASE_URL,
          defaultModel: config.GEMINI_MODEL,
          maxTokens: config.AI_MAX_TOKENS,
          timeoutMs: config.AI_TIMEOUT,
          temperature: config.AI_TEMPERATURE
        },
        {
          usageController: deps.usageController,
          logger: deps.logger,
          fetch: deps.fetch
        }
      )
    );

    this.register('nvidia-nim', (config, deps) =>
      new OpenAICompatibleProvider(
        {
          providerName: 'nvidia-nim',
          apiKey: config.NVIDIA_API_KEY,
          baseUrl: config.NVIDIA_BASE_URL,
          defaultModel: config.NVIDIA_MODEL,
          maxTokens: config.AI_MAX_TOKENS,
          timeoutMs: config.AI_TIMEOUT,
          temperature: config.AI_TEMPERATURE
        },
        {
          usageController: deps.usageController,
          logger: deps.logger,
          fetch: deps.fetch
        }
      )
    );

    this.register('openai-compatible', (config, deps) =>
      new OpenAICompatibleProvider(
        {
          providerName: 'openai-compatible',
          apiKey: config.OPENAI_COMPAT_API_KEY,
          baseUrl: config.OPENAI_COMPAT_BASE_URL,
          defaultModel: config.OPENAI_COMPAT_MODEL || 'default',
          maxTokens: config.AI_MAX_TOKENS,
          timeoutMs: config.AI_TIMEOUT,
          temperature: config.AI_TEMPERATURE
        },
        {
          usageController: deps.usageController,
          logger: deps.logger,
          fetch: deps.fetch
        }
      )
    );
  }

  register(providerName: string, builder: AIProviderBuilder): void {
    this.builders.set(providerName.toLowerCase().trim(), builder);
  }

  listSupportedProviders(): string[] {
    return [...this.builders.keys()];
  }

  private buildNamed(
    providerName: string,
    config: EnvConfig,
    deps: AIProviderFactoryDeps
  ): AIProvider {
    const normalized = providerName.toLowerCase().trim();
    const builder = this.builders.get(normalized);

    if (!builder) {
      throw new AIProviderError({
        code: 'INVALID_CONFIG',
        provider: normalized,
        statusCode: 500,
        retryable: false,
        message: `Provedor de IA "${normalized}" ainda não possui adaptador ativo. Provedores registrados: ${this.listSupportedProviders().join(', ')}.`,
        userMessage:
          'O provedor de inteligência artificial configurado não está disponível no momento.'
      });
    }

    return builder(config, deps);
  }

  private isFallbackKeyConfigured(fallbackName: string, config: EnvConfig): boolean {
    if (fallbackName === 'gemini') return isApiKeyConfigured(config.GEMINI_API_KEY);
    if (fallbackName === 'nvidia-nim') return isApiKeyConfigured(config.NVIDIA_API_KEY);
    if (fallbackName === 'openai-compatible') {
      return (
        isApiKeyConfigured(config.OPENAI_COMPAT_API_KEY) &&
        Boolean(config.OPENAI_COMPAT_BASE_URL.trim())
      );
    }
    return false;
  }

  create(config: EnvConfig, deps: AIProviderFactoryDeps = {}): AIProvider {
    const primaryName = config.AI_PROVIDER.toLowerCase().trim();
    const primary = this.buildNamed(primaryName, config, deps);

    const fallbackName = config.AI_FALLBACK_PROVIDER?.toLowerCase().trim() ?? '';
    if (
      fallbackName &&
      fallbackName !== primaryName &&
      this.builders.has(fallbackName) &&
      this.isFallbackKeyConfigured(fallbackName, config)
    ) {
      const fallback = this.buildNamed(fallbackName, config, deps);
      return new FallbackAIProvider(primary, fallback, deps.logger);
    }

    return primary;
  }
}

export const defaultAIProviderFactory = new AIProviderFactory();

export function createAIProvider(config: EnvConfig, deps: AIProviderFactoryDeps = {}): AIProvider {
  return defaultAIProviderFactory.create(config, deps);
}
