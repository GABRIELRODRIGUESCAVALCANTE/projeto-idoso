import type { AuditLogger } from '../../security/AuditLogger.js';
import type { PersonalRecordIntent } from '../../security/QueryClassifier.js';
import type {
  PatientAppointment,
  PatientAppointmentPatch,
  PatientExam,
  PatientExamPatch,
  PatientMedication,
  PatientMedicationPatch,
  PatientRecordRepository,
  PatientRecordsBundle
} from './PatientRecordRepository.js';

export class PatientAccessDeniedError extends Error {
  readonly code = 'PATIENT_RECORD_FORBIDDEN';
  readonly statusCode = 403;

  constructor(message = 'Acesso negado: você só pode consultar seus próprios registros de saúde.') {
    super(message);
    this.name = 'PatientAccessDeniedError';
  }
}

export const CATEGORY_B_PRIVACY_NOTE =
  'Consulta privada processada diretamente no banco protegido (Categoria B). Seus dados pessoais de saúde não foram enviados a provedores externos de IA. Para interpretação clínica ou ajustes de tratamento, converse com seu profissional de saúde.';

function formatDatePtBr(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
}

export class PatientRecordService {
  constructor(
    private readonly repo: PatientRecordRepository,
    private readonly auditLogger?: AuditLogger
  ) {}

  async getOwnRecords(
    actorUserId: string,
    actorRole: string,
    requestedUserId?: string,
    ipAddress?: string
  ): Promise<PatientRecordsBundle> {
    if (requestedUserId && requestedUserId !== actorUserId) {
      await this.auditLogger?.record({
        actorUserId,
        actorRole,
        action: 'patient_record.read',
        resourceType: 'patient_record',
        resourceId: requestedUserId,
        category: 'personal_record',
        outcome: 'denied',
        reasonCode: 'cross_patient_idor_blocked',
        ipAddress
      });
      throw new PatientAccessDeniedError();
    }

    const bundle = await this.repo.getBundleByUserId(actorUserId);
    await this.auditLogger?.record({
      actorUserId,
      actorRole,
      action: 'patient_record.read',
      resourceType: 'patient_record',
      resourceId: actorUserId,
      category: 'personal_record',
      outcome: 'allowed',
      ipAddress
    });
    return bundle;
  }

  async createExamForUser(
    actorUserId: string,
    actorRole: string,
    input: Omit<PatientExam, 'id' | 'userId'>,
    ipAddress?: string
  ): Promise<PatientExam> {
    const created = await this.repo.addExam({
      ...input,
      userId: actorUserId
    });
    await this.auditLogger?.record({
      actorUserId,
      actorRole,
      action: 'patient_record.exam.create',
      resourceType: 'patient_exam',
      resourceId: created.id,
      category: 'personal_record',
      outcome: 'allowed',
      ipAddress
    });
    return created;
  }

  async updateExamForUser(
    actorUserId: string,
    actorRole: string,
    examId: string,
    patch: PatientExamPatch,
    ipAddress?: string
  ): Promise<PatientExam | null> {
    const updated = await this.repo.updateExamForUser(examId, actorUserId, patch);
    await this.auditLogger?.record({
      actorUserId,
      actorRole,
      action: 'patient_record.exam.update',
      resourceType: 'patient_exam',
      resourceId: examId,
      category: 'personal_record',
      outcome: updated ? 'allowed' : 'denied',
      reasonCode: updated ? null : 'not_found_or_not_owner',
      ipAddress
    });
    return updated;
  }

  async deleteExamForUser(
    actorUserId: string,
    actorRole: string,
    examId: string,
    ipAddress?: string
  ): Promise<boolean> {
    const deleted = await this.repo.deleteExamForUser(examId, actorUserId);
    await this.auditLogger?.record({
      actorUserId,
      actorRole,
      action: 'patient_record.exam.delete',
      resourceType: 'patient_exam',
      resourceId: examId,
      category: 'personal_record',
      outcome: deleted ? 'allowed' : 'denied',
      reasonCode: deleted ? null : 'not_found_or_not_owner',
      ipAddress
    });
    return deleted;
  }

  async createMedicationForUser(
    actorUserId: string,
    actorRole: string,
    input: Omit<PatientMedication, 'id' | 'userId'>,
    ipAddress?: string
  ): Promise<PatientMedication> {
    const created = await this.repo.addMedication({
      ...input,
      userId: actorUserId
    });
    await this.auditLogger?.record({
      actorUserId,
      actorRole,
      action: 'patient_record.medication.create',
      resourceType: 'patient_medication',
      resourceId: created.id,
      category: 'personal_record',
      outcome: 'allowed',
      ipAddress
    });
    return created;
  }

