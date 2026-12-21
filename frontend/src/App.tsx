import { useCallback, useEffect, useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import AdminPanel from './components/AdminPanel';
import AuthScreen from './components/AuthScreen';
import ChatWorkspace from './components/ChatWorkspace';
import ConsentModal from './components/ConsentModal';
import Header from './components/Header';
import PatientRecordsPanel from './components/PatientRecordsPanel';
import Sidebar, { type AppSection } from './components/Sidebar';
import ToastViewport, { type ToastItem } from './components/Toast';
import { api } from './services/api';
import type { AIStatusResponse, ConsentRecord, PublicUser } from './types/api';

const FONT_SCALES = ['100%', '112%', '124%', '138%'] as const;

export default function App() {
  const [bootstrapping, setBootstrapping] = useState(true);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [consent, setConsent] = useState<ConsentRecord | null>(null);
  const [apiStatus, setApiStatus] = useState<AIStatusResponse | null>(null);
  const [activeSection, setActiveSection] = useState<AppSection>('chat');
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);
  const [queuedPrompt, setQueuedPrompt] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('app_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const notify = useCallback((tone: ToastItem['tone'], message: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, tone, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const [isHighContrast, setIsHighContrast] = useState<boolean>(() => {
    try {
      return localStorage.getItem('app_high_contrast') === 'true';
    } catch {
      return false;
    }
  });

  const [fontSizeLevel, setFontSizeLevel] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('app_font_size_level');
      if (saved !== null) return Math.min(3, Math.max(0, Number(saved)));
    } catch {
      // armazenamento indisponível
    }
    return 0;
  });

  useEffect(() => {
    document.documentElement.style.fontSize = FONT_SCALES[fontSizeLevel] ?? '100%';
    try {
      localStorage.setItem('app_font_size_level', String(fontSizeLevel));
    } catch {
      // ignora
    }
  }, [fontSizeLevel]);

  useEffect(() => {
    try {
      localStorage.setItem('app_sidebar_collapsed', String(sidebarCollapsed));
    } catch {
      // ignora
    }
  }, [sidebarCollapsed]);

  // Troca de alto contraste sem borrão: desliga transições por 1 frame, aplica e religa
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('no-transitions');
    if (isHighContrast) {
      root.classList.add('high-contrast');
    } else {
      root.classList.remove('high-contrast');
    }
    void root.offsetHeight;
    const raf = window.requestAnimationFrame(() => {
      root.classList.remove('no-transitions');
    });

    try {
      localStorage.setItem('app_high_contrast', String(isHighContrast));
    } catch {
      // ignora
    }

    return () => {
      window.cancelAnimationFrame(raf);
      root.classList.remove('no-transitions');
    };
  }, [isHighContrast]);

  useEffect(() => {
    let mounted = true;
    Promise.allSettled([api.getMe(), api.getStatus()]).then(([meRes, statusRes]) => {
      if (!mounted) return;
      if (meRes.status === 'fulfilled') {
        setUser(meRes.value.user);
        setConsent(meRes.value.consent);
      }
      if (statusRes.status === 'fulfilled') {
        setApiStatus(statusRes.value);
      }
      setBootstrapping(false);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const handleAuthenticated = async (authenticatedUser: PublicUser) => {
    setUser(authenticatedUser);
    setActiveSection('chat');
    notify('success', `Bem-vindo(a), ${authenticatedUser.fullName.split(' ')[0]}.`);
    try {
      const me = await api.getMe();
      setConsent(me.consent);
    } catch {
      setConsent(null);
    }
  };

  const handleAcceptConsent = async () => {
    const saved = await api.recordConsent(true);
    setConsent(saved);
    setPrivacyModalOpen(false);
    notify('success', 'Consentimento LGPD registrado.');
  };

  const handleLogout = async () => {
    await api.logout();
    setUser(null);
    setConsent(null);
    setActiveSection('chat');
    setMobileSidebarOpen(false);
    notify('info', 'Sessão encerrada com segurança.');
  };

  const handleAccountDeleted = () => {
    setUser(null);
    setConsent(null);
    setActiveSection('chat');
    setPrivacyModalOpen(false);
    setMobileSidebarOpen(false);
    notify('info', 'Sua conta e seus dados foram excluídos definitivamente.');
  };

  const handleAskEducationalTopic = (question: string) => {
    setQueuedPrompt(question);
    setActiveSection('chat');
  };

  const needsInitialConsent = Boolean(user && (!consent || !consent.accepted));
  const canCurate = Boolean(user && (user.role === 'admin' || user.role === 'reviewer'));
  const isAdmin = Boolean(user && user.role === 'admin');

  const renderMainContent = () => {
    if (bootstrapping) {
      return (
        <div className="max-w-3xl mx-auto px-4 py-24 flex items-center justify-center gap-3 text-sm text-ink-soft">
          <Loader2 className="w-5 h-5 animate-spin text-brand-700" />
          <span>Verificando sessão segura…</span>
        </div>
      );
    }

    if (!user) {
      return <AuthScreen onAuthenticated={(u) => void handleAuthenticated(u)} />;
    }

    if (activeSection === 'records') {
      return (
        <PatientRecordsPanel
          patientName={user.fullName}
          onAskEducationalTopic={handleAskEducationalTopic}
          onNotify={notify}
        />
      );
    }

    if (activeSection === 'knowledge' && canCurate) {
      return <AdminPanel user={user} section="knowledge" onNotify={notify} />;
    }

    if (activeSection === 'usage' && isAdmin) {
      return <AdminPanel user={user} section="usage" onNotify={notify} />;
    }

    return (
      <ChatWorkspace
        user={user}
        apiStatus={apiStatus}
        queuedPrompt={queuedPrompt}
        onConsumeQueuedPrompt={() => setQueuedPrompt(null)}
        onNotify={notify}
      />
    );
  };

  return (
    <div className="min-h-screen flex bg-canvas text-ink">
      <a
        href="#conteudo"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 btn-primary"
      >
        Pular para o conteúdo principal
      </a>

      {/* Navegação lateral comercial quando autenticado */}
      {user && !bootstrapping && (
        <Sidebar
          user={user}
          activeSection={activeSection}
          onSelectSection={setActiveSection}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
          mobileOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
          onOpenPrivacy={() => setPrivacyModalOpen(true)}
          onLogout={() => void handleLogout()}
        />
      )}

      {/* Coluna principal: Header + Main + Footer institucional discreto */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        <Header
          onIncreaseFont={() => setFontSizeLevel((prev) => Math.min(3, prev + 1))}
          onDecreaseFont={() => setFontSizeLevel((prev) => Math.max(0, prev - 1))}
          fontSizeLevel={fontSizeLevel}
          isHighContrast={isHighContrast}
          onToggleHighContrast={() => setIsHighContrast((prev) => !prev)}
          user={user}
          apiStatus={apiStatus}
          activeSection={activeSection}
          onOpenMobileMenu={() => setMobileSidebarOpen(true)}
          onOpenPrivacy={() => setPrivacyModalOpen(true)}
        />

        <main id="conteudo" role="main" className="flex-1 min-w-0">
          {renderMainContent()}
        </main>

        <footer className="border-t border-canvas-border bg-white px-4 sm:px-6 py-2.5 text-xs text-ink-muted">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p className="truncate">
              <strong className="font-semibold text-ink-soft">Cuidar &amp; Entender</strong> ·
              Plataforma educativa de saúde (LGPD) — não substitui avaliação profissional.
            </p>
            <div className="flex items-center gap-3 flex-shrink-0">
              <span className="tabular-nums">Emergência: SAMU 192 · CVV 188</span>
              {user && (
                <button
                  type="button"
                  onClick={() => setPrivacyModalOpen(true)}
                  className="inline-flex items-center gap-1 font-medium text-brand-700 hover:text-brand-900 hover:underline"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-health-600" />
                  Privacidade e LGPD
                </button>
              )}
            </div>
          </div>
        </footer>
      </div>

      <ConsentModal
        isOpen={needsInitialConsent || privacyModalOpen}
        required={needsInitialConsent}
        canManageAccount={Boolean(user && !needsInitialConsent)}
        onClose={() => setPrivacyModalOpen(false)}
        onAccept={handleAcceptConsent}
        onNotify={notify}
        onAccountDeleted={handleAccountDeleted}
      />

      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
