import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import type { AIProvider } from '../../src/ai/AIProvider.js';
import { loadEnvConfig } from '../../src/config/env.js';
import { SafeLogger } from '../../src/utils/safeLogger.js';

function createZeroCallAI(): AIProvider {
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

function getCookie(setCookie: string | string[] | undefined): string {
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return first ? (first.split(';')[0] ?? '') : '';
}

async function registerUser(
  app: Awaited<ReturnType<typeof buildApp>>['app'],
  email: string,
  fullName: string,
  password: string
) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { email, fullName, password }
  });
  expect(res.statusCode).toBe(201);
  return {
    cookie: getCookie(res.headers['set-cookie']),
    csrfToken: res.json().csrfToken as string,
    userId: res.json().user.id as string
  };
}

describe('LGPD — Direitos do titular (exportação e exclusão definitiva de conta)', () => {
  it('exporta apenas os dados do próprio titular sem expor passwordHash nem dados de terceiros', async () => {
    const externalAI = createZeroCallAI();
    const { app } = await buildApp({
      env: loadEnvConfig({ NODE_ENV: 'test' }),
      aiProvider: externalAI,
      seedDefaultKnowledge: false,
      logger: new SafeLogger(() => {})
    });

    const userA = await registerUser(app, 'titular.a@teste.local', 'Titular A', 'SenhaForte#2026');
    const userB = await registerUser(app, 'titular.b@teste.local', 'Titular B', 'SenhaForte#2026');

    await app.inject({
      method: 'POST',
      url: '/api/auth/consent',
      headers: { cookie: userA.cookie, 'x-csrf-token': userA.csrfToken },
      payload: { accepted: true, termVersion: '2.0.0' }
    });

    await app.inject({
      method: 'POST',
      url: '/api/patient/records/exams',
      headers: { cookie: userA.cookie, 'x-csrf-token': userA.csrfToken },
      payload: {
        examName: 'Exame Privado Titular A',
        performedAt: '2026-12-05T00:00:00.000Z',
        status: 'disponivel',
        facility: 'UBS A',
        summaryForPatient: 'Resumo A'
      }
    });

    await app.inject({
      method: 'POST',
      url: '/api/patient/records/exams',
      headers: { cookie: userB.cookie, 'x-csrf-token': userB.csrfToken },
      payload: {
        examName: 'Exame Secreto Titular B',
        performedAt: '2026-12-06T00:00:00.000Z',
        status: 'disponivel',
        facility: 'UBS B',
        summaryForPatient: 'Resumo B'
      }
    });

    // Gera uma conversa local Categoria B para Titular A
    await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: { cookie: userA.cookie, 'x-csrf-token': userA.csrfToken },
      payload: { message: 'Qual foi meu último exame?' }
    });

    const exportRes = await app.inject({
      method: 'GET',
      url: '/api/account/export',
      headers: { cookie: userA.cookie }
    });

    expect(exportRes.statusCode).toBe(200);
    expect(String(exportRes.headers['content-disposition'])).toContain('attachment');

    const payload = exportRes.json().export;
    expect(payload.profile.email).toBe('titular.a@teste.local');
    expect(payload.profile.passwordHash).toBeUndefined();
    expect(payload.consents).toHaveLength(1);
    expect(payload.conversations).toHaveLength(1);
    expect(payload.conversations[0].messages.length).toBeGreaterThanOrEqual(2);
    expect(payload.patientRecords.exams).toHaveLength(1);
    expect(payload.patientRecords.exams[0].examName).toBe('Exame Privado Titular A');

    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('Exame Secreto Titular B');
    expect(serialized).not.toContain('titular.b@teste.local');
    expect(serialized).not.toContain('passwordHash');
    expect(externalAI.chat).not.toHaveBeenCalled();

    await app.close();
  });

  it('exige senha válida + CSRF para excluir conta, remove todos os dados e preserva auditoria anonimizada', async () => {
    const externalAI = createZeroCallAI();
    const { app, patientRecordRepo, conversationRepo, auditLogger } = await buildApp({
      env: loadEnvConfig({ NODE_ENV: 'test' }),
      aiProvider: externalAI,
      seedDefaultKnowledge: false,
      logger: new SafeLogger(() => {})
    });

    const userA = await registerUser(app, 'excluir.a@teste.local', 'Conta A', 'SenhaCorreta#2026');
    const userB = await registerUser(app, 'manter.b@teste.local', 'Conta B', 'SenhaCorreta#2026');

    await app.inject({
      method: 'POST',
      url: '/api/patient/records/exams',
      headers: { cookie: userA.cookie, 'x-csrf-token': userA.csrfToken },
      payload: {
        examName: 'Hemograma Conta A',
        performedAt: '2026-12-01T00:00:00.000Z',
        status: 'disponivel',
        facility: 'UBS Central',
        summaryForPatient: 'Anotação A'
      }
    });

    await app.inject({
      method: 'POST',
      url: '/api/patient/records/exams',
      headers: { cookie: userB.cookie, 'x-csrf-token': userB.csrfToken },
      payload: {
        examName: 'Hemograma Conta B',
        performedAt: '2026-12-02T00:00:00.000Z',
        status: 'disponivel',
        facility: 'UBS Sul',
        summaryForPatient: 'Anotação B'
      }
    });

    await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: { cookie: userA.cookie, 'x-csrf-token': userA.csrfToken },
      payload: { message: 'Qual foi meu último exame?' }
    });

    // 1. Sem CSRF -> 403
    const noCsrf = await app.inject({
      method: 'DELETE',
      url: '/api/account',
      headers: { cookie: userA.cookie },
      payload: { password: 'SenhaCorreta#2026' }
    });
    expect(noCsrf.statusCode).toBe(403);

    // 2. Sem senha -> 400
    const emptyPwd = await app.inject({
      method: 'DELETE',
      url: '/api/account',
      headers: { cookie: userA.cookie, 'x-csrf-token': userA.csrfToken },
      payload: { password: '' }
    });
    expect(emptyPwd.statusCode).toBe(400);

    // 3. Senha incorreta -> 401 e conta permanece ativa
    const wrongPwd = await app.inject({
      method: 'DELETE',
      url: '/api/account',
      headers: { cookie: userA.cookie, 'x-csrf-token': userA.csrfToken },
      payload: { password: 'SenhaErrada#9999' }
    });
    expect(wrongPwd.statusCode).toBe(401);

    const stillLogged = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: userA.cookie }
    });
    expect(stillLogged.statusCode).toBe(200);

    // 4. Senha correta + CSRF -> 200 e remoção completa
    const deleted = await app.inject({
      method: 'DELETE',
      url: '/api/account',
      headers: { cookie: userA.cookie, 'x-csrf-token': userA.csrfToken },
      payload: { password: 'SenhaCorreta#2026' }
    });
    expect(deleted.statusCode).toBe(200);

    // Sessão antiga não funciona mais
    const meAfter = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: userA.cookie }
    });
    expect(meAfter.statusCode).toBe(401);

    // Login com a conta excluída falha
    const loginAfter = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'excluir.a@teste.local', password: 'SenhaCorreta#2026' }
    });
    expect(loginAfter.statusCode).toBe(401);

    // Registros e conversas da Conta A foram removidos
    const recordsA = await patientRecordRepo.getBundleByUserId(userA.userId);
    expect(recordsA.exams).toHaveLength(0);
    const convsA = await conversationRepo.listByUser(userA.userId);
    expect(convsA).toHaveLength(0);

    // Conta B continua intacta
    const recordsB = await app.inject({
      method: 'GET',
      url: '/api/patient/records',
      headers: { cookie: userB.cookie }
    });
    expect(recordsB.statusCode).toBe(200);
    expect(recordsB.json().records.exams).toHaveLength(1);

    // Trilha de auditoria técnica preservada, anonimizada (actorUserId = null) e sem conteúdo clínico
    const audit = await auditLogger.getSummary(30);
    const deleteEvents = audit.recentEvents.filter((e) => e.action === 'account.delete');
    expect(deleteEvents.length).toBeGreaterThanOrEqual(2); // 1 denied + 1 allowed
    expect(deleteEvents.every((e) => e.actorUserId === null)).toBe(true);
    expect(JSON.stringify(audit)).not.toContain('Hemograma Conta A');
    expect(externalAI.chat).not.toHaveBeenCalled();

    await app.close();
  });
});
