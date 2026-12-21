import crypto from 'node:crypto';
import type { Pool } from 'pg';

export interface PatientExam {
  id: string;
  userId: string;
  examName: string;
  performedAt: string;
  status: 'disponivel' | 'em_analise' | 'agendado';
  facility: string;
  summaryForPatient: string;
}

export interface PatientMedication {
  id: string;
  userId: string;
  medicationName: string;
  dosage: string;
  schedule: string;
  prescribedBy: string;
  active: boolean;
  startedAt: string;
}

export interface PatientAppointment {
  id: string;
  userId: string;
  specialty: string;
  professionalName: string;
  facility: string;
  appointmentAt: string;
  status: 'realizada' | 'agendada' | 'cancelada';
  notesForPatient: string;
}

export type PatientExamPatch = Partial<Omit<PatientExam, 'id' | 'userId'>>;
export type PatientMedicationPatch = Partial<Omit<PatientMedication, 'id' | 'userId'>>;
export type PatientAppointmentPatch = Partial<Omit<PatientAppointment, 'id' | 'userId'>>;

export interface PatientRecordsBundle {
  exams: PatientExam[];
  medications: PatientMedication[];
  appointments: PatientAppointment[];
}

export interface PatientRecordRepository {
  getBundleByUserId(userId: string): Promise<PatientRecordsBundle>;
  addExam(input: Omit<PatientExam, 'id'>): Promise<PatientExam>;
  addMedication(input: Omit<PatientMedication, 'id'>): Promise<PatientMedication>;
  addAppointment(input: Omit<PatientAppointment, 'id'>): Promise<PatientAppointment>;
  updateExamForUser(
    id: string,
    userId: string,
    patch: PatientExamPatch
  ): Promise<PatientExam | null>;
  updateMedicationForUser(
    id: string,
    userId: string,
    patch: PatientMedicationPatch
  ): Promise<PatientMedication | null>;
  updateAppointmentForUser(
    id: string,
    userId: string,
    patch: PatientAppointmentPatch
  ): Promise<PatientAppointment | null>;
  deleteExamForUser(id: string, userId: string): Promise<boolean>;
  deleteMedicationForUser(id: string, userId: string): Promise<boolean>;
  deleteAppointmentForUser(id: string, userId: string): Promise<boolean>;
  deleteAllForUser(userId: string): Promise<void>;
}

function mergeDefined<T extends object, P extends Partial<T>>(target: T, patch: P): T {
  const updated = { ...target };
  for (const [key, value] of Object.entries(patch) as Array<[keyof T, T[keyof T]]>) {
    if (value !== undefined) {
      updated[key] = value;
    }
  }
  return updated;
}

export class InMemoryPatientRecordRepository implements PatientRecordRepository {
  private readonly exams = new Map<string, PatientExam[]>();
  private readonly medications = new Map<string, PatientMedication[]>();
  private readonly appointments = new Map<string, PatientAppointment[]>();

  async getBundleByUserId(userId: string): Promise<PatientRecordsBundle> {
    const exams = [...(this.exams.get(userId) ?? [])].sort(
      (a, b) => Date.parse(b.performedAt) - Date.parse(a.performedAt)
    );
    const medications = [...(this.medications.get(userId) ?? [])].sort(
      (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)
    );
    const appointments = [...(this.appointments.get(userId) ?? [])].sort(
      (a, b) => Date.parse(b.appointmentAt) - Date.parse(a.appointmentAt)
    );
    return { exams, medications, appointments };
  }

  async addExam(input: Omit<PatientExam, 'id'>): Promise<PatientExam> {
    const record: PatientExam = { id: crypto.randomUUID(), ...input };
    const list = this.exams.get(input.userId) ?? [];
    list.push(record);
    this.exams.set(input.userId, list);
    return { ...record };
  }

  async addMedication(input: Omit<PatientMedication, 'id'>): Promise<PatientMedication> {
    const record: PatientMedication = { id: crypto.randomUUID(), ...input };
    const list = this.medications.get(input.userId) ?? [];
    list.push(record);
    this.medications.set(input.userId, list);
    return { ...record };
  }

