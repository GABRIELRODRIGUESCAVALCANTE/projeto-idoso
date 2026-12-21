import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { isAIProviderError, type AIProvider, type ModelRegistry } from '../../ai/index.js';
import type { AuditLogger } from '../../security/AuditLogger.js';
import type { AnswerFeedbackRepository } from './AnswerFeedbackRepository.js';
import type { ChatService } from './ChatService.js';
import type { ConversationRepository } from './ConversationRepository.js';

const chatBodySchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'Digite uma pergunta para continuar.')
    .max(2000, 'A mensagem excede o limite de 2.000 caracteres.'),
  conversationId: z.string().uuid('Identificador de conversa inválido.').optional(),
  model: z.string().trim().min(1).max(120).optional()
});

const modelsQuerySchema = z.object({
  refresh: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true')
});

const listConversationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0)
});

const conversationIdParamSchema = z.object({
  id: z.string().uuid('Identificador de conversa inválido.')
});

const messageIdParamSchema = z.object({
  id: z.string().uuid('Identificador de mensagem inválido.')
});

const feedbackBodySchema = z.object({
  helpful: z.boolean()
});

export interface ChatRoutesDeps {
  chatService: ChatService;
  conversationRepo: ConversationRepository;
  feedbackRepo: AnswerFeedbackRepository;
  auditLogger: AuditLogger;
  aiProvider: AIProvider;
  modelRegistry: ModelRegistry;
  checkDatabaseStatus: () => Promise<{ mode: 'postgres' | 'memory'; connected: boolean }>;
  requireAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
}

