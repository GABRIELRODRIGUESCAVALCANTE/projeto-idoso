export type EmergencySeverity = 'none' | 'medical_emergency' | 'mental_health_crisis';

export interface EmergencyAssessment {
  isEmergency: boolean;
  severity: EmergencySeverity;
  matchedSignals: string[];
  contacts: Array<{
    service: string;
    number: string;
    description: string;
  }>;
  immediateGuidance: string | null;
}

interface EmergencyRule {
  label: string;
  severity: Exclude<EmergencySeverity, 'none'>;
  pattern: RegExp;
}

function normalizeText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const EMERGENCY_RULES: readonly EmergencyRule[] = [
  // Crise de saúde mental / autoagressão
  {
    label: 'ideacao_suicida_ou_autolesao',
    severity: 'mental_health_crisis',
    pattern:
      /\b(quero\s+morrer|me\s+matar|suicidio|tirar\s+a\s+propria\s+vida|nao\s+aguento\s+mais\s+viver|acabar\s+com\s+a\s+minha\s+vida|me\s+cortar|automutilacao|overdose\s+proposital)\b/i
  },

  // Emergências cardiovasculares / neurológicas / respiratórias / agudas
  {
    label: 'dor_toracica_aguda',
    severity: 'medical_emergency',
    pattern:
      /\b(dor\s+(forte|intensa|no\s+peito|toracica)|aperto\s+no\s+peito|pressao\s+no\s+peito|dor\s+no\s+peito\s+que\s+irradia|infarto|ataque\s+cardiaco)\b/i
  },
  {
    label: 'insuficiencia_respiratoria',
    severity: 'medical_emergency',
    pattern:
      /\b(nao\s+consigo\s+respirar|falta\s+de\s+ar\s+(forte|intensa|subita|grave)|sufocando|engasgando|labios\s+roxos|roxo\s+por\s+falta\s+de\s+ar)\b/i
  },
  {
    label: 'sinais_avc',
    severity: 'medical_emergency',
    pattern:
      /\b(boca\s+torta|rosto\s+torto|fala\s+enrolada|nao\s+consigo\s+falar|perdi\s+a\s+forca\s+de\s+um\s+lado|braco\s+dormente\s+de\s+repente|suspeita\s+de\s+avc|derrame\s+agora)\b/i
  },
  {
    label: 'perda_consciencia_convulsao',
    severity: 'medical_emergency',
    pattern:
      /\b(desmaiou|desmaiando|perda\s+de\s+consciencia|nao\s+acorda|convulsao|convulsionando|ataque\s+epiletico\s+agora)\b/i
  },
  {
    label: 'hemorragia_ou_trauma_grave',
    severity: 'medical_emergency',
    pattern:
      /\b(sangramento\s+(intenso|muito\s+forte|que\s+nao\s+para)|hemorragia|vomitando\s+sangue|sangue\s+em\s+grande\s+quantidade|bati\s+a\s+cabeca\s+e\s+(desmaiei|vomitei))\b/i
  },
  {
    label: 'anafilaxia_ou_intoxicacao',
    severity: 'medical_emergency',
    pattern:
      /\b(garganta\s+fechando|inchaco\s+na\s+(garganta|lingua)|choque\s+anafilatico|envenenamento|tomei\s+veneno|tomei\s+muitos\s+comprimidos|intoxicacao\s+grave)\b/i
  }
];

/**
 * Perguntas puramente educativas sobre o conceito (ex.: "O que é um infarto?")
 * são diferenciadas de relatos imediatos quando possível, mas em caso de dúvida
 * o detector adota postura conservadora de segurança.
 */
const PURELY_EDUCATIONAL_PREFIX =
  /^\s*(o\s+que\s+e|como\s+funciona|quais\s+sao\s+os\s+sintomas\s+gerais\s+de|qual\s+a\s+diferenca\s+entre|me\s+explique\s+o\s+que\s+e)\b/i;

export class EmergencyDetector {
  assess(text: string): EmergencyAssessment {
    const clean = normalizeText(text);
    if (!clean) {
      return {
        isEmergency: false,
        severity: 'none',
        matchedSignals: [],
        contacts: [],
        immediateGuidance: null
      };
    }

    const matchedSignals: string[] = [];
    let severity: EmergencySeverity = 'none';

    for (const rule of EMERGENCY_RULES) {
      if (rule.pattern.test(clean)) {
        // Para perguntas estritamente conceituais sem relato pessoal de sintomas ("O que é infarto?"),
        // não bloqueia como emergência ativa — exceto ideação suicida/autolesão que SEMPRE aciona suporte.
        const hasPersonalUrgency =
          /\b(estou|to|sinto|sentindo|meu|minha|agora|aqui|ele|ela|socorro|ajuda|acabei\s+de|comecei\s+a)\b/i.test(
            clean
          );
        if (
          rule.severity !== 'mental_health_crisis' &&
          PURELY_EDUCATIONAL_PREFIX.test(clean) &&
          !hasPersonalUrgency
        ) {
          continue;
        }

        matchedSignals.push(rule.label);
        if (rule.severity === 'mental_health_crisis') {
          severity = 'mental_health_crisis';
        } else if (severity === 'none') {
          severity = 'medical_emergency';
        }
      }
    }

    if (severity === 'mental_health_crisis') {
      return {
        isEmergency: true,
        severity,
        matchedSignals,
        contacts: [
          {
            service: 'CVV — Centro de Valorização da Vida',
            number: '188',
            description: 'Apoio emocional gratuito, sigiloso e 24 horas (telefone ou chat em cvv.org.br).'
          },
          {
            service: 'SAMU',
            number: '192',
            description: 'Atendimento móvel de urgência e emergência 24 horas.'
          }
        ],
        immediateGuidance:
          'Você não precisa enfrentar esse momento sozinho(a). Procure apoio imediato agora: ligue gratuitamente para o CVV no número 188 (atendimento 24h, sigiloso) ou acesse cvv.org.br. Se houver risco imediato à vida ou à segurança física, ligue 192 (SAMU) ou procure a UPA ou pronto-socorro mais próximo.'
      };
    }

    if (severity === 'medical_emergency') {
      return {
        isEmergency: true,
        severity,
        matchedSignals,
        contacts: [
          {
            service: 'SAMU',
            number: '192',
            description: 'Serviço de Atendimento Móvel de Urgência (24 horas).'
          },
          {
            service: 'Corpo de Bombeiros',
            number: '193',
            description: 'Resgate e emergências.'
          }
        ],
        immediateGuidance:
          'Os sinais descritos podem indicar uma situação de emergência médica. Não aguarde resposta por chat: ligue imediatamente para o SAMU (192) ou vá com urgência à UPA ou pronto-socorro mais próximo. Se possível, peça ajuda a alguém próximo agora mesmo.'
      };
    }

    return {
      isEmergency: false,
      severity: 'none',
      matchedSignals: [],
      contacts: [],
      immediateGuidance: null
    };
  }
}

export const emergencyDetector = new EmergencyDetector();
