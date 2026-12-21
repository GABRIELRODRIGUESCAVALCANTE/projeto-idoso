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
  fullName: string
) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { email, fullName, password: 'SenhaPaciente#2026' }
  });
  expect(res.statusCode).toBe(201);
  return {
    cookie: getCookie(res.headers['set-cookie']),
    csrfToken: res.json().csrfToken as string,
    userId: res.json().user.id as string
  };
}

describe('Categoria B — Cadastro e exclusão de registros do paciente (isolamento e LGPD)', () => {
  it('permite ao paciente cadastrar exames, medicamentos e consultas, reflete no chat local sem acionar IA externa e isola entre usuários', async () => {
    const externalAI = createZeroCallAI();
    const { app, ragService, auditLogger } = await buildApp({
      env: loadEnvConfig({ NODE_ENV: 'test' }),
      aiProvider: externalAI,
      seedDefaultKnowledge: false,
      logger: new SafeLogger(() => {})
    });

    const pacienteA = await registerUser(app, 'dono@teste.local', 'Paciente A Fictício');
    const pacienteB = await registerUser(app, 'outro@teste.local', 'Paciente B Fictício');

    // 1. Paciente A cadastra um exame pessoal
    const examRes = await app.inject({
      method: 'POST',
      url: '/api/patient/records/exams',
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken },
      payload: {
        examName: 'Glicemia em Jejum (Fictício)',
        performedAt: '2026-12-10T00:00:00.000Z',
        status: 'disponivel',
        facility: 'Laboratório Municipal Exemplo',
        summaryForPatient: 'Levar resultado impresso na próxima consulta.'
      }
    });
    expect(examRes.statusCode).toBe(201);
    const examId = examRes.json().exam.id as string;

    // 2. Paciente A cadastra um medicamento
    const medRes = await app.inject({
      method: 'POST',
      url: '/api/patient/records/medications',
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken },
      payload: {
        medicationName: 'Vitamina D Exemplo',
        dosage: '1000 UI',
        schedule: '1 cápsula após o almoço',
        prescribedBy: 'Dr. Carlos Exemplo — CRM 000000',
        active: true,
        startedAt: '2026-11-01T00:00:00.000Z'
      }
    });
    expect(medRes.statusCode).toBe(201);
    const medId = medRes.json().medication.id as string;

    // 3. Paciente A cadastra uma consulta
    const apptRes = await app.inject({
      method: 'POST',
      url: '/api/patient/records/appointments',
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken },
      payload: {
        specialty: 'Odontologia',
        professionalName: 'Dra. Luiza Exemplo',
        facility: 'UBS Jardim Exemplo',
        appointmentAt: '2026-12-18T10:00:00.000Z',
        status: 'realizada',
        notesForPatient: 'Retorno agendado em 6 meses para limpeza.'
      }
    });
    expect(apptRes.statusCode).toBe(201);
    const apptId = apptRes.json().appointment.id as string;

    // 4. Nenhum registro do paciente pode contaminar a base pública RAG
    const ragDocs = await ragService.listDocuments({ includeInactive: true });
    expect(ragDocs).toHaveLength(0);

    // 5. Chat Categoria B responde localmente com o exame recém-cadastrado (ZERO chamada externa)
    const chatExam = await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken },
      payload: { message: 'Qual foi meu último exame?' }
    });
    expect(chatExam.statusCode).toBe(200);
    expect(chatExam.json().data.category).toBe('personal_record');
    expect(chatExam.json().data.assistantMessage.content).toContain('Glicemia em Jejum');
    expect(externalAI.chat).not.toHaveBeenCalled();

    // 6. Paciente B NÃO enxerga nem consegue excluir registros do Paciente A (Anti-IDOR)
    const recordsB = await app.inject({
      method: 'GET',
      url: '/api/patient/records',
      headers: { cookie: pacienteB.cookie }
    });
    expect(recordsB.statusCode).toBe(200);
    expect(recordsB.json().records.exams).toHaveLength(0);

    const delExamByB = await app.inject({
      method: 'DELETE',
      url: `/api/patient/records/exams/${examId}`,
      headers: { cookie: pacienteB.cookie, 'x-csrf-token': pacienteB.csrfToken }
    });
    expect(delExamByB.statusCode).toBe(404);

    // 7. Paciente A consegue excluir seus próprios registros
    const delExamByA = await app.inject({
      method: 'DELETE',
      url: `/api/patient/records/exams/${examId}`,
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken }
    });
    expect(delExamByA.statusCode).toBe(200);

    const delMedByA = await app.inject({
      method: 'DELETE',
      url: `/api/patient/records/medications/${medId}`,
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken }
    });
    expect(delMedByA.statusCode).toBe(200);

    const delApptByA = await app.inject({
      method: 'DELETE',
      url: `/api/patient/records/appointments/${apptId}`,
      headers: { cookie: pacienteA.cookie, 'x-csrf-token': pacienteA.csrfToken }
    });
    expect(delApptByA.statusCode).toBe(200);

    // 8. Auditoria registrou eventos sem expor nenhum dado clínico
    const audit = await auditLogger.getSummary(30);
    const serializedAudit = JSON.stringify(audit);
    expect(serializedAudit).not.toContain('Glicemia em Jejum');
    expect(serializedAudit).not.toContain('Vitamina D Exemplo');
    expect(serializedAudit).not.toContain('Dra. Luiza Exemplo');
    expect(audit.byAction['patient_record.exam.create']).toBe(1);
    expect(audit.byOutcome.denied).toBeGreaterThanOrEqual(1);

    await app.close();
  });
});
