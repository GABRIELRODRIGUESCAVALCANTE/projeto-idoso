import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { CATEGORY_B_PRIVACY_NOTE, type PatientRecordService } from './PatientRecordService.js';

const isoDateString = z
  .string()
  .refine((val) => !Number.isNaN(Date.parse(val)), 'Data inválida (use formato ISO 8601).');

const patientIdParamSchema = z.object({
  userId: z.string().uuid('Identificador de paciente inválido.')
});

const recordIdParamSchema = z.object({
  id: z.string().uuid('Identificador de registro inválido.')
});

const createExamBodySchema = z.object({
  examName: z.string().trim().min(2, 'Informe o nome do exame.').max(140),
  performedAt: isoDateString,
  status: z.enum(['disponivel', 'em_analise', 'agendado']).default('disponivel'),
  facility: z.string().trim().min(2, 'Informe o laboratório ou unidade.').max(140),
  summaryForPatient: z
    .string()
    .trim()
    .min(2, 'Adicione uma anotação ou resumo para sua conferência.')
    .max(600)
});

const createMedicationBodySchema = z.object({
  medicationName: z.string().trim().min(2, 'Informe o nome do medicamento.').max(140),
  dosage: z.string().trim().min(1, 'Informe a dosagem conforme a receita.').max(80),
  schedule: z.string().trim().min(2, 'Informe os horários/orientações da receita.').max(240),
  prescribedBy: z.string().trim().min(2, 'Informe o profissional que prescreveu.').max(140),
  active: z.boolean().optional().default(true),
  startedAt: isoDateString
});

const createAppointmentBodySchema = z.object({
  specialty: z.string().trim().min(2, 'Informe a especialidade.').max(120),
  professionalName: z.string().trim().min(2, 'Informe o nome do profissional.').max(140),
  facility: z.string().trim().min(2, 'Informe o local ou unidade de saúde.').max(140),
  appointmentAt: isoDateString,
  status: z.enum(['realizada', 'agendada', 'cancelada']).default('realizada'),
  notesForPatient: z.string().trim().min(2, 'Informe uma anotação para sua consulta.').max(600)
});

const updateExamBodySchema = z
  .object({
    examName: z.string().trim().min(2, 'Informe o nome do exame.').max(140).optional(),
    performedAt: isoDateString.optional(),
    status: z.enum(['disponivel', 'em_analise', 'agendado']).optional(),
    facility: z.string().trim().min(2, 'Informe o laboratório ou unidade.').max(140).optional(),
    summaryForPatient: z
      .string()
      .trim()
      .min(2, 'Adicione uma anotação ou resumo para sua conferência.')
      .max(600)
      .optional()
  })
  .refine((val) => Object.keys(val).length > 0, 'Informe ao menos um campo para atualizar.');

const updateMedicationBodySchema = z
  .object({
    medicationName: z.string().trim().min(2, 'Informe o nome do medicamento.').max(140).optional(),
    dosage: z.string().trim().min(1, 'Informe a dosagem conforme a receita.').max(80).optional(),
    schedule: z
      .string()
      .trim()
      .min(2, 'Informe os horários/orientações da receita.')
      .max(240)
      .optional(),
    prescribedBy: z
      .string()
      .trim()
      .min(2, 'Informe o profissional que prescreveu.')
      .max(140)
      .optional(),
    active: z.boolean().optional(),
    startedAt: isoDateString.optional()
  })
  .refine((val) => Object.keys(val).length > 0, 'Informe ao menos um campo para atualizar.');

const updateAppointmentBodySchema = z
  .object({
    specialty: z.string().trim().min(2, 'Informe a especialidade.').max(120).optional(),
    professionalName: z
      .string()
      .trim()
      .min(2, 'Informe o nome do profissional.')
      .max(140)
      .optional(),
    facility: z
      .string()
      .trim()
      .min(2, 'Informe o local ou unidade de saúde.')
      .max(140)
      .optional(),
    appointmentAt: isoDateString.optional(),
    status: z.enum(['realizada', 'agendada', 'cancelada']).optional(),
    notesForPatient: z
      .string()
      .trim()
      .min(2, 'Informe uma anotação para sua consulta.')
      .max(600)
      .optional()
  })
  .refine((val) => Object.keys(val).length > 0, 'Informe ao menos um campo para atualizar.');

export interface PatientRoutesDeps {
  patientRecordService: PatientRecordService;
  requireAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
}

