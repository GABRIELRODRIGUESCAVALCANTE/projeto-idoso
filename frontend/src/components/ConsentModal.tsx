import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  ShieldCheck,
  Stethoscope,
  Trash2,
  X
} from 'lucide-react';
import { api, ApiError } from '../services/api';

interface ConsentModalProps {
  isOpen: boolean;
  onClose?: () => void;
  onAccept: () => Promise<void> | void;
  required?: boolean;
  canManageAccount?: boolean;
  onNotify?: (tone: 'success' | 'info' | 'error', message: string) => void;
  onAccountDeleted?: () => void;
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
  required = false,
  canManageAccount = false,
  onNotify,
  onAccountDeleted
}: ConsentModalProps) {
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleteStepOpen, setDeleteStepOpen] = useState(false);
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  const resetAccountActions = () => {
    setDeleteStepOpen(false);
    setConfirmPhrase('');
    setDeletePassword('');
    setShowPassword(false);
    setAccountError(null);
  };

  const handleClose = () => {
    resetAccountActions();
    onClose?.();
  };

  useEffect(() => {
    if (!isOpen || required || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDeleteStepOpen(false);
        setConfirmPhrase('');
        setDeletePassword('');
        setAccountError(null);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, required, onClose]);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    setSaving(true);
    try {
      await onAccept();
      resetAccountActions();
    } finally {
      setSaving(false);
    }
  };

  const handleExportData = async () => {
    setAccountError(null);
    setExporting(true);
    try {
      const exported = await api.exportAccountData();
      const json = JSON.stringify(exported, null, 2);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute(
        'download',
        `meus-dados-cuidar-entender-${new Date().toISOString().slice(0, 10)}.json`
      );
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      onNotify?.('success', 'Arquivo JSON com seus dados baixado com sucesso.');
    } catch (err) {
      setAccountError(
        err instanceof ApiError ? err.message : 'Não foi possível exportar seus dados agora.'
      );
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccountError(null);

    if (confirmPhrase.trim().toUpperCase() !== 'EXCLUIR') {
      setAccountError('Digite a palavra EXCLUIR para confirmar a eliminação definitiva.');
      return;
    }

    setDeleting(true);
    try {
      await api.deleteAccount(deletePassword);
      resetAccountActions();
      onAccountDeleted?.();
    } catch (err) {
      setAccountError(
        err instanceof ApiError ? err.message : 'Não foi possível excluir sua conta agora.'
      );
    } finally {
      setDeleting(false);
    }
  };

  const canConfirmDelete =
    confirmPhrase.trim().toUpperCase() === 'EXCLUIR' && deletePassword.length > 0 && !deleting;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="consent-title"
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
    >
      {!required && onClose ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label="Fechar janela de privacidade"
          onClick={handleClose}
          className="backdrop-dismiss fixed inset-0 bg-ink/45 border-0 cursor-default"
        />
      ) : (
        <div aria-hidden="true" className="fixed inset-0 bg-ink/45" />
      )}
      <div className="relative z-10 bg-white w-full sm:max-w-lg rounded-t-xl sm:rounded-xl border border-canvas-border shadow-overlay flex flex-col max-h-[90vh] motion-safe:animate-modal-in">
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
              onClick={handleClose}
              aria-label="Fechar janela de privacidade"
              className="btn-icon -mt-1 -mr-1"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="px-5 py-4 space-y-5 overflow-y-auto scroll-contain">
          <ul className="divide-y divide-canvas-border">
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

          {/* Direitos do titular LGPD (portabilidade e exclusão de conta) */}
          {canManageAccount && !required && (
            <section
              aria-labelledby="lgpd-rights-title"
              className="pt-4 border-t border-canvas-border space-y-3"
            >
              <div>
                <h3 id="lgpd-rights-title" className="text-sm font-semibold text-ink">
                  Direitos do titular (LGPD)
                </h3>
                <p className="text-xs text-ink-muted mt-0.5">
                  Baixe uma cópia completa dos seus dados ou solicite a exclusão definitiva da sua
                  conta.
                </p>
              </div>

              {accountError && (
                <div
                  role="alert"
                  className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs sm:text-sm text-rose-900 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-700 flex-shrink-0 mt-0.5" />
                  <span>{accountError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleExportData()}
                  className="btn-secondary btn-sm text-xs"
                >
                  {exporting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5 text-brand-700" />
                  )}
                  {exporting ? 'Gerando arquivo…' : 'Baixar meus dados (JSON)'}
                </button>

                {!deleteStepOpen && (
                  <button
                    type="button"
                    onClick={() => {
                      setAccountError(null);
                      setDeleteStepOpen(true);
                    }}
                    className="btn-secondary btn-sm text-xs text-rose-700 border-rose-200"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Excluir minha conta
                  </button>
                )}
              </div>

              {deleteStepOpen && (
                <form
                  onSubmit={handleDeleteAccount}
                  className="rounded-lg bg-rose-50 border border-rose-200 p-4 space-y-3"
                >
                  <div className="space-y-1">
                    <p className="text-xs sm:text-sm font-semibold text-rose-950">
                      Confirmar exclusão definitiva da conta (ação irreversível)
                    </p>
                    <p className="text-xs text-rose-900 leading-relaxed">
                      Todos os seus dados pessoais — perfil, consentimentos, conversas, exames,
                      medicamentos e consultas — serão apagados permanentemente e não poderão ser
                      recuperados.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="delete-confirm-phrase"
                      className="block text-xs font-semibold text-rose-950 mb-1"
                    >
                      Passo 1: digite <span className="font-mono">EXCLUIR</span>
                    </label>
                    <input
                      id="delete-confirm-phrase"
                      type="text"
                      required
                      value={confirmPhrase}
                      onChange={(e) => setConfirmPhrase(e.target.value)}
                      placeholder="EXCLUIR"
                      autoComplete="off"
                      className="field min-h-[40px] py-1.5 text-sm bg-white"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="delete-confirm-password"
                      className="block text-xs font-semibold text-rose-950 mb-1"
                    >
                      Passo 2: informe sua senha atual
                    </label>
                    <div className="relative">
                      <input
                        id="delete-confirm-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={deletePassword}
                        onChange={(e) => setDeletePassword(e.target.value)}
                        placeholder="Digite sua senha atual"
                        autoComplete="current-password"
                        className="field min-h-[40px] py-1.5 pr-11 text-sm bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                        aria-pressed={showPassword}
                        className="absolute right-1 top-1/2 -translate-y-1/2 btn-icon w-8 h-8 min-h-[32px]"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={!canConfirmDelete}
                      className="btn-danger btn-sm text-xs"
                    >
                      {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {deleting ? 'Excluindo conta…' : 'Confirmar exclusão definitiva'}
                    </button>
                    <button
                      type="button"
                      onClick={resetAccountActions}
                      className="btn-secondary btn-sm text-xs"
                    >
                      Cancelar
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}
        </div>

        <div className="px-5 py-3 bg-canvas border-t border-canvas-border text-xs text-ink-muted">
          Você pode excluir definitivamente suas conversas, registros ou conta a qualquer momento
          conforme os direitos do titular previstos na LGPD.
        </div>

        <div className="px-5 py-4 border-t border-canvas-border flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          {!required && onClose && (
            <button type="button" onClick={handleClose} className="btn-secondary">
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
