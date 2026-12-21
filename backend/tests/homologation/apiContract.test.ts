import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import type { AIProvider } from '../../src/ai/AIProvider.js';
import { loadEnvConfig } from '../../src/config/env.js';
import { SafeLogger } from '../../src/utils/safeLogger.js';

function createStubAI(): AIProvider {
  return {
    name: 'groq',
    defaultModel: 'qwen/qwen3.8-27b',
    chat: vi.fn(),
    chatStream: vi.fn(),
    listModels: vi.fn(async () => []),
    checkStatus: vi.fn(async () => ({
      provider: 'groq',
      configured: true,
      reachable: true,
      activeModel: 'qwen/qwen3.8-27b',
      activeModelAvailable: true,
      checkedAt: new Date().toISOString()
    }))
  };
}

describe('Homologação — Contrato OpenAPI (Seção 9) e Não Exposição de Segredos', () => {
  it('expõe todos os endpoints obrigatórios da Seção 9 no OpenAPI 3 sem expor segredos', async () => {
    const secretGroqKey = 'gsk_homologation_secret_never_leak_999999';
    const secretSession = 'super_secret_session_key_minimum_32_characters_ok';

    const { app } = await buildApp({
      env: loadEnvConfig({
        NODE_ENV: 'test',
        ENABLE_SWAGGER: 'true',
        GROQ_API_KEY: secretGroqKey,
        SESSION_SECRET: secretSession
      }),
      aiProvider: createStubAI(),
      seedDefaultKnowledge: true,
      seedDemoAccounts: true,
      logger: new SafeLogger(() => {})
    });

    const docsRes = await app.inject({ method: 'GET', url: '/docs/json' });
    expect(docsRes.statusCode).toBe(200);
    expect(docsRes.body).not.toContain(secretGroqKey);
    expect(docsRes.body).not.toContain(secretSession);

    const spec = docsRes.json() as { paths: Record<string, Record<string, unknown>> };
    const requiredRoutes: Array<[string, string]> = [
      ['/api/ai/chat', 'post'],
      ['/api/ai/chat/stream', 'post'],
      ['/api/ai/models', 'get'],
      ['/api/ai/status', 'get'],
      ['/api/ai/conversations', 'get'],
      ['/api/ai/conversations/{id}', 'get'],
      ['/api/ai/conversations/{id}', 'delete'],
      ['/api/knowledge/documents', 'get'],
      ['/api/knowledge/documents', 'post'],
      ['/api/knowledge/documents/{id}', 'patch'],
      ['/api/knowledge/documents/{id}', 'delete'],
      ['/api/ai/admin/usage', 'get']
    ];

    for (const [routePath, method] of requiredRoutes) {
      expect(
        spec.paths[routePath]?.[method],
        `Rota obrigatória ausente no OpenAPI: ${method.toUpperCase()} ${routePath}`
      ).toBeDefined();
    }

    // Status público nunca expõe chaves
    const statusRes = await app.inject({ method: 'GET', url: '/api/ai/status' });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.body).not.toContain(secretGroqKey);
    expect(statusRes.body).not.toContain(secretSession);

    // Em produção, SESSION_SECRET fraco é rejeitado no startup (fail-closed)
    await expect(
      buildApp({
        env: loadEnvConfig({ NODE_ENV: 'production', SESSION_SECRET: 'fraco' }),
        aiProvider: createStubAI(),
        logger: new SafeLogger(() => {})
      })
    ).rejects.toThrow(/SESSION_SECRET obrigatório/);

    await app.close();
  });
});
