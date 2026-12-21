import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvConfig } from '../config/env.js';
import { createDatabaseClient } from './client.js';
import { PostgresAuthRepository, type AuthRepository } from '../modules/auth/AuthRepository.js';
import { AuthService } from '../modules/auth/AuthService.js';
import { PostgresPatientRecordRepository } from '../modules/patient/PatientRecordRepository.js';
import { PatientRecordService } from '../modules/patient/PatientRecordService.js';
import { AuditLogger, PostgresAuditRepository } from '../security/AuditLogger.js';
import {
  createEmbeddingProvider,
  DEFAULT_PUBLIC_HEALTH_DOCUMENTS,
  PostgresVectorStore,
  RagService
} from '../rag/index.js';
import { safeLogger } from '../utils/safeLogger.js';

const __filename = fileURLToPath(import.meta.url);

export interface SeedDependencies {
  nodeEnv: 'development' | 'test' | 'production';
  authRepo: AuthRepository;
  authService: AuthService;
  patientRecordService: PatientRecordService;
  ragService: RagService;
}

export interface SeedResult {
  documentsCreated: number;
  usersCreated: number;
  patientRecordsSeeded: boolean;
}

/**
 * Popula dados estritamente fictícios e documentos públicos de exemplo para
 * desenvolvimento/homologação local. Bloqueado em NODE_ENV=production.
 */
export async function seedDevelopmentData(deps: SeedDependencies): Promise<SeedResult> {
  if (deps.nodeEnv === 'production') {
    throw new Error('Seed de demonstração é proibido em ambiente de produção (NODE_ENV=production).');
  }

  let documentsCreated = 0;
  let usersCreated = 0;
  let patientRecordsSeeded = false;

  const existingDocs = await deps.ragService.listDocuments({ includeInactive: true });
  const existingTitles = new Set(existingDocs.map((d) => d.title.toLowerCase()));

  for (const doc of DEFAULT_PUBLIC_HEALTH_DOCUMENTS) {
    if (!existingTitles.has(doc.title.toLowerCase())) {
      await deps.ragService.ingestTextDocument(doc);
      documentsCreated += 1;
    }
  }

  const existingDemoPatient = await deps.authRepo.findUserByEmail('paciente.demo@saude.local');
  if (!existingDemoPatient) {
    const demoPatient = await deps.authService.createUserWithRole({
      email: 'paciente.demo@saude.local',
      fullName: 'Maria Exemplo (Fictícia)',
      password: 'PacienteDemo#2026',
      role: 'patient'
    });
    await deps.patientRecordService.seedSyntheticRecordsForPatient(demoPatient.id);
    usersCreated += 1;
    patientRecordsSeeded = true;
  }

  const existingDemoAdmin = await deps.authRepo.findUserByEmail('admin.demo@saude.local');
  if (!existingDemoAdmin) {
    await deps.authService.createUserWithRole({
      email: 'admin.demo@saude.local',
      fullName: 'Equipe Curadoria (Fictícia)',
      password: 'AdminDemo#2026',
      role: 'admin'
    });
    usersCreated += 1;
  }

  return { documentsCreated, usersCreated, patientRecordsSeeded };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const env = loadEnvConfig();

  if (env.NODE_ENV === 'production') {
    console.error('Seed bloqueado: não execute db:seed em NODE_ENV=production.');
    process.exit(1);
  }

  if (!env.DATABASE_URL) {
    console.error(
      'DATABASE_URL não configurada. Configure em backend/.env (ex.: subindo o docker-compose.yml) antes de rodar db:seed.'
    );
    process.exit(1);
  }

  const db = createDatabaseClient(env.DATABASE_URL, env.DATABASE_SSL);
  const authRepo = new PostgresAuthRepository(db.pool);
  const authService = new AuthService(authRepo, env.SESSION_TTL_HOURS, safeLogger);
  const auditRepo = new PostgresAuditRepository(db.pool);
  const auditLogger = new AuditLogger(auditRepo, safeLogger);
  const patientRecordRepo = new PostgresPatientRecordRepository(db.pool);
  const patientRecordService = new PatientRecordService(patientRecordRepo, auditLogger);
  const vectorStore = new PostgresVectorStore(db.pool);
  const embeddingProvider = createEmbeddingProvider(env);
  const ragService = new RagService({
    vectorStore,
    embeddingProvider,
    defaultTopK: env.RAG_TOP_K,
    minSimilarity: env.RAG_MIN_SIMILARITY,
    logger: safeLogger
  });

  seedDevelopmentData({
    nodeEnv: env.NODE_ENV,
    authRepo,
    authService,
    patientRecordService,
    ragService
  })
    .then((result) => {
      console.log(
        `Seed concluído: ${result.documentsCreated} documento(s) RAG criado(s), ${result.usersCreated} conta(s) fictícia(s) criada(s).`
      );
    })
    .catch((err) => {
      console.error('Erro ao executar seed:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await db.close();
    });
}
