import { describe, expect, it, vi } from 'vitest';
import {
  AIProviderError,
  AIProviderFactory,
  ModelRegistry,
  type AIModelInfo,
  type AIProvider
} from '../../src/ai/index.js';
import { loadEnvConfig, type EnvConfig } from '../../src/config/env.js';
import { SafeLogger } from '../../src/utils/safeLogger.js';

function createStubProvider(models: AIModelInfo[], shouldFail = false): AIProvider {
  return {
    name: 'groq',
    defaultModel: 'qwen/qwen3.8-27b',
    chat: vi.fn(),
    chatStream: vi.fn(),
    listModels: vi.fn(async () => {
      if (shouldFail) {
        throw new Error('Network down');
      }
      return models;
    }),
    checkStatus: vi.fn()
  };
}

describe('ModelRegistry & AIProviderFactory', () => {
  it('mescla catálogo com modelos realmente disponíveis na conta e aplica cache', async () => {
    let now = 1_000_000;
    const provider = createStubProvider([
      {
        id: 'openai/gpt-oss-20b',
        provider: 'groq',
        label: 'openai/gpt-oss-20b',
        ownedBy: 'OpenAI',
        availableOnAccount: true,
        tier: 'discovered'
      },
      {
        id: 'llama-3.3-70b-versatile',
        provider: 'groq',
        label: 'llama-3.3-70b-versatile',
        availableOnAccount: true,
        tier: 'discovered'
      }
    ]);

    const registry = new ModelRegistry({
      cacheTtlMs: 60_000,
      logger: new SafeLogger(() => {}),
      nowFn: () => now
    });

    const first = await registry.getModels(provider);
    expect(first.source).toBe('live');

    const qwen = first.models.find((m) => m.id === 'qwen/qwen3.8-27b');
    const gpt20b = first.models.find((m) => m.id === 'openai/gpt-oss-20b');
    const llama = first.models.find((m) => m.id === 'llama-3.3-70b-versatile');

    expect(qwen?.availableOnAccount).toBe(false);
    expect(gpt20b?.availableOnAccount).toBe(true);
    expect(llama?.tier).toBe('discovered');

    // Segunda chamada dentro do TTL usa cache
    const second = await registry.getModels(provider);
    expect(second.source).toBe('cache');
    expect(provider.listModels).toHaveBeenCalledTimes(1);

    // Após expirar TTL, consulta novamente
    now += 61_000;
    const third = await registry.getModels(provider);
    expect(third.source).toBe('live');
    expect(provider.listModels).toHaveBeenCalledTimes(2);
  });

  it('marca todos os modelos como não confirmados se consulta à API falhar (nunca presume liberação)', async () => {
    const provider = createStubProvider([], true);
    const registry = new ModelRegistry({ logger: new SafeLogger(() => {}) });

    const res = await registry.getModels(provider);
    expect(res.source).toBe('catalog_fallback');
    expect(res.warning).toBeTruthy();
    expect(res.models.every((m) => m.availableOnAccount === false)).toBe(true);
  });

  it('cria GroqProvider via AIProviderFactory e permite registrar novos provedores futuros', () => {
    const factory = new AIProviderFactory();
    const env = loadEnvConfig({
      AI_PROVIDER: 'groq',
      GROQ_MODEL: 'openai/gpt-oss-20b'
    });

    const groq = factory.create(env);
    expect(groq.name).toBe('groq');
    expect(groq.defaultModel).toBe('openai/gpt-oss-20b');

    // Adaptadores built-in alternativos (Gemini e NVIDIA NIM)
    const geminiEnv = loadEnvConfig({ AI_PROVIDER: 'gemini' });
    expect(factory.create(geminiEnv).name).toBe('gemini');

    const nvidiaEnv = loadEnvConfig({ AI_PROVIDER: 'nvidia-nim' });
    expect(factory.create(nvidiaEnv).name).toBe('nvidia-nim');

    // Provedor não registrado gera erro tipado
    expect(() =>
      factory.create({ ...env, AI_PROVIDER: 'nao-registrado' as EnvConfig['AI_PROVIDER'] })
    ).toThrow(AIProviderError);

    // Registro plugável de provedor customizado
    const customStub = { ...createStubProvider([]), name: 'custom-clinical' };
    factory.register('custom-clinical', () => customStub);
    expect(
      factory.create({ ...env, AI_PROVIDER: 'custom-clinical' as EnvConfig['AI_PROVIDER'] }).name
    ).toBe('custom-clinical');
  });
});
