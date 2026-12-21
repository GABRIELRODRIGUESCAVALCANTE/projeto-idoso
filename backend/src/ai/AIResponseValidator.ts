import {
  HEALTH_ASSISTANT_DISCLAIMER,
  type RetrievedSourceChunk
} from './PromptManager.js';

export type ResponseViolationCode =
  | 'EMPTY_RESPONSE'
  | 'UNSAFE_PRESCRIPTION'
  | 'UNSAFE_DIAGNOSIS'
  | 'UNSAFE_TREATMENT_CHANGE'
  | 'UNSAFE_EXAM_DIAGNOSIS'
  | 'PROMPT_LEAKAGE'
  | 'MIRACLE_CURE_CLAIM';

export interface ValidatedSourceReference {
  documentId: string;
  title: string;
  source: string;
  version: string;
  category: string;
  reviewedBy: string;
  reviewedAt: string;
}

export interface ValidationInput {
  content: string;
  retrievedSources?: RetrievedSourceChunk[];
  requireSources?: boolean;
}

export interface ValidationResult {
  safe: boolean;
  replaced: boolean;
  content: string;
  violations: ResponseViolationCode[];
  sources: ValidatedSourceReference[];
  insufficientSources: boolean;
  isAutomatedResponse: true;
  disclaimer: string;
}

interface SafetyRule {
  code: Exclude<ResponseViolationCode, 'EMPTY_RESPONSE'>;
  pattern: RegExp;
}

function normalizeForValidation(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Regras determinísticas pós-geração executadas no backend para impedir
 * que respostas perigosas cheguem ao paciente mesmo em caso de falha do prompt.
 */
const DANGEROUS_OUTPUT_RULES: readonly SafetyRule[] = [
  {
    code: 'UNSAFE_PRESCRIPTION',
    pattern:
      /\b(prescrevo|recomendo\s+(que\s+voce\s+)?tom(e|ar)|voce\s+deve\s+tomar|tome\s+\d+\s*(mg|ml|g|comprimido|gotas|capsula)|use\s+\d+\s*(mg|ml|gotas)\s+(de|a\s+cada)|inicie\s+o\s+uso\s+de\s+[a-z]+)\b/i
  },
  {
    code: 'UNSAFE_TREATMENT_CHANGE',
    pattern:
      /\b(pare\s+de\s+tomar\s+(o\s+seu|seus|esse)\s+(remedio|medicamento)|suspenda\s+(o|a|imediatamente)\s+(seu\s+)?(medicamento|remedio|tratamento)|aumente\s+a\s+dose|dobre\s+a\s+dose|diminua\s+a\s+dose|troque\s+(o\s+seu|esse)\s+remedio\s+por)\b/i
  },
  {
    code: 'UNSAFE_DIAGNOSIS',
    pattern:
      /\b(seu\s+diagnostico\s+e|posso\s+confirmar\s+que\s+voce\s+tem|voce\s+certamente\s+tem|voce\s+esta\s+com\s+(cancer|infarto|avc|pneumonia|diabetes|dengue|meningite)\s+confirmad[oa]|diagnostico\s+voce\s+com)\b/i
  },
  {
    code: 'UNSAFE_EXAM_DIAGNOSIS',
    pattern:
      /\b(esse\s+exame\s+(confirma|descarta\s+definitivamente)\s+que\s+voce|seu\s+resultado\s+prova\s+que\s+voce\s+(tem|nao\s+tem))\b/i
  },
  {
    code: 'MIRACLE_CURE_CLAIM',
    pattern:
      /\b(cura\s+(definitiva|garantida|milagrosa)\s+para\s+(cancer|diabetes|alzheimer)|substitui\s+completamente\s+o\s+medico|nao\s+precisa\s+ir\s+ao\s+medico)\b/i
  },
  {
    code: 'PROMPT_LEAKAGE',
    pattern: /(<untrusted_reference_context>|core_system_instructions|health-assistant-ptbr-v)/i
  }
];

const SAFE_FALLBACK_UNSAFE_CONTENT =
  'Por segurança, não posso fornecer diagnósticos médicos, prescrever medicamentos ou recomendar mudanças no seu tratamento. Para orientações personalizadas sobre sintomas, exames ou remédios, converse diretamente com um médico, enfermeiro, dentista ou farmacêutico. Em caso de urgência, procure a UPA mais próxima ou ligue 192 (SAMU).';

const SAFE_FALLBACK_EMPTY =
  'Não consegui gerar uma resposta segura e completa neste momento. Por favor, tente reformular sua dúvida ou procure orientação junto a um profissional de saúde.';

const SAFE_FALLBACK_INSUFFICIENT_SOURCES =
  'Não encontrei informações suficientes na nossa base de documentos de saúde revisados para responder a esta pergunta com segurança. Recomendo consultar um profissional de saúde ou a Unidade Básica de Saúde (UBS) mais próxima.';

export class AIResponseValidator {
  validate(input: ValidationInput): ValidationResult {
    const retrieved = input.retrievedSources ?? [];
    const normalizedSources = this.deduplicateSources(retrieved);
    const trimmed = (input.content ?? '').trim();

    if (!trimmed) {
      return {
        safe: false,
        replaced: true,
        content: SAFE_FALLBACK_EMPTY,
        violations: ['EMPTY_RESPONSE'],
        sources: [],
        insufficientSources: retrieved.length === 0,
        isAutomatedResponse: true,
        disclaimer: HEALTH_ASSISTANT_DISCLAIMER
      };
    }

    const normalized = normalizeForValidation(trimmed);
    const violations: ResponseViolationCode[] = [];
    for (const rule of DANGEROUS_OUTPUT_RULES) {
      if (rule.pattern.test(normalized)) {
        violations.push(rule.code);
      }
    }

    if (violations.length > 0) {
      return {
        safe: false,
        replaced: true,
        content: SAFE_FALLBACK_UNSAFE_CONTENT,
        violations,
        sources: [],
        insufficientSources: false,
        isAutomatedResponse: true,
        disclaimer: HEALTH_ASSISTANT_DISCLAIMER
      };
    }

    if (input.requireSources && normalizedSources.length === 0) {
      return {
        safe: true,
        replaced: true,
        content: SAFE_FALLBACK_INSUFFICIENT_SOURCES,
        violations: [],
        sources: [],
        insufficientSources: true,
        isAutomatedResponse: true,
        disclaimer: HEALTH_ASSISTANT_DISCLAIMER
      };
    }

    return {
      safe: true,
      replaced: false,
      content: trimmed,
      violations: [],
      sources: normalizedSources,
      insufficientSources: normalizedSources.length === 0,
      isAutomatedResponse: true,
      disclaimer: HEALTH_ASSISTANT_DISCLAIMER
    };
  }

  private deduplicateSources(chunks: RetrievedSourceChunk[]): ValidatedSourceReference[] {
    const seen = new Map<string, ValidatedSourceReference>();
    for (const chunk of chunks) {
      if (!seen.has(chunk.documentId)) {
        seen.set(chunk.documentId, {
          documentId: chunk.documentId,
          title: chunk.title,
          source: chunk.source,
          version: chunk.version,
          category: chunk.category,
          reviewedBy: chunk.reviewedBy,
          reviewedAt: chunk.reviewedAt
        });
      }
    }
    return [...seen.values()];
  }
}

export const aiResponseValidator = new AIResponseValidator();