  async addAppointment(input: Omit<PatientAppointment, 'id'>): Promise<PatientAppointment> {
    const record: PatientAppointment = { id: crypto.randomUUID(), ...input };
    const list = this.appointments.get(input.userId) ?? [];
    list.push(record);
    this.appointments.set(input.userId, list);
    return { ...record };
  }

  async updateExamForUser(
    id: string,
    userId: string,
    patch: PatientExamPatch
  ): Promise<PatientExam | null> {
    const list = this.exams.get(userId);
    if (!list) return null;
    const idx = list.findIndex((item) => item.id === id);
    if (idx === -1) return null;
    const updated = mergeDefined(list[idx]!, patch);
    list[idx] = updated;
    return { ...updated };
  }

  async updateMedicationForUser(
    id: string,
    userId: string,
    patch: PatientMedicationPatch
  ): Promise<PatientMedication | null> {
    const list = this.medications.get(userId);
    if (!list) return null;
    const idx = list.findIndex((item) => item.id === id);
    if (idx === -1) return null;
    const updated = mergeDefined(list[idx]!, patch);
    list[idx] = updated;
    return { ...updated };
  }

  async updateAppointmentForUser(
    id: string,
    userId: string,
    patch: PatientAppointmentPatch
  ): Promise<PatientAppointment | null> {
    const list = this.appointments.get(userId);
    if (!list) return null;
    const idx = list.findIndex((item) => item.id === id);
    if (idx === -1) return null;
    const updated = mergeDefined(list[idx]!, patch);
    list[idx] = updated;
    return { ...updated };
  }

  async deleteExamForUser(id: string, userId: string): Promise<boolean> {
    const list = this.exams.get(userId);
    if (!list) return false;
    const idx = list.findIndex((item) => item.id === id);
    if (idx === -1) return false;
    list.splice(idx, 1);
    return true;
  }

  async deleteMedicationForUser(id: string, userId: string): Promise<boolean> {
    const list = this.medications.get(userId);
    if (!list) return false;
    const idx = list.findIndex((item) => item.id === id);
    if (idx === -1) return false;
    list.splice(idx, 1);
    return true;
  }

  async deleteAppointmentForUser(id: string, userId: string): Promise<boolean> {
    const list = this.appointments.get(userId);
    if (!list) return false;
    const idx = list.findIndex((item) => item.id === id);
    if (idx === -1) return false;
    list.splice(idx, 1);
    return true;
  }

  async deleteAllForUser(userId: string): Promise<void> {
    this.exams.delete(userId);
    this.medications.delete(userId);
    this.appointments.delete(userId);
  }
}

export class PostgresPatientRecordRepository implements PatientRecordRepository {
  constructor(private readonly pool: Pool) {}