export async function registerPatientRoutes(
  app: FastifyInstance,
  deps: PatientRoutesDeps
): Promise<void> {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  // Consulta controlada dos próprios registros do paciente autenticado (Categoria B)
  typedApp.get(
    '/api/patient/records',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Paciente (Categoria B)'],
        summary:
          'Retorna exames, medicamentos e consultas do próprio paciente autenticado (sem envio à IA externa)'
      }
    },
    async (request) => {
      const ctx = request.authContext!;
      const records = await deps.patientRecordService.getOwnRecords(
        ctx.user.id,
        ctx.user.role,
        undefined,
        request.ip
      );
      return {
        success: true,
        category: 'personal_record',
        privacyNote: CATEGORY_B_PRIVACY_NOTE,
        records
      };
    }
  );

  // Cadastro e exclusão de EXAMES do próprio paciente autenticado
  typedApp.post(
    '/api/patient/records/exams',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Paciente (Categoria B)'],
        summary: 'Registra um exame no cadastro privado do paciente autenticado (nunca vai à IA externa)',
        body: createExamBodySchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const exam = await deps.patientRecordService.createExamForUser(
        ctx.user.id,
        ctx.user.role,
        request.body,
        request.ip
      );
      return reply.status(201).send({
        success: true,
        exam
      });
    }
  );

  typedApp.patch(
    '/api/patient/records/exams/:id',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Paciente (Categoria B)'],
        summary: 'Atualiza um exame pertencente ao paciente autenticado (anti-IDOR)',
        params: recordIdParamSchema,
        body: updateExamBodySchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const exam = await deps.patientRecordService.updateExamForUser(
        ctx.user.id,
        ctx.user.role,
        request.params.id,
        request.body,
        request.ip
      );
      if (!exam) {
        return reply.status(404).send({
          success: false,
          code: 'RECORD_NOT_FOUND',
          error: 'Exame não encontrado na sua conta.'
        });
      }
      return { success: true, exam };
    }
  );

  typedApp.delete(
    '/api/patient/records/exams/:id',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Paciente (Categoria B)'],
        summary: 'Remove um exame pertencente ao paciente autenticado',
        params: recordIdParamSchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const deleted = await deps.patientRecordService.deleteExamForUser(
        ctx.user.id,
        ctx.user.role,
        request.params.id,
        request.ip
      );
      if (!deleted) {
        return reply.status(404).send({
          success: false,
          code: 'RECORD_NOT_FOUND',
          error: 'Exame não encontrado na sua conta.'
        });
      }
      return { success: true, deletedId: request.params.id };
    }
  );

  // Cadastro e exclusão de MEDICAMENTOS do próprio paciente autenticado
  typedApp.post(
    '/api/patient/records/medications',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Paciente (Categoria B)'],
        summary:
          'Registra um medicamento no cadastro privado do paciente autenticado (nunca vai à IA externa)',
        body: createMedicationBodySchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const medication = await deps.patientRecordService.createMedicationForUser(
        ctx.user.id,
        ctx.user.role,
        request.body,
        request.ip
      );
      return reply.status(201).send({
        success: true,
        medication
      });
    }
  );

  typedApp.patch(
    '/api/patient/records/medications/:id',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Paciente (Categoria B)'],
        summary: 'Atualiza ou encerra/retoma um medicamento pertencente ao paciente autenticado',
        params: recordIdParamSchema,
        body: updateMedicationBodySchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const medication = await deps.patientRecordService.updateMedicationForUser(
        ctx.user.id,
        ctx.user.role,
        request.params.id,
        request.body,
        request.ip
      );
      if (!medication) {
        return reply.status(404).send({
          success: false,
          code: 'RECORD_NOT_FOUND',
          error: 'Medicamento não encontrado na sua conta.'
        });
      }
      return { success: true, medication };
    }
  );

  typedApp.delete(
    '/api/patient/records/medications/:id',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Paciente (Categoria B)'],
        summary: 'Remove um medicamento pertencente ao paciente autenticado',
        params: recordIdParamSchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const deleted = await deps.patientRecordService.deleteMedicationForUser(
        ctx.user.id,
        ctx.user.role,
        request.params.id,
        request.ip
      );
      if (!deleted) {
        return reply.status(404).send({
          success: false,
          code: 'RECORD_NOT_FOUND',
          error: 'Medicamento não encontrado na sua conta.'
        });
      }
      return { success: true, deletedId: request.params.id };
    }
  );

  // Cadastro e exclusão de CONSULTAS do próprio paciente autenticado
  typedApp.post(
    '/api/patient/records/appointments',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Paciente (Categoria B)'],
        summary:
          'Registra uma consulta no cadastro privado do paciente autenticado (nunca vai à IA externa)',
        body: createAppointmentBodySchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const appointment = await deps.patientRecordService.createAppointmentForUser(
        ctx.user.id,
        ctx.user.role,
        request.body,
        request.ip
      );
      return reply.status(201).send({
        success: true,
        appointment
      });
    }
  );

  typedApp.patch(
    '/api/patient/records/appointments/:id',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Paciente (Categoria B)'],
        summary: 'Atualiza uma consulta pertencente ao paciente autenticado (anti-IDOR)',
        params: recordIdParamSchema,
        body: updateAppointmentBodySchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const appointment = await deps.patientRecordService.updateAppointmentForUser(
        ctx.user.id,
        ctx.user.role,
        request.params.id,
        request.body,
        request.ip
      );
      if (!appointment) {
        return reply.status(404).send({
          success: false,
          code: 'RECORD_NOT_FOUND',
          error: 'Consulta não encontrada na sua conta.'
        });
      }
      return { success: true, appointment };
    }
  );

  typedApp.delete(
    '/api/patient/records/appointments/:id',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Paciente (Categoria B)'],
        summary: 'Remove uma consulta pertencente ao paciente autenticado',
        params: recordIdParamSchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const deleted = await deps.patientRecordService.deleteAppointmentForUser(
        ctx.user.id,
        ctx.user.role,
        request.params.id,
        request.ip
      );
      if (!deleted) {
        return reply.status(404).send({
          success: false,
          code: 'RECORD_NOT_FOUND',
          error: 'Consulta não encontrada na sua conta.'
        });
      }
      return { success: true, deletedId: request.params.id };
    }
  );

  // Validação explícita de propriedade contra tentativas IDOR com ID de outro paciente
  typedApp.get(
    '/api/patient/records/:userId',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Paciente (Categoria B)'],
        summary: 'Consulta registros validando estritamente a propriedade do titular autenticado',
        params: patientIdParamSchema
      }
    },
    async (request) => {
      const ctx = request.authContext!;
      const records = await deps.patientRecordService.getOwnRecords(
        ctx.user.id,
        ctx.user.role,
        request.params.userId,
        request.ip
      );
      return {
        success: true,
        category: 'personal_record',
        privacyNote: CATEGORY_B_PRIVACY_NOTE,
        records
      };
    }
  );
}
