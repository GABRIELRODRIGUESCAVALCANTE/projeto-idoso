import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  CalendarPlus,
  Check,
  FlaskConical,
  Loader2,
  Lock,
  Pencil,
  Pill,
  Plus,
  Power,
  Printer,
  Search,
  Stethoscope,
  Trash2,
  X
} from 'lucide-react';
import { api, ApiError } from '../services/api';
import type {
  PatientAppointment,
  PatientExam,
  PatientMedication,
  PatientRecordsBundle
} from '../types/api';
import PrintableHealthSheet from './PrintableHealthSheet';
import ProfessionalDisclaimer from './ProfessionalDisclaimer';
import { TableRowsSkeleton } from './ui/Skeleton';

interface PatientRecordsPanelProps {
  patientName: string;
  onAskEducationalTopic: (question: string) => void;
  onNotify: (tone: 'success' | 'info' | 'error', message: string) => void;
}

type RecordFilterTab = 'all' | 'exams' | 'medications' | 'appointments';
type NewRecordKind = 'exam' | 'medication' | 'appointment';
type MedicationStatusFilter = 'all' | 'active' | 'inactive';

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
}

function isoToDateInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return todayDateInput();
  return date.toISOString().slice(0, 10);
}

function cleanExamTopicName(examName: string): string {
  return examName.replace(/\s*\([^)]*\)\s*/g, '').trim();
}

function todayDateInput(): string {
  return new Date().toISOString().slice(0, 10);
}

function examStatusMeta(status: 'disponivel' | 'em_analise' | 'agendado') {
  if (status === 'disponivel') {
    return { label: 'Disponível', cls: 'bg-health-50 text-health-800 border-health-200' };
  }
  if (status === 'em_analise') {
    return { label: 'Em análise', cls: 'bg-vault-50 text-vault-700 border-vault-200' };
  }
  return { label: 'Agendado', cls: 'bg-brand-50 text-brand-800 border-brand-200' };
}

function appointmentStatusMeta(status: 'realizada' | 'agendada' | 'cancelada') {
  if (status === 'realizada') {
    return { label: 'Realizada', cls: 'bg-health-50 text-health-800 border-health-200' };
  }
  if (status === 'agendada') {
    return { label: 'Agendada', cls: 'bg-brand-50 text-brand-800 border-brand-200' };
  }
  return { label: 'Cancelada', cls: 'bg-canvas text-ink-muted border-canvas-border' };
}