  async getBundleByUserId(userId: string): Promise<PatientRecordsBundle> {
    const [examsRes, medsRes, apptsRes] = await Promise.all([
      this.pool.query<{
        id: string;
        user_id: string;
        exam_name: string;
        performed_at: Date;
        status: PatientExam['status'];
        facility: string;
        summary_for_patient: string;
      }>(
        `SELECT id, user_id, exam_name, performed_at, status, facility, summary_for_patient
         FROM patient_exams
         WHERE user_id = $1
         ORDER BY performed_at DESC`,
        [userId]
      ),
      this.pool.query<{
        id: string;
        user_id: string;
        medication_name: string;
        dosage: string;
        schedule: string;
        prescribed_by: string;
        active: boolean;
        started_at: Date;
      }>(
        `SELECT id, user_id, medication_name, dosage, schedule, prescribed_by, active, started_at
         FROM patient_medications
         WHERE user_id = $1
         ORDER BY started_at DESC`,
        [userId]
      ),
      this.pool.query<{
        id: string;
        user_id: string;
        specialty: string;
        professional_name: string;
        facility: string;
        appointment_at: Date;
        status: PatientAppointment['status'];
        notes_for_patient: string;
      }>(
        `SELECT id, user_id, specialty, professional_name, facility, appointment_at, status, notes_for_patient
         FROM patient_appointments
         WHERE user_id = $1
         ORDER BY appointment_at DESC`,
        [userId]
      )
    ]);

    return {
      exams: examsRes.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        examName: r.exam_name,
        performedAt: r.performed_at.toISOString(),
        status: r.status,
        facility: r.facility,
        summaryForPatient: r.summary_for_patient
      })),
      medications: medsRes.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        medicationName: r.medication_name,
        dosage: r.dosage,
        schedule: r.schedule,
        prescribedBy: r.prescribed_by,
        active: r.active,
        startedAt: r.started_at.toISOString()
      })),
      appointments: apptsRes.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        specialty: r.specialty,
        professionalName: r.professional_name,
        facility: r.facility,
        appointmentAt: r.appointment_at.toISOString(),
        status: r.status,
        notesForPatient: r.notes_for_patient
      }))
    };
  }

  async addExam(input: Omit<PatientExam, 'id'>): Promise<PatientExam> {
    const id = crypto.randomUUID();
    await this.pool.query(
      `INSERT INTO patient_exams (id, user_id, exam_name, performed_at, status, facility, summary_for_patient)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        input.userId,
        input.examName,
        new Date(input.performedAt),
        input.status,
        input.facility,
        input.summaryForPatient
      ]
    );
    return { id, ...input };
  }

  async addMedication(input: Omit<PatientMedication, 'id'>): Promise<PatientMedication> {
    const id = crypto.randomUUID();
    await this.pool.query(
      `INSERT INTO patient_medications (id, user_id, medication_name, dosage, schedule, prescribed_by, active, started_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        input.userId,
        input.medicationName,
        input.dosage,
        input.schedule,
        input.prescribedBy,
        input.active,
        new Date(input.startedAt)
      ]
    );
    return { id, ...input };
  }

  async addAppointment(input: Omit<PatientAppointment, 'id'>): Promise<PatientAppointment> {
    const id = crypto.randomUUID();
    await this.pool.query(
      `INSERT INTO patient_appointments (id, user_id, specialty, professional_name, facility, appointment_at, status, notes_for_patient)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        input.userId,
        input.specialty,
        input.professionalName,
        input.facility,
        new Date(input.appointmentAt),
        input.status,
        input.notesForPatient
      ]
    );
    return { id, ...input };
  }

  async updateExamForUser(
    id: string,
    userId: string,
    patch: PatientExamPatch
  ): Promise<PatientExam | null> {
    const sets: string[] = [];
    const values: unknown[] = [];

    if (patch.examName !== undefined) {
      values.push(patch.examName);
      sets.push(`exam_name = $${values.length}`);
    }
    if (patch.performedAt !== undefined) {
      values.push(new Date(patch.performedAt));
      sets.push(`performed_at = $${values.length}`);
    }
    if (patch.status !== undefined) {
      values.push(patch.status);
      sets.push(`status = $${values.length}`);
    }
    if (patch.facility !== undefined) {
      values.push(patch.facility);
      sets.push(`facility = $${values.length}`);
    }
    if (patch.summaryForPatient !== undefined) {
      values.push(patch.summaryForPatient);
      sets.push(`summary_for_patient = $${values.length}`);
    }

    if (sets.length === 0) return null;

    values.push(id, userId);
    const idParam = values.length - 1;
    const userParam = values.length;

    const res = await this.pool.query<{
      id: string;
      user_id: string;
      exam_name: string;
      performed_at: Date;
      status: PatientExam['status'];
      facility: string;
      summary_for_patient: string;
    }>(
      `UPDATE patient_exams
       SET ${sets.join(', ')}
       WHERE id = $${idParam} AND user_id = $${userParam}
       RETURNING id, user_id, exam_name, performed_at, status, facility, summary_for_patient`,
      values
    );

    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      examName: row.exam_name,
      performedAt: row.performed_at.toISOString(),
      status: row.status,
      facility: row.facility,
      summaryForPatient: row.summary_for_patient
    };
  }

  async updateMedicationForUser(
    id: string,
    userId: string,
    patch: PatientMedicationPatch
  ): Promise<PatientMedication | null> {
    const sets: string[] = [];
    const values: unknown[] = [];

    if (patch.medicationName !== undefined) {
      values.push(patch.medicationName);
      sets.push(`medication_name = $${values.length}`);
    }
    if (patch.dosage !== undefined) {
      values.push(patch.dosage);
      sets.push(`dosage = $${values.length}`);
    }
    if (patch.schedule !== undefined) {
      values.push(patch.schedule);
      sets.push(`schedule = $${values.length}`);
    }
    if (patch.prescribedBy !== undefined) {
      values.push(patch.prescribedBy);
      sets.push(`prescribed_by = $${values.length}`);
    }
    if (patch.active !== undefined) {
      values.push(patch.active);
      sets.push(`active = $${values.length}`);
    }
    if (patch.startedAt !== undefined) {
      values.push(new Date(patch.startedAt));
      sets.push(`started_at = $${values.length}`);
    }

    if (sets.length === 0) return null;

    values.push(id, userId);
    const idParam = values.length - 1;
    const userParam = values.length;

    const res = await this.pool.query<{
      id: string;
      user_id: string;
      medication_name: string;
      dosage: string;
      schedule: string;
      prescribed_by: string;
      active: boolean;
      started_at: Date;
    }>(
      `UPDATE patient_medications
       SET ${sets.join(', ')}
       WHERE id = $${idParam} AND user_id = $${userParam}
       RETURNING id, user_id, medication_name, dosage, schedule, prescribed_by, active, started_at`,
      values
    );

    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      medicationName: row.medication_name,
      dosage: row.dosage,
      schedule: row.schedule,
      prescribedBy: row.prescribed_by,
      active: row.active,
      startedAt: row.started_at.toISOString()
    };
  }

  async updateAppointmentForUser(
    id: string,
    userId: string,
    patch: PatientAppointmentPatch
  ): Promise<PatientAppointment | null> {
    const sets: string[] = [];
    const values: unknown[] = [];

    if (patch.specialty !== undefined) {
      values.push(patch.specialty);
      sets.push(`specialty = $${values.length}`);
    }
    if (patch.professionalName !== undefined) {
      values.push(patch.professionalName);
      sets.push(`professional_name = $${values.length}`);
    }
    if (patch.facility !== undefined) {
      values.push(patch.facility);
      sets.push(`facility = $${values.length}`);
    }
    if (patch.appointmentAt !== undefined) {
      values.push(new Date(patch.appointmentAt));
      sets.push(`appointment_at = $${values.length}`);
    }
    if (patch.status !== undefined) {
      values.push(patch.status);
      sets.push(`status = $${values.length}`);
    }
    if (patch.notesForPatient !== undefined) {
      values.push(patch.notesForPatient);
      sets.push(`notes_for_patient = $${values.length}`);
    }

    if (sets.length === 0) return null;

    values.push(id, userId);
    const idParam = values.length - 1;
    const userParam = values.length;

    const res = await this.pool.query<{
      id: string;
      user_id: string;
      specialty: string;
      professional_name: string;
      facility: string;
      appointment_at: Date;
      status: PatientAppointment['status'];
      notes_for_patient: string;
    }>(
      `UPDATE patient_appointments
       SET ${sets.join(', ')}
       WHERE id = $${idParam} AND user_id = $${userParam}
       RETURNING id, user_id, specialty, professional_name, facility, appointment_at, status, notes_for_patient`,
      values
    );

    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      specialty: row.specialty,
      professionalName: row.professional_name,
      facility: row.facility,
      appointmentAt: row.appointment_at.toISOString(),
      status: row.status,
      notesForPatient: row.notes_for_patient
    };
  }

  async deleteExamForUser(id: string, userId: string): Promise<boolean> {
    const res = await this.pool.query(
      'DELETE FROM patient_exams WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async deleteMedicationForUser(id: string, userId: string): Promise<boolean> {
    const res = await this.pool.query(
      'DELETE FROM patient_medications WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async deleteAppointmentForUser(id: string, userId: string): Promise<boolean> {
    const res = await this.pool.query(
      'DELETE FROM patient_appointments WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async deleteAllForUser(userId: string): Promise<void> {
    await Promise.all([
      this.pool.query('DELETE FROM patient_exams WHERE user_id = $1', [userId]),
      this.pool.query('DELETE FROM patient_medications WHERE user_id = $1', [userId]),
      this.pool.query('DELETE FROM patient_appointments WHERE user_id = $1', [userId])
    ]);
  }
}
