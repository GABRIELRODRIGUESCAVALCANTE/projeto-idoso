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
  deleteExamForUser(id: string, userId: string): Promise<boolean>;
  deleteMedicationForUser(id: string, userId: string): Promise<boolean>;
  deleteAppointmentForUser(id: string, userId: string): Promise<boolean>;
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
}
