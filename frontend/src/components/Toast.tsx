import { useEffect } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  tone: 'success' | 'info' | 'error';
  message: string;
}

interface ToastViewportProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export default function ToastViewport({ toasts, onDismiss }: ToastViewportProps) {
  useEffect(() => {
    if (toasts.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const last = toasts[toasts.length - 1];
        if (last) onDismiss(last.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toasts, onDismiss]);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="no-print fixed bottom-4 right-4 left-4 sm:left-auto z-50 flex flex-col gap-2 sm:w-96 pointer-events-none"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.tone === 'success'
            ? CheckCircle2
            : toast.tone === 'error'
              ? AlertCircle
              : Info;
        const accentClass =
          toast.tone === 'success'
            ? 'border-l-4 border-l-health-600 text-ink'
            : toast.tone === 'error'
              ? 'border-l-4 border-l-rose-700 text-ink'
              : 'border-l-4 border-l-brand-800 text-ink';
        const iconColor =
          toast.tone === 'success'
            ? 'text-health-600'
            : toast.tone === 'error'
              ? 'text-rose-700'
              : 'text-brand-800';

        return (
          <div
            key={toast.id}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex items-center gap-3 rounded-lg bg-white border border-canvas-border px-3.5 py-3 shadow-overlay text-sm motion-safe:animate-toast-in ${accentClass}`}
          >
            <Icon className={`w-4 h-4 flex-shrink-0 ${iconColor}`} strokeWidth={2} />
            <span className="flex-1 font-medium text-ink">{toast.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Fechar notificação"
              className="btn-icon -my-2 -mr-1.5"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