  async updateMedicationForUser(
    actorUserId: string,
    actorRole: string,
    medicationId: string,
    patch: PatientMedicationPatch,
    ipAddress?: string
  ): Promise<PatientMedication | null> {
    const updated = await this.repo.updateMedicationForUser(medicationId, actorUserId, patch);
    await this.auditLogger?.record({
      actorUserId,
      actorRole,
      action: 'patient_record.medication.update',
      resourceType: 'patient_medication',
      resourceId: medicationId,
      category: 'personal_record',
      outcome: updated ? 'allowed' : 'denied',
      reasonCode: updated ? null : 'not_found_or_not_owner',
      ipAddress
    });
    return updated;
  }

  async deleteMedicationForUser(
    actorUserId: string,
    actorRole: string,
    medicationId: string,
    ipAddress?: string
  ): Promise<boolean> {
    const deleted = await this.repo.deleteMedicationForUser(medicationId, actorUserId);
    await this.auditLogger?.record({
      actorUserId,
      actorRole,
      action: 'patient_record.medication.delete',
      resourceType: 'patient_medication',
      resourceId: medicationId,
      category: 'personal_record',
      outcome: deleted ? 'allowed' : 'denied',
      reasonCode: deleted ? null : 'not_found_or_not_owner',
      ipAddress
    });
    return deleted;
  }

  async createAppointmentForUser(
    actorUserId: string,
    actorRole: string,
    input: Omit<PatientAppointment, 'id' | 'userId'>,
    ipAddress?: string
  ): Promise<PatientAppointment> {
    const created = await this.repo.addAppointment({
      ...input,
      userId: actorUserId
    });
    await this.auditLogger?.record({
      actorUserId,
      actorRole,
      action: 'patient_record.appointment.create',
      resourceType: 'patient_appointment',
      resourceId: created.id,
      category: 'personal_record',
      outcome: 'allowed',
      ipAddress
    });
    return created;
  }

  async updateAppointmentForUser(
    actorUserId: string,
    actorRole: string,
    appointmentId: string,
    patch: PatientAppointmentPatch,
    ipAddress?: string
  ): Promise<PatientAppointment | null> {
    const updated = await this.repo.updateAppointmentForUser(appointmentId, actorUserId, patch);
    await this.auditLogger?.record({
      actorUserId,
      actorRole,
      action: 'patient_record.appointment.update',
      resourceType: 'patient_appointment',
      resourceId: appointmentId,
      category: 'personal_record',
      outcome: updated ? 'allowed' : 'denied',
      reasonCode: updated ? null : 'not_found_or_not_owner',
      ipAddress
    });
    return updated;
  }

  async deleteAppointmentForUser(
    actorUserId: string,
    actorRole: string,
    appointmentId: string,
    ipAddress?: string
  ): Promise<boolean> {
    const deleted = await this.repo.deleteAppointmentForUser(appointmentId, actorUserId);
    await this.auditLogger?.record({
      actorUserId,
      actorRole,
      action: 'patient_record.appointment.delete',
      resourceType: 'patient_appointment',
      resourceId: appointmentId,
      category: 'personal_record',
      outcome: deleted ? 'allowed' : 'denied',
      reasonCode: deleted ? null : 'not_found_or_not_owner',
      ipAddress
    });
    return deleted;
  }

