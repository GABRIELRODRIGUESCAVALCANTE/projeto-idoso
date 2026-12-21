import { describe, expect, it, vi } from 'vitest';
import {
  AIProviderError,
  AIProviderFactory,
  FallbackAIProvider,
  type AIChatResponse,
  type AIProvider
} from '../../src/ai/index.js';
import { loadEnvConfig } from '../../src/config/env.js';
import {
  GuardedAIProvider,
  OutboundDataBlockedError,
  OutboundDataGuard
} from '../../src/security/OutboundDataGuard.js';
import { SafeLogger } from '../../src/utils/safeLogger.js';

function createMockProvider(
  name: string,
  model: string,
  chatImpl: AIProvider['chat']
): AIProvider {
  return {
    name,
    defaultModel: model,
    chat: vi.fn(chatImpl),
    chatStream: vi.fn(async function* (req) {
      const res = await chatImpl(req);
      yield { delta: res.content, done: true, model: res.model, provider: res.provider };
      return res;
    }),
    listModels: vi.fn(async () => []),
    checkStatus: vi.fn(async () => ({
      provider: name,
      configured: true,
      reachable: true,
      activeModel: model,
      activeModelAvailable: true,
      checkedAt: new Date().toISOString()
    }))
  };
}

const OK_RESPONSE: AIChatResponse = {
  id: 'fb-1',
  provider: 'gemini',
  model: 'gemini-2.5-flash',
  content: 'Explicação educativa entregue pelo provedor reserva.',
  finishReason: 'stop',
  usage: { promptTokens: 15, completionTokens: 20, totalTokens: 35 },
  latencyMs: 25
};

describe('Fase 5b — FallbackAIProvider e OutboundDataGuard nos dois provedores', () => {
  it('aciona automaticamente o provedor reserva quando o primário retorna RATE_LIMIT (429) ou TIMEOUT', async () => {
    const primary = createMockProvider('groq', 'qwen/qwen3.8-27b', async () => {
      throw new AIProviderError({
        code: 'RATE_LIMIT',
        provider: 'groq',
        statusCode: 429,
        retryable: true,
        message: '429',
        userMessage: 'Limite atingido'
      });
    });
    const fallback = createMockProvider('gemini', 'gemini-2.5-flash', async () => OK_RESPONSE);
    const provider = new FallbackAIProvider(primary, fallback, new SafeLogger(() => {}));

    const res = await provider.chat({
      messages: [{ role: 'user', content: 'O que é gripe?' }]
    });

    expect(res.provider).toBe('gemini');
    expect(res.model).toBe('gemini-2.5-flash');
    expect(primary.chat).toHaveBeenCalledTimes(1);
    expect(fallback.chat).toHaveBeenCalledTimes(1);
  });

  it('não aciona o provedor reserva quando o usuário cancela (ABORTED)', async () => {
    const primary = createMockProvider('groq', 'qwen/qwen3.8-27b', async () => {
      throw new AIProviderError({
        code: 'ABORTED',
        provider: 'groq',
        statusCode: 499,
        retryable: false,
        message: 'aborted',
        userMessage: 'Cancelado'
      });
    });
    const fallback = createMockProvider('gemini', 'gemini-2.5-flash', async () => OK_RESPONSE);
    const provider = new FallbackAIProvider(primary, fallback, new SafeLogger(() => {}));

    await expect(
      provider.chat({ messages: [{ role: 'user', content: 'O que é gripe?' }] })
    ).rejects.toMatchObject({ code: 'ABORTED' });

    expect(fallback.chat).not.toHaveBeenCalled();
  });

  it('OutboundDataGuard bloqueia dado clínico pessoal ANTES de acionar primário OU reserva', async () => {
    const primary = createMockProvider('groq', 'qwen/qwen3.8-27b', async () => OK_RESPONSE);
    const fallback = createMockProvider('gemini', 'gemini-2.5-flash', async () => OK_RESPONSE);
    const guarded = new GuardedAIProvider(
      new FallbackAIProvider(primary, fallback, new SafeLogger(() => {})),
      new OutboundDataGuard(true),
      new SafeLogger(() => {})
    );

    await expect(
      guarded.chat({
        messages: [
          {
            role: 'user',
            content: 'Meu CPF é 123.456.789-00 e meu prontuário deu hemoglobina 9,2 g/dL.'
          }
        ]
      })
    ).rejects.toBeInstanceOf(OutboundDataBlockedError);

    expect(primary.chat).not.toHaveBeenCalled();
    expect(fallback.chat).not.toHaveBeenCalled();
  });

  it('AIProviderFactory cria FallbackAIProvider automaticamente quando AI_FALLBACK_PROVIDER e chave estão configurados', () => {
    const factory = new AIProviderFactory();
    const env = loadEnvConfig({
      AI_PROVIDER: 'groq',
      GROQ_API_KEY: 'gsk_test_primary_key_1234',
      AI_FALLBACK_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'AIza_test_fallback_key_5678'
    });

    const created = factory.create(env);
    expect(created).toBeInstanceOf(FallbackAIProvider);
    expect((created as FallbackAIProvider).getFallbackProviderName()).toBe('gemini');
  });
});
