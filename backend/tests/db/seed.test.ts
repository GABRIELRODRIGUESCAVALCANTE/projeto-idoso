import { describe, expect, it } from 'vitest';
import { seedDevelopmentData } from '../../src/db/seed.js';
import { InMemoryAuthRepository } from '../../src/modules/auth/AuthRepository.js';
import { AuthService } from '../../src/modules/auth/AuthService.js';
import { InMemoryPatientRecordRepository } from '../../src/modules/patient/PatientRecordRepository.js';
import { PatientRecordService } from '../../src/modules/patient/PatientRecordService.js';
import { AuditLogger, InMemoryAuditRepository } from '../../src/security/AuditLogger.js';
import {
  DEFAULT_PUBLIC_HEALTH_DOCUMENTS,
  DeterministicLocalEmbeddingProvider,
  InMemoryVectorStore,
  RagService
} from '../../src/rag/index.js';

function createMemoryDeps(nodeEnv: 'development' | 'test' | 'production' = 'development') {
  const authRepo = new InMemoryAuthRepository();
  const authService = new AuthService(authRepo, 24);
  const auditLogger = new AuditLogger(new InMemoryAuditRepository());
  const patientRecordRepo = new InMemoryPatientRecordRepository();
  const patientRecordService = new PatientRecordService(patientRecordRepo, auditLogger);
  const ragService = new RagService({
    vectorStore: new InMemoryVectorStore(),
    embeddingProvider: new DeterministicLocalEmbeddingProvider(),
    defaultTopK: 4,
    minSimilarity: 0.12
  });

  return {
    nodeEnv,
    authRepo,
    authService,
    patientRecordService,
    ragService
  };
}

describe('db:seed (seedDevelopmentData)', () => {
  it('bloqueia execução em NODE_ENV=production', async () => {
    const deps = createMemoryDeps('production');
    await expect(seedDevelopmentData(deps)).rejects.toThrow(/proibido em ambiente de produção/i);
  });

  it('popula documentos públicos e contas fictícias e é idempotente em reexecuções', async () => {
    const deps = createMemoryDeps('development');

    const first = await seedDevelopmentData(deps);
    expect(first.documentsCreated).toBe(DEFAULT_PUBLIC_HEALTH_DOCUMENTS.length);
    expect(first.usersCreated).toBe(2);
    expect(first.patientRecordsSeeded).toBe(true);

    const demoPatient = await deps.authRepo.findUserByEmail('paciente.demo@saude.local');
    const demoAdmin = await deps.authRepo.findUserByEmail('admin.demo@saude.local');
    expect(demoPatient?.role).toBe('patient');
    expect(demoAdmin?.role).toBe('admin');

    const records = await deps.patientRecordService.getOwnRecords(demoPatient!.id, 'patient');
    expect(records.exams.length).toBeGreaterThan(0);
    expect(records.medications.length).toBeGreaterThan(0);
    expect(records.appointments.length).toBeGreaterThan(0);

    // Segunda execução não deve duplicar documentos nem contas
    const second = await seedDevelopmentData(deps);
    expect(second.documentsCreated).toBe(0);
    expect(second.usersCreated).toBe(0);
    expect(second.patientRecordsSeeded).toBe(false);
  });
});
