import { useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Lock,
  ShieldAlert,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX
} from 'lucide-react';
import type { StoredMessage } from '../types/api';
import EmergencyBanner from './EmergencyBanner';
import SourcesList from './SourcesList';
import FormattedText from './ui/FormattedText';

interface MessageBubbleProps {
  message: StoredMessage;
  isStreaming?: boolean;
  isSpeaking: boolean;
  onToggleSpeak: (messageId: string, text: string) => void;
  onCopied?: () => void;
  insufficientSources?: boolean;
  feedbackValue?: boolean | null;
  onFeedback?: (messageId: string, helpful: boolean) => void;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export default function MessageBubble({
  message,
  isStreaming = false,
  isSpeaking,
  onToggleSpeak,
  onCopied,
  insufficientSources = false,
  feedbackValue = null,
  onFeedback
}: MessageBubbleProps) {
  const [copied, setCopied] = useState(false);

  if (message.role === 'user') {
    return (
      <article className="flex justify-end" aria-label="Sua mensagem">
        <div className="max-w-[88%] sm:max-w-[74%] rounded-xl rounded-tr-sm bg-brand-800 border border-brand-900/10 text-white px-4 py-3 shadow-xs">
          <p className="whitespace-pre-wrap text-sm sm:text-[0.9375rem] leading-relaxed text-white">
            {message.content}
          </p>
          <span className="block text-[11px] text-white/70 text-right mt-1.5 tabular-nums">
            Você · {formatTime(message.createdAt)}
          </span>
        </div>
      </article>
    );
  }

  const isPersonalLocal = message.category === 'personal_record';
  const isEmergency = message.category === 'emergency' || Boolean(message.emergency?.isEmergency);

  const surfaceClass = isEmergency
    ? 'bg-rose-50/55 border border-rose-200 border-l-[3px] border-l-rose-700'
    : isPersonalLocal
      ? 'bg-vault-50/55 border border-vault-200 border-l-[3px] border-l-vault-600'
      : 'bg-white border border-canvas-border border-l-[3px] border-l-brand-700';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      onCopied?.();
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard indisponível no navegador
    }
  };

  return (
    <article className="flex justify-start" aria-label="Resposta do assistente de saúde">
      <div
        className={`w-full max-w-[72ch] rounded-xl rounded-tl-sm px-4 sm:px-5 py-3.5 ${surfaceClass}`}
      >
        {/* Metadados da origem e categoria da resposta */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-canvas-border/70">
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
              isEmergency
                ? 'text-rose-800'
                : isPersonalLocal
                  ? 'text-vault-700'
                  : 'text-brand-800'
            }`}
          >
            {isEmergency ? (
              <>
                <ShieldAlert className="w-4 h-4" strokeWidth={2} />
                Orientação automática de emergência
              </>
            ) : isPersonalLocal ? (
              <>
                <Lock className="w-4 h-4" strokeWidth={2} />
                Consulta privada · Categoria B (não enviada à IA externa)
              </>
            ) : (
              <>
                <Bot className="w-4 h-4 text-health-600" strokeWidth={2} />
                Resposta automática da IA · Conteúdo educativo
              </>
            )}
          </span>

          <span className="text-[11px] text-ink-muted tabular-nums">
            {formatTime(message.createdAt)}
          </span>
        </div>

        {/* Corpo de leitura estruturado para respostas extensas */}
        <div>
          {message.content ? (
            <FormattedText text={message.content} />
          ) : (
            isStreaming && (
              <p className="text-sm text-ink-muted">
                Consultando fontes e preparando explicação…
              </p>
            )
          )}
          {isStreaming && (
            <span
              aria-hidden="true"
              className="inline-block w-2 h-4 mt-1 bg-brand-700 align-middle animate-pulse rounded-sm"
            />
          )}
        </div>

        {/* Alerta imediato de emergência */}
        {message.emergency?.isEmergency && <EmergencyBanner emergency={message.emergency} />}

        {/* Fontes médicas consultadas (RAG) */}
        {!isStreaming && message.category === 'general_health' && (
          <SourcesList
            sources={message.sources}
            insufficientSources={insufficientSources && message.sources.length === 0}
          />
        )}

        {/* Rodapé de ações e aviso discreto */}
        {!isStreaming && message.content && (
          <div className="mt-3.5 pt-2.5 border-t border-canvas-border/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 -ml-2">
              <button
                type="button"
                onClick={() => onToggleSpeak(message.id, message.content)}
                className="btn-ghost btn-sm text-xs text-ink-soft"
              >
                {isSpeaking ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                {isSpeaking ? 'Parar áudio' : 'Ouvir'}
              </button>

              <button
                type="button"
                onClick={() => void handleCopy()}
                aria-label={copied ? 'Resposta copiada' : 'Copiar resposta'}
                className="btn-ghost btn-sm text-xs text-ink-soft"
              >
                <span className="relative w-4 h-4 inline-flex items-center justify-center">
                  <Copy
                    className={`w-4 h-4 absolute transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                      copied ? 'scale-50 opacity-0' : 'scale-100 opacity-100'
                    }`}
                  />
                  <Check
                    className={`w-4 h-4 absolute text-health-600 transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                      copied ? 'scale-100 opacity-100' : 'scale-50 opacity-0'
                    }`}
                  />
                </span>
                {copied ? 'Copiado' : 'Copiar'}
              </button>

              {message.category === 'general_health' &&
                !message.id.startsWith('temp-') &&
                onFeedback && (
                  <div
                    role="group"
                    aria-label="Avaliar se a explicação ajudou"
                    className="inline-flex items-center gap-1 ml-1 pl-2 border-l border-canvas-border"
                  >
                    <span className="text-xs text-ink-muted hidden sm:inline mr-0.5">Ajudou?</span>
                    <button
                      type="button"
                      aria-pressed={feedbackValue === true}
                      aria-label="Sim, a explicação ajudou"
                      onClick={() => onFeedback(message.id, true)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 min-h-[34px] text-xs font-medium border transition-colors ${
                        feedbackValue === true
                          ? 'bg-health-50 text-health-800 border-health-200'
                          : 'bg-transparent text-ink-muted border-transparent hover:bg-canvas-subtle hover:text-ink'
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>Sim</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={feedbackValue === false}
                      aria-label="Não, a explicação não ficou clara"
                      onClick={() => onFeedback(message.id, false)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 min-h-[34px] text-xs font-medium border transition-colors ${
                        feedbackValue === false
                          ? 'bg-vault-50 text-vault-700 border-vault-200'
                          : 'bg-transparent text-ink-muted border-transparent hover:bg-canvas-subtle hover:text-ink'
                      }`}
                    >
                      <ThumbsDown className="w-3.5 h-3.5" />
                      <span>Não</span>
                    </button>
                  </div>
                )}
            </div>

            <p className="text-[11px] text-ink-muted">
              {isPersonalLocal
                ? 'Dados privados do cadastro · não substitui avaliação médica.'
                : 'Conteúdo educativo · não substitui profissional de saúde.'}
            </p>
          </div>
        )}
      </div>
    </article>
  );
}
