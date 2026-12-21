import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUpRight,
  BookOpen,
  Clock,
  History,
  Loader2,
  Lock,
  MessageSquare,
  MessageSquarePlus,
  Mic,
  MicOff,
  Search,
  Send,
  ShieldCheck,
  Square,
  Trash2,
  WifiOff,
  X
} from 'lucide-react';
import { api, ApiError } from '../services/api';
import type {
  AIStatusResponse,
  ConversationSummary,
  PublicUser,
  StoredMessage
} from '../types/api';
import { speechController } from '../utils/speech';
import MessageBubble from './MessageBubble';
import ProfessionalDisclaimer from './ProfessionalDisclaimer';
import { ConversationListSkeleton } from './ui/Skeleton';

interface ChatWorkspaceProps {
  user: PublicUser;
  apiStatus: AIStatusResponse | null;
  queuedPrompt?: string | null;
  onConsumeQueuedPrompt?: () => void;
  onNotify: (tone: 'success' | 'info' | 'error', message: string) => void;
}

const GENERAL_SUGGESTIONS = [
  'O que é hipertensão arterial?',
  'Quais são os sintomas gerais da gripe?',
  'Como funciona um exame de hemograma?',
  'Quais vacinas são importantes para pessoas idosas?'
];

const PERSONAL_SUGGESTIONS = [
  'Qual foi meu último exame?',
  'Quais medicamentos estão registrados no meu prontuário?',
  'Qual foi minha última consulta?'
];

