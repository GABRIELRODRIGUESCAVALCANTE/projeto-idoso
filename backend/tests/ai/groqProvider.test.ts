import { describe, expect, it, vi } from 'vitest';
import {
  AIProviderError,
  GroqProvider,
  stripReasoningTags,
  UsageController,
  type GroqProviderConfig
} from '../../src/ai/index.js';
import { SafeLogger, type SafeLogEntry } from '../../src/utils/safeLogger.js';

function createConfig(overrides: Partial<GroqProviderConfig> = {}): GroqProviderConfig {
  return {
    apiKey: 'gsk_fake_test_key_000111222',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'qwen/qwen3.8-27b',
    maxTokens: 1000,
    timeoutMs: 5000,
    temperature: 0.2,
    maxRetries: 2,
    retryBaseDelayMs: 10,
    maxRetryAfterMs: 200,
    ...overrides
  };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      ...headers
    }
  });
}

function sseResponse(events: Array<unknown | '[DONE]'>, headers: Record<string, string> = {}): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const evt of events) {
        const payload = evt === '[DONE]' ? 'data: [DONE]\n\n' : `data: ${JSON.stringify(evt)}\n\n`;
        controller.enqueue(encoder.encode(payload));
      }
      controller.close();
    }
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream',
      ...headers
    }
  });
}

