import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { EnvConfig } from '../../config/env.js';
import type { AuditLogger } from '../../security/AuditLogger.js';
import type { AuthService } from '../auth/AuthService.js';
import type { AnswerFeedbackRepository } from '../chat/AnswerFeedbackRepository.js';
import type { ConversationRepository } from '../chat/ConversationRepository.js';
import type { PatientRecordRepository } from '../patient/PatientRecordRepository.js';

const deleteAccountBodySchema = z.object({
  password: z
    .string()
    .min(1, 'Informe sua senha atual para confirmar a exclusão definitiva da conta.')
    .max(128)
});

export interface AccountRoutesDeps {
  authService: AuthService;
  conversationRepo: ConversationRepository;
  feedbackRepo: AnswerFeedbackRepository;
  patientRecordRepo: PatientRecordRepository;
  auditLogger: AuditLogger;
  env: EnvConfig;
  requireAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
}

export async function registerAccountRoutes(
  app: FastifyInstance,
  deps: AccountRoutesDeps
): Promise<void> {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();
  const isProd = deps.env.NODE_ENV === 'production';

  // LGPD Art. 18, V — Portabilidade / acesso completo aos próprios dados em JSON
  typedApp.get(
    '/api/account/export',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['LGPD & Privacidade'],
        summary: 'Exporta perfil, consentimentos, conversas e registros do próprio titular em JSON'
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const [consents, conversations, patientRecords] = await Promise.all([
        deps.authService.listConsents(ctx.user.id),
        deps.conversationRepo.listDetailsByUser(ctx.user.id),
        deps.patientRecordRepo.getBundleByUserId(ctx.user.id)
      ]);

      await deps.auditLogger.record({
        actorUserId: ctx.user.id,
        actorRole: ctx.user.role,
        action: 'account.export',
        resourceType: 'account',
        resourceId: ctx.user.id,
        category: 'personal_record',
        outcome: 'allowed',
        ipAddress: request.ip
      });

      const dateTag = new Date().toISOString().slice(0, 10);
      reply.header(
        'Content-Disposition',
        `attachment; filename="meus-dados-cuidar-entender-${dateTag}.json"`
      );

      return {
        success: true,
        export: {
          exportedAt: new Date().toISOString(),
          lgpdNotice:
            'Exportação gerada a pedido do titular autenticado conforme Art. 18 da LGPD. Guarde este arquivo em local seguro.',
          profile: ctx.user,
          consents,
          conversations,
          patientRecords
        }
      };
    }
  );

  // LGPD Art. 18, VI — Eliminação definitiva da conta e dos dados vinculados
  typedApp.delete(
    '/api/account',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['LGPD & Privacidade'],
        summary:
          'Exclui definitivamente a conta, sessões, conversas e registros do titular autenticado (exige senha + CSRF)',
        body: deleteAccountBodySchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const passwordOk = await deps.authService.verifyUserPassword(
        ctx.user.id,
        request.body.password
      );

      if (!passwordOk) {
        await deps.auditLogger.record({
          actorUserId: ctx.user.id,
          actorRole: ctx.user.role,
          action: 'account.delete',
          resourceType: 'account',
          resourceId: ctx.user.id,
          category: 'personal_record',
          outcome: 'denied',
          reasonCode: 'invalid_password',
          ipAddress: request.ip
        });
        return reply.status(401).send({
          success: false,
          code: 'INVALID_CREDENTIALS',
          error: 'Senha incorreta. A exclusão da conta não foi executada.'
        });
      }

      await deps.auditLogger.record({
        actorUserId: ctx.user.id,
        actorRole: ctx.user.role,
        action: 'account.delete',
        resourceType: 'account',
        resourceId: null,
        category: 'personal_record',
        outcome: 'allowed',
        ipAddress: request.ip
      });

      // Remove feedbacks, conversas, registros privados e conta (em Postgres, ON DELETE CASCADE garante integridade)
      await deps.feedbackRepo.deleteAllForUser(ctx.user.id);
      await deps.conversationRepo.deleteAllForUser(ctx.user.id);
      await deps.patientRecordRepo.deleteAllForUser(ctx.user.id);
      await deps.authService.deleteUserAccount(ctx.user.id);
      await deps.auditLogger.anonymizeActor(ctx.user.id);

      reply.clearCookie(deps.env.SESSION_COOKIE_NAME, {
        httpOnly: true,
        secure: isProd,
        sameSite: 'lax',
        path: '/'
      });

      return reply.status(200).send({
        success: true,
        message: 'Sua conta e todos os seus dados vinculados foram excluídos definitivamente.'
      });
    }
  );
}
