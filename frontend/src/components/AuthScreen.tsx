import React, { useState } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Phone,
  Stethoscope
} from 'lucide-react';
import { api, ApiError } from '../services/api';
import type { PublicUser } from '../types/api';
import { BrandMark } from './Sidebar';

interface AuthScreenProps {
  onAuthenticated: (user: PublicUser) => void;
}

export default function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const passwordValid = password.length >= 8;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      const result =
        mode === 'login'
          ? await api.login({ email: email.trim(), password })
          : await api.register({
              email: email.trim(),
              fullName: fullName.trim(),
              password
            });
      onAuthenticated(result.user);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Não foi possível autenticar agora. Verifique sua conexão e tente novamente.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const fillDemoAccount = (type: 'patient' | 'admin') => {
    setMode('login');
    setError(null);
    if (type === 'patient') {
      setEmail('paciente.demo@saude.local');
      setPassword('PacienteDemo#2026');
    } else {
      setEmail('admin.demo@saude.local');
      setPassword('AdminDemo#2026');
    }
  };

  return (
    <div className="min-h-[calc(100vh-6rem)] grid grid-cols-1 lg:grid-cols-12">
      {/* Painel institucional esquerdo (azul profundo sóbrio, sem gradientes exagerados) */}
      <section className="lg:col-span-5 xl:col-span-5 bg-brand-800 text-white px-6 py-10 sm:px-10 lg:px-12 lg:py-14 flex flex-col justify-between gap-10">
        <div className="space-y-8 max-w-md">
          <div className="flex items-center gap-3">
            <BrandMark inverse />
            <div>
              <p className="font-display text-base font-semibold text-white leading-tight">
                Cuidar &amp; Entender
              </p>
              <p className="text-xs text-brand-200 leading-tight mt-0.5">
                Orientação em Saúde &amp; Gestão Pessoal
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white leading-snug">
              Informação de saúde clara, revisada e segura para o paciente.
            </h1>
            <p className="text-sm sm:text-[15px] text-brand-100 leading-relaxed">
              Consulte explicações acessíveis baseadas em documentos médicos autorizados e organize
              seus exames, medicamentos e consultas em ambiente privado.
            </p>
          </div>

          <ul className="divide-y divide-white/10 border-y border-white/10">
            <li className="py-3.5 flex items-start gap-3">
              <BookOpenCheck className="w-4 h-4 text-health-200 flex-shrink-0 mt-0.5" strokeWidth={2} />
              <div>
                <p className="text-sm font-medium text-white">Base documental revisada</p>
                <p className="text-xs text-brand-200 mt-0.5">
                  Dúvidas gerais citam origem, versão e data de revisão das fontes consultadas.
                </p>
              </div>
            </li>
            <li className="py-3.5 flex items-start gap-3">
              <Lock className="w-4 h-4 text-health-200 flex-shrink-0 mt-0.5" strokeWidth={2} />
              <div>
                <p className="text-sm font-medium text-white">Isolamento de dados pessoais (LGPD)</p>
                <p className="text-xs text-brand-200 mt-0.5">
                  Exames, medicamentos e consultas permanecem na sua conta e nunca são enviados à IA
                  externa gratuita.
                </p>
              </div>
            </li>
            <li className="py-3.5 flex items-start gap-3">
              <Stethoscope className="w-4 h-4 text-health-200 flex-shrink-0 mt-0.5" strokeWidth={2} />
              <div>
                <p className="text-sm font-medium text-white">Apoio educativo responsável</p>
                <p className="text-xs text-brand-200 mt-0.5">
                  Não realiza diagnósticos, não prescreve medicamentos e não substitui avaliação
                  profissional.
                </p>
              </div>
            </li>
          </ul>
        </div>

        <div className="pt-4 border-t border-white/10 flex items-center gap-2.5 text-xs text-brand-200 max-w-md">
          <Phone className="w-4 h-4 text-health-200 flex-shrink-0" strokeWidth={2} />
          <span>
            Em emergência médica ligue <strong className="text-white">192 (SAMU)</strong> · Apoio
            emocional 24h: <strong className="text-white">188 (CVV)</strong>
          </span>
        </div>
      </section>

      {/* Painel direito de autenticação em branco limpo */}
      <section
        aria-labelledby="acesso-titulo"
        className="lg:col-span-7 xl:col-span-7 bg-white px-6 py-10 sm:px-10 lg:px-16 flex items-center justify-center"
      >
        <div className="w-full max-w-[410px] space-y-6">
          <div className="space-y-1">
            <h2 id="acesso-titulo" className="font-display text-2xl font-semibold text-ink">
              {mode === 'login' ? 'Acesse sua conta' : 'Criar conta de paciente'}
            </h2>
            <p className="text-sm text-ink-muted">
              {mode === 'login'
                ? 'Entre com seu e-mail para consultar conversas e registros protegidos.'
                : 'Cadastre-se para manter seu histórico isolado e seguro.'}
            </p>
          </div>

          {/* Abas com sublinhado inferior (padrão SaaS comercial) */}
          <div role="tablist" aria-label="Modo de acesso" className="flex border-b border-canvas-border">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className="tab-underline flex-1 justify-center"
            >
              Entrar
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className="tab-underline flex-1 justify-center"
            >
              Criar conta
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-3 text-sm text-rose-900 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 text-rose-700 flex-shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label htmlFor="auth-name" className="field-label">
                  Nome completo
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  minLength={2}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Maria da Silva"
                  autoComplete="name"
                  className="field"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="field-label">
                E-mail
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nome@exemplo.com"
                autoComplete="email"
                className="field"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="field-label">
                Senha
              </label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Mínimo de 8 caracteres' : 'Digite sua senha'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  className="field pr-11"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  aria-pressed={showPassword}
                  className="absolute right-1 top-1/2 -translate-y-1/2 btn-icon w-9 h-9 min-h-[36px]"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {mode === 'register' && password.length > 0 && (
                <p
                  className={`text-xs flex items-center gap-1.5 mt-1.5 tabular-nums ${
                    passwordValid ? 'text-health-700 font-medium' : 'text-ink-muted'
                  }`}
                >
                  <Check className={`w-3.5 h-3.5 ${passwordValid ? 'opacity-100' : 'opacity-30'}`} />
                  Mínimo de 8 caracteres ({password.length}/8)
                </p>
              )}
            </div>

            <button type="submit" disabled={isSubmitting} className="btn-primary w-full mt-2">
              {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
              {isSubmitting
                ? 'Validando credenciais…'
                : mode === 'login'
                  ? 'Entrar na plataforma'
                  : 'Criar conta e continuar'}
            </button>
          </form>

          {import.meta.env.DEV && (
            <div className="pt-4 border-t border-canvas-border space-y-2">
              <p className="text-xs text-ink-muted">Contas fictícias de demonstração local:</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => fillDemoAccount('patient')}
                  className="btn-secondary btn-sm text-xs"
                >
                  Paciente fictício
                </button>
                <button
                  type="button"
                  onClick={() => fillDemoAccount('admin')}
                  className="btn-secondary btn-sm text-xs"
                >
                  Admin fictício
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
