import type { AIModelInfo, AIProvider, ModelTier } from './AIProvider.js';
import { safeLogger, type SafeLogger } from '../utils/safeLogger.js';

export interface ModelCatalogEntry {
  id: string;
  provider: string;
  label: string;
  tier: Exclude<ModelTier, 'discovered'>;
  contextWindow?: number;
  notes: string;
}

/**
 * Catálogo de referência para modelos candidatos na GroqCloud.
 * IMPORTANTE: este catálogo NÃO presume que todos os modelos estejam liberados
 * na conta ou possuam gratuidade ilimitada; a disponibilidade real é sempre
 * consultada dinamicamente junto ao provedor.
 */
export const GROQ_CANDIDATE_MODELS: readonly ModelCatalogEntry[] = [
  {
    id: 'qwen/qwen3.8-27b',
    provider: 'groq',
    label: 'Qwen 3.8 27B',
    tier: 'primary',
    contextWindow: 131072,
    notes: 'Modelo inicial configurável; verificar disponibilidade e limites na conta Groq.'
  },
  {
    id: 'openai/gpt-oss-20b',
    provider: 'groq',
    label: 'OpenAI GPT-OSS 20B',
    tier: 'candidate',
    contextWindow: 131072,
    notes: 'Alternativa leve de baixa latência; consultar limites da conta.'
  },
  {
    id: 'openai/gpt-oss-120b',
    provider: 'groq',
    label: 'OpenAI GPT-OSS 120B',
    tier: 'candidate',
    contextWindow: 131072,
    notes: 'Alternativa de maior capacidade; sujeito a limites mais restritos no plano gratuito.'
  },
  {
    id: 'openai/gpt-oss-safeguard-20b',
    provider: 'groq',
    label: 'OpenAI GPT-OSS Safeguard 20B',
    tier: 'safeguard',
    contextWindow: 131072,
    notes: 'Modelo especializado para moderação e verificação de segurança.'
  }
];

export interface ModelRegistryOptions {
  cacheTtlMs?: number;
  catalog?: readonly ModelCatalogEntry[];
  logger?: SafeLogger;
  nowFn?: () => number;
}

export interface ListModelsResult {
  models: AIModelInfo[];
  source: 'live' | 'cache' | 'catalog_fallback';
  checkedAt: string;
  warning?: string;
}

interface CacheEntry {
  models: AIModelInfo[];
  fetchedAt: number;
  checkedAt: string;
}

export class ModelRegistry {
  private readonly cacheTtlMs: number;
  private readonly catalog: readonly ModelCatalogEntry[];
  private readonly logger: SafeLogger;
  private readonly nowFn: () => number;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(options: ModelRegistryOptions = {}) {
    this.cacheTtlMs = options.cacheTtlMs ?? 300_000;
    this.catalog = options.catalog ?? GROQ_CANDIDATE_MODELS;
    this.logger = options.logger ?? safeLogger;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  getCatalog(providerName?: string): ModelCatalogEntry[] {
    if (!providerName) return [...this.catalog];
    return this.catalog.filter((entry) => entry.provider === providerName);
  }

  /**
   * Consulta a disponibilidade real dos modelos na conta do provedor,
   * mesclando com o catálogo de referência sem presumir liberação prévia.
   */
  async getModels(
    provider: AIProvider,
    options: { forceRefresh?: boolean; signal?: AbortSignal } = {}
  ): Promise<ListModelsResult> {
    const now = this.nowFn();
    const cached = this.cache.get(provider.name);

    if (!options.forceRefresh && cached && now - cached.fetchedAt < this.cacheTtlMs) {
      return {
        models: cached.models,
        source: 'cache',
        checkedAt: cached.checkedAt
      };
    }

    try {
      const liveModels = await provider.listModels(options.signal);
      const merged = this.mergeWithCatalog(provider.name, liveModels);
      const checkedAt = new Date(now).toISOString();

      this.cache.set(provider.name, {
        models: merged,
        fetchedAt: now,
        checkedAt
      });

      this.logger.info('ai.models.discovered', {
        provider: provider.name,
        liveCount: liveModels.length,
        mergedCount: merged.length
      });

      return {
        models: merged,
        source: 'live',
        checkedAt
      };
    } catch (err) {
      this.logger.warn('ai.models.discovery_failed', {
        provider: provider.name,
        reason: err instanceof Error ? err.name : 'unknown'
      });

      // Fallback transparente: marca explicitamente availableOnAccount=false
      // para nunca presumir disponibilidade quando a conta não pôde ser consultada.
      const fallbackModels: AIModelInfo[] = this.getCatalog(provider.name).map((entry) => ({
        id: entry.id,
        provider: entry.provider,
        label: entry.label,
        contextWindow: entry.contextWindow,
        availableOnAccount: false,
        tier: entry.tier,
        notes: `${entry.notes} (Disponibilidade não confirmada — consulta à API falhou.)`
      }));

      return {
        models: fallbackModels,
        source: 'catalog_fallback',
        checkedAt: new Date(now).toISOString(),
        warning: 'Não foi possível consultar a disponibilidade real dos modelos na conta do provedor.'
      };
    }
  }

  async isModelAvailable(
    provider: AIProvider,
    modelId: string,
    options: { forceRefresh?: boolean; signal?: AbortSignal } = {}
  ): Promise<boolean> {
    const result = await this.getModels(provider, options);
    return result.models.some((m) => m.id === modelId && m.availableOnAccount);
  }

  resolveModel(requestedModel: string | undefined, defaultModel: string): string {
    const candidate = requestedModel?.trim();
    return candidate && candidate.length > 0 ? candidate : defaultModel;
  }

  clearCache(providerName?: string): void {
    if (providerName) {
      this.cache.delete(providerName);
    } else {
      this.cache.clear();
    }
  }

  private mergeWithCatalog(providerName: string, liveModels: AIModelInfo[]): AIModelInfo[] {
    const liveById = new Map<string, AIModelInfo>();
    for (const model of liveModels) {
      liveById.set(model.id, model);
    }

    const result: AIModelInfo[] = [];
    const seen = new Set<string>();

    for (const entry of this.getCatalog(providerName)) {
      seen.add(entry.id);
      const live = liveById.get(entry.id);
      result.push({
        id: entry.id,
        provider: providerName,
        label: entry.label,
        ownedBy: live?.ownedBy,
        contextWindow: live?.contextWindow ?? entry.contextWindow,
        maxCompletionTokens: live?.maxCompletionTokens,
        availableOnAccount: Boolean(live?.availableOnAccount),
        tier: entry.tier,
        notes: live?.availableOnAccount
          ? entry.notes
          : `${entry.notes} (Não listado como ativo nesta conta.)`
      });
    }

    for (const live of liveModels) {
      if (!seen.has(live.id)) {
        result.push({
          ...live,
          provider: providerName,
          tier: 'discovered'
        });
      }
    }

    return result;
  }
}