function downloadMedicationReminderIcs(med: PatientMedication): void {
  const title = `Lembrete de medicação: ${med.medicationName} (${med.dosage})`;
  const description = `Conforme receita: ${med.schedule}. Prescrito por: ${med.prescribedBy}.`;
  const start = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const end =
    new Date(Date.now() + 1_800_000).toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Assistente Saude IA//Lembrete//PT',
    'BEGIN:VEVENT',
    `SUMMARY:${title}`,
    `DESCRIPTION:${description}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    'RRULE:FREQ=DAILY;COUNT=14',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute(
    'download',
    `lembrete_${med.medicationName.toLowerCase().replace(/\s+/g, '_')}.ics`
  );
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function PatientRecordsPanel({
  patientName,
  onAskEducationalTopic,
  onNotify
}: PatientRecordsPanelProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [privacyNote, setPrivacyNote] = useState('');
  const [records, setRecords] = useState<PatientRecordsBundle | null>(null);
  const [activeTab, setActiveTab] = useState<RecordFilterTab>('all');
  const [medStatusFilter, setMedStatusFilter] = useState<MedicationStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [savedMedId, setSavedMedId] = useState<string | null>(null);
  const [togglingMedId, setTogglingMedId] = useState<string | null>(null);
  const [printSheetOpen, setPrintSheetOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ kind: NewRecordKind; id: string } | null>(
    null
  );

  // Estado do formulário de criação / edição privada (Categoria B)
  const [formOpen, setFormOpen] = useState(false);
  const [newKind, setNewKind] = useState<NewRecordKind>('exam');
  const [editingTarget, setEditingTarget] = useState<{ kind: NewRecordKind; id: string } | null>(
    null
  );
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const formSectionRef = useRef<HTMLElement | null>(null);

  // Campos Exame
  const [examName, setExamName] = useState('');
  const [examDate, setExamDate] = useState(todayDateInput);
  const [examStatus, setExamStatus] = useState<'disponivel' | 'em_analise' | 'agendado'>(
    'disponivel'
  );
  const [examFacility, setExamFacility] = useState('');
  const [examSummary, setExamSummary] = useState('');

  // Campos Medicamento
  const [medName, setMedName] = useState('');
  const [medDosage, setMedDosage] = useState('');
  const [medSchedule, setMedSchedule] = useState('');
  const [medPrescribedBy, setMedPrescribedBy] = useState('');
  const [medStartedAt, setMedStartedAt] = useState(todayDateInput);
  const [medActive, setMedActive] = useState(true);

  // Campos Consulta
  const [apptSpecialty, setApptSpecialty] = useState('');
  const [apptProfessional, setApptProfessional] = useState('');
  const [apptFacility, setApptFacility] = useState('');
  const [apptDate, setApptDate] = useState(todayDateInput);
  const [apptStatus, setApptStatus] = useState<'realizada' | 'agendada' | 'cancelada'>('realizada');
  const [apptNotes, setApptNotes] = useState('');

  const resetFormFields = () => {
    setExamName('');
    setExamDate(todayDateInput());
    setExamStatus('disponivel');
    setExamFacility('');
    setExamSummary('');
    setMedName('');
    setMedDosage('');
    setMedSchedule('');
    setMedPrescribedBy('');
    setMedStartedAt(todayDateInput());
    setMedActive(true);
    setApptSpecialty('');
    setApptProfessional('');
    setApptFacility('');
    setApptDate(todayDateInput());
    setApptStatus('realizada');
    setApptNotes('');
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingTarget(null);
    setFormError(null);
    resetFormFields();
  };

  const scrollFormIntoView = () => {
    window.requestAnimationFrame(() => {
      formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const loadRecords = async () => {
    try {
      const res = await api.getPatientRecords();
      setPrivacyNote(res.privacyNote);
      setRecords(res.records);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não foi possível carregar seus registros.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    api
      .getPatientRecords()
      .then((res) => {
        if (cancelled) return;
        setPrivacyNote(res.privacyNote);
        setRecords(res.records);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : 'Não foi possível carregar seus registros.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!pendingDelete && !formOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingDelete) setPendingDelete(null);
        else if (formOpen) {
          setFormOpen(false);
          setEditingTarget(null);
          setFormError(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingDelete, formOpen]);

  const openCreateFormFor = (kind: NewRecordKind) => {
    setEditingTarget(null);
    resetFormFields();
    setNewKind(kind);
    setFormError(null);
    setFormOpen(true);
    scrollFormIntoView();
  };

  const startEditExam = (exam: PatientExam) => {
    setPendingDelete(null);
    setEditingTarget({ kind: 'exam', id: exam.id });
    setNewKind('exam');
    setExamName(exam.examName);
    setExamDate(isoToDateInput(exam.performedAt));
    setExamStatus(exam.status);
    setExamFacility(exam.facility);
    setExamSummary(exam.summaryForPatient);
    setFormError(null);
    setFormOpen(true);
    scrollFormIntoView();
  };

  const startEditMedication = (med: PatientMedication) => {
    setPendingDelete(null);
    setEditingTarget({ kind: 'medication', id: med.id });
    setNewKind('medication');
    setMedName(med.medicationName);
    setMedDosage(med.dosage);
    setMedSchedule(med.schedule);
    setMedPrescribedBy(med.prescribedBy);
    setMedStartedAt(isoToDateInput(med.startedAt));
    setMedActive(med.active);
    setFormError(null);
    setFormOpen(true);
    scrollFormIntoView();
  };

  const startEditAppointment = (appt: PatientAppointment) => {
    setPendingDelete(null);
    setEditingTarget({ kind: 'appointment', id: appt.id });
    setNewKind('appointment');
    setApptSpecialty(appt.specialty);
    setApptProfessional(appt.professionalName);
    setApptFacility(appt.facility);
    setApptDate(isoToDateInput(appt.appointmentAt));
    setApptStatus(appt.status);
    setApptNotes(appt.notesForPatient);
    setFormError(null);
    setFormOpen(true);
    scrollFormIntoView();
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);

    try {
      if (editingTarget) {
        if (editingTarget.kind === 'exam') {
          await api.updatePatientExam(editingTarget.id, {
            examName: examName.trim(),
            performedAt: `${examDate}T00:00:00.000Z`,
            status: examStatus,
            facility: examFacility.trim(),
            summaryForPatient: examSummary.trim()
          });
          onNotify('success', 'Exame atualizado com sucesso.');
        } else if (editingTarget.kind === 'medication') {
          await api.updatePatientMedication(editingTarget.id, {
            medicationName: medName.trim(),
            dosage: medDosage.trim(),
            schedule: medSchedule.trim(),
            prescribedBy: medPrescribedBy.trim(),
            active: medActive,
            startedAt: `${medStartedAt}T00:00:00.000Z`
          });
          onNotify('success', 'Medicamento atualizado com sucesso.');
        } else {
          await api.updatePatientAppointment(editingTarget.id, {
            specialty: apptSpecialty.trim(),
            professionalName: apptProfessional.trim(),
            facility: apptFacility.trim(),
            appointmentAt: `${apptDate}T00:00:00.000Z`,
            status: apptStatus,
            notesForPatient: apptNotes.trim()
          });
          onNotify('success', 'Consulta atualizada com sucesso.');
        }
      } else if (newKind === 'exam') {
        await api.createPatientExam({
          examName: examName.trim(),
          performedAt: `${examDate}T00:00:00.000Z`,
          status: examStatus,
          facility: examFacility.trim(),
          summaryForPatient: examSummary.trim()
        });
        onNotify('success', 'Exame salvo no seu cadastro protegido.');
      } else if (newKind === 'medication') {
        await api.createPatientMedication({
          medicationName: medName.trim(),
          dosage: medDosage.trim(),
          schedule: medSchedule.trim(),
          prescribedBy: medPrescribedBy.trim(),
          active: true,
          startedAt: `${medStartedAt}T00:00:00.000Z`
        });
        onNotify('success', 'Medicamento salvo no seu cadastro protegido.');
      } else {
        await api.createPatientAppointment({
          specialty: apptSpecialty.trim(),
          professionalName: apptProfessional.trim(),
          facility: apptFacility.trim(),
          appointmentAt: `${apptDate}T00:00:00.000Z`,
          status: apptStatus,
          notesForPatient: apptNotes.trim()
        });
        onNotify('success', 'Consulta salva no seu cadastro protegido.');
      }

      closeForm();
      await loadRecords();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Não foi possível salvar o registro.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleMedicationActive = async (med: PatientMedication) => {
    setTogglingMedId(med.id);
    try {
      const nextActive = !med.active;
      await api.updatePatientMedication(med.id, { active: nextActive });
      onNotify(
        'info',
        nextActive
          ? `"${med.medicationName}" marcado novamente como em uso ativo.`
          : `"${med.medicationName}" marcado como uso encerrado (mantido no histórico).`
      );
      await loadRecords();
    } catch (err) {
      onNotify(
        'error',
        err instanceof ApiError
          ? err.message
          : 'Não foi possível atualizar a situação do medicamento.'
      );
    } finally {
      setTogglingMedId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      if (pendingDelete.kind === 'exam') {
        await api.deletePatientExam(pendingDelete.id);
        onNotify('success', 'Exame removido do seu histórico.');
      } else if (pendingDelete.kind === 'medication') {
        await api.deletePatientMedication(pendingDelete.id);
        onNotify('success', 'Medicamento removido do seu histórico.');
      } else {
        await api.deletePatientAppointment(pendingDelete.id);
        onNotify('success', 'Consulta removida do seu histórico.');
      }
      if (editingTarget?.id === pendingDelete.id) {
        closeForm();
      }
      setPendingDelete(null);
      await loadRecords();
    } catch (err) {
      onNotify(
        'error',
        err instanceof ApiError ? err.message : 'Não foi possível remover o registro.'
      );
    }
  };

  const filtered = useMemo(() => {
    if (!records) return null;
    const q = searchQuery.trim().toLowerCase();

    const exams = q
      ? records.exams.filter(
          (e) =>
            e.examName.toLowerCase().includes(q) ||
            e.facility.toLowerCase().includes(q) ||
            e.summaryForPatient.toLowerCase().includes(q)
        )
      : records.exams;

    const medications = records.medications.filter((m) => {
      if (medStatusFilter === 'active' && !m.active) return false;
      if (medStatusFilter === 'inactive' && m.active) return false;
      if (!q) return true;
      return (
        m.medicationName.toLowerCase().includes(q) ||
        m.dosage.toLowerCase().includes(q) ||
        m.schedule.toLowerCase().includes(q) ||
        m.prescribedBy.toLowerCase().includes(q)
      );
    });

    const appointments = q
      ? records.appointments.filter(
          (a) =>
            a.specialty.toLowerCase().includes(q) ||
            a.professionalName.toLowerCase().includes(q) ||
            a.facility.toLowerCase().includes(q) ||
            a.notesForPatient.toLowerCase().includes(q)
        )
      : records.appointments;

    return { exams, medications, appointments };
  }, [records, searchQuery, medStatusFilter]);

  const handleSaveReminder = (med: PatientMedication) => {
    downloadMedicationReminderIcs(med);
    setSavedMedId(med.id);
    onNotify('success', `Lembrete de ${med.medicationName} baixado para seu calendário.`);
    window.setTimeout(() => {
      setSavedMedId((curr) => (curr === med.id ? null : curr));
    }, 2500);
  };

  const showExams = activeTab === 'all' || activeTab === 'exams';
  const showMeds = activeTab === 'all' || activeTab === 'medications';
  const showAppts = activeTab === 'all' || activeTab === 'appointments';

  const totalCount = records
    ? records.exams.length + records.medications.length + records.appointments.length
    : 0;
  const availableExamsCount = records
    ? records.exams.filter((e) => e.status === 'disponivel').length
    : 0;
  const activeMedsCount = records ? records.medications.filter((m) => m.active).length : 0;
  const inactiveMedsCount = records ? records.medications.length - activeMedsCount : 0;
  const scheduledApptsCount = records
    ? records.appointments.filter((a) => a.status === 'agendada').length
    : 0;

  const isEditing = Boolean(editingTarget);
  const submitLabel = submitting
    ? 'Salvando…'
    : isEditing
      ? 'Salvar alterações'
      : newKind === 'exam'
        ? 'Salvar exame'
        : newKind === 'medication'
          ? 'Salvar medicamento'
          : 'Salvar consulta';

  return (
    <>
      <div
        className={`max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-5 ${
          printSheetOpen ? 'no-print' : ''
        }`}
      >
        {/* Cabeçalho da página + ações principais */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-vault-700">
              <Lock className="w-3.5 h-3.5 text-vault-600" strokeWidth={2} />
              <span>Categoria B · Dados pessoais protegidos (nunca enviados à IA externa)</span>
            </div>
            <p className="text-sm text-ink-soft max-w-[66ch]">
              {privacyNote ||
                'Organize seus exames, medicamentos e consultas em um espaço isolado e privado.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto flex-shrink-0">
            <button
              type="button"
              disabled={loading || !records}
              onClick={() => setPrintSheetOpen(true)}
              className="btn-secondary"
            >
              <Printer className="w-4 h-4 text-brand-700" />
              Imprimir ficha
            </button>

            <button
              type="button"
              onClick={() => {
                if (formOpen) {
                  closeForm();
                } else {
                  openCreateFormFor(
                    activeTab === 'medications'
                      ? 'medication'
                      : activeTab === 'appointments'
                        ? 'appointment'
                        : 'exam'
                  );
                }
              }}
              aria-expanded={formOpen}
              className="btn-primary"
            >
              {formOpen ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              {formOpen ? 'Fechar formulário' : 'Novo registro'}
            </button>
          </div>
        </div>

      {/* Faixa unificada de KPIs compactos (1 painel dividido, sem 4 cards soltos) */}
      {!loading && records && (
        <section
          aria-label="Resumo do prontuário pessoal"
          className="panel grid grid-cols-2 lg:grid-cols-4 overflow-hidden"
        >
          <div className="px-4 sm:px-5 py-3.5">
            <p className="text-xs font-medium text-ink-muted">Total registrado</p>
            <p className="font-display text-2xl font-semibold text-ink mt-0.5 tabular-nums">
              {totalCount}
            </p>
            <p className="text-xs text-ink-muted mt-0.5">Isolado na sua conta</p>
          </div>
          <div className="px-4 sm:px-5 py-3.5 border-l border-canvas-border">
            <p className="text-xs font-medium text-ink-muted">Exames</p>
            <p className="font-display text-2xl font-semibold text-ink mt-0.5 tabular-nums">
              {records.exams.length}
            </p>
            <p className="text-xs text-health-700 mt-0.5 tabular-nums">
              {availableExamsCount} disponível(is)
            </p>
          </div>
          <div className="px-4 sm:px-5 py-3.5 border-t lg:border-t-0 lg:border-l border-canvas-border">
            <p className="text-xs font-medium text-ink-muted">Medicamentos</p>
            <p className="font-display text-2xl font-semibold text-ink mt-0.5 tabular-nums">
              {records.medications.length}
            </p>
            <p className="text-xs text-ink-muted mt-0.5 tabular-nums">
              {activeMedsCount} em uso · {inactiveMedsCount} encerrado(s)
            </p>
          </div>
          <div className="px-4 sm:px-5 py-3.5 border-t border-l lg:border-t-0 border-canvas-border">
            <p className="text-xs font-medium text-ink-muted">Consultas</p>
            <p className="font-display text-2xl font-semibold text-ink mt-0.5 tabular-nums">
              {records.appointments.length}
            </p>
            <p className="text-xs text-brand-700 mt-0.5 tabular-nums">
              {scheduledApptsCount} agendada(s)
            </p>
          </div>
        </section>
      )}

      {/* Formulário recolhível de cadastro ou edição privada (Categoria B) */}
      {formOpen && (
        <section
          ref={formSectionRef}
          aria-labelledby="novo-registro-titulo"
          className="panel overflow-hidden motion-safe:animate-modal-in"
        >
          <div className="px-5 py-4 border-b border-canvas-border bg-canvas/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2
                id="novo-registro-titulo"
                className="font-display text-base font-semibold text-ink"
              >
                {isEditing
                  ? newKind === 'exam'
                    ? 'Editar exame'
                    : newKind === 'medication'
                      ? 'Editar medicamento'
                      : 'Editar consulta'
                  : 'Adicionar registro ao seu cadastro protegido'}
              </h2>
              <p className="text-xs text-ink-muted mt-0.5">
                Salvo exclusivamente na sua conta (Categoria B). Nunca é enviado à IA externa.
              </p>
            </div>

            {!isEditing && (
              <div role="tablist" aria-label="Tipo de registro" className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'exam', label: 'Exame' },
                    { id: 'medication', label: 'Medicamento' },
                    { id: 'appointment', label: 'Consulta' }
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={newKind === item.id}
                    onClick={() => {
                      setNewKind(item.id);
                      setFormError(null);
                    }}
                    className={`rounded-lg px-3.5 min-h-[38px] text-xs sm:text-sm font-medium border transition-colors ${
                      newKind === item.id
                        ? 'bg-brand-800 text-white border-brand-800'
                        : 'bg-white text-ink-soft border-canvas-border hover:text-ink'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="p-5">
            {formError && (
              <div
                role="alert"
                className="mb-4 rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-900 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-rose-700 flex-shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleFormSubmit} className="space-y-4">
              {newKind === 'exam' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="ex-name" className="field-label">
                        Nome do exame
                      </label>
                      <input
                        id="ex-name"
                        type="text"
                        required
                        minLength={2}
                        value={examName}
                        onChange={(e) => setExamName(e.target.value)}
                        placeholder="Ex.: Hemograma completo, Glicemia em jejum"
                        className="field"
                      />
                    </div>
                    <div>
                      <label htmlFor="ex-facility" className="field-label">
                        Laboratório ou unidade de saúde
                      </label>
                      <input
                        id="ex-facility"
                        type="text"
                        required
                        minLength={2}
                        value={examFacility}
                        onChange={(e) => setExamFacility(e.target.value)}
                        placeholder="Ex.: UBS Central ou Laboratório X"
                        className="field"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="ex-date" className="field-label">
                        Data do exame
                      </label>
                      <input
                        id="ex-date"
                        type="date"
                        required
                        value={examDate}
                        onChange={(e) => setExamDate(e.target.value)}
                        className="field tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="ex-status" className="field-label">
                        Situação
                      </label>
                      <select
                        id="ex-status"
                        value={examStatus}
                        onChange={(e) =>
                          setExamStatus(e.target.value as 'disponivel' | 'em_analise' | 'agendado')
                        }
                        className="field"
                      >
                        <option value="disponivel">Disponível</option>
                        <option value="em_analise">Em análise</option>
                        <option value="agendado">Agendado</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="ex-summary" className="field-label">
                      Anotação para conferência (ex.: protocolo, jejum ou observação do retorno)
                    </label>
                    <textarea
                      id="ex-summary"
                      required
                      minLength={2}
                      rows={3}
                      value={examSummary}
                      onChange={(e) => setExamSummary(e.target.value)}
                      placeholder="Ex.: Levar resultado impresso na consulta de retorno com o médico."
                      className="field"
                    />
                  </div>
                </>
              )}

              {newKind === 'medication' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="med-name" className="field-label">
                        Nome do medicamento
                      </label>
                      <input
                        id="med-name"
                        type="text"
                        required
                        minLength={2}
                        value={medName}
                        onChange={(e) => setMedName(e.target.value)}
                        placeholder="Ex.: Nome conforme a receita médica"
                        className="field"
                      />
                    </div>
                    <div>
                      <label htmlFor="med-dosage" className="field-label">
                        Dosagem
                      </label>
                      <input
                        id="med-dosage"
                        type="text"
                        required
                        value={medDosage}
                        onChange={(e) => setMedDosage(e.target.value)}
                        placeholder="Ex.: 50 mg"
                        className="field"
                      />
                    </div>
                  </div>

                  <div
                    className={`grid grid-cols-1 ${
                      isEditing ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
                    } gap-4`}
                  >
                    <div>
                      <label htmlFor="med-prescriber" className="field-label">
                        Prescrito por
                      </label>
                      <input
                        id="med-prescriber"
                        type="text"
                        required
                        minLength={2}
                        value={medPrescribedBy}
                        onChange={(e) => setMedPrescribedBy(e.target.value)}
                        placeholder="Ex.: Dra. Helena (UBS Central)"
                        className="field"
                      />
                    </div>
                    <div>
                      <label htmlFor="med-date" className="field-label">
                        Início do uso
                      </label>
                      <input
                        id="med-date"
                        type="date"
                        required
                        value={medStartedAt}
                        onChange={(e) => setMedStartedAt(e.target.value)}
                        className="field tabular-nums"
                      />
                    </div>
                    {isEditing && (
                      <div>
                        <label htmlFor="med-active" className="field-label">
                          Situação do uso
                        </label>
                        <select
                          id="med-active"
                          value={medActive ? 'active' : 'inactive'}
                          onChange={(e) => setMedActive(e.target.value === 'active')}
                          className="field"
                        >
                          <option value="active">Em uso ativo</option>
                          <option value="inactive">Uso encerrado</option>
                        </select>
                      </div>
                    )}
                  </div>

                  <div>
                    <label htmlFor="med-schedule" className="field-label">
                      Horário e instruções da receita
                    </label>
                    <input
                      id="med-schedule"
                      type="text"
                      required
                      minLength={2}
                      value={medSchedule}
                      onChange={(e) => setMedSchedule(e.target.value)}
                      placeholder="Ex.: 1 comprimido pela manhã após o café"
                      className="field"
                    />
                  </div>
                </>
              )}

              {newKind === 'appointment' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="ap-spec" className="field-label">
                        Especialidade
                      </label>
                      <input
                        id="ap-spec"
                        type="text"
                        required
                        minLength={2}
                        value={apptSpecialty}
                        onChange={(e) => setApptSpecialty(e.target.value)}
                        placeholder="Ex.: Clínica Médica, Odontologia, Cardiologia"
                        className="field"
                      />
                    </div>
                    <div>
                      <label htmlFor="ap-prof" className="field-label">
                        Profissional
                      </label>
                      <input
                        id="ap-prof"
                        type="text"
                        required
                        minLength={2}
                        value={apptProfessional}
                        onChange={(e) => setApptProfessional(e.target.value)}
                        placeholder="Ex.: Dra. Helena"
                        className="field"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label htmlFor="ap-facility" className="field-label">
                        Local / UBS
                      </label>
                      <input
                        id="ap-facility"
                        type="text"
                        required
                        minLength={2}
                        value={apptFacility}
                        onChange={(e) => setApptFacility(e.target.value)}
                        placeholder="Ex.: UBS Central"
                        className="field"
                      />
                    </div>
                    <div>
                      <label htmlFor="ap-date" className="field-label">
                        Data
                      </label>
                      <input
                        id="ap-date"
                        type="date"
                        required
                        value={apptDate}
                        onChange={(e) => setApptDate(e.target.value)}
                        className="field tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="ap-status" className="field-label">
                        Situação
                      </label>
                      <select
                        id="ap-status"
                        value={apptStatus}
                        onChange={(e) =>
                          setApptStatus(e.target.value as 'realizada' | 'agendada' | 'cancelada')
                        }
                        className="field"
                      >
                        <option value="realizada">Realizada</option>
                        <option value="agendada">Agendada</option>
                        <option value="cancelada">Cancelada</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="ap-notes" className="field-label">
                      Anotações da consulta
                    </label>
                    <textarea
                      id="ap-notes"
                      required
                      minLength={2}
                      rows={3}
                      value={apptNotes}
                      onChange={(e) => setApptNotes(e.target.value)}
                      placeholder="Ex.: Levar caderneta de vacinação e exames no retorno."
                      className="field"
                    />
                  </div>
                </>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-canvas-border">
                <button type="submit" disabled={submitting} className="btn-primary">
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {submitLabel}
                </button>
                <button type="button" onClick={closeForm} className="btn-secondary">
                  Cancelar
                </button>
              </div>
            </form>
          </div>
        </section>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg bg-rose-50 border border-rose-200 p-4 flex items-start gap-2.5 text-sm text-rose-900"
        >
          <AlertCircle className="w-5 h-5 text-rose-700 flex-shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Painel principal unificado: filtros integrados + linhas estruturadas */}
      <div className="panel overflow-hidden">
        {/* Toolbar integrada */}
        <div className="px-4 sm:px-5 border-b border-canvas-border flex flex-col md:flex-row md:items-center justify-between gap-2 bg-white">
          <div
            role="tablist"
            aria-label="Filtrar registros de saúde"
            className="flex items-center overflow-x-auto -mb-px"
          >
            {(
              [
                { id: 'all', label: 'Todos', count: totalCount },
                { id: 'exams', label: 'Exames', count: records?.exams.length ?? 0 },
                {
                  id: 'medications',
                  label: 'Medicamentos',
                  count: records?.medications.length ?? 0
                },
                {
                  id: 'appointments',
                  label: 'Consultas',
                  count: records?.appointments.length ?? 0
                }
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={activeTab === t.id}
                onClick={() => setActiveTab(t.id)}
                className="tab-underline"
              >
                <span>{t.label}</span>
                <span className="text-xs text-ink-muted tabular-nums">({t.count})</span>
              </button>
            ))}
          </div>

          <div className="relative py-2 md:w-72">
            <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="records-search" className="sr-only">
              Buscar nos meus registros
            </label>
            <input
              id="records-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar exame, remédio ou consulta…"
              className="field pl-9 py-1.5 min-h-[38px] text-sm"
            />
          </div>
        </div>

        {loading ? (
          <TableRowsSkeleton rows={5} />
        ) : (
          filtered && (
            <div className="divide-y divide-canvas-border">
              {/* EXAMES */}
              {showExams && (
                <section aria-labelledby="sec-exams">
                  <div className="px-5 py-2.5 bg-canvas/70 border-b border-canvas-border flex items-center justify-between gap-2">
                    <h2
                      id="sec-exams"
                      className="text-xs font-semibold uppercase tracking-wider text-ink-soft flex items-center gap-2"
                    >
                      <FlaskConical className="w-4 h-4 text-health-600" strokeWidth={2} />
                      Exames
                      <span className="text-ink-muted tabular-nums">({filtered.exams.length})</span>
                    </h2>
                    <button
                      type="button"
                      onClick={() => openCreateFormFor('exam')}
                      className="btn-ghost btn-sm min-h-[32px] text-xs text-brand-800"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Novo exame
                    </button>
                  </div>

                  {filtered.exams.length === 0 ? (
                    <div className="px-5 py-8 text-center space-y-2">
                      <p className="text-sm text-ink-muted">
                        {searchQuery
                          ? 'Nenhum exame corresponde à sua busca.'
                          : 'Nenhum exame registrado ainda.'}
                      </p>
                      {!searchQuery && (
                        <button
                          type="button"
                          onClick={() => openCreateFormFor('exam')}
                          className="btn-secondary btn-sm text-xs"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Cadastrar exame
                        </button>
                      )}
                    </div>
                  ) : (
                    <ul className="divide-y divide-canvas-border">
                      {filtered.exams.map((exam) => {
                        const genericTopic = cleanExamTopicName(exam.examName);
                        const confirming =
                          pendingDelete?.kind === 'exam' && pendingDelete.id === exam.id;
                        const status = examStatusMeta(exam.status);

                        return (
                          <li
                            key={exam.id}
                            className="px-5 py-4 hover:bg-canvas/40 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                          >
                            <div className="space-y-1 min-w-0 flex-1 max-w-[64ch]">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-sm text-ink">
                                  {exam.examName}
                                </span>
                                <span className={`status-pill ${status.cls}`}>{status.label}</span>
                              </div>
                              <p className="text-xs text-ink-muted tabular-nums">
                                {formatDate(exam.performedAt)} · {exam.facility}
                              </p>
                              <p className="text-sm text-ink-soft">{exam.summaryForPatient}</p>
                            </div>

                            {confirming ? (
                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                <span className="text-xs font-medium text-rose-800 mr-1">
                                  Remover?
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleConfirmDelete()}
                                  className="btn-danger btn-sm min-h-[36px] text-xs"
                                >
                                  Excluir
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDelete(null)}
                                  className="btn-secondary btn-sm min-h-[36px] text-xs"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1.5 flex-shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onAskEducationalTopic(
                                      `Como funciona um exame de ${genericTopic} em palavras simples?`
                                    )
                                  }
                                  className="btn-secondary btn-sm min-h-[36px] text-xs"
                                >
                                  <BookOpen className="w-3.5 h-3.5 text-health-600" />
                                  Entender exame
                                </button>
                                <button
                                  type="button"
                                  onClick={() => startEditExam(exam)}
                                  aria-label={`Editar exame ${exam.examName}`}
                                  title="Editar exame"
                                  className="btn-icon w-9 h-9 min-h-[36px] hover:text-brand-800 hover:bg-brand-50"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDelete({ kind: 'exam', id: exam.id })}
                                  aria-label={`Excluir exame ${exam.examName}`}
                                  title="Excluir exame"
                                  className="btn-icon w-9 h-9 min-h-[36px] hover:text-rose-700 hover:bg-rose-50"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              )}

              {/* MEDICAMENTOS */}
              {showMeds && (
                <section aria-labelledby="sec-meds">
                  <div className="px-5 py-2.5 bg-canvas/70 border-b border-canvas-border flex flex-wrap items-center justify-between gap-2">
                    <h2
                      id="sec-meds"
                      className="text-xs font-semibold uppercase tracking-wider text-ink-soft flex items-center gap-2"
                    >
                      <Pill className="w-4 h-4 text-vault-600" strokeWidth={2} />
                      Medicamentos
                      <span className="text-ink-muted tabular-nums">
                        ({filtered.medications.length})
                      </span>
                    </h2>

                    <div className="flex flex-wrap items-center gap-2">
                      <div
                        role="group"
                        aria-label="Filtrar situação dos medicamentos"
                        className="inline-flex rounded-lg border border-canvas-border bg-white p-0.5 text-xs"
                      >
                        {(
                          [
                            { id: 'all', label: 'Todos' },
                            { id: 'active', label: `Em uso (${activeMedsCount})` },
                            { id: 'inactive', label: `Encerrados (${inactiveMedsCount})` }
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={medStatusFilter === opt.id}
                            onClick={() => setMedStatusFilter(opt.id)}
                            className={`rounded-md px-2.5 py-1 font-medium tabular-nums transition-colors ${
                              medStatusFilter === opt.id
                                ? 'bg-brand-800 text-white'
                                : 'text-ink-muted hover:text-ink'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => openCreateFormFor('medication')}
                        className="btn-ghost btn-sm min-h-[32px] text-xs text-brand-800"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Novo medicamento
                      </button>
                    </div>
                  </div>

                  {filtered.medications.length === 0 ? (
                    <div className="px-5 py-8 text-center space-y-2">
                      <p className="text-sm text-ink-muted">
                        {searchQuery || medStatusFilter !== 'all'
                          ? 'Nenhum medicamento corresponde aos filtros aplicados.'
                          : 'Nenhum medicamento registrado ainda.'}
                      </p>
                      {!searchQuery && medStatusFilter === 'all' && (
                        <button
                          type="button"
                          onClick={() => openCreateFormFor('medication')}
                          className="btn-secondary btn-sm text-xs"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Cadastrar medicamento
                        </button>
                      )}
                    </div>
                  ) : (
                    <ul className="divide-y divide-canvas-border">
                      {filtered.medications.map((med) => {
                        const isSaved = savedMedId === med.id;
                        const isToggling = togglingMedId === med.id;
                        const confirming =
                          pendingDelete?.kind === 'medication' && pendingDelete.id === med.id;
                        return (
                          <li
                            key={med.id}
                            className={`px-5 py-4 hover:bg-canvas/40 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                              med.active ? '' : 'opacity-75 bg-canvas/20'
                            }`}
                          >
                            <div className="space-y-1 min-w-0 flex-1 max-w-[64ch]">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-sm text-ink">
                                  {med.medicationName}
                                </span>
                                <span className="status-pill bg-vault-50 text-vault-700 border-vault-200 tabular-nums">
                                  {med.dosage}
                                </span>
                                <span
                                  className={`status-pill ${
                                    med.active
                                      ? 'bg-health-50 text-health-800 border-health-200'
                                      : 'bg-canvas text-ink-muted border-canvas-border'
                                  }`}
                                >
                                  {med.active ? 'Em uso' : 'Encerrado'}
                                </span>
                              </div>
                              <p className="text-sm text-ink-soft">{med.schedule}</p>
                              <p className="text-xs text-ink-muted tabular-nums">
                                Prescrito por: {med.prescribedBy} · Início:{' '}
                                {formatDate(med.startedAt)}
                              </p>
                            </div>

                            {confirming ? (
                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                <span className="text-xs font-medium text-rose-800 mr-1">
                                  Remover?
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleConfirmDelete()}
                                  className="btn-danger btn-sm min-h-[36px] text-xs"
                                >
                                  Excluir
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDelete(null)}
                                  className="btn-secondary btn-sm min-h-[36px] text-xs"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1.5 flex-shrink-0">
                                {med.active && (
                                  <button
                                    type="button"
                                    onClick={() => handleSaveReminder(med)}
                                    className="btn-secondary btn-sm min-h-[36px] text-xs"
                                  >
                                    {isSaved ? (
                                      <Check className="w-3.5 h-3.5 text-health-600" />
                                    ) : (
                                      <CalendarPlus className="w-3.5 h-3.5 text-brand-700" />
                                    )}
                                    {isSaved ? 'Lembrete baixado' : 'Lembrete (.ics)'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={isToggling}
                                  onClick={() => void handleToggleMedicationActive(med)}
                                  className="btn-secondary btn-sm min-h-[36px] text-xs"
                                >
                                  {isToggling ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Power className="w-3.5 h-3.5" />
                                  )}
                                  {med.active ? 'Encerrar uso' : 'Retomar uso'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => startEditMedication(med)}
                                  aria-label={`Editar medicamento ${med.medicationName}`}
                                  title="Editar medicamento"
                                  className="btn-icon w-9 h-9 min-h-[36px] hover:text-brand-800 hover:bg-brand-50"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingDelete({ kind: 'medication', id: med.id })
                                  }
                                  aria-label={`Excluir medicamento ${med.medicationName}`}
                                  title="Excluir medicamento"
                                  className="btn-icon w-9 h-9 min-h-[36px] hover:text-rose-700 hover:bg-rose-50"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              )}

              {/* CONSULTAS */}
              {showAppts && (
                <section aria-labelledby="sec-appts">
                  <div className="px-5 py-2.5 bg-canvas/70 border-b border-canvas-border flex items-center justify-between gap-2">
                    <h2
                      id="sec-appts"
                      className="text-xs font-semibold uppercase tracking-wider text-ink-soft flex items-center gap-2"
                    >
                      <Stethoscope className="w-4 h-4 text-brand-700" strokeWidth={2} />
                      Consultas
                      <span className="text-ink-muted tabular-nums">
                        ({filtered.appointments.length})
                      </span>
                    </h2>
                    <button
                      type="button"
                      onClick={() => openCreateFormFor('appointment')}
                      className="btn-ghost btn-sm min-h-[32px] text-xs text-brand-800"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Nova consulta
                    </button>
                  </div>

                  {filtered.appointments.length === 0 ? (
                    <div className="px-5 py-8 text-center space-y-2">
                      <p className="text-sm text-ink-muted">
                        {searchQuery
                          ? 'Nenhuma consulta corresponde à sua busca.'
                          : 'Nenhuma consulta registrada ainda.'}
                      </p>
                      {!searchQuery && (
                        <button
                          type="button"
                          onClick={() => openCreateFormFor('appointment')}
                          className="btn-secondary btn-sm text-xs"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Cadastrar consulta
                        </button>
                      )}
                    </div>
                  ) : (
                    <ul className="divide-y divide-canvas-border">
                      {filtered.appointments.map((appt) => {
                        const confirming =
                          pendingDelete?.kind === 'appointment' && pendingDelete.id === appt.id;
                        const status = appointmentStatusMeta(appt.status);
                        return (
                          <li
                            key={appt.id}
                            className="px-5 py-4 hover:bg-canvas/40 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                          >
                            <div className="space-y-1 min-w-0 flex-1 max-w-[64ch]">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-sm text-ink">
                                  {appt.specialty}
                                </span>
                                <span className={`status-pill ${status.cls}`}>{status.label}</span>
                              </div>
                              <p className="text-xs text-ink-muted flex items-center gap-1.5 tabular-nums">
                                <Calendar className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>
                                  {formatDate(appt.appointmentAt)} · {appt.facility} ·{' '}
                                  {appt.professionalName}
                                </span>
                              </p>
                              <p className="text-sm text-ink-soft pt-0.5">{appt.notesForPatient}</p>
                            </div>

                            {confirming ? (
                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                <span className="text-xs font-medium text-rose-800 mr-1">
                                  Remover?
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleConfirmDelete()}
                                  className="btn-danger btn-sm min-h-[36px] text-xs"
                                >
                                  Excluir
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDelete(null)}
                                  className="btn-secondary btn-sm min-h-[36px] text-xs"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5 self-start lg:self-center flex-shrink-0">
                                <button
                                  type="button"
                                  onClick={() => startEditAppointment(appt)}
                                  aria-label={`Editar consulta de ${appt.specialty}`}
                                  title="Editar consulta"
                                  className="btn-icon w-9 h-9 min-h-[36px] hover:text-brand-800 hover:bg-brand-50"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingDelete({ kind: 'appointment', id: appt.id })
                                  }
                                  aria-label={`Excluir consulta de ${appt.specialty}`}
                                  title="Excluir consulta"
                                  className="btn-icon w-9 h-9 min-h-[36px] hover:text-rose-700 hover:bg-rose-50"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              )}
            </div>
          )
        )}
      </div>

      <ProfessionalDisclaimer />
      </div>

      {records && (
        <PrintableHealthSheet
          isOpen={printSheetOpen}
          patientName={patientName}
          records={records}
          onClose={() => setPrintSheetOpen(false)}
        />
      )}
    </>
  );
}
