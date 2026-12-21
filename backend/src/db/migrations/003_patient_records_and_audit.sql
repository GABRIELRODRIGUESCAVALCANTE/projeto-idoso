-- Migração 003: Registros Isolados de Pacientes (Categoria B) e Auditoria Técnica (LGPD)
-- IMPORTANTE:
-- 1) Registros das tabelas patient_* NUNCA podem ser enviados à API externa gratuita.
-- 2) A tabela audit_logs armazena APENAS identificadores técnicos, ações e resultados (ZERO conteúdo clínico).

CREATE TABLE IF NOT EXISTS patient_exams (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exam_name TEXT NOT NULL,
  performed_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('disponivel', 'em_analise', 'agendado')),
  facility TEXT NOT NULL,
  summary_for_patient TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patient_exams_user_date
  ON patient_exams(user_id, performed_at DESC);

CREATE TABLE IF NOT EXISTS patient_medications (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  medication_name TEXT NOT NULL,
  dosage TEXT NOT NULL,
  schedule TEXT NOT NULL,
  prescribed_by TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  started_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patient_medications_user_active
  ON patient_medications(user_id, active);

CREATE TABLE IF NOT EXISTS patient_appointments (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  specialty TEXT NOT NULL,
  professional_name TEXT NOT NULL,
  facility TEXT NOT NULL,
  appointment_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('realizada', 'agendada', 'cancelada')),
  notes_for_patient TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patient_appointments_user_date
  ON patient_appointments(user_id, appointment_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  category TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'blocked', 'error')),
  reason_code TEXT,
  ip_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
  ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor
  ON audit_logs(actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_outcome
  ON audit_logs(action, outcome);
