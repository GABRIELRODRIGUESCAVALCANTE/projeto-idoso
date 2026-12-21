import { Contrast, Menu, Minus, Plus, ShieldCheck } from 'lucide-react';
import type { AIStatusResponse, PublicUser } from '../types/api';
import { BrandMark, type AppSection } from './Sidebar';

const FONT_LEVEL_LABELS = ['Normal', 'Média', 'Grande', 'Máxima'];

const SECTION_META: Record<AppSection, { title: string; subtitle: string }> = {
  chat: {
    title: 'Assistente de saúde',
    subtitle: 'Orientações educativas com fontes revisadas e proteção LGPD'
  },
  records: {
    title: 'Meus registros',
    subtitle: 'Exames, medicamentos e consultas isolados na sua conta (Categoria B)'
  },
  knowledge: {
    title: 'Base de conhecimento médico',
    subtitle: 'Curadoria de documentos públicos revisados para recuperação RAG'
  },
  usage: {
    title: 'Consumo e auditoria',
    subtitle: 'Telemetria técnica de IA e registro de eventos sem conteúdo clínico'
  }
};

interface HeaderProps {
  onIncreaseFont: () => void;
  onDecreaseFont: () => void;
  fontSizeLevel: number;
  isHighContrast: boolean;
  onToggleHighContrast: () => void;
  user: PublicUser | null;
  apiStatus: AIStatusResponse | null;
  activeSection: AppSection;
  onOpenMobileMenu: () => void;
  onOpenPrivacy: () => void;
}

export default function Header({
  onIncreaseFont,
  onDecreaseFont,
  fontSizeLevel,
  isHighContrast,
  onToggleHighContrast,
  user,
  apiStatus,
  activeSection,
  onOpenMobileMenu,
  onOpenPrivacy
}: HeaderProps) {
  const aiReady = Boolean(apiStatus?.ai.configured && apiStatus?.ai.reachable);
  const meta = SECTION_META[activeSection];

  return (
    <header className="sticky top-0 z-30 h-14 bg-white border-b border-canvas-border">
      <div className="h-full px-4 sm:px-6 flex items-center justify-between gap-3">
        {/* Esquerda: botão menu mobile ou título da seção */}
        <div className="flex items-center gap-3 min-w-0">
          {user ? (
            <>
              <button
                type="button"
                onClick={onOpenMobileMenu}
                aria-label="Abrir menu de navegação"
                className="btn-icon lg:hidden -ml-2"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <span className="block font-display text-sm sm:text-base font-semibold text-ink truncate leading-tight">
                  {meta.title}
                </span>
                <span className="hidden md:block text-xs text-ink-muted truncate leading-tight mt-0.5">
                  {meta.subtitle}
                </span>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2.5 min-w-0">
              <BrandMark />
              <div className="min-w-0">
                <span className="block font-display text-sm sm:text-base font-semibold text-ink leading-tight truncate">
                  Cuidar &amp; Entender
                </span>
                <span className="block text-[11px] text-ink-muted leading-tight truncate">
                  Plataforma Digital de Saúde
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Direita: status técnico discreto + controles de acessibilidade */}
        <div
          className="flex items-center gap-2 flex-shrink-0"
          role="group"
          aria-label="Status e ajustes de acessibilidade"
        >
          {apiStatus && (
            <div
              className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-canvas-border bg-canvas px-2.5 py-1 text-xs font-medium text-ink-soft"
              title={
                aiReady
                  ? `Serviço de IA conectado (${apiStatus.ai.provider} · ${apiStatus.ai.activeModel})`
                  : 'IA externa indisponível — consultas Categoria B e emergência seguem ativas'
              }
            >
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full ${aiReady ? 'bg-health-600' : 'bg-amber-500'}`}
              />
              <span>{aiReady ? 'Assistente ativo' : 'Modo local'}</span>
            </div>
          )}

          {/* Controle de tamanho de fonte (4 níveis) */}
          <div className="inline-flex items-center rounded-lg border border-canvas-border bg-canvas/70">
            <button
              type="button"
              onClick={onDecreaseFont}
              disabled={fontSizeLevel <= 0}
              aria-label="Diminuir tamanho da letra"
              className="w-9 h-9 min-h-[36px] flex items-center justify-center text-ink-soft hover:text-ink disabled:opacity-30 rounded-l-lg transition-colors"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span
              aria-live="polite"
              className="px-2 text-xs font-medium text-ink select-none tabular-nums border-x border-canvas-border"
            >
              <span className="hidden md:inline text-ink-muted mr-1">Aa</span>
              {FONT_LEVEL_LABELS[fontSizeLevel] || 'Normal'}
            </span>
            <button
              type="button"
              onClick={onIncreaseFont}
              disabled={fontSizeLevel >= 3}
              aria-label="Aumentar tamanho da letra"
              className="w-9 h-9 min-h-[36px] flex items-center justify-center text-ink-soft hover:text-ink disabled:opacity-30 rounded-r-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleHighContrast}
            aria-pressed={isHighContrast}
            aria-label={`Alto contraste: ${isHighContrast ? 'ligado' : 'desligado'}`}
            className={`btn btn-sm h-9 min-h-[36px] px-2.5 border ${
              isHighContrast
                ? 'bg-ink text-white border-ink'
                : 'bg-white text-ink-soft border-canvas-border hover:text-ink hover:bg-canvas'
            }`}
          >
            <Contrast className="w-4 h-4" strokeWidth={1.85} />
            <span className="hidden md:inline text-xs">Contraste</span>
          </button>

          {user && (
            <button
              type="button"
              onClick={onOpenPrivacy}
              aria-label="Privacidade e LGPD"
              title="Privacidade e LGPD"
              className="btn-icon w-9 h-9 min-h-[36px] border border-canvas-border bg-white lg:hidden"
            >
              <ShieldCheck className="w-4 h-4 text-health-600" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
