import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import type { AIProvider } from '../../src/ai/AIProvider.js';
import { loadEnvConfig } from '../../src/config/env.js';
import { SafeLogger } from '../../src/utils/safeLogger.js';

function createEducationalAI(): AIProvider {
  const response = {
    id: 'msg-edu-1',
    provider: 'groq',
    model: 'qwen/qwen3.8-27b',
    content:
      'A hipertensão arterial ocorre quando a pressão do sangue nas artérias permanece elevada. Procure a UBS para acompanhamento.',
    finishReason: 'stop',
    usage: { promptTokens: 40, completionTokens: 30, totalTokens: 70 },
    latencyMs: 12
  };
  return {
    name: 'groq',
    defaultModel: 'qwen/qwen3.8-27b',
    chat: vi.fn(async () => response),
    chatStream: vi.fn(async function* () {
      yield { delta: response.content, done: true, model: response.model, provider: 'groq' };
      return response;
    }),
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

function getCookie(setCookie: string | string[] | undefined): string {
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return first ? (first.split(';')[0] ?? '') : '';
}

async function loginOrRegister(
  app: Awaited<ReturnType<typeof buildApp>>['app'],
  email: string,
  password: string,
  fullName?: string
) {
  const res = fullName
    ? await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { email, fullName, password }
      })
    : await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email, password }
      });
  return {
    cookie: getCookie(res.headers['set-cookie']),
    csrfToken: res.json().csrfToken as string
  };
}

describe('Fase 5a — Avaliação de clareza por documento-fonte (Categoria A)', () => {
  it('permite avaliar apenas mensagens da Categoria A do próprio dono, agrega por fonte no admin e bloqueia abuso', async () => {
    const { app } = await buildApp({
      env: loadEnvConfig({ NODE_ENV: 'test' }),
      aiProvider: createEducationalAI(),
      seedDefaultKnowledge: true,
      seedDemoAccounts: true,
      logger: new SafeLogger(() => {})
    });

    const pacienteA = await loginOrRegister(
      app,
      'feedback.a@teste.local',
      'SenhaFeedback#2026',
      'Paciente Feedback A'
    );
    const pacienteB = await loginOrRegister(
      app,
      'feedback.b@teste.local',
      'SenhaFeedback#2026',
      'Paciente Feedback B'
    );
    const admin = await loginOrRegister(app, 'admin.demo@saude.local', 'AdminDemo#2026');

    // 1. Pergunta geral Categoria A com fonte RAG
    const catARes = await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken },
      payload: { message: 'O que é hipertensão arterial?' }
    });
    expect(catARes.statusCode).toBe(200);
    const assistantMsgA = catARes.json().data.assistantMessage;
    const userMsgA = catARes.json().data.userMessage;
    expect(assistantMsgA.category).toBe('general_health');
    expect(assistantMsgA.sources.length).toBeGreaterThan(0);

    // 2. Pergunta pessoal Categoria B (não deve aceitar avaliação de clareza)
    const catBRes = await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken },
      payload: { message: 'Qual foi meu último exame?' }
    });
    const assistantMsgB = catBRes.json().data.assistantMessage;
    expect(assistantMsgB.category).toBe('personal_record');

    // Sem CSRF -> 403
    const noCsrf = await app.inject({
      method: 'POST',
      url: `/api/ai/messages/${assistantMsgA.id}/feedback`,
      headers: { cookie: pacienteA.cookie },
      payload: { helpful: true }
    });
    expect(noCsrf.statusCode).toBe(403);

    // Outro paciente tentando avaliar mensagem do Paciente A -> 404 (anti-IDOR)
    const byOther = await app.inject({
      method: 'POST',
      url: `/api/ai/messages/${assistantMsgA.id}/feedback`,
      headers: { cookie: pacienteB.cookie, 'x-csrf-token': pacienteB.csrfToken },
      payload: { helpful: false }
    });
    expect(byOther.statusCode).toBe(404);

    // Avaliação na própria mensagem de usuário ou na Categoria B -> 400
    const onUserMsg = await app.inject({
      method: 'POST',
      url: `/api/ai/messages/${userMsgA.id}/feedback`,
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken },
      payload: { helpful: true }
    });
    expect(onUserMsg.statusCode).toBe(400);

    const onCatB = await app.inject({
      method: 'POST',
      url: `/api/ai/messages/${assistantMsgB.id}/feedback`,
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken },
      payload: { helpful: true }
    });
    expect(onCatB.statusCode).toBe(400);

    // 3. Paciente A vota "Sim" (helpful: true) e depois atualiza para "Não" (upsert idempotente)
    const voteYes = await app.inject({
      method: 'POST',
      url: `/api/ai/messages/${assistantMsgA.id}/feedback`,
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken },
      payload: { helpful: true }
    });
    expect(voteYes.statusCode).toBe(200);
    expect(voteYes.json().feedback.helpful).toBe(true);

    const voteUpdated = await app.inject({
      method: 'POST',
      url: `/api/ai/messages/${assistantMsgA.id}/feedback`,
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken },
      payload: { helpful: false }
    });
    expect(voteUpdated.statusCode).toBe(200);
    expect(voteUpdated.json().feedback.helpful).toBe(false);

    // 4. Painel administrativo exibe taxa agregada por documento-fonte
    const usageRes = await app.inject({
      method: 'GET',
      url: '/api/ai/admin/usage',
      headers: { cookie: admin.cookie }
    });
    expect(usageRes.statusCode).toBe(200);
    const fb = usageRes.json().feedback;
    expect(fb.totalFeedback).toBe(1);
    expect(fb.helpfulCount).toBe(0);
    expect(fb.notHelpfulCount).toBe(1);
    expect(fb.helpfulRate).toBe(0);
    expect(fb.byDocument.length).toBeGreaterThan(0);
    expect(fb.byDocument[0].title).toContain('Hipertensão');
    expect(fb.byDocument[0].notHelpfulCount).toBe(1);

    await app.close();
  });
});
