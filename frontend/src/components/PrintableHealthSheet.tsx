import { useEffect, useState } from 'react';
import { Printer, X } from 'lucide-react';
import type { PatientRecordsBundle } from '../types/api';

interface PrintableHealthSheetProps {
  isOpen: boolean;
  patientName: string;
  records: PatientRecordsBundle;
  onClose: () => void;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
}

function formatExamStatus(status: 'disponivel' | 'em_analise' | 'agendado'): string {
  if (status === 'disponivel') return 'Disponível';
  if (status === 'em_analise') return 'Em análise';
  return 'Agendado';
}

function formatApptStatus(status: 'realizada' | 'agendada' | 'cancelada'): string {
  if (status === 'realizada') return 'Realizada';
  if (status === 'agendada') return 'Agendada';
  return 'Cancelada';
}

export default function PrintableHealthSheet({
  isOpen,
  patientName,
  records,
  onClose
}: PrintableHealthSheetProps) {
  const [includeInactiveMeds, setIncludeInactiveMeds] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activeMeds = records.medications.filter((m) => m.active);
  const inactiveMeds = records.medications.filter((m) => !m.active);
  const scheduledAppointments = records.appointments.filter((a) => a.status === 'agendada');
  const recentOtherAppointments = records.appointments
    .filter((a) => a.status !== 'agendada')
    .slice(0, 5);
  const recentExams = records.exams.slice(0, 8);

  const generatedLabel = new Date().toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="print-sheet-title"
      className="print-sheet-overlay fixed inset-0 z-50 flex items-center justify-center sm:p-4"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="Fechar pré-visualização da ficha"
        onClick={onClose}
        className="backdrop-dismiss no-print fixed inset-0 bg-ink/45 border-0 cursor-default"
      />

      <div className="print-sheet-dialog relative z-10 bg-white w-full sm:max-w-3xl sm:rounded-xl border border-canvas-border shadow-overlay flex flex-col max-h-[92vh] motion-safe:animate-modal-in">
        {/* Barra superior de pré-visualização (oculta na impressão) */}
        <div className="no-print px-5 py-3.5 border-b border-canvas-border bg-canvas/60 flex flex-wrap items-center justify-between gap-3 sm:rounded-t-xl">
          <div>
            <h2 id="print-sheet-title" className="font-display text-base font-semibold text-ink">
              Pré-visualização da ficha de saúde
            </h2>
            <p className="text-xs text-ink-muted">
              Gerada 100% no seu navegador (Categoria B) — pronta para impressão ou salvar em PDF.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {inactiveMeds.length > 0 && (
              <label className="inline-flex items-center gap-2 text-xs text-ink-soft mr-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeInactiveMeds}
                  onChange={(e) => setIncludeInactiveMeds(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-brand-800 focus:ring-brand-700"
                />
                <span>Incluir remédios encerrados ({inactiveMeds.length})</span>
              </label>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="btn-primary btn-sm text-xs"
            >
              <Printer className="w-4 h-4" />
              Imprimir / Salvar PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar ficha"
              className="btn-icon w-9 h-9 min-h-[36px]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Folha imprimível */}
        <div className="printable-health-sheet flex-1 overflow-y-auto scroll-contain p-6 sm:p-8 space-y-6 bg-white text-ink">
          {/* Cabeçalho institucional da folha */}
          <div className="border-b-2 border-ink pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Cuidar &amp; Entender · Resumo pessoal de saúde
              </p>
              <h1 className="font-display text-2xl font-bold text-ink mt-1">
                Ficha de Saúde do Paciente
              </h1>
              <p className="text-base font-semibold text-ink mt-1">{patientName}</p>
            </div>
            <div className="text-xs text-ink-soft sm:text-right space-y-0.5 tabular-nums">
              <p>Gerado em: {generatedLabel}</p>
              <p className="font-semibold text-ink">Emergência: SAMU 192 · CVV 188</p>
            </div>
          </div>

          {/* 1. Medicamentos em uso ativo */}
          <section className="print-section space-y-2.5">
            <h2 className="font-display text-base font-bold text-ink border-b border-slate-300 pb-1">
              Medicamentos em uso ativo ({activeMeds.length})
            </h2>
            {activeMeds.length === 0 ? (
              <p className="text-sm text-ink-soft">
                Nenhum medicamento em uso ativo registrado até o momento.
              </p>
            ) : (
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-300 text-xs uppercase text-ink-muted">
                    <th className="py-1.5 pr-3 font-semibold">Medicamento</th>
                    <th className="py-1.5 px-2 font-semibold">Dosagem</th>
                    <th className="py-1.5 px-2 font-semibold">Horário / Instruções</th>
                    <th className="py-1.5 pl-2 font-semibold">Prescrito por</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {activeMeds.map((med) => (
                    <tr key={med.id} className="print-avoid-break align-top">
                      <td className="py-2 pr-3 font-semibold text-ink">{med.medicationName}</td>
                      <td className="py-2 px-2 whitespace-nowrap tabular-nums">{med.dosage}</td>
                      <td className="py-2 px-2">{med.schedule}</td>
                      <td className="py-2 pl-2 text-xs text-ink-soft">
                        {med.prescribedBy}
                        <span className="block tabular-nums">
                          Início: {formatDate(med.startedAt)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* Opcional: Medicamentos encerrados */}
          {includeInactiveMeds && inactiveMeds.length > 0 && (
            <section className="print-section space-y-2">
              <h2 className="font-display text-base font-bold text-ink border-b border-slate-300 pb-1">
                Medicamentos com uso encerrado ({inactiveMeds.length})
              </h2>
              <ul className="divide-y divide-slate-200 text-sm">
                {inactiveMeds.map((med) => (
                  <li key={med.id} className="py-1.5 print-avoid-break">
                    <span className="font-semibold text-ink">{med.medicationName}</span> (
                    {med.dosage}) — {med.schedule}{' '}
                    <span className="text-xs text-ink-muted tabular-nums">
                      · Prescrito por {med.prescribedBy} · Início {formatDate(med.startedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* 2. Próximas consultas e consultas recentes */}
          <section className="print-section space-y-2.5">
            <h2 className="font-display text-base font-bold text-ink border-b border-slate-300 pb-1">
              Próximas consultas ({scheduledAppointments.length})
            </h2>
            {scheduledAppointments.length === 0 ? (
              <p className="text-sm text-ink-soft">Nenhuma consulta agendada registrada.</p>
            ) : (
              <ul className="divide-y divide-slate-200 text-sm">
                {scheduledAppointments.map((appt) => (
                  <li key={appt.id} className="py-2 print-avoid-break">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-semibold text-ink">
                        {appt.specialty} — {appt.professionalName}
                      </span>
                      <span className="text-xs font-semibold tabular-nums text-ink">
                        {formatDate(appt.appointmentAt)} · {appt.facility}
                      </span>
                    </div>
                    <p className="text-xs text-ink-soft mt-0.5">{appt.notesForPatient}</p>
                  </li>
                ))}
              </ul>
            )}

            {recentOtherAppointments.length > 0 && (
              <div className="pt-2 space-y-1.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-ink-muted">
                  Consultas recentes
                </h3>
                <ul className="divide-y divide-slate-200 text-sm">
                  {recentOtherAppointments.map((appt) => (
                    <li key={appt.id} className="py-1.5 print-avoid-break">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-medium text-ink">
                          {appt.specialty} ({formatApptStatus(appt.status)}) —{' '}
                          {appt.professionalName}
                        </span>
                        <span className="text-xs text-ink-soft tabular-nums">
                          {formatDate(appt.appointmentAt)} · {appt.facility}
                        </span>
                      </div>
                      <p className="text-xs text-ink-soft mt-0.5">{appt.notesForPatient}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* 3. Últimos exames */}
          <section className="print-section space-y-2.5">
            <h2 className="font-display text-base font-bold text-ink border-b border-slate-300 pb-1">
              Últimos exames registrados ({recentExams.length})
            </h2>
            {recentExams.length === 0 ? (
              <p className="text-sm text-ink-soft">Nenhum exame registrado até o momento.</p>
            ) : (
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-300 text-xs uppercase text-ink-muted">
                    <th className="py-1.5 pr-3 font-semibold">Exame</th>
                    <th className="py-1.5 px-2 font-semibold">Data</th>
                    <th className="py-1.5 px-2 font-semibold">Situação</th>
                    <th className="py-1.5 pl-2 font-semibold">Local e anotações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {recentExams.map((exam) => (
                    <tr key={exam.id} className="print-avoid-break align-top">
                      <td className="py-2 pr-3 font-semibold text-ink">{exam.examName}</td>
                      <td className="py-2 px-2 whitespace-nowrap tabular-nums">
                        {formatDate(exam.performedAt)}
                      </td>
                      <td className="py-2 px-2 whitespace-nowrap">
                        {formatExamStatus(exam.status)}
                      </td>
                      <td className="py-2 pl-2 text-xs text-ink-soft">
                        <span className="font-medium text-ink">{exam.facility}</span>
                        <span className="block mt-0.5">{exam.summaryForPatient}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* Rodapé obrigatório da ficha */}
          <div className="pt-4 border-t border-slate-300 text-xs text-ink-soft leading-relaxed">
            <p className="font-semibold text-ink">
              Informações cadastradas pelo próprio paciente. Confirme sempre com o profissional de
              saúde.
            </p>
            <p className="mt-0.5">
              Este documento tem caráter auxiliar para acompanhamento pessoal e não substitui
              receita médica, laudo laboratorial ou prontuário oficial da unidade de saúde.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
