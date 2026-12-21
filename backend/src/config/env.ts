import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ quiet: true });

const booleanString = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    const normalized = val.trim().toLowerCase();
    return normalized === 'true' || normalized === '1' || normalized === 'yes';
  });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  CORS_ORIGIN: z.string().default('http://localhost:5173,http://localhost:3000'),

  // Camada de IA desacoplada
  AI_PROVIDER: z
    .enum(['groq', 'nvidia-nim', 'gemini', 'openai-compatible'])
    .default('groq'),
  GROQ_API_KEY: z.string().optional().default(''),
  GROQ_BASE_URL: z
    .string()
    .url('GROQ_BASE_URL deve ser uma URL válida')
    .default('https://api.groq.com/openai/v1'),
  GROQ_MODEL: z.string().min(1).default('qwen/qwen3.8-27b'),

  // Provedor de reserva opcional (failover automático em 429/timeout/indisponibilidade)
  AI_FALLBACK_PROVIDER: z
    .enum(['', 'gemini', 'nvidia-nim', 'openai-compatible'])
    .optional()
    .default(''),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_BASE_URL: z
    .string()
    .url('GEMINI_BASE_URL deve ser uma URL válida')
    .default('https://generativelanguage.googleapis.com/v1beta/openai'),
  GEMINI_MODEL: z.string().min(1).default('gemini-2.5-flash'),
  NVIDIA_API_KEY: z.string().optional().default(''),
  NVIDIA_BASE_URL: z
    .string()
    .url('NVIDIA_BASE_URL deve ser uma URL válida')
    .default('https://integrate.api.nvidia.com/v1'),
  NVIDIA_MODEL: z.string().min(1).default('meta/llama-3.1-70b-instruct'),
  OPENAI_COMPAT_API_KEY: z.string().optional().default(''),
  OPENAI_COMPAT_BASE_URL: z.string().optional().default(''),
  OPENAI_COMPAT_MODEL: z.string().optional().default(''),

  // Controles de consumo, timeout e retry
  AI_MAX_TOKENS: z.coerce.number().int().min(64).max(4096).default(1000),
  AI_TIMEOUT: z.coerce.number().int().min(1000).max(120000).default(30000),
  AI_TEMPERATURE: z.coerce.number().min(0).max(1).default(0.2),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  AI_RETRY_BASE_DELAY_MS: z.coerce.number().int().min(50).max(10000).default(500),
  AI_MAX_RETRY_AFTER_MS: z.coerce.number().int().min(100).max(30000).default(5000),
  AI_MAX_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(1000).default(20),
  AI_MAX_TOKENS_PER_MINUTE: z.coerce.number().int().min(100).max(500000).default(6000),
  AI_MODELS_CACHE_TTL_MS: z.coerce.number().int().min(1000).max(3600000).default(300000),

  // Privacidade por padrão (LGPD)
  OUTBOUND_DATA_GUARD_STRICT: booleanString.default(true),

  // Banco de dados PostgreSQL e Sessões HttpOnly
  DATABASE_URL: z.string().optional().default(''),
  DATABASE_SSL: booleanString.default(false),
  SESSION_SECRET: z.string().optional().default(''),
  SESSION_COOKIE_NAME: z.string().min(1).default('saude_sid'),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  CONVERSATION_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  ENABLE_SWAGGER: booleanString.default(true),

  // Base RAG e Embeddings (desacoplado da Groq, pois Groq não expõe /embeddings)
  EMBEDDING_PROVIDER: z.enum(['local-hash', 'openai-compatible']).default('local-hash'),
  EMBEDDING_MODEL: z.string().min(1).default('local-ptbr-medical-384'),
  EMBEDDING_API_URL: z.string().optional().default(''),
  EMBEDDING_API_KEY: z.string().optional().default(''),
  RAG_TOP_K: z.coerce.number().int().min(1).max(10).default(4),
  RAG_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.12)
});

export type EnvConfig = z.infer<typeof envSchema>;

/**
 * Normaliza o GROQ_BASE_URL para uso interno com o groq-sdk.
 * O groq-sdk concatena `/openai/v1/...` internamente, portanto removemos
 * o sufixo `/openai/v1` caso configurado, mantendo o endpoint efetivo exato
 * `https://api.groq.com/openai/v1/...`.
 */
export function normalizeGroqSdkBaseUrl(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, '');
  return trimmed.replace(/\/openai\/v1$/i, '');
}

/**
 * Mascara qualquer segredo para uso seguro em diagnósticos técnicos.
 */
export function maskSecret(value?: string | null): string {
  if (!value || value.trim().length === 0) {
    return '[NOT_CONFIGURED]';
  }
  const clean = value.trim();
  if (clean.length <= 8) {
    return '[CONFIGURED]';
  }
  return `${clean.slice(0, 4)}***${clean.slice(-2)}`;
}

/**
 * Verifica se uma chave de API parece configurada (não vazia e não placeholder).
 */
export function isApiKeyConfigured(value?: string | null): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  const lower = trimmed.toLowerCase();
  if (
    lower.includes('sua_chave') ||
    lower.includes('your_api_key') ||
    lower === 'changeme' ||
    lower === 'placeholder'
  ) {
    return false;
  }
  return true;
}

export function loadEnvConfig(source: Record<string, string | undefined> = process.env): EnvConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Configuração de ambiente inválida: ${details}`);
  }
  return parsed.data;
}

/**
 * Retorna um resumo seguro da configuração sem jamais expor segredos ou chaves.
 */
export function getSafeConfigSummary(config: EnvConfig): Record<string, unknown> {
  return {
    nodeEnv: config.NODE_ENV,
    port: config.PORT,
    aiProvider: config.AI_PROVIDER,
    aiFallbackProvider: config.AI_FALLBACK_PROVIDER || null,
    groqBaseUrl: config.GROQ_BASE_URL,
    groqModel: config.GROQ_MODEL,
    groqApiKeyConfigured: isApiKeyConfigured(config.GROQ_API_KEY),
    groqApiKeyPreview: maskSecret(config.GROQ_API_KEY),
    aiMaxTokens: config.AI_MAX_TOKENS,
    aiTimeoutMs: config.AI_TIMEOUT,
    aiTemperature: config.AI_TEMPERATURE,
    aiMaxRetries: config.AI_MAX_RETRIES,
    aiMaxRequestsPerMinute: config.AI_MAX_REQUESTS_PER_MINUTE,
    aiMaxTokensPerMinute: config.AI_MAX_TOKENS_PER_MINUTE,
    outboundDataGuardStrict: config.OUTBOUND_DATA_GUARD_STRICT
  };
}
