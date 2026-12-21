import crypto from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler
} from 'fastify-type-provider-zod';
import {
  createAIProvider,
  FallbackAIProvider,
  isAIProviderError,
  ModelRegistry,
  UsageController,
  type AIProvider
} from './ai/index.js';
import { loadEnvConfig, type EnvConfig } from './config/env.js';
import { createDatabaseClient, type DatabaseClient } from './db/client.js';
import { registerAdminRoutes } from './modules/admin/adminRoutes.js';
import {
  InMemoryAuthRepository,
  PostgresAuthRepository,
  type AuthRepository
} from './modules/auth/AuthRepository.js';
import { AuthError, AuthService } from './modules/auth/AuthService.js';
import { registerAuthRoutes } from './modules/auth/authRoutes.js';
import { registerAccountRoutes } from './modules/account/accountRoutes.js';
import {
  InMemoryConversationRepository,
  PostgresConversationRepository,
  type ConversationRepository
} from './modules/chat/ConversationRepository.js';
import {
  InMemoryAnswerFeedbackRepository,
  PostgresAnswerFeedbackRepository,
  type AnswerFeedbackRepository
} from './modules/chat/AnswerFeedbackRepository.js';
import { ChatDomainError, ChatService, type RagRetriever } from './modules/chat/ChatService.js';
import { registerChatRoutes } from './modules/chat/chatRoutes.js';
import { registerKnowledgeRoutes } from './modules/knowledge/knowledgeRoutes.js';
import {
  InMemoryPatientRecordRepository,
  PostgresPatientRecordRepository,
  type PatientRecordRepository
} from './modules/patient/PatientRecordRepository.js';
import {
  PatientAccessDeniedError,
  PatientRecordService
} from './modules/patient/PatientRecordService.js';
import { registerPatientRoutes } from './modules/patient/patientRoutes.js';
import {
  createEmbeddingProvider,
  DEFAULT_PUBLIC_HEALTH_DOCUMENTS,
  DocumentSecurityError,
  InMemoryVectorStore,
  PostgresVectorStore,
  RagService,
  type EmbeddingProvider,
  type VectorStore
} from './rag/index.js';
import {
  AuditLogger,
  InMemoryAuditRepository,
  PostgresAuditRepository,
  type AuditRepository
} from './security/AuditLogger.js';
import { createAuthMiddleware } from './security/authMiddleware.js';
import {
  GuardedAIProvider,
  OutboundDataBlockedError,
  OutboundDataGuard
} from './security/OutboundDataGuard.js';
import { safeLogger, type SafeLogger } from './utils/safeLogger.js';

export interface BuildAppOptions {
  env?: EnvConfig;
  aiProvider?: AIProvider;
  modelRegistry?: ModelRegistry;
  usageController?: UsageController;
  authRepo?: AuthRepository;
  conversationRepo?: ConversationRepository;
  vectorStore?: VectorStore;
  patientRecordRepo?: PatientRecordRepository;
  auditRepo?: AuditRepository;
  embeddingProvider?: EmbeddingProvider;
  ragService?: RagService;
  ragRetriever?: RagRetriever;
  seedDefaultKnowledge?: boolean;
  seedDemoAccounts?: boolean;
  logger?: SafeLogger;
  enforceCsrf?: boolean;
  rateLimitMax?: number;
}

