import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { DocumentSecurityError, type RagService } from '../../rag/index.js';

const isoDateString = z
  .string()
  .refine((val) => !Number.isNaN(Date.parse(val)), 'Data de revisão inválida (use formato ISO 8601).');

const createDocumentJsonSchema = z.object({
  title: z.string().trim().min(3, 'Título obrigatório (mínimo 3 caracteres).').max(200),
  source: z.string().trim().min(3, 'Origem institucional obrigatória.').max(240),
  category: z.string().trim().min(2, 'Categoria médica obrigatória.').max(80),
  version: z.string().trim().min(1, 'Versão do documento obrigatória.').max(40).default('1.0.0'),
  reviewedBy: z.string().trim().min(3, 'Responsável pela revisão obrigatório.').max(140),
  reviewedAt: isoDateString,
  content: z.string().trim().min(30, 'Conteúdo deve ter no mínimo 30 caracteres.').max(200_000),
  isActive: z.boolean().optional().default(true)
});

const multipartMetadataSchema = createDocumentJsonSchema.omit({ content: true });

const updateDocumentBodySchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    source: z.string().trim().min(3).max(240).optional(),
    category: z.string().trim().min(2).max(80).optional(),
    version: z.string().trim().min(1).max(40).optional(),
    reviewedBy: z.string().trim().min(3).max(140).optional(),
    reviewedAt: isoDateString.optional(),
    isActive: z.boolean().optional(),
    content: z.string().trim().min(30).max(200_000).optional()
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'Informe ao menos um campo para atualizar.'
  });

const listDocumentsQuerySchema = z.object({
  category: z.string().trim().min(1).max(80).optional(),
  includeInactive: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? true : v === 'true'))
});

const documentIdParamSchema = z.object({
  id: z.string().uuid('Identificador de documento inválido.')
});

export interface KnowledgeRoutesDeps {
  ragService: RagService;
  requireAdminOrReviewer: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
}

export async function registerKnowledgeRoutes(
  app: FastifyInstance,
  deps: KnowledgeRoutesDeps
): Promise<void> {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  // Listagem administrativa da base de conhecimento médico
  typedApp.get(
    '/api/knowledge/documents',
    {
      preHandler: [deps.requireAdminOrReviewer],
      schema: {
        tags: ['Base de Conhecimento (Admin)'],
        summary: 'Lista documentos médicos revisados cadastrados na base RAG',
        querystring: listDocumentsQuerySchema
      }
    },
    async (request) => {
      const documents = await deps.ragService.listDocuments({
        category: request.query.category,
        includeInactive: request.query.includeInactive
      });
      return {
        success: true,
        documents
      };
    }
  );

  // Cadastro e indexação (suporta JSON ou multipart/form-data com PDF/TXT/MD)
  app.post(
    '/api/knowledge/documents',
    {
      preHandler: [deps.requireAdminOrReviewer],
      schema: {
        tags: ['Base de Conhecimento (Admin)'],
        summary: 'Importa, valida, divide em trechos e indexa documento médico autorizado (JSON ou PDF/TXT)'
      }
    },
    async (request, reply) => {
      const userId = request.authContext!.user.id;

      if (request.isMultipart()) {
        const fields: Record<string, string> = {};
        let fileBuffer: Buffer | null = null;
        let filename: string | undefined;

        for await (const part of request.parts()) {
          if (part.type === 'file') {
            filename = part.filename;
            fileBuffer = await part.toBuffer();
          } else {
            fields[part.fieldname] = String(part.value ?? '');
          }
        }

        if (!fileBuffer) {
          throw new DocumentSecurityError(
            'EMPTY_DOCUMENT',
            400,
            'Envie um arquivo PDF, TXT ou Markdown no campo multipart.'
          );
        }

        const parsedMeta = multipartMetadataSchema.safeParse({
          title: fields.title,
          source: fields.source,
          category: fields.category,
          version: fields.version || '1.0.0',
          reviewedBy: fields.reviewedBy,
          reviewedAt: fields.reviewedAt,
          isActive:
            fields.isActive === undefined
              ? true
              : fields.isActive.trim().toLowerCase() !== 'false'
        });

        if (!parsedMeta.success) {
          return reply.status(400).send({
            success: false,
            code: 'VALIDATION_ERROR',
            error: parsedMeta.error.issues[0]?.message || 'Metadados do documento inválidos.'
          });
        }

        const document = await deps.ragService.ingestUploadedFile({
          ...parsedMeta.data,
          buffer: fileBuffer,
          filename,
          createdBy: userId
        });

        return reply.status(201).send({
          success: true,
          document
        });
      }

      const parsedBody = createDocumentJsonSchema.safeParse(request.body);
      if (!parsedBody.success) {
        return reply.status(400).send({
          success: false,
          code: 'VALIDATION_ERROR',
          error: parsedBody.error.issues[0]?.message || 'Dados do documento inválidos.'
        });
      }

      const document = await deps.ragService.ingestTextDocument({
        ...parsedBody.data,
        createdBy: userId
      });

      return reply.status(201).send({
        success: true,
        document
      });
    }
  );

  // Atualização de metadados, versão, conteúdo (com reindexação) ou desativação
  typedApp.patch(
    '/api/knowledge/documents/:id',
    {
      preHandler: [deps.requireAdminOrReviewer],
      schema: {
        tags: ['Base de Conhecimento (Admin)'],
        summary: 'Atualiza metadados, reindexa conteúdo ou desativa documento desatualizado',
        params: documentIdParamSchema,
        body: updateDocumentBodySchema
      }
    },
    async (request, reply) => {
      const updated = await deps.ragService.updateDocument(request.params.id, request.body);
      if (!updated) {
        return reply.status(404).send({
          success: false,
          code: 'DOCUMENT_NOT_FOUND',
          error: 'Documento não encontrado na base de conhecimento.'
        });
      }

      return reply.status(200).send({
        success: true,
        document: updated
      });
    }
  );

  // Exclusão definitiva do documento e dos vetores associados
  typedApp.delete(
    '/api/knowledge/documents/:id',
    {
      preHandler: [deps.requireAdminOrReviewer],
      schema: {
        tags: ['Base de Conhecimento (Admin)'],
        summary: 'Remove permanentemente um documento e seus vetores da base RAG',
        params: documentIdParamSchema
      }
    },
    async (request, reply) => {
      const deleted = await deps.ragService.deleteDocument(request.params.id);
      if (!deleted) {
        return reply.status(404).send({
          success: false,
          code: 'DOCUMENT_NOT_FOUND',
          error: 'Documento não encontrado na base de conhecimento.'
        });
      }

      return reply.status(200).send({
        success: true,
        deletedId: request.params.id
      });
    }
  );
}
