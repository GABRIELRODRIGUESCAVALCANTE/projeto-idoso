import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { UsageSummary } from '../../ai/UsageController.js';
import type { AuditLogger } from '../../security/AuditLogger.js';
import type { AnswerFeedbackRepository } from '../chat/AnswerFeedbackRepository.js';
import type { ConversationRepository } from '../chat/ConversationRepository.js';

const auditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

export interface AdminRoutesDeps {
  requireAdmin: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  getUsageSummary: () => UsageSummary;
  getProviderMeta: () => {
    provider: string;
    defaultModel: string;
    fallbackProvider: string | null;
    strictOutboundGuard: boolean;
  };
  auditLogger: AuditLogger;
  conversationRepo: ConversationRepository;
  feedbackRepo: AnswerFeedbackRepository;
}

export async function registerAdminRoutes(
  app: FastifyInstance,
  deps: AdminRoutesDeps
): Promise<void> {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  // Rota obrigatória da Seção 9: consumo e auditoria técnica (zero conteúdo clínico)
  typedApp.get(
    '/api/ai/admin/usage',
    {
      preHandler: [deps.requireAdmin],
      schema: {
        tags: ['Administração & Auditoria'],
        summary: 'Exibe métricas agregadas de consumo de IA e resumo de eventos de auditoria (restrito a administradores)',
        querystring: auditQuerySchema
      }
    },
    async (request) => {
      const ctx = request.authContext!;
      await deps.auditLogger.record({
        actorUserId: ctx.user.id,
        actorRole: ctx.user.role,
        action: 'admin.usage.read',
        resourceType: 'ai_usage',
        outcome: 'allowed',
        ipAddress: request.ip
      });

      const [auditSummary, feedbackSummary] = await Promise.all([
        deps.auditLogger.getSummary(request.query.limit),
        deps.feedbackRepo.getSummary()
      ]);
      return {
        success: true,
        provider: deps.getProviderMeta(),
        usage: deps.getUsageSummary(),
        audit: auditSummary,
        feedback: feedbackSummary
      };
    }
  );

  // Execução da política de retenção LGPD (elimina conversas com prazo vencido)
  typedApp.post(
    '/api/ai/admin/retention/purge',
    {
      preHandler: [deps.requireAdmin],
      schema: {
        tags: ['Administração & Auditoria'],
        summary: 'Executa expurgo de conversas expiradas pela política de retenção LGPD'
      }
    },
    async (request) => {
      const ctx = request.authContext!;
      const purgedCount = await deps.conversationRepo.purgeExpired(new Date());
      await deps.auditLogger.record({
        actorUserId: ctx.user.id,
        actorRole: ctx.user.role,
        action: 'lgpd.retention.purge',
        resourceType: 'conversation',
        outcome: 'allowed',
        reasonCode: `purged_${purgedCount}`,
        ipAddress: request.ip
      });

      return {
        success: true,
        purgedConversations: purgedCount
      };
    }
  );
}