  /**
   * Responde perguntas da Categoria B de forma 100% local e determinística,
   * sem jamais encaminhar dados pessoais ou prontuários para a API externa de IA.
   */
  async answerPersonalQueryLocally(
    userId: string,
    intent: PersonalRecordIntent
  ): Promise<string> {
    if (intent === 'clinical_data_blocked') {
      return (
        'Por privacidade e proteção aos seus dados sensíveis (LGPD), informações clínicas pessoais, resultados individuais de exames, medicamentos ou dados de prontuário não são enviados para a inteligência artificial externa.\n\n' +
        'Para avaliar exames ou sintomas pessoais, leve o documento diretamente ao seu médico, enfermeiro, dentista ou farmacêutico. Se desejar ver o que está salvo no seu cadastro aqui, pergunte por exemplo: "Qual foi meu último exame?" ou "Quais medicamentos estão registrados no meu prontuário?".'
      );
    }

    const bundle = await this.repo.getBundleByUserId(userId);

    if (intent === 'exams') {
      if (bundle.exams.length === 0) {
        return `Não há exames registrados no seu cadastro protegido até o momento.\n\n${CATEGORY_B_PRIVACY_NOTE}`;
      }
      const latest = bundle.exams[0]!;
      const others = bundle.exams.slice(1, 3);
      const lines = [
        `Seu último exame registrado é: ${latest.examName}, realizado em ${formatDatePtBr(latest.performedAt)} (${latest.facility}) — status: ${latest.status}.`,
        `Registro para conferência: ${latest.summaryForPatient}`
      ];
      if (others.length > 0) {
        lines.push(
          `Outros exames recentes: ${others.map((e) => `${e.examName} (${formatDatePtBr(e.performedAt)})`).join('; ')}.`
        );
      }
      lines.push(`\n${CATEGORY_B_PRIVACY_NOTE}`);
      return lines.join('\n');
    }

    if (intent === 'medications') {
      const activeMeds = bundle.medications.filter((m) => m.active);
      const inactiveCount = bundle.medications.length - activeMeds.length;
      if (activeMeds.length === 0) {
        const historyNote =
          inactiveCount > 0
            ? ` (Você possui ${inactiveCount} medicamento(s) encerrado(s) no histórico.)`
            : '';
        return `Não há medicamentos em uso ativo registrados no seu prontuário no momento.${historyNote}\n\n${CATEGORY_B_PRIVACY_NOTE}`;
      }
      const lines = [
        'Medicamentos ativos registrados no seu prontuário:',
        ...activeMeds.map(
          (m, idx) =>
            `${idx + 1}. ${m.medicationName} (${m.dosage}) — ${m.schedule} [Prescrito por: ${m.prescribedBy}]`
        ),
        ...(inactiveCount > 0
          ? [`\nHá também ${inactiveCount} medicamento(s) marcado(s) como encerrado(s) no seu histórico.`]
          : []),
        '\nNunca altere ou interrompa seus medicamentos sem orientação presencial do seu médico ou farmacêutico.',
        CATEGORY_B_PRIVACY_NOTE
      ];
      return lines.join('\n');
    }

    if (intent === 'appointments') {
      if (bundle.appointments.length === 0) {
        return `Não há consultas registradas no seu histórico até o momento.\n\n${CATEGORY_B_PRIVACY_NOTE}`;
      }
      const latest = bundle.appointments[0]!;
      return [
        `Sua consulta mais recente registrada foi em ${formatDatePtBr(latest.appointmentAt)} (${latest.specialty}, com ${latest.professionalName} — ${latest.facility}, status: ${latest.status}).`,
        `Anotação registrada: ${latest.notesForPatient}`,
        `\n${CATEGORY_B_PRIVACY_NOTE}`
      ].join('\n');
    }

    // overview
    const lines = ['Resumo das informações registradas no seu histórico protegido:'];
    lines.push(`• Exames registrados: ${bundle.exams.length}`);
    if (bundle.exams[0]) {
      lines.push(
        `  Último exame: ${bundle.exams[0].examName} em ${formatDatePtBr(bundle.exams[0].performedAt)} (${bundle.exams[0].status}).`
      );
    }
    const activeMeds = bundle.medications.filter((m) => m.active);
    lines.push(`• Medicamentos ativos: ${activeMeds.length}`);
    if (activeMeds.length > 0) {
      lines.push(`  Lista: ${activeMeds.map((m) => `${m.medicationName} ${m.dosage}`).join(', ')}.`);
    }
    lines.push(`• Consultas registradas: ${bundle.appointments.length}`);
    if (bundle.appointments[0]) {
      lines.push(
        `  Última consulta: ${bundle.appointments[0].specialty} em ${formatDatePtBr(bundle.appointments[0].appointmentAt)}.`
      );
    }
    lines.push(`\n${CATEGORY_B_PRIVACY_NOTE}`);
    return lines.join('\n');
  }

  /**
   * Popula registros FICTÍCIOS/SINTÉTICOS exclusivamente para ambiente de teste/demonstração.
   * Nunca utilizar com dados reais de pacientes.
   */
  async seedSyntheticRecordsForPatient(userId: string): Promise<void> {
    const existing = await this.repo.getBundleByUserId(userId);
    if (
      existing.exams.length > 0 ||
      existing.medications.length > 0 ||
      existing.appointments.length > 0
    ) {
      return;
    }

    await this.repo.addExam({
      userId,
      examName: 'Hemograma Completo (Registro Fictício)',
      performedAt: '2026-11-12T10:00:00.000Z',
      status: 'disponivel',
      facility: 'UBS Central (Exemplo)',
      summaryForPatient:
        'Exame disponível para apresentação na consulta de retorno com a equipe médica.'
    });

    await this.repo.addMedication({
      userId,
      medicationName: 'Medicação Exemplo A (Fictícia)',
      dosage: '50 mg',
      schedule: '1 comprimido pela manhã, conforme receita',
      prescribedBy: 'Dra. Helena Exemplo — CRM/SP 000000',
      active: true,
      startedAt: '2026-08-01T00:00:00.000Z'
    });

    await this.repo.addAppointment({
      userId,
      specialty: 'Clínica Médica / Atenção Primária',
      professionalName: 'Dra. Helena Exemplo (Fictícia)',
      facility: 'UBS Central (Exemplo)',
      appointmentAt: '2026-11-20T14:30:00.000Z',
      status: 'realizada',
      notesForPatient:
        'Consulta de acompanhamento de rotina. Levar caderneta de vacinação no próximo retorno.'
    });
  }
}
