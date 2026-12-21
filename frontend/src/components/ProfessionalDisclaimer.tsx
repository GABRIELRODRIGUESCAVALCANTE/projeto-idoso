import { useState } from 'react';
import { ChevronDown, Info } from 'lucide-react';

interface ProfessionalDisclaimerProps {
  className?: string;
}

export default function ProfessionalDisclaimer({ className = '' }: ProfessionalDisclaimerProps) {
  const [isExpanded, setIsExpanded] = useState(false);

  return (
    <div
      role="region"
      aria-label="Aviso de responsabilidade clínica"
      className={`rounded-lg bg-canvas border border-canvas-border ${className}`}
    >
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left hover:bg-canvas-subtle/60 transition-colors rounded-lg"
      >
        <Info className="w-4 h-4 text-brand-700 flex-shrink-0" strokeWidth={2} />
        <span className="flex-1 text-xs sm:text-sm text-ink-soft">
          <strong className="font-semibold text-ink">Aviso clínico:</strong> este assistente é
          educativo e não substitui avaliação por profissional de saúde.
        </span>
        <ChevronDown
          className={`w-4 h-4 text-ink-muted flex-shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
            isExpanded ? 'rotate-180' : ''
          }`}
        />
      </button>

      <div className="accordion-panel" data-open={isExpanded}>
        <div className="accordion-inner">
          <div className="px-3.5 pb-3.5 pl-10 space-y-1.5 text-xs sm:text-sm text-ink-soft border-t border-canvas-border/70 pt-2.5">
            <p>
              O assistente <strong className="font-semibold text-ink">não faz diagnósticos</strong>,{' '}
              <strong className="font-semibold text-ink">não prescreve medicamentos</strong> e{' '}
              <strong className="font-semibold text-ink">não interpreta exames</strong> como
              conclusão médica.
            </p>
            <p>
              Nunca inicie, altere ou interrompa um tratamento por conta própria. Em caso de
              sintomas graves ou emergência, procure imediatamente uma UPA/pronto-socorro ou ligue{' '}
              <strong className="font-semibold text-ink">192 (SAMU)</strong>. Para apoio emocional
              24h, ligue <strong className="font-semibold text-ink">188 (CVV)</strong>.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
