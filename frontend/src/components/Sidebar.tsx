import { useEffect } from 'react';
import {
  Activity,
  BookOpenCheck,
  ClipboardList,
  LogOut,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  X
} from 'lucide-react';
import type { PublicUser } from '../types/api';

export type AppSection = 'chat' | 'records' | 'knowledge' | 'usage';

interface SidebarProps {
  user: PublicUser;
  activeSection: AppSection;
  onSelectSection: (section: AppSection) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenPrivacy: () => void;
  onLogout: () => void;
}

export function BrandMark({ inverse = false }: { inverse?: boolean }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="w-8 h-8 flex-shrink-0">
      <rect
        width="32"
        height="32"
        rx="8"
        className={inverse ? 'fill-white/15' : 'fill-brand-800'}
      />
      <path d="M16 9v14M9 16h14" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
      <circle cx="23.5" cy="8.5" r="2.6" className="fill-health-500" />
    </svg>
  );
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'US';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0]}${parts[parts.length - 1]![0]}`.toUpperCase();
}

function getRoleLabel(role: PublicUser['role']): string {
  if (role === 'admin') return 'Administrador';
  if (role === 'reviewer') return 'Revisor clínico';
  return 'Paciente';
}

export default function Sidebar({
  user,
  activeSection,
  onSelectSection,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  onOpenPrivacy,
  onLogout
}: SidebarProps) {
  const canCurate = user.role === 'admin' || user.role === 'reviewer';
  const isAdmin = user.role === 'admin';

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const handleNav = (section: AppSection) => {
    onSelectSection(section);
    onCloseMobile();
  };

  const renderNavItem = (
    section: AppSection,
    label: string,
    Icon: typeof MessageSquareText,
    isCompact: boolean
  ) => {
    const active = activeSection === section;
    return (
      <button
        key={section}
        type="button"
        onClick={() => handleNav(section)}
        aria-current={active ? 'page' : undefined}
        title={isCompact ? label : undefined}
        className={`relative w-full flex items-center gap-3 rounded-lg min-h-[42px] px-3 py-2 text-sm transition-[background-color,color] duration-150 ${
          isCompact ? 'justify-center px-0' : 'text-left'
        } ${
          active
            ? 'bg-brand-50 text-brand-900 font-semibold'
            : 'text-ink-soft hover:bg-canvas hover:text-ink font-medium'
        }`}
      >
        {active && (
          <span
            aria-hidden="true"
            className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-brand-800"
          />
        )}
        <Icon
          className={`w-[18px] h-[18px] flex-shrink-0 ${
            active ? 'text-brand-800' : 'text-ink-muted'
          }`}
          strokeWidth={active ? 2.1 : 1.75}
        />
        {!isCompact && <span className="truncate">{label}</span>}
      </button>
    );
  };

  const renderBody = (isCompact: boolean, isMobileDrawer: boolean) => (
    <div className="flex flex-col h-full bg-white">
      {/* Cabeçalho da marca */}
      <div
        className={`h-14 px-3.5 border-b border-canvas-border flex items-center ${
          isCompact ? 'justify-center' : 'justify-between gap-2'
        }`}
      >
        <div className={`flex items-center gap-2.5 min-w-0 ${isCompact ? 'justify-center' : ''}`}>
          <BrandMark />
          {!isCompact && (
            <div className="min-w-0">
              <span className="block font-display text-[15px] font-semibold leading-tight text-ink truncate">
                Cuidar &amp; Entender
              </span>
              <span className="block text-[11px] text-ink-muted leading-tight mt-0.5 truncate">
                Saúde Digital
              </span>
            </div>
          )}
        </div>

        {isMobileDrawer ? (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Fechar menu lateral"
            className="btn-icon"
          >
            <X className="w-5 h-5" />
          </button>
        ) : (
          !isCompact && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Recolher menu lateral"
              title="Recolher menu"
              className="btn-icon w-8 h-8 min-h-[36px]"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )
        )}
      </div>

      {/* Navegação por categorias */}
      <nav
        aria-label="Navegação principal"
        className="flex-1 overflow-y-auto scroll-contain px-2.5 py-4 space-y-5"
      >
        <div className="space-y-1">
          {!isCompact && (
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Atendimento
            </p>
          )}
          {renderNavItem('chat', 'Assistente de saúde', MessageSquareText, isCompact)}
        </div>

        <div className="space-y-1">
          {!isCompact && (
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Área do paciente
            </p>
          )}
          {renderNavItem('records', 'Meus registros', ClipboardList, isCompact)}
        </div>

        {canCurate && (
          <div className="space-y-1">
            {!isCompact && (
              <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Governança clínica
              </p>
            )}
            {renderNavItem('knowledge', 'Base de conhecimento', BookOpenCheck, isCompact)}
            {isAdmin && renderNavItem('usage', 'Consumo e auditoria', Activity, isCompact)}
          </div>
        )}
      </nav>

      {/* Botão para expandir quando recolhido (desktop) */}
      {!isMobileDrawer && isCompact && (
        <div className="px-2 pb-2 flex justify-center">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expandir menu lateral"
            title="Expandir menu"
            className="btn-icon"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Rodapé da sidebar: perfil, LGPD e sair */}
      <div className="p-2.5 border-t border-canvas-border space-y-1.5">
        <div
          className={`flex items-center gap-2.5 px-2 py-1.5 rounded-lg ${
            isCompact ? 'justify-center px-0' : ''
          }`}
        >
          <span
            aria-hidden="true"
            className="w-8 h-8 rounded-lg bg-brand-800 text-white text-xs font-semibold flex items-center justify-center flex-shrink-0"
          >
            {getInitials(user.fullName)}
          </span>
          {!isCompact && (
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-ink truncate">{user.fullName}</p>
              <p className="text-[11px] text-ink-muted truncate">{getRoleLabel(user.role)}</p>
            </div>
          )}
        </div>

        <div className={`flex ${isCompact ? 'flex-col items-center gap-1' : 'items-center gap-1'}`}>
          <button
            type="button"
            onClick={() => {
              onOpenPrivacy();
              onCloseMobile();
            }}
            title="Privacidade e LGPD"
            aria-label="Privacidade e LGPD"
            className={`btn-ghost btn-sm text-xs text-ink-muted ${
              isCompact ? 'w-10 px-0' : 'flex-1 justify-start px-2.5'
            }`}
          >
            <ShieldCheck className="w-4 h-4 text-health-600 flex-shrink-0" strokeWidth={1.9} />
            {!isCompact && <span>Privacidade</span>}
          </button>

          <button
            type="button"
            onClick={onLogout}
            title="Sair da conta"
            aria-label="Sair da conta"
            className={`btn-ghost btn-sm text-xs text-ink-muted hover:text-rose-700 ${
              isCompact ? 'w-10 px-0' : 'px-2.5'
            }`}
          >
            <LogOut className="w-4 h-4 flex-shrink-0" strokeWidth={1.9} />
            {!isCompact && <span>Sair</span>}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Sidebar fixa em desktop (recolhível 240px <-> 68px) */}
      <aside
        aria-label="Menu lateral"
        className={`hidden lg:flex lg:flex-col flex-shrink-0 border-r border-canvas-border bg-white transition-[width] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] sticky top-0 h-screen ${
          collapsed ? 'w-[68px]' : 'w-60'
        }`}
      >
        {renderBody(collapsed, false)}
      </aside>

      {/* Drawer em mobile e tablet */}
      {mobileOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação"
          className="fixed inset-0 z-50 lg:hidden flex"
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label="Fechar menu de navegação"
            onClick={onCloseMobile}
            className="backdrop-dismiss fixed inset-0 bg-ink/40 border-0 cursor-default"
          />
          <div className="relative z-10 w-72 max-w-[84vw] h-full shadow-overlay motion-safe:animate-drawer-in">
            {renderBody(false, true)}
          </div>
        </div>
      )}
    </>
  );
}
