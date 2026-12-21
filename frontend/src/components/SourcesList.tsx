import { useState } from 'react';
import { BookOpenCheck, ChevronDown, Info } from 'lucide-react';
import type { SourceReference } from '../types/api';

interface SourcesListProps {
  sources: SourceReference[];
  insufficientSources?: boolean;
}

function formatReviewDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
}

export default function SourcesList({ sources, insufficientSources = false }: SourcesListProps) {
  const [expanded, setExpanded] = useState(sources.length <= 2);

  if (sources.length === 0) {
    if (!insufficientSources) return null;
    return (
      <div className="mt-3 rounded-lg border border-canvas-border bg-canvas px-3.5 py-2.5 text-xs text-ink-soft flex items-start gap-2">
        <Info className="w-4 h-4 flex-shrink-0 mt-0.5 text-ink-muted" />
        <span>
          Nenhuma fonte documental específica foi vinculada a esta resposta na base revisada. Em
          caso de dúvida clínica, consulte um profissional de saúde.
        </span>
      </div>
    );
  }

  return (
    <div className="mt-3.5 rounded-lg border border-health-200 bg-health-50/45 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left text-xs sm:text-sm font-semibold text-health-800 hover:bg-health-50/80 transition-colors"
      >
        <span className="inline-flex items-center gap-2">
          <BookOpenCheck className="w-4 h-4 text-health-600 flex-shrink-0" strokeWidth={2} />
          <span>Fontes médicas consultadas</span>
          <span className="text-xs font-medium text-health-700 tabular-nums">
            ({sources.length})
          </span>
        </span>
        <ChevronDown
          className={`w-4 h-4 text-health-700 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
            expanded ? 'rotate-180' : ''
          }`}
        />
      </button>

      <div className="accordion-panel" data-open={expanded}>
        <div className="accordion-inner">
          <ul className="bg-white border-t border-health-200/70 divide-y divide-canvas-border">
            {sources.map((src) => (
              <li key={src.documentId} className="px-3.5 py-2.5 text-xs sm:text-sm">
                <div className="font-semibold text-ink">{src.title}</div>
                <div className="text-ink-soft mt-0.5 text-xs">{src.source}</div>
                <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 mt-1 text-xs text-ink-muted tabular-nums">
                  <span>v{src.version}</span>
                  <span aria-hidden="true">·</span>
                  <span>{src.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Revisão: {src.reviewedBy} ({formatReviewDate(src.reviewedAt)})
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
