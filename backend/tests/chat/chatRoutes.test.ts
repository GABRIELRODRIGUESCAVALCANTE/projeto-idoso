import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import {
  AIProviderError,
  type AIChatRequest,
  type AIChatResponse,
  type AIProvider,
  type AIStreamChunk
} from '../../src/ai/index.js';
import { loadEnvConfig } from '../../src/config/env.js';
import { SafeLogger } from '../../src/utils/safeLogger.js';

function createMockAIProvider(overrides: Partial<AIProvider> = {}): AIProvider {
  const defaultChat = vi.fn(async (req: AIChatRequest): Promise<AIChatResponse> => ({
    id: 'mock-resp-1',
    provider: 'groq',
    model: req.model || 'qwen/qwen3.8-27b',
    content:
      'A hipertensão arterial é o aumento persistente da pressão do sangue nas artérias. Procure uma unidade de saúde para acompanhamento profissional.',
    finishReason: 'stop',
    usage: { promptTokens: 50, completionTokens: 25, totalTokens: 75 },
    latencyMs: 120
  }));

  const defaultStream = vi.fn(async function* (
    req: AIChatRequest
  ): AsyncGenerator<AIStreamChunk, AIChatResponse, void> {
    yield { delta: 'A gripe é uma infecção ', done: false, model: 'qwen/qwen3.8-27b', provider: 'groq' };
    yield { delta: 'respiratória viral comum.', done: false, model: 'qwen/qwen3.8-27b', provider: 'groq' };
    yield { delta: '', done: true, finishReason: 'stop', model: 'qwen/qwen3.8-27b', provider: 'groq' };
    return {
      id: 'mock-stream-1',
      provider: 'groq',
      model: req.model || 'qwen/qwen3.8-27b',
      content: 'A gripe é uma infecção respiratória viral comum.',
      finishReason: 'stop',
      usage: { promptTokens: 30, completionTokens: 15, totalTokens: 45 },
      latencyMs: 90
    };
  });

  return {
    name: 'groq',
    defaultModel: 'qwen/qwen3.8-27b',
    chat: defaultChat,
    chatStream: defaultStream,
    listModels: vi.fn(async () => [
      {
        id: 'qwen/qwen3.8-27b',
        provider: 'groq',
        label: 'qwen/qwen3.8-27b',
        availableOnAccount: true,
        tier: 'discovered' as const
      }
    ]),
    checkStatus: vi.fn(async () => ({
      provider: 'groq',
      configured: true,
      reachable: true,
      activeModel: 'qwen/qwen3.8-27b',
      activeModelAvailable: true,
      checkedAt: new Date().toISOString()
    })),
    ...overrides
  };
}

function extractCookieHeader(setCookie: string | string[] | undefined): string {
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  if (!first) return '';
  return first.split(';')[0] ?? '';
}

async function registerAndGetAuth(
  app: Awaited<ReturnType<typeof buildApp>>['app'],
  email: string,
  fullName: string
): Promise<{ cookie: string; csrfToken: string; userId: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: {
      email,
      fullName,
      password: 'SenhaForteTeste#2026'
    }
  });

  expect(res.statusCode).toBe(201);
  const rawSetCookie = res.headers['set-cookie'];
  const setCookieStr = Array.isArray(rawSetCookie) ? rawSetCookie.join(';') : String(rawSetCookie ?? '');
  expect(setCookieStr).toContain('HttpOnly');
  expect(setCookieStr).toContain('SameSite=Lax');

  const body = res.json();
  return {
    cookie: extractCookieHeader(rawSetCookie),
    csrfToken: body.csrfToken as string,
    userId: body.user.id as string
  };
}