describe('GroqProvider — integração, resiliência, limites e privacidade de logs', () => {
  it('envia requisição ao endpoint oficial /openai/v1/chat/completions, aplica teto de tokens e não vaza conteúdo nos logs', async () => {
    const capturedLogs: SafeLogEntry[] = [];
    const logger = new SafeLogger((e) => capturedLogs.push(e));
    const usage = new UsageController({ maxRequestsPerMinute: 20, maxTokensPerMinute: 6000 });

    let calledUrl = '';
    let calledBody: Record<string, unknown> | null = null;
    let calledAuth = '';

    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      calledUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calledAuth = new Headers(init?.headers).get('authorization') ?? '';
      calledBody = JSON.parse(String(init?.body ?? '{}'));

      return jsonResponse(
        {
          id: 'chatcmpl-test-1',
          object: 'chat.completion',
          created: 1700000000,
          model: 'qwen/qwen3.8-27b',
          choices: [
            {
              index: 0,
              finish_reason: 'stop',
              logprobs: null,
              message: {
                role: 'assistant',
                content:
                  '<think>raciocinio interno oculto</think>Hipertensão arterial é quando a pressão do sangue nos vasos fica alta de forma persistente.'
              }
            }
          ],
          usage: {
            prompt_tokens: 42,
            completion_tokens: 28,
            total_tokens: 70
          }
        },
        200,
        {
          'x-ratelimit-limit-requests': '1000',
          'x-ratelimit-remaining-requests': '999',
          'x-ratelimit-limit-tokens': '200000',
          'x-ratelimit-remaining-tokens': '199930'
        }
      );
    });

    const provider = new GroqProvider(createConfig({ maxTokens: 500 }), {
      fetch: mockFetch,
      logger,
      usageController: usage
    });

    const result = await provider.chat({
      requestId: 'req-1',
      maxTokens: 9999, // Deve ser limitado ao teto de 500
      messages: [
        { role: 'system', content: 'Explique termos médicos de forma simples.' },
        { role: 'user', content: 'O que é hipertensão arterial?' }
      ]
    });

    expect(calledUrl).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(calledAuth).toBe('Bearer gsk_fake_test_key_000111222');
    expect(calledBody?.max_tokens).toBe(500);
    expect(result.provider).toBe('groq');
    expect(result.model).toBe('qwen/qwen3.8-27b');
    expect(result.content).toBe(
      'Hipertensão arterial é quando a pressão do sangue nos vasos fica alta de forma persistente.'
    );
    expect(result.content).not.toContain('<think>');
    expect(result.usage).toEqual({
      promptTokens: 42,
      completionTokens: 28,
      totalTokens: 70
    });
    expect(result.rateLimit?.remainingRequests).toBe(999);
    expect(result.rateLimit?.remainingTokens).toBe(199930);

    // Garante que nenhum texto da pergunta/resposta nem a chave vazaram nos logs
    const serializedLogs = JSON.stringify(capturedLogs);
    expect(serializedLogs).not.toContain('hipertensão');
    expect(serializedLogs).not.toContain('raciocinio interno');
    expect(serializedLogs).not.toContain('gsk_fake_test_key_000111222');
    expect(usage.getSummary().totals.totalTokens).toBe(70);
  });

  it('realiza retry controlado em erro transitório HTTP 503 e retorna sucesso na tentativa seguinte', async () => {
    let calls = 0;
    const mockFetch: typeof fetch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse({ error: { message: 'Service temporarily unavailable' } }, 503);
      }
      return jsonResponse({
        id: 'chatcmpl-retry-ok',
        object: 'chat.completion',
        created: 1700000001,
        model: 'qwen/qwen3.8-27b',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            logprobs: null,
            message: { role: 'assistant', content: 'Hemograma é um exame de sangue comum.' }
          }
        ],
        usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }
      });
    });

    const provider = new GroqProvider(createConfig(), {
      fetch: mockFetch,
      sleep: async () => {},
      logger: new SafeLogger(() => {})
    });

    const res = await provider.chat({
      messages: [{ role: 'user', content: 'Como funciona um hemograma?' }]
    });

    expect(calls).toBe(2);
    expect(res.content).toContain('Hemograma');
  });

  it('trata HTTP 429 com retry-after curto via retry controlado', async () => {
    let calls = 0;
    const sleepCalls: number[] = [];

    const mockFetch: typeof fetch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse(
          { error: { message: 'Rate limit exceeded' } },
          429,
          { 'retry-after': '0.05' }
        );
      }
      return jsonResponse({
        id: 'chatcmpl-after-429',
        object: 'chat.completion',
        created: 1700000002,
        model: 'qwen/qwen3.8-27b',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            logprobs: null,
            message: { role: 'assistant', content: 'Gripe é uma infecção respiratória viral.' }
          }
        ],
        usage: { prompt_tokens: 15, completion_tokens: 12, total_tokens: 27 }
      });
    });

    const provider = new GroqProvider(createConfig({ maxRetryAfterMs: 500 }), {
      fetch: mockFetch,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
      logger: new SafeLogger(() => {})
    });

    const res = await provider.chat({
      messages: [{ role: 'user', content: 'Quais os sintomas gerais da gripe?' }]
    });

    expect(calls).toBe(2);
    expect(sleepCalls).toEqual([50]);
    expect(res.content).toContain('Gripe');
  });

  it('retorna AIProviderError(RATE_LIMIT) sem bloquear quando Retry-After do HTTP 429 excede o limite', async () => {
    let calls = 0;
    const mockFetch: typeof fetch = vi.fn(async () => {
      calls += 1;
      return jsonResponse(
        { error: { message: 'Daily token quota reached' } },
        429,
        { 'retry-after': '60' }
      );
    });

    const usage = new UsageController({ maxRequestsPerMinute: 20, maxTokensPerMinute: 6000 });
    const provider = new GroqProvider(createConfig({ maxRetryAfterMs: 2000 }), {
      fetch: mockFetch,
      usageController: usage,
      logger: new SafeLogger(() => {})
    });

    await expect(
      provider.chat({ messages: [{ role: 'user', content: 'O que é diabetes?' }] })
    ).rejects.toMatchObject({
      name: 'AIProviderError',
      code: 'RATE_LIMIT',
      statusCode: 429,
      retryAfterMs: 60000
    });

    expect(calls).toBe(1);
    expect(usage.getSummary().totals.rateLimited).toBe(1);
  });

  it('não faz retry em erro de autenticação 401 ou modelo indisponível 404', async () => {
    let authCalls = 0;
    const provider401 = new GroqProvider(createConfig(), {
      fetch: vi.fn(async () => {
        authCalls += 1;
        return jsonResponse({ error: { message: 'Invalid API Key' } }, 401);
      }),
      logger: new SafeLogger(() => {})
    });

    await expect(
      provider401.chat({ messages: [{ role: 'user', content: 'O que é febre?' }] })
    ).rejects.toMatchObject({ code: 'AUTH_ERROR', statusCode: 401 });
    expect(authCalls).toBe(1);

    let notFoundCalls = 0;
    const provider404 = new GroqProvider(createConfig(), {
      fetch: vi.fn(async () => {
        notFoundCalls += 1;
        return jsonResponse({ error: { message: 'Model not found' } }, 404);
      }),
      logger: new SafeLogger(() => {})
    });

    await expect(
      provider404.chat({ messages: [{ role: 'user', content: 'O que é febre?' }] })
    ).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE', statusCode: 404 });
    expect(notFoundCalls).toBe(1);
  });

  it('aplica timeout configurado e retorna AIProviderError(TIMEOUT)', async () => {
    const mockFetch: typeof fetch = vi.fn((_url, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    });

    const provider = new GroqProvider(
      createConfig({ timeoutMs: 40, maxRetries: 0 }),
      {
        fetch: mockFetch,
        logger: new SafeLogger(() => {})
      }
    );

    await expect(
      provider.chat({ messages: [{ role: 'user', content: 'O que é asma?' }] })
    ).rejects.toMatchObject({ code: 'TIMEOUT', statusCode: 504 });
  });

  it('suporta cancelamento imediato via AbortSignal sem disparar chamadas à API', async () => {
    const mockFetch = vi.fn();
    const provider = new GroqProvider(createConfig(), {
      fetch: mockFetch,
      logger: new SafeLogger(() => {})
    });

    const controller = new AbortController();
    controller.abort();

    await expect(
      provider.chat({
        messages: [{ role: 'user', content: 'O que é anemia?' }],
        signal: controller.signal
      })
    ).rejects.toMatchObject({ code: 'ABORTED' });

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('rejeita resposta vazia da IA com código EMPTY_RESPONSE', async () => {
    const mockFetch: typeof fetch = vi.fn(async () =>
      jsonResponse({
        id: 'chatcmpl-empty',
        object: 'chat.completion',
        created: 1700000005,
        model: 'qwen/qwen3.8-27b',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            logprobs: null,
            message: { role: 'assistant', content: '   <think>apenas pensamento</think>  ' }
          }
        ]
      })
    );

    const provider = new GroqProvider(createConfig({ maxRetries: 0 }), {
      fetch: mockFetch,
      logger: new SafeLogger(() => {})
    });

    await expect(
      provider.chat({ messages: [{ role: 'user', content: 'O que é colesterol?' }] })
    ).rejects.toMatchObject({ code: 'EMPTY_RESPONSE' });
  });

  it('faz streaming incremental filtrando tags <think> e permite cancelamento no meio do stream', async () => {
    const mockFetch: typeof fetch = vi.fn(async () =>
      sseResponse([
        {
          id: 'stream-1',
          model: 'qwen/qwen3.8-27b',
          choices: [{ index: 0, delta: { content: '<thi' }, finish_reason: null }]
        },
        {
          id: 'stream-1',
          model: 'qwen/qwen3.8-27b',
          choices: [{ index: 0, delta: { content: 'nk>interno</think>Olá! ' }, finish_reason: null }]
        },
        {
          id: 'stream-1',
          model: 'qwen/qwen3.8-27b',
          choices: [{ index: 0, delta: { content: 'Diabetes envolve o açúcar no sangue.' }, finish_reason: 'stop' }],
          x_groq: { usage: { prompt_tokens: 18, completion_tokens: 12, total_tokens: 30 } }
        },
        '[DONE]'
      ])
    );

    const provider = new GroqProvider(createConfig(), {
      fetch: mockFetch,
      logger: new SafeLogger(() => {})
    });

    const chunks: string[] = [];
    const gen = provider.chatStream({
      messages: [{ role: 'user', content: 'O que é diabetes?' }]
    });

    let finalResponse;
    while (true) {
      const next = await gen.next();
      if (next.done) {
        finalResponse = next.value;
        break;
      }
      if (next.value.delta) {
        chunks.push(next.value.delta);
      }
    }

    expect(chunks.join('')).toBe('Olá! Diabetes envolve o açúcar no sangue.');
    expect(finalResponse.content).toBe('Olá! Diabetes envolve o açúcar no sangue.');
    expect(finalResponse.usage.totalTokens).toBe(30);

    // Teste de cancelamento no meio do streaming
    const abortController = new AbortController();
    const slowStream = provider.chatStream({
      messages: [{ role: 'user', content: 'O que é diabetes?' }],
      signal: abortController.signal
    });

    const firstChunk = await slowStream.next();
    expect(firstChunk.done).toBe(false);
    abortController.abort();

    await expect(slowStream.next()).rejects.toBeInstanceOf(AIProviderError);
  });

  it('aplica rate limit interno (UsageController) antes de atingir a API externa', async () => {
    const mockFetch = vi.fn(async () =>
      jsonResponse({
        id: 'chatcmpl-rl',
        object: 'chat.completion',
        created: 1700000006,
        model: 'qwen/qwen3.8-27b',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            logprobs: null,
            message: { role: 'assistant', content: 'Resposta educativa.' }
          }
        ],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
      })
    );

    const usage = new UsageController({ maxRequestsPerMinute: 1, maxTokensPerMinute: 5000 });
    const provider = new GroqProvider(createConfig(), {
      fetch: mockFetch,
      usageController: usage,
      logger: new SafeLogger(() => {})
    });

    await provider.chat({ messages: [{ role: 'user', content: 'Pergunta 1' }] });
    await expect(
      provider.chat({ messages: [{ role: 'user', content: 'Pergunta 2' }] })
    ).rejects.toMatchObject({ code: 'RATE_LIMIT', statusCode: 429 });

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('consulta modelos reais em /openai/v1/models e reporta status sem presumir disponibilidade', async () => {
    let modelsUrl = '';
    const mockFetch: typeof fetch = vi.fn(async (input) => {
      modelsUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      return jsonResponse({
        object: 'list',
        data: [
          { id: 'openai/gpt-oss-20b', owned_by: 'OpenAI', active: true, context_window: 131072 }
        ]
      });
    });

    const provider = new GroqProvider(createConfig({ defaultModel: 'qwen/qwen3.8-27b' }), {
      fetch: mockFetch,
      logger: new SafeLogger(() => {})
    });

    const status = await provider.checkStatus();
    expect(modelsUrl).toBe('https://api.groq.com/openai/v1/models');
    expect(status.configured).toBe(true);
    expect(status.reachable).toBe(true);
    expect(status.activeModel).toBe('qwen/qwen3.8-27b');
    expect(status.activeModelAvailable).toBe(false);
  });

  it('stripReasoningTags preserva texto limpo e remove blocos <think>', () => {
    expect(stripReasoningTags('<think>abc</think>Texto final')).toBe('Texto final');
    expect(stripReasoningTags('Sem tags')).toBe('Sem tags');
  });
});