export interface BuiltAppContext {
  app: FastifyInstance;
  env: EnvConfig;
  aiProvider: AIProvider;
  modelRegistry: ModelRegistry;
  usageController: UsageController;
  authService: AuthService;
  chatService: ChatService;
  conversationRepo: ConversationRepository;
  patientRecordRepo: PatientRecordRepository;
  patientRecordService: PatientRecordService;
  ragService: RagService;
  auditLogger: AuditLogger;
  dbClient: DatabaseClient | null;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<BuiltAppContext> {
  const env = options.env ?? loadEnvConfig();
  const logger = options.logger ?? safeLogger;

  if (env.NODE_ENV === 'production' && (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)) {
    throw new Error(
      'SESSION_SECRET obrigatório com mínimo de 32 caracteres em ambiente de produção.'
    );
  }

  const sessionSecret =
    env.SESSION_SECRET && env.SESSION_SECRET.length >= 16
      ? env.SESSION_SECRET
      : crypto.randomBytes(32).toString('hex');

  const app = Fastify({
    // Desabilita log bruto padrão do Fastify para impedir vazamento acidental de payloads clínicos
    logger: false,
    trustProxy: true,
    bodyLimit: 1_048_576
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // Cabeçalhos de segurança HTTP (CSP ajustado quando Swagger UI estiver habilitado)
  await app.register(helmet, {
    contentSecurityPolicy: env.ENABLE_SWAGGER ? false : undefined,
    crossOriginResourcePolicy: { policy: 'cross-origin' }
  });

  // CORS restrito com suporte a cookies HttpOnly
  const allowedOrigins = new Set(
    env.CORS_ORIGIN.split(',')
      .map((o) => o.trim())
      .filter(Boolean)
  );
  await app.register(cors, {
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      const isLocalDev =
        env.NODE_ENV !== 'production' &&
        /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      if (allowedOrigins.has(origin) || isLocalDev) {
        return callback(null, true);
      }
      logger.security('http.cors.blocked', { origin });
      return callback(new Error('Origem não autorizada pela política CORS.'), false);
    }
  });

  await app.register(cookie, {
    secret: sessionSecret
  });

  await app.register(multipart, {
    limits: {
      fileSize: 10 * 1024 * 1024, // 10MB máximo por documento médico autorizado
      files: 1,
      fields: 12
    }
  });

  await app.register(rateLimit, {
    global: true,
    max: options.rateLimitMax ?? 120,
    timeWindow: '15 minutes',
    errorResponseBuilder: (_req, context) => ({
      statusCode: 429,
      success: false,
      code: 'RATE_LIMIT',
      error: 'Muitas requisições em pouco tempo. Por favor, aguarde alguns instantes e tente novamente.',
      retryAfterMs: context.ttl
    })
  });

  // OpenAPI / Swagger
  if (env.ENABLE_SWAGGER) {
    await app.register(swagger, {
      openapi: {
        info: {
          title: 'Assistente Virtual de Saúde com IA — API',
          description:
            'API REST modular para atendimento informativo em saúde em português brasileiro com segurança, privacidade (LGPD) e separação entre conhecimento médico público e dados pessoais.',
          version: '2.0.0'
        },
        tags: [
          { name: 'Autenticação', description: 'Sessões seguras em cookies HttpOnly e CSRF' },
          { name: 'IA & Saúde', description: 'Chat conversacional, streaming SSE, status e modelos' },
          { name: 'Conversas', description: 'Histórico isolado por paciente e exclusão LGPD' },
          {
            name: 'Paciente (Categoria B)',
            description: 'Consulta privada aos próprios registros protegidos (sem envio à IA externa)'
          },
          {
            name: 'Base de Conhecimento (Admin)',
            description: 'Gestão restrita de documentos médicos públicos revisados (RAG + pgvector)'
          },
          {
            name: 'Administração & Auditoria',
            description: 'Métricas agregadas de consumo e auditoria técnica (restrito a administradores)'
          },
          { name: 'LGPD & Privacidade', description: 'Gestão de consentimentos e direitos do titular' }
        ]
      },
      transform: jsonSchemaTransform
    });

    await app.register(swaggerUi, {
      routePrefix: '/docs',
      uiConfig: {
        docExpansion: 'list',
        deepLinking: false
      }
    });
  }

  // Persistência: PostgreSQL se DATABASE_URL configurada; memória para testes/dev isolado
  let dbClient: DatabaseClient | null = null;
  let authRepo: AuthRepository;
  let conversationRepo: ConversationRepository;
  let feedbackRepo: AnswerFeedbackRepository;
  let vectorStore: VectorStore;
  let patientRecordRepo: PatientRecordRepository;
  let auditRepo: AuditRepository;

  if (env.DATABASE_URL && !(options.authRepo && options.conversationRepo && options.vectorStore)) {
    dbClient = createDatabaseClient(env.DATABASE_URL, env.DATABASE_SSL);
    authRepo = options.authRepo ?? new PostgresAuthRepository(dbClient.pool);
    conversationRepo =
      options.conversationRepo ?? new PostgresConversationRepository(dbClient.pool);
    feedbackRepo = new PostgresAnswerFeedbackRepository(dbClient.pool);
    vectorStore = options.vectorStore ?? new PostgresVectorStore(dbClient.pool);
    patientRecordRepo =
      options.patientRecordRepo ?? new PostgresPatientRecordRepository(dbClient.pool);
    auditRepo = options.auditRepo ?? new PostgresAuditRepository(dbClient.pool);
  } else {
    authRepo = options.authRepo ?? new InMemoryAuthRepository();
    conversationRepo = options.conversationRepo ?? new InMemoryConversationRepository();
    feedbackRepo = new InMemoryAnswerFeedbackRepository();
    vectorStore = options.vectorStore ?? new InMemoryVectorStore();
    patientRecordRepo = options.patientRecordRepo ?? new InMemoryPatientRecordRepository();
    auditRepo = options.auditRepo ?? new InMemoryAuditRepository();
  }

  const auditLogger = new AuditLogger(auditRepo, logger);

  const usageController =
    options.usageController ??
    new UsageController({
      maxRequestsPerMinute: env.AI_MAX_REQUESTS_PER_MINUTE,
      maxTokensPerMinute: env.AI_MAX_TOKENS_PER_MINUTE
    });

  // Sempre envolve o provedor externo com OutboundDataGuard (modo seguro fail-closed por padrão)
  const rawAiProvider =
    options.aiProvider ?? createAIProvider(env, { logger, usageController });
  const outboundGuard = new OutboundDataGuard(env.OUTBOUND_DATA_GUARD_STRICT);
  const aiProvider = new GuardedAIProvider(rawAiProvider, outboundGuard, logger);

  const modelRegistry =
    options.modelRegistry ??
    new ModelRegistry({
      cacheTtlMs: env.AI_MODELS_CACHE_TTL_MS,
      logger
    });

  const embeddingProvider = options.embeddingProvider ?? createEmbeddingProvider(env);
  const ragService =
    options.ragService ??
    new RagService({
      vectorStore,
      embeddingProvider,
      defaultTopK: env.RAG_TOP_K,
      minSimilarity: env.RAG_MIN_SIMILARITY,
      logger
    });

  if (options.seedDefaultKnowledge) {
    const existingDocs = await ragService.listDocuments({ includeInactive: true });
    if (existingDocs.length === 0) {
      for (const doc of DEFAULT_PUBLIC_HEALTH_DOCUMENTS) {
        await ragService.ingestTextDocument(doc);
      }
    }
  }

  const authService = new AuthService(authRepo, env.SESSION_TTL_HOURS, logger);
  const patientRecordService = new PatientRecordService(patientRecordRepo, auditLogger);

  // Contas sintéticas de demonstração SOMENTE fora de produção quando explicitamente solicitado
  if (options.seedDemoAccounts && env.NODE_ENV !== 'production') {
    const existingDemoPatient = await authRepo.findUserByEmail('paciente.demo@saude.local');
    if (!existingDemoPatient) {
      const demoPatient = await authService.createUserWithRole({
        email: 'paciente.demo@saude.local',
        fullName: 'Maria Exemplo (Fictícia)',
        password: 'PacienteDemo#2026',
        role: 'patient'
      });
      await patientRecordService.seedSyntheticRecordsForPatient(demoPatient.id);
    }
    const existingDemoAdmin = await authRepo.findUserByEmail('admin.demo@saude.local');
    if (!existingDemoAdmin) {
      await authService.createUserWithRole({
        email: 'admin.demo@saude.local',
        fullName: 'Equipe Curadoria (Fictícia)',
        password: 'AdminDemo#2026',
        role: 'admin'
      });
    }
  }

  const chatService = new ChatService({
    aiProvider,
    conversationRepo,
    patientRecordService,
    ragRetriever: options.ragRetriever ?? ragService,
    auditLogger,
    retentionDays: env.CONVERSATION_RETENTION_DAYS,
    logger
  });

  const { requireAuth, requireRoles } = createAuthMiddleware({
    authService,
    cookieName: env.SESSION_COOKIE_NAME,
    enforceCsrf: options.enforceCsrf ?? true,
    auditLogger
  });
  const requireAdminOrReviewer = requireRoles('admin', 'reviewer');
  const requireAdmin = requireRoles('admin');

  // Tratamento centralizado de erros (sem vazamento de stack/segredos/dados clínicos)
  app.setErrorHandler((error, _request, reply) => {
    if (hasZodFastifySchemaValidationErrors(error)) {
      const firstIssue = error.validation[0];
      return reply.status(400).send({
        success: false,
        code: 'VALIDATION_ERROR',
        error: firstIssue?.message || 'Dados inválidos enviados na requisição.'
      });
    }

    if (error instanceof AuthError) {
      return reply.status(error.statusCode).send({
        success: false,
        code: error.code,
        error: error.message
      });
    }

    if (error instanceof ChatDomainError) {
      return reply.status(error.statusCode).send({
        success: false,
        code: error.code,
        error: error.message
      });
    }

    if (error instanceof DocumentSecurityError) {
      return reply.status(error.statusCode).send({
        success: false,
        code: error.code,
        error: error.message
      });
    }

    if (error instanceof PatientAccessDeniedError) {
      return reply.status(error.statusCode).send({
        success: false,
        code: error.code,
        error: error.message
      });
    }

    if (error instanceof OutboundDataBlockedError) {
      return reply.status(error.statusCode).send({
        success: false,
        code: error.code,
        error: error.userMessage
      });
    }

    if (isAIProviderError(error)) {
      if (error.code === 'RATE_LIMIT' && error.retryAfterMs) {
        reply.header('Retry-After', String(Math.ceil(error.retryAfterMs / 1000)));
      }
      const status =
        error.code === 'RATE_LIMIT'
          ? 429
          : error.code === 'TIMEOUT'
            ? 504
            : error.code === 'AUTH_ERROR'
              ? 503
              : error.code === 'MODEL_UNAVAILABLE'
                ? 503
                : error.code === 'INVALID_REQUEST'
                  ? 400
                  : error.code === 'ABORTED'
                    ? 499
                    : 503;

      return reply.status(status).send({
        success: false,
        code: error.code,
        error: error.userMessage,
        ...(error.retryAfterMs ? { retryAfterMs: error.retryAfterMs } : {})
      });
    }

    const fastifyErr = error as { statusCode?: number; code?: string; error?: string; message?: string; retryAfterMs?: number };
    const statusCode =
      fastifyErr.code === 'RATE_LIMIT'
        ? 429
        : fastifyErr.statusCode && fastifyErr.statusCode >= 400
          ? fastifyErr.statusCode
          : 500;
    if (statusCode === 429 && fastifyErr.retryAfterMs) {
      reply.header('Retry-After', String(Math.ceil(fastifyErr.retryAfterMs / 1000)));
    }
    if (statusCode >= 500) {
      logger.error('http.unhandled_error', { statusCode });
    }

    return reply.status(statusCode).send({
      success: false,
      code: statusCode === 429 ? 'RATE_LIMIT' : 'INTERNAL_ERROR',
      error:
        statusCode < 500 && (fastifyErr.error || fastifyErr.message)
          ? (fastifyErr.error || fastifyErr.message)
          : 'Ocorreu um erro interno no servidor. Tente novamente em instantes.',
      ...(statusCode === 429 && fastifyErr.retryAfterMs ? { retryAfterMs: fastifyErr.retryAfterMs } : {})
    });
  });

  app.get('/api/health', async () => ({
    status: 'online',
    service: 'Assistente Virtual de Saúde API',
    environment: env.NODE_ENV
  }));

  await registerAuthRoutes(app, { authService, env, requireAuth });
  await registerAccountRoutes(app, {
    authService,
    conversationRepo,
    feedbackRepo,
    patientRecordRepo,
    auditLogger,
    env,
    requireAuth
  });
  await registerPatientRoutes(app, { patientRecordService, requireAuth });
  await registerKnowledgeRoutes(app, { ragService, requireAdminOrReviewer });
  await registerAdminRoutes(app, {
    requireAdmin,
    getUsageSummary: () => usageController.getSummary(),
    getProviderMeta: () => ({
      provider: aiProvider.name,
      defaultModel: aiProvider.defaultModel,
      fallbackProvider:
        rawAiProvider instanceof FallbackAIProvider ? rawAiProvider.getFallbackProviderName() : null,
      strictOutboundGuard: env.OUTBOUND_DATA_GUARD_STRICT
    }),
    auditLogger,
    conversationRepo,
    feedbackRepo
  });
  await registerChatRoutes(app, {
    chatService,
    conversationRepo,
    feedbackRepo,
    auditLogger,
    aiProvider,
    modelRegistry,
    checkDatabaseStatus: async () =>
      dbClient
        ? { mode: 'postgres', connected: await dbClient.checkConnection() }
        : { mode: 'memory', connected: true },
    requireAuth
  });

  app.addHook('onClose', async () => {
    if (dbClient) {
      await dbClient.close();
    }
  });

  return {
    app,
    env,
    aiProvider,
    modelRegistry,
    usageController,
    authService,
    chatService,
    conversationRepo,
    patientRecordRepo,
    patientRecordService,
    ragService,
    auditLogger,
    dbClient
  };
}