type ErrorBannerState = {
  kind: 'rate_limit' | 'unavailable' | 'generic';
  message: string;
  retrySeconds?: number;
};

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export default function ChatWorkspace({
  user,
  apiStatus,
  queuedPrompt,
  onConsumeQueuedPrompt,
  onNotify
}: ChatWorkspaceProps) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [historyFilter, setHistoryFilter] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  const [insufficientMap, setInsufficientMap] = useState<Record<string, boolean>>({});
  const [feedbackMap, setFeedbackMap] = useState<Record<string, boolean>>({});
  const [input, setInput] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<ErrorBannerState | null>(null);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  // Reconhecimento de voz (microfone STT pt-BR)
  const [speechSupported] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const win = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
  });
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const refreshConversations = async () => {
    try {
      const list = await api.listConversations();
      setConversations(list);
    } catch {
      // Mantém lista atual em caso de falha transitória
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    api
      .listConversations()
      .then((list) => {
        if (!cancelled) setConversations(list);
      })
      .catch(() => {
        // Mantém lista atual em caso de falha transitória
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Atalhos de teclado: "/" foca o campo de pergunta; "Esc" fecha drawer ou cancela confirmação inline
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (mobileDrawerOpen) setMobileDrawerOpen(false);
        if (pendingDeleteId) setPendingDeleteId(null);
        return;
      }

      const target = e.target as HTMLElement | null;
      const isEditing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      if (e.key === '/' && !isEditing) {
        e.preventDefault();
        textareaRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileDrawerOpen, pendingDeleteId]);

  // Auto-ajuste de altura do textarea (1 a 5 linhas)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 148)}px`;
  }, [input]);

  // Contagem regressiva amigável quando atingir HTTP 429
  useEffect(() => {
    if (!errorBanner?.retrySeconds || errorBanner.retrySeconds <= 0) return;
    const timer = window.setInterval(() => {
      setErrorBanner((prev) => {
        if (!prev || !prev.retrySeconds) return prev;
        if (prev.retrySeconds <= 1) {
          return { ...prev, retrySeconds: undefined };
        }
        return { ...prev, retrySeconds: prev.retrySeconds - 1 };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [errorBanner?.retrySeconds]);

  // Inicializa microfone Web Speech API
  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (SpeechRec) {
      const rec = new SpeechRec();
      rec.continuous = false;
      rec.interimResults = false;
      rec.lang = 'pt-BR';
      rec.onstart = () => setIsListening(true);
      rec.onresult = (event) => {
        const transcript = event.results[0]?.[0]?.transcript;
        if (transcript) {
          setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
          textareaRef.current?.focus();
        }
      };
      rec.onerror = (event) => {
        setIsListening(false);
        if (event.error === 'not-allowed') {
          setErrorBanner({
            kind: 'generic',
            message: 'Permissão de microfone negada. Você pode digitar sua dúvida normalmente.'
          });
        }
      };
      rec.onend = () => setIsListening(false);
      recognitionRef.current = rec;
    }

    return () => {
      recognitionRef.current?.abort();
      abortRef.current?.abort();
      speechController.stop();
    };
  }, []);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    bottomRef.current?.scrollIntoView({ behavior });
  };

  useEffect(() => {
    if (!showScrollBottom) {
      scrollToBottom('smooth');
    }
  }, [messages.length, isGenerating, showScrollBottom]);

  const handleScrollMessages = () => {
    const el = messagesScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 140);
  };

  const filteredConversations = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, historyFilter]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId]
  );

  const handleToggleSpeak = (messageId: string, text: string) => {
    if (speakingMessageId === messageId) {
      speechController.stop();
      setSpeakingMessageId(null);
    } else {
      setSpeakingMessageId(messageId);
      speechController.speak(text, {
        rate: 0.92,
        onEnd: () => setSpeakingMessageId(null),
        onError: () => setSpeakingMessageId(null)
      });
    }
  };

  const handleMessageFeedback = async (messageId: string, helpful: boolean) => {
    const previous = feedbackMap[messageId];
    setFeedbackMap((prev) => ({ ...prev, [messageId]: helpful }));
    try {
      await api.submitMessageFeedback(messageId, helpful);
      onNotify(
        'success',
        helpful
          ? 'Obrigado! Sua avaliação de clareza foi registrada.'
          : 'Obrigado! Vamos usar esse sinal para melhorar os guias revisados.'
      );
    } catch (err) {
      setFeedbackMap((prev) => {
        const next = { ...prev };
        if (previous === undefined) delete next[messageId];
        else next[messageId] = previous;
        return next;
      });
      onNotify(
        'error',
        err instanceof ApiError ? err.message : 'Não foi possível registrar sua avaliação.'
      );
    }
  };

  const handleToggleMic = () => {
    if (!speechSupported || !recognitionRef.current) return;
    if (isListening) {
      recognitionRef.current.stop();
    } else {
      try {
        recognitionRef.current.start();
      } catch {
        setIsListening(false);
      }
    }
  };

  const handleOpenConversation = async (id: string) => {
    if (isGenerating) return;
    setErrorBanner(null);
    setPendingDeleteId(null);
    setMobileDrawerOpen(false);
    try {
      const detail = await api.getConversation(id);
      setActiveConversationId(detail.id);
      setMessages(detail.messages);
      setShowScrollBottom(false);
    } catch (err) {
      setErrorBanner({
        kind: 'generic',
        message: err instanceof ApiError ? err.message : 'Não foi possível abrir esta conversa.'
      });
    }
  };

  const handleNewConversation = () => {
    if (isGenerating) {
      abortRef.current?.abort();
    }
    speechController.stop();
    setSpeakingMessageId(null);
    setActiveConversationId(null);
    setPendingDeleteId(null);
    setMessages([]);
    setErrorBanner(null);
    setMobileDrawerOpen(false);
    setShowScrollBottom(false);
    textareaRef.current?.focus();
  };

  const handleConfirmDeleteConversation = async (id: string) => {
    try {
      await api.deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      setPendingDeleteId(null);
      if (activeConversationId === id) {
        handleNewConversation();
      }
      onNotify('success', 'Conversa excluída permanentemente.');
    } catch (err) {
      setErrorBanner({
        kind: 'generic',
        message: err instanceof ApiError ? err.message : 'Não foi possível excluir a conversa.'
      });
    }
  };

  const handleCancelGeneration = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsGenerating(false);
    setStreamingMessageId(null);
    onNotify('info', 'Geração da resposta cancelada.');
  };

  const handleSend = async (overrideText?: string) => {
    const question = (overrideText ?? input).trim();
    if (!question || isGenerating) return;

    setInput('');
    setErrorBanner(null);
    setShowScrollBottom(false);
    setIsGenerating(true);

    const nowIso = new Date().toISOString();
    const tempUserId = `temp-user-${Date.now()}`;
    const tempAssistantId = `temp-ai-${Date.now()}`;

    const optimisticUser: StoredMessage = {
      id: tempUserId,
      conversationId: activeConversationId ?? 'pending',
      userId: user.id,
      role: 'user',
      content: question,
      category: 'general_health',
      isAutomatedResponse: false,
      provider: null,
      model: null,
      sources: [],
      disclaimer: null,
      emergency: null,
      createdAt: nowIso
    };

    const optimisticAssistant: StoredMessage = {
      id: tempAssistantId,
      conversationId: activeConversationId ?? 'pending',
      userId: user.id,
      role: 'assistant',
      content: '',
      category: 'general_health',
      isAutomatedResponse: true,
      provider: null,
      model: null,
      sources: [],
      disclaimer: null,
      emergency: null,
      createdAt: nowIso
    };

    setMessages((prev) => [...prev, optimisticUser, optimisticAssistant]);
    setStreamingMessageId(tempAssistantId);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      let receivedStreamError = false;

      await api.streamChatMessage(
        {
          message: question,
          conversationId: activeConversationId ?? undefined
        },
        {
          signal: controller.signal,
          onEvent: (evt) => {
            if (evt.type === 'meta') {
              setActiveConversationId(evt.conversationId);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempAssistantId
                    ? {
                        ...m,
                        conversationId: evt.conversationId,
                        category: evt.category,
                        isAutomatedResponse: evt.isAutomatedResponse,
                        sources: evt.sources,
                        disclaimer: evt.disclaimer,
                        emergency: evt.emergency,
                        provider: evt.provider,
                        model: evt.model
                      }
                    : m
                )
              );
            } else if (evt.type === 'delta') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempAssistantId ? { ...m, content: m.content + evt.delta } : m
                )
              );
            } else if (evt.type === 'replace') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempAssistantId ? { ...m, content: evt.content } : m
                )
              );
            } else if (evt.type === 'done') {
              const res = evt.result;
              setActiveConversationId(res.conversationId);
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id === tempUserId) return res.userMessage;
                  if (m.id === tempAssistantId) return res.assistantMessage;
                  return m;
                })
              );
              if (res.insufficientSources) {
                setInsufficientMap((prev) => ({
                  ...prev,
                  [res.assistantMessage.id]: true
                }));
              }
              void refreshConversations();
            } else if (evt.type === 'error') {
              receivedStreamError = true;
              setMessages((prev) => prev.filter((m) => m.id !== tempAssistantId));
              setErrorBanner({
                kind:
                  evt.code === 'RATE_LIMIT'
                    ? 'rate_limit'
                    : evt.code === 'PROVIDER_UNAVAILABLE' ||
                        evt.code === 'AUTH_ERROR' ||
                        evt.code === 'TIMEOUT'
                      ? 'unavailable'
                      : 'generic',
                message: evt.message,
                retrySeconds: evt.retryAfterMs ? Math.ceil(evt.retryAfterMs / 1000) : undefined
              });
            }
          }
        }
      );

      if (receivedStreamError) return;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ABORTED') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempAssistantId
              ? {
                  ...m,
                  content: m.content
                    ? `${m.content}\n\n[Geração interrompida a seu pedido.]`
                    : 'Geração cancelada a seu pedido.'
                }
              : m
          )
        );
      } else if (err instanceof ApiError) {
        setMessages((prev) => prev.filter((m) => m.id !== tempAssistantId));
        setErrorBanner({
          kind:
            err.status === 429 || err.code === 'RATE_LIMIT'
              ? 'rate_limit'
              : err.status === 503 || err.status === 504 || err.status === 0
                ? 'unavailable'
                : 'generic',
          message: err.message,
          retrySeconds: err.retryAfterMs ? Math.ceil(err.retryAfterMs / 1000) : undefined
        });
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== tempAssistantId));
        setErrorBanner({
          kind: 'unavailable',
          message: 'Não foi possível concluir a resposta agora. Tente novamente em instantes.'
        });
      }
    } finally {
      abortRef.current = null;
      setIsGenerating(false);
      setStreamingMessageId(null);
    }
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  // Dispara pergunta educativa enfileirada a partir de outra tela (ex.: Meus Registros)
  useEffect(() => {
    if (!queuedPrompt || isGenerating) return;
    const prompt = queuedPrompt;
    onConsumeQueuedPrompt?.();
    const timer = window.setTimeout(() => {
      void handleSend(prompt);
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedPrompt]);

  const apiUnavailable = apiStatus && (!apiStatus.ai.configured || !apiStatus.ai.reachable);

  const historyPanelContent = (
    <div className="flex flex-col h-full">
      <div className="p-3 space-y-2.5 border-b border-canvas-border">
        <button
          type="button"
          onClick={handleNewConversation}
          className="btn-primary btn-sm w-full"
        >
          <MessageSquarePlus className="w-4 h-4" />
          Nova conversa
        </button>

        {conversations.length >= 2 && (
          <div className="relative">
            <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="history-search" className="sr-only">
              Filtrar histórico de conversas
            </label>
            <input
              id="history-search"
              type="search"
              value={historyFilter}
              onChange={(e) => setHistoryFilter(e.target.value)}
              placeholder="Buscar no histórico…"
              className="field pl-9 py-1.5 min-h-[38px] text-xs sm:text-sm bg-white"
            />
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto scroll-contain p-2 space-y-1">
        {loadingHistory ? (
          <ConversationListSkeleton />
        ) : filteredConversations.length === 0 ? (
          <div className="px-3 py-8 text-center space-y-2">
            <MessageSquare className="w-6 h-6 text-slate-300 mx-auto" strokeWidth={1.6} />
            <p className="text-xs text-ink-muted leading-relaxed">
              {historyFilter
                ? 'Nenhuma conversa encontrada com esse termo.'
                : 'Suas conversas ficam salvas aqui para retomar ou excluir quando desejar.'}
            </p>
          </div>
        ) : (
          filteredConversations.map((conv) => {
            const active = conv.id === activeConversationId;
            const confirming = pendingDeleteId === conv.id;

            if (confirming) {
              return (
                <div
                  key={conv.id}
                  className="rounded-lg bg-rose-50 border border-rose-200 p-2.5 space-y-2"
                >
                  <p className="text-xs font-semibold text-rose-950">
                    Excluir esta conversa permanentemente?
                  </p>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleConfirmDeleteConversation(conv.id)}
                      className="btn-danger btn-sm text-xs flex-1 min-h-[34px]"
                    >
                      Excluir
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDeleteId(null)}
                      className="btn-secondary btn-sm text-xs flex-1 min-h-[34px]"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={conv.id}
                className={`group flex items-center gap-1 rounded-lg border transition-[background-color,border-color] duration-150 ${
                  active
                    ? 'bg-white border-canvas-border border-l-2 border-l-brand-800 shadow-xs text-brand-900'
                    : 'border-transparent text-ink hover:bg-canvas-subtle'
                }`}
              >
                <button
                  type="button"
                  onClick={() => void handleOpenConversation(conv.id)}
                  className="flex-1 min-w-0 text-left px-2.5 py-2"
                >
                  <span
                    className={`block text-xs sm:text-sm truncate ${
                      active ? 'font-semibold text-brand-900' : 'font-medium text-ink'
                    }`}
                  >
                    {conv.title}
                  </span>
                  <span className="block text-[11px] text-ink-muted mt-0.5 tabular-nums">
                    {conv.messageCount} msg · {new Date(conv.updatedAt).toLocaleDateString('pt-BR')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setPendingDeleteId(conv.id)}
                  aria-label={`Excluir conversa ${conv.title}`}
                  title="Excluir conversa"
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-ink-muted hover:text-rose-700 hover:bg-rose-50 transition-colors flex-shrink-0 mr-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="px-3.5 py-2.5 border-t border-canvas-border text-[11px] text-ink-muted flex items-center justify-between gap-2">
        <span>Histórico privado</span>
        <span className="tabular-nums font-medium text-ink-soft">
          {conversations.length} {conversations.length === 1 ? 'conversa' : 'conversas'}
        </span>
      </div>
    </div>
  );

  return (
    <div className="h-[calc(100vh-6rem)] min-h-[540px] flex bg-white overflow-hidden">
      {/* Coluna secundária de histórico de conversas (desktop xl/lg) */}
      <aside
        aria-label="Histórico de conversas"
        className="hidden lg:flex lg:flex-col w-64 xl:w-72 flex-shrink-0 bg-canvas border-r border-canvas-border"
      >
        {historyPanelContent}
      </aside>

      {/* Drawer de histórico em mobile e tablet */}
      {mobileDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Histórico de conversas"
          className="fixed inset-0 z-50 lg:hidden flex"
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label="Fechar histórico de conversas"
            onClick={() => setMobileDrawerOpen(false)}
            className="backdrop-dismiss fixed inset-0 bg-ink/40 border-0 cursor-default"
          />
          <div className="relative z-10 w-80 max-w-[86vw] bg-canvas h-full shadow-overlay flex flex-col motion-safe:animate-drawer-in">
            <div className="flex items-center justify-between px-4 h-14 border-b border-canvas-border bg-white">
              <span className="font-display text-sm font-semibold text-ink">
                Histórico de conversas
              </span>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Fechar histórico"
                className="btn-icon"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-hidden">{historyPanelContent}</div>
          </div>
        </div>
      )}

      {/* Área principal de conversação */}
      <section className="flex-1 min-w-0 flex flex-col bg-white">
        {/* Sub-barra contextual da conversa */}
        <div className="px-4 sm:px-6 py-2.5 border-b border-canvas-border flex flex-wrap items-center justify-between gap-2 bg-white">
          <div className="flex items-center gap-2 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="btn-secondary btn-sm text-xs"
            >
              <History className="w-4 h-4" />
              Histórico ({conversations.length})
            </button>
            <button
              type="button"
              onClick={handleNewConversation}
              className="btn-primary btn-sm text-xs"
            >
              <MessageSquarePlus className="w-4 h-4" />
              Nova
            </button>
          </div>

          <div className="hidden lg:flex items-center gap-2.5 min-w-0">
            <span className="text-sm font-semibold text-ink truncate">
              {activeConversation ? activeConversation.title : 'Nova orientação de saúde'}
            </span>
            <span aria-hidden="true" className="text-slate-300">
              |
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted truncate">
              <ShieldCheck className="w-3.5 h-3.5 text-health-600 flex-shrink-0" strokeWidth={2} />
              <span>LGPD ativo · Categoria A (RAG) isolada da Categoria B (local)</span>
            </span>
          </div>

          {apiStatus?.ai.activeModel && (
            <span className="text-[11px] text-ink-muted tabular-nums ml-auto">
              Modelo: <strong className="font-medium text-ink-soft">{apiStatus.ai.activeModel}</strong>
            </span>
          )}
        </div>

        {/* Alerta de indisponibilidade da API externa */}
        {apiUnavailable && (
          <div
            role="status"
            className="mx-4 sm:mx-6 mt-3 rounded-lg bg-vault-50 border border-vault-200 px-4 py-2.5 flex items-start gap-2.5 text-xs sm:text-sm text-vault-700"
          >
            <WifiOff className="w-4 h-4 text-vault-600 flex-shrink-0 mt-0.5" />
            <p>
              <strong className="font-semibold">IA externa temporariamente indisponível.</strong>{' '}
              Consultas aos seus registros privados (Categoria B) e orientações de emergência
              seguem operando normalmente.
            </p>
          </div>
        )}

        {/* Área de rolagem das mensagens */}
        <div
          ref={messagesScrollRef}
          onScroll={handleScrollMessages}
          className="relative flex-1 overflow-y-auto scroll-contain px-4 sm:px-6 py-6 bg-canvas/35"
        >
          {messages.length === 0 ? (
            <div className="max-w-3xl mx-auto py-3 sm:py-6 space-y-6">
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-health-700">
                  Olá, {user.fullName.split(' ')[0]}
                </p>
                <h1 className="font-display text-2xl sm:text-[1.75rem] font-semibold text-ink leading-tight">
                  Como posso ajudar você hoje?
                </h1>
                <p className="text-sm text-ink-soft max-w-[60ch]">
                  Escreva sua dúvida em linguagem natural ou escolha um dos tópicos abaixo.
                  Perguntas gerais consultam documentos médicos revisados; perguntas sobre seus
                  registros são respondidas localmente.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Coluna Categoria A */}
                <div className="panel p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <span className="w-8 h-8 rounded-lg bg-health-50 border border-health-100 flex items-center justify-center flex-shrink-0">
                      <BookOpen className="w-4 h-4 text-health-600" strokeWidth={2} />
                    </span>
                    <div>
                      <h2 className="text-sm font-semibold text-ink">Dúvidas gerais de saúde</h2>
                      <p className="text-xs text-ink-muted">Fontes revisadas · Categoria A</p>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {GENERAL_SUGGESTIONS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => void handleSend(q)}
                        disabled={isGenerating}
                        className="group w-full text-left rounded-lg border border-canvas-border bg-canvas/50 hover:bg-brand-50/60 hover:border-brand-200 px-3 py-2.5 text-sm text-ink flex items-center justify-between gap-2 transition-[background-color,border-color,transform] duration-150 enabled:active:scale-[0.99]"
                      >
                        <span>{q}</span>
                        <ArrowUpRight className="w-4 h-4 text-ink-muted group-hover:text-brand-700 flex-shrink-0 transition-colors" />
                      </button>
                    ))}
                  </div>
                </div>

                {/* Coluna Categoria B */}
                <div className="panel p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <span className="w-8 h-8 rounded-lg bg-vault-50 border border-vault-200 flex items-center justify-center flex-shrink-0">
                      <Lock className="w-4 h-4 text-vault-600" strokeWidth={2} />
                    </span>
                    <div>
                      <h2 className="text-sm font-semibold text-ink">Seus registros privados</h2>
                      <p className="text-xs text-ink-muted">100% local · Categoria B</p>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {PERSONAL_SUGGESTIONS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => void handleSend(q)}
                        disabled={isGenerating}
                        className="group w-full text-left rounded-lg border border-canvas-border bg-canvas/50 hover:bg-vault-50/70 hover:border-vault-200 px-3 py-2.5 text-sm text-ink flex items-center justify-between gap-2 transition-[background-color,border-color,transform] duration-150 enabled:active:scale-[0.99]"
                      >
                        <span>{q}</span>
                        <ArrowUpRight className="w-4 h-4 text-ink-muted group-hover:text-vault-700 flex-shrink-0 transition-colors" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div
              className="max-w-3xl mx-auto space-y-5"
              role="log"
              aria-live="polite"
              aria-label="Mensagens da conversa"
            >
              {messages.map((msg) => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  isStreaming={msg.id === streamingMessageId}
                  isSpeaking={speakingMessageId === msg.id}
                  onToggleSpeak={handleToggleSpeak}
                  onCopied={() =>
                    onNotify('success', 'Resposta copiada para a área de transferência.')
                  }
                  insufficientSources={Boolean(insufficientMap[msg.id])}
                  feedbackValue={
                    Object.prototype.hasOwnProperty.call(feedbackMap, msg.id)
                      ? feedbackMap[msg.id]
                      : null
                  }
                  onFeedback={(id, helpful) => void handleMessageFeedback(id, helpful)}
                />
              ))}
              <div ref={bottomRef} />
            </div>
          )}

          {/* Botão flutuante para voltar ao fim da conversa */}
          {showScrollBottom && messages.length > 0 && (
            <div className="sticky bottom-2 flex justify-center pointer-events-none">
              <button
                type="button"
                onClick={() => {
                  setShowScrollBottom(false);
                  scrollToBottom('smooth');
                }}
                className="pointer-events-auto btn-secondary btn-sm shadow-overlay text-xs"
              >
                <ArrowDown className="w-4 h-4" />
                Voltar ao fim
              </button>
            </div>
          )}
        </div>

        {/* Rodapé do chat: indicador de resposta, alertas e área de digitação */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-canvas-border bg-white space-y-2.5">
          {isGenerating && (
            <div
              role="status"
              aria-live="polite"
              className="max-w-3xl mx-auto rounded-lg bg-brand-50 border border-brand-200 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2"
            >
              <span className="inline-flex items-center gap-2 text-xs sm:text-sm font-medium text-brand-900">
                <Loader2 className="w-4 h-4 animate-spin text-brand-700" />
                Consultando fontes revisadas e redigindo resposta…
              </span>
              <button
                type="button"
                onClick={handleCancelGeneration}
                className="btn-secondary btn-sm min-h-[34px] text-xs border-rose-200 text-rose-800"
              >
                <Square className="w-3 h-3 fill-current" />
                Cancelar
              </button>
            </div>
          )}

          {errorBanner && (
            <div
              role="alert"
              className={`max-w-3xl mx-auto rounded-lg border px-3.5 py-2.5 flex items-start gap-2.5 text-xs sm:text-sm ${
                errorBanner.kind === 'rate_limit'
                  ? 'bg-vault-50 border-vault-200 text-vault-700'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {errorBanner.kind === 'rate_limit' ? (
                <Clock className="w-4 h-4 text-vault-600 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-700 flex-shrink-0 mt-0.5" />
              )}
              <div className="flex-1 space-y-0.5">
                <strong className="block font-semibold">
                  {errorBanner.kind === 'rate_limit'
                    ? 'Limite temporário de requisições atingido'
                    : errorBanner.kind === 'unavailable'
                      ? 'Assistente temporariamente indisponível'
                      : 'Não foi possível concluir o envio'}
                </strong>
                <p>{errorBanner.message}</p>
                {errorBanner.retrySeconds && errorBanner.retrySeconds > 0 && (
                  <p className="text-xs font-semibold tabular-nums">
                    Tente novamente em aproximadamente {errorBanner.retrySeconds}s.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                aria-label="Fechar mensagem de erro"
                className="btn-icon w-8 h-8 min-h-[32px] -my-1 -mr-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="max-w-3xl mx-auto rounded-xl border border-slate-300 bg-canvas/40 focus-within:bg-white focus-within:border-brand-700 focus-within:ring-2 focus-within:ring-brand-700/15 p-1.5 pl-3.5 flex items-end gap-1.5 transition-[background-color,border-color,box-shadow] duration-150"
          >
            <label htmlFor="chat-input" className="sr-only">
              Escreva sua dúvida de saúde
            </label>
            <textarea
              ref={textareaRef}
              id="chat-input"
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              disabled={isGenerating}
              maxLength={2000}
              placeholder={
                isListening
                  ? 'Pode falar agora, estou ouvindo…'
                  : 'Digite sua dúvida de saúde… (Enter envia · Shift+Enter quebra linha)'
              }
              className="flex-1 min-w-0 resize-none bg-transparent text-sm sm:text-[0.9375rem] text-ink placeholder:text-slate-400 focus:outline-none py-2 leading-relaxed max-h-[148px]"
            />

            {input.length >= 1500 && (
              <span className="text-[11px] text-ink-muted pb-2.5 pr-1 tabular-nums">
                {input.length}/2000
              </span>
            )}

            {speechSupported && (
              <button
                type="button"
                onClick={handleToggleMic}
                disabled={isGenerating}
                aria-label={isListening ? 'Parar microfone' : 'Falar dúvida pelo microfone'}
                aria-pressed={isListening}
                className={`w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 transition-[background-color,color,transform] duration-150 enabled:active:scale-[0.96] ${
                  isListening
                    ? 'bg-rose-700 text-white animate-pulse'
                    : 'text-ink-soft hover:bg-canvas-subtle hover:text-brand-800'
                }`}
              >
                {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
            )}

            <button
              type="submit"
              disabled={isGenerating || !input.trim()}
              aria-label="Enviar pergunta"
              className="w-10 h-10 rounded-lg bg-brand-800 hover:bg-brand-700 text-white flex items-center justify-center flex-shrink-0 transition-[background-color,transform,opacity] duration-150 enabled:active:scale-[0.96] disabled:opacity-35"
            >
              {isGenerating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
            </button>
          </form>

          <div className="max-w-3xl mx-auto">
            <ProfessionalDisclaimer />
          </div>
        </div>
      </section>
    </div>
  );
}
