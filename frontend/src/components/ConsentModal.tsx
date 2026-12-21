import { useEffect, useState } from 'react';
import { BookOpenCheck, Loader2, Lock, ShieldCheck, Stethoscope, X } from 'lucide-react';

interface ConsentModalProps {
  isOpen: boolean;
  onClose?: () => void;
  onAccept: () => Promise<void> | void;
  required?: boolean;
}

const ITEMS = [
  {
    icon: BookOpenCheck,
    title: 'Conhecimento médico geral (Categoria A)',
    text: 'Perguntas gerais e não identificáveis consultam documentos médicos revisados e podem acionar IA externa para formulação em linguagem clara.'
  },
  {
    icon: Lock,
    title: 'Registros pessoais protegidos (Categoria B)',
    text: 'Exames, medicamentos, consultas e histórico pessoal permanecem isolados na sua conta autenticada. O bloqueio de saída impede o envio de dados clínicos pessoais à API externa gratuita.'
  },
  {
    icon: Stethoscope,
    title: 'Limites clínicos e atendimento profissional',
    text: 'Este sistema tem caráter educativo. Ele não realiza diagnósticos, não prescreve medicamentos e não substitui avaliação presencial. Em emergência, ligue 192 (SAMU).'
  }
];

export default function ConsentModal({
  isOpen,
  onClose,
  onAccept,
  required = false
}: ConsentModalProps) {
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen || required || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, required, onClose]);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    setSaving(true);
    try {
      await onAccept();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="consent-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-ink/45"
      onClick={(e) => {
        if (!required && e.target === e.currentTarget && onClose) onClose();
      }}
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-xl sm:rounded-xl border border-canvas-border shadow-overlay flex flex-col max-h-[90vh] motion-safe:animate-modal-in">
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-canvas-border">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-health-600 flex-shrink-0" strokeWidth={2} />
            <div>
              <h2 id="consent-title" className="font-display text-lg font-semibold text-ink">
                Termo de privacidade e uso da IA
              </h2>
              <p className="text-xs text-ink-muted tabular-nums">LGPD · Versão 2.0.0</p>
            </div>
          </div>
          {!required && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar janela de privacidade"
              className="btn-icon -mt-1 -mr-1"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <ul className="px-5 py-4 divide-y divide-canvas-border overflow-y-auto scroll-contain">
          {ITEMS.map(({ icon: Icon, title, text }) => (
            <li key={title} className="py-3.5 first:pt-0 last:pb-0 flex items-start gap-3">
              <Icon className="w-4 h-4 text-brand-700 flex-shrink-0 mt-1" strokeWidth={2} />
              <div>
                <h3 className="text-sm font-semibold text-ink">{title}</h3>
                <p className="text-xs sm:text-sm text-ink-soft mt-0.5 leading-relaxed">{text}</p>
              </div>
            </li>
          ))}
        </ul>

        <div className="px-5 py-3 bg-canvas border-t border-canvas-border text-xs text-ink-muted">
          Você pode excluir definitivamente suas conversas e registros a qualquer momento conforme os
          direitos do titular previstos na LGPD.
        </div>

        <div className="px-5 py-4 border-t border-canvas-border flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          {!required && onClose && (
            <button type="button" onClick={onClose} className="btn-secondary">
              Fechar
            </button>
          )}
          <button
            type="button"
            onClick={handleConfirm}
            disabled={saving}
            className="btn-primary"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            Concordo e continuar
          </button>
        </div>
      </div>
    </div>
  );
}