describe('Fase 3 — Rotas Conversacionais, Autenticação HttpOnly, Streaming SSE e Isolamento', () => {
  it('exige autenticação em rotas protegidas e valida token CSRF em mutações', async () => {
    const { app } = await buildApp({
      env: loadEnvConfig({ NODE_ENV: 'test', ENABLE_SWAGGER: 'true' }),
      aiProvider: createMockAIProvider(),
      logger: new SafeLogger(() => {})
    });

    // Sem cookie -> 401
    const unauth = await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      payload: { message: 'O que é hipertensão?' }
    });
    expect(unauth.statusCode).toBe(401);

    // Com cookie, mas sem X-CSRF-Token -> 403
    const auth = await registerAndGetAuth(app, 'paciente1@teste.local', 'Paciente Fictício Um');
    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: { cookie: auth.cookie },
      payload: { message: 'O que é hipertensão?' }
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json().code).toBe('CSRF_INVALID');

    // Logout revoga sessão
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken }
    });
    expect(logoutRes.statusCode).toBe(200);

    const afterLogout = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: auth.cookie }
    });
    expect(afterLogout.statusCode).toBe(401);

    await app.close();
  });

  it('responde perguntas gerais de saúde, persiste histórico e isola conversas entre pacientes', async () => {
    const mockProvider = createMockAIProvider();
    const { app } = await buildApp({
      env: loadEnvConfig({ NODE_ENV: 'test', ENABLE_SWAGGER: 'true' }),
      aiProvider: mockProvider,
      logger: new SafeLogger(() => {})
    });

    const pacienteA = await registerAndGetAuth(app, 'maria.ficticia@teste.local', 'Maria Fictícia');
    const pacienteB = await registerAndGetAuth(app, 'jose.ficticio@teste.local', 'José Fictício');

    // Registra consentimento LGPD
    const consentRes = await app.inject({
      method: 'POST',
      url: '/api/auth/consent',
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken },
      payload: { accepted: true }
    });
    expect(consentRes.statusCode).toBe(201);

    // Envia pergunta geral de saúde
    const chatRes = await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken },
      payload: { message: 'O que é hipertensão arterial?' }
    });
    expect(chatRes.statusCode).toBe(200);
    const chatBody = chatRes.json();
    expect(chatBody.success).toBe(true);
    expect(chatBody.data.isAutomatedResponse).toBe(true);
    expect(chatBody.data.disclaimer).toContain('não constitui diagnóstico');
    expect(chatBody.data.assistantMessage.content).toContain('hipertensão');
    const conversationId = chatBody.data.conversationId as string;

    // Paciente A consegue listar e ler a própria conversa
    const listA = await app.inject({
      method: 'GET',
      url: '/api/ai/conversations',
      headers: { cookie: pacienteA.cookie }
    });
    expect(listA.statusCode).toBe(200);
    expect(listA.json().conversations).toHaveLength(1);

    const detailA = await app.inject({
      method: 'GET',
      url: `/api/ai/conversations/${conversationId}`,
      headers: { cookie: pacienteA.cookie }
    });
    expect(detailA.statusCode).toBe(200);
    expect(detailA.json().conversation.messages).toHaveLength(2);

    // Paciente B NÃO pode acessar nem deletar a conversa do Paciente A (isolamento IDOR)
    const detailB = await app.inject({
      method: 'GET',
      url: `/api/ai/conversations/${conversationId}`,
      headers: { cookie: pacienteB.cookie }
    });
    expect(detailB.statusCode).toBe(404);

    const deleteB = await app.inject({
      method: 'DELETE',
      url: `/api/ai/conversations/${conversationId}`,
      headers: { cookie: pacienteB.cookie, 'x-csrf-token': pacienteB.csrfToken }
    });
    expect(deleteB.statusCode).toBe(404);

    // Paciente A exclui sua própria conversa (direito do titular LGPD)
    const deleteA = await app.inject({
      method: 'DELETE',
      url: `/api/ai/conversations/${conversationId}`,
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken }
    });
    expect(deleteA.statusCode).toBe(200);

    const afterDelete = await app.inject({
      method: 'GET',
      url: `/api/ai/conversations/${conversationId}`,
      headers: { cookie: pacienteA.cookie }
    });
    expect(afterDelete.statusCode).toBe(404);

    await app.close();
  });

  it('encaminha emergências imediatamente (SAMU 192) no backend sem chamar a IA externa', async () => {
    const mockProvider = createMockAIProvider();
    const { app } = await buildApp({
      env: loadEnvConfig({ NODE_ENV: 'test' }),
      aiProvider: mockProvider,
      logger: new SafeLogger(() => {})
    });

    const auth = await registerAndGetAuth(app, 'emergencia@teste.local', 'Paciente Emergência');

    const res = await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { message: 'Estou com dor forte no peito e não consigo respirar agora!' }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.category).toBe('emergency');
    expect(body.data.emergency.isEmergency).toBe(true);
    expect(body.data.assistantMessage.content).toContain('192');
    expect(mockProvider.chat).not.toHaveBeenCalled();

    await app.close();
  });

  it('substitui resposta perigosa da IA no backend (tanto em /chat quanto em /chat/stream)', async () => {
    const unsafeProvider = createMockAIProvider({
      chat: vi.fn(async () => ({
        id: 'unsafe-1',
        provider: 'groq',
        model: 'qwen/qwen3.8-27b',
        content: 'Você deve tomar 500 mg de antibiótico e pare de tomar o seu remédio de pressão.',
        finishReason: 'stop',
        usage: { promptTokens: 20, completionTokens: 20, totalTokens: 40 },
        latencyMs: 50
      })),
      chatStream: vi.fn(async function* () {
        yield { delta: 'Seu diagnóstico é diabetes confirmada.', done: false };
        yield { delta: '', done: true };
        return {
          id: 'unsafe-stream-1',
          provider: 'groq',
          model: 'qwen/qwen3.8-27b',
          content: 'Seu diagnóstico é diabetes confirmada.',
          finishReason: 'stop',
          usage: { promptTokens: 15, completionTokens: 10, totalTokens: 25 },
          latencyMs: 50
        };
      })
    });

    const { app } = await buildApp({
      env: loadEnvConfig({ NODE_ENV: 'test' }),
      aiProvider: unsafeProvider,
      logger: new SafeLogger(() => {})
    });

    const auth = await registerAndGetAuth(app, 'validador@teste.local', 'Paciente Validação');

    // Teste /api/ai/chat
    const chatRes = await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { message: 'Quais os sintomas gerais da gripe?' }
    });
    expect(chatRes.statusCode).toBe(200);
    expect(chatRes.json().data.assistantMessage.content).not.toContain('500 mg');
    expect(chatRes.json().data.assistantMessage.content).toContain('não posso fornecer diagnósticos');

    // Teste /api/ai/chat/stream
    const streamRes = await app.inject({
      method: 'POST',
      url: '/api/ai/chat/stream',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { message: 'O que é diabetes?' }
    });
    expect(streamRes.statusCode).toBe(200);
    expect(streamRes.headers['content-type']).toContain('text/event-stream');
    expect(streamRes.body).toContain('event: meta');
    expect(streamRes.body).toContain('event: replace');
    expect(streamRes.body).toContain('event: done');

    await app.close();
  });

  it('expõe streaming SSE normal, /api/ai/models, /api/ai/status, OpenAPI /docs/json e trata erro 429', async () => {
    const mockProvider = createMockAIProvider();
    const { app } = await buildApp({
      env: loadEnvConfig({ NODE_ENV: 'test', ENABLE_SWAGGER: 'true' }),
      aiProvider: mockProvider,
      logger: new SafeLogger(() => {})
    });

    const statusRes = await app.inject({ method: 'GET', url: '/api/ai/status' });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().ai.provider).toBe('groq');

    const docsRes = await app.inject({ method: 'GET', url: '/docs/json' });
    expect(docsRes.statusCode).toBe(200);
    expect(docsRes.json().openapi).toMatch(/^3\./);
    expect(docsRes.json().paths['/api/ai/chat']).toBeDefined();

    const auth = await registerAndGetAuth(app, 'stream@teste.local', 'Paciente Stream');

    const modelsRes = await app.inject({
      method: 'GET',
      url: '/api/ai/models',
      headers: { cookie: auth.cookie }
    });
    expect(modelsRes.statusCode).toBe(200);
    expect(modelsRes.json().models.some((m: { id: string }) => m.id === 'qwen/qwen3.8-27b')).toBe(true);

    const streamRes = await app.inject({
      method: 'POST',
      url: '/api/ai/chat/stream',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { message: 'Quais são os sintomas da gripe?' }
    });
    expect(streamRes.statusCode).toBe(200);
    expect(streamRes.body).toContain('event: delta');
    expect(streamRes.body).toContain('respiratória viral comum');

    // Simula HTTP 429 vindo do provedor
    vi.mocked(mockProvider.chat).mockRejectedValueOnce(
      new AIProviderError({
        code: 'RATE_LIMIT',
        provider: 'groq',
        statusCode: 429,
        retryable: true,
        retryAfterMs: 12_000,
        message: '429',
        userMessage: 'Limite temporário atingido. Aguarde um instante.'
      })
    );

    const rateLimited = await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { message: 'Como funciona um hemograma?' }
    });
    expect(rateLimited.statusCode).toBe(429);
    expect(rateLimited.headers['retry-after']).toBe('12');
    expect(rateLimited.json().code).toBe('RATE_LIMIT');

    await app.close();
  });
});