function writeSseEvent(reply: FastifyReply, event: string, data: unknown): void {
  if (!reply.raw.writableEnded) {
    reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}

export async function registerChatRoutes(app: FastifyInstance, deps: ChatRoutesDeps): Promise<void> {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  // Status público sanitizado do provedor de IA e banco (nunca expõe segredos)
  typedApp.get(
    '/api/ai/status',
    {
      schema: {
        tags: ['IA & Saúde'],
        summary: 'Verifica o estado técnico do provedor de IA e da persistência'
      }
    },
    async () => {
      const [aiStatus, dbStatus] = await Promise.all([
        deps.aiProvider.checkStatus(),
        deps.checkDatabaseStatus()
      ]);

      return {
        success: true,
        service: 'Assistente Virtual de Saúde API',
        ai: aiStatus,
        database: dbStatus
      };
    }
  );

  // Lista modelos com consulta dinâmica de disponibilidade real na conta
  typedApp.get(
    '/api/ai/models',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['IA & Saúde'],
        summary: 'Lista modelos candidatos e disponibilidade verificada na conta do provedor',
        querystring: modelsQuerySchema
      }
    },
    async (request) => {
      const discovery = await deps.modelRegistry.getModels(deps.aiProvider, {
        forceRefresh: request.query.refresh
      });

      return {
        success: true,
        provider: deps.aiProvider.name,
        defaultModel: deps.aiProvider.defaultModel,
        ...discovery
      };
    }
  );

  // Chat síncrono (JSON)
  typedApp.post(
    '/api/ai/chat',
    {
      preHandler: [deps.requireAuth],
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '1 minute'
        }
      },
      schema: {
        tags: ['IA & Saúde'],
        summary: 'Envia uma pergunta ao Assistente Virtual de Saúde',
        body: chatBodySchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const abortController = new AbortController();

      const onClose = () => {
        if (!reply.raw.writableEnded) {
          abortController.abort();
        }
      };
      request.raw.once('close', onClose);

      try {
        const result = await deps.chatService.sendMessage({
          userId: ctx.user.id,
          userRole: ctx.user.role,
          ipAddress: request.ip,
          message: request.body.message,
          conversationId: request.body.conversationId,
          model: request.body.model,
          signal: abortController.signal,
          requestId: request.id
        });

        return reply.status(200).send({
          success: true,
          data: result
        });
      } finally {
        request.raw.off('close', onClose);
      }
    }
  );

  // Chat em streaming SSE com suporte real a cancelamento pelo cliente
  typedApp.post(
    '/api/ai/chat/stream',
    {
      preHandler: [deps.requireAuth],
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '1 minute'
        }
      },
      schema: {
        tags: ['IA & Saúde'],
        summary: 'Envia uma pergunta com resposta progressiva via Server-Sent Events (SSE)',
        body: chatBodySchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const abortController = new AbortController();

      request.raw.once('close', () => {
        abortController.abort();
      });

      reply.hijack();
      const existingHeaders: Record<string, string | string[]> = {};
      for (const [key, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) {
          existingHeaders[key] = Array.isArray(value) ? value.map(String) : String(value);
        }
      }
      reply.raw.writeHead(200, {
        ...existingHeaders,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });

      try {
        for await (const event of deps.chatService.streamMessage({
          userId: ctx.user.id,
          userRole: ctx.user.role,
          ipAddress: request.ip,
          message: request.body.message,
          conversationId: request.body.conversationId,
          model: request.body.model,
          signal: abortController.signal,
          requestId: request.id
        })) {
          if (abortController.signal.aborted) break;
          writeSseEvent(reply, event.type, event);
        }
      } catch (err) {
        if (!abortController.signal.aborted) {
          if (isAIProviderError(err)) {
            writeSseEvent(reply, 'error', {
              code: err.code,
              message: err.userMessage,
              retryAfterMs: err.retryAfterMs
            });
          } else {
            writeSseEvent(reply, 'error', {
              code: 'INTERNAL_ERROR',
              message: 'Não foi possível concluir a resposta no momento. Tente novamente.'
            });
          }
        }
      } finally {
        if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
      }
    }
  );

  // Histórico de conversas isolado por paciente autenticado
  typedApp.get(
    '/api/ai/conversations',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Conversas'],
        summary: 'Lista as conversas do paciente autenticado',
        querystring: listConversationsQuerySchema
      }
    },
    async (request) => {
      const userId = request.authContext!.user.id;
      const conversations = await deps.chatService.listConversations(userId, request.query);
      return {
        success: true,
        conversations
      };
    }
  );

  // Detalhe da conversa com validação estrita de propriedade no backend
  typedApp.get(
    '/api/ai/conversations/:id',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Conversas'],
        summary: 'Recupera mensagens de uma conversa pertencente ao paciente autenticado',
        params: conversationIdParamSchema
      }
    },
    async (request) => {
      const userId = request.authContext!.user.id;
      const conversation = await deps.chatService.getConversation(userId, request.params.id);
      return {
        success: true,
        conversation
      };
    }
  );

  // Exclusão definitiva da conversa (direito do titular LGPD)
  typedApp.delete(
    '/api/ai/conversations/:id',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Conversas'],
        summary: 'Exclui definitivamente uma conversa do paciente autenticado',
        params: conversationIdParamSchema
      }
    },
    async (request) => {
      const userId = request.authContext!.user.id;
      await deps.chatService.deleteConversation(userId, request.params.id);
      return {
        success: true,
        deletedId: request.params.id
      };
    }
  );

  // Avaliação de clareza ("Essa explicação ajudou?") sem texto livre (apenas Categoria A)
  typedApp.post(
    '/api/ai/messages/:id/feedback',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['IA & Saúde'],
        summary:
          'Registra se uma resposta educativa (Categoria A) ficou clara (sem texto livre, apenas dono)',
        params: messageIdParamSchema,
        body: feedbackBodySchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const message = await deps.conversationRepo.findMessageByIdForUser(
        request.params.id,
        ctx.user.id
      );

      if (!message) {
        await deps.auditLogger.record({
          actorUserId: ctx.user.id,
          actorRole: ctx.user.role,
          action: 'chat.feedback',
          resourceType: 'message',
          resourceId: request.params.id,
          category: 'general_health',
          outcome: 'denied',
          reasonCode: 'message_not_found_or_not_owner',
          ipAddress: request.ip
        });
        return reply.status(404).send({
          success: false,
          code: 'MESSAGE_NOT_FOUND',
          error: 'Mensagem não encontrada na sua conta.'
        });
      }

      if (message.role !== 'assistant' || message.category !== 'general_health') {
        return reply.status(400).send({
          success: false,
          code: 'FEEDBACK_NOT_ALLOWED',
          error:
            'A avaliação de clareza está disponível apenas para respostas educativas da Categoria A.'
        });
      }

      const feedback = await deps.feedbackRepo.upsertFeedback({
        messageId: message.id,
        userId: ctx.user.id,
        helpful: request.body.helpful,
        sources: message.sources.map((s) => ({ documentId: s.documentId, title: s.title }))
      });

      await deps.auditLogger.record({
        actorUserId: ctx.user.id,
        actorRole: ctx.user.role,
        action: 'chat.feedback',
        resourceType: 'message',
        resourceId: message.id,
        category: 'general_health',
        outcome: 'allowed',
        reasonCode: request.body.helpful ? 'helpful' : 'not_helpful',
        ipAddress: request.ip
      });

      return {
        success: true,
        feedback
      };
    }
  );
}
