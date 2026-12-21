import { Phone, TriangleAlert } from 'lucide-react';
import type { EmergencyAssessment } from '../types/api';

interface EmergencyBannerProps {
  emergency: EmergencyAssessment;
}

export default function EmergencyBanner({ emergency }: EmergencyBannerProps) {
  if (!emergency.isEmergency) return null;

  const isMentalCrisis = emergency.severity === 'mental_health_crisis';

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="mt-3.5 rounded-lg bg-rose-50 border border-rose-300 border-l-4 border-l-rose-700 p-4 space-y-3"
    >
      <div className="flex items-start gap-2.5">
        <TriangleAlert className="w-5 h-5 text-rose-700 flex-shrink-0 mt-0.5" strokeWidth={2.1} />
        <div>
          <h4 className="font-display text-sm sm:text-base font-semibold text-rose-950">
            {isMentalCrisis
              ? 'Apoio imediato e gratuito disponível agora'
              : 'Possível situação de emergência médica'}
          </h4>
          <p className="text-xs sm:text-sm text-rose-900 mt-0.5">
            Não aguarde atendimento pelo chat. Procure ajuda presencial ou ligue agora:
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {emergency.contacts.map((contact) => (
          <a
            key={contact.number}
            href={`tel:${contact.number}`}
            aria-label={`Ligar para ${contact.service}, número ${contact.number}`}
            className="btn-danger btn-sm"
          >
            <Phone className="w-4 h-4" />
            Ligar {contact.number} — {contact.service}
          </a>
        ))}
      </div>
    </div>
  );
}
