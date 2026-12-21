import type { EnvConfig } from '../config/env.js';
import type { SafeLogger } from '../utils/safeLogger.js';
import type { AIProvider } from './AIProvider.js';
import { AIProviderError } from './errors.js';
import { GroqProvider, type GroqProviderDeps } from './GroqProvider.js';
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
 * Permite registrar novos provedores (NVIDIA NIM, Gemini, OpenAI-compatible)
 * sem alterar os serviços consumidores.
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
  }

  register(providerName: string, builder: AIProviderBuilder): void {
    this.builders.set(providerName.toLowerCase().trim(), builder);
  }

  listSupportedProviders(): string[] {
    return [...this.builders.keys()];
  }

  create(config: EnvConfig, deps: AIProviderFactoryDeps = {}): AIProvider {
    const normalized = config.AI_PROVIDER.toLowerCase().trim();
    const builder = this.builders.get(normalized);

    if (!builder) {
      throw new AIProviderError({
        code: 'INVALID_CONFIG',
        provider: normalized,
        statusCode: 500,
        retryable: false,
        message: `Provedor de IA "${normalized}" ainda não possui adaptador ativo. Provedores registrados: ${this.listSupportedProviders().join(', ')}.`,
        userMessage: 'O provedor de inteligência artificial configurado não está disponível no momento.'
      });
    }

    return builder(config, deps);
  }
}

export const defaultAIProviderFactory = new AIProviderFactory();

export function createAIProvider(config: EnvConfig, deps: AIProviderFactoryDeps = {}): AIProvider {
  return defaultAIProviderFactory.create(config, deps);
}
