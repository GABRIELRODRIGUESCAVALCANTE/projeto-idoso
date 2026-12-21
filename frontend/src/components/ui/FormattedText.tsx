import React from 'react';

/**
 * Renderiza respostas extensas do assistente com parágrafos, listas ordenadas/com marcadores
 * e destaques (**negrito**) de forma 100% segura em React (sem dangerouslySetInnerHTML).
 */
function renderInlineBold(text: string): React.ReactNode[] {
  const segments = text.split(/(\*\*[^*]+\*\*)/g);
  return segments.map((seg, idx) => {
    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-ink">
          {seg.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{seg}</React.Fragment>;
  });
}

interface FormattedTextProps {
  text: string;
  className?: string;
}

export default function FormattedText({ text, className = '' }: FormattedTextProps) {
  const blocks = text.trim().split(/\n{2,}/);

  return (
    <div className={`space-y-2.5 text-[0.9375rem] leading-relaxed text-ink ${className}`}>
      {blocks.map((block, blockIdx) => {
        const lines = block
          .split('\n')
          .map((l) => l.trimEnd())
          .filter((l) => l.trim().length > 0);

        if (lines.length === 0) return null;

        const isUnorderedList = lines.every((l) => /^[-*•]\s+/.test(l.trim()));
        if (isUnorderedList) {
          return (
            <ul key={blockIdx} className="list-disc pl-5 space-y-1.5 text-ink">
              {lines.map((line, i) => (
                <li key={i}>{renderInlineBold(line.trim().replace(/^[-*•]\s+/, ''))}</li>
              ))}
            </ul>
          );
        }

        const isOrderedList = lines.every((l) => /^\d+[.)]\s+/.test(l.trim()));
        if (isOrderedList) {
          return (
            <ol key={blockIdx} className="list-decimal pl-5 space-y-1.5 text-ink">
              {lines.map((line, i) => (
                <li key={i}>{renderInlineBold(line.trim().replace(/^\d+[.)]\s+/, ''))}</li>
              ))}
            </ol>
          );
        }

        return (
          <p key={blockIdx} className="whitespace-pre-line">
            {lines.map((line, i) => (
              <React.Fragment key={i}>
                {renderInlineBold(line)}
                {i < lines.length - 1 && <br />}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
