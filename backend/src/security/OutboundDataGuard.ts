import type {
  AIChatRequest,
  AIChatResponse,
  AIModelInfo,
  AIProvider,
  AIProviderStatus,
  AIStreamChunk,
  ChatMessage
} from '../ai/AIProvider.js';
import { safeLogger, type SafeLogger } from '../utils/safeLogger.js';

export interface OutboundGuardAssessment {
  allowed: boolean;
  reasons: string[];
}

export class OutboundDataBlockedError extends Error {
  readonly code = 'OUTBOUND_PHI_BLOCKED';
  readonly statusCode = 422;
  readonly reasons: string[];
  readonly userMessage: string;

  constructor(reasons: string[]) {
    super(`Bloqueio de saída acionado (Outbound Data Guard): ${reasons.join(', ')}`);
    this.name = 'OutboundDataBlockedError';
    this.reasons = reasons;
    this.userMessage =
      'Por segurança e privacidade (LGPD), dados pessoais de saúde, prontuários, exames ou medicamentos individuais não podem ser enviados à inteligência artificial externa. Para consultar seu histórico cadastrado, faça uma pergunta direta sobre seus registros pessoais ou converse com seu profissional de saúde.';
  }
}

function normalizeText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

interface OutboundRule {
  reason: string;
  pattern: RegExp;
}

/**
 * Regras fail-closed do Outbound Data Guard (Seção 5).
 * Detecta dados identificáveis E dados clínicos individuais MESMO SEM NOME DO PACIENTE,
 * impedindo envio acidental de prontuários, exames, medicamentos ou histórico médico
 * a provedores externos gratuitos.
 */
const OUTBOUND_BLOCK_RULES: readonly OutboundRule[] = [
  // Identificadores pessoais diretos
  {
    reason: 'direct_pii_cpf',
    pattern: /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/
  },
  {
    reason: 'direct_pii_cns',
    pattern: /\b(cns|cartao\s+(nacional\s+de\s+saude|do\s+sus))\s*[:#-]?\s*\d{10,15}\b/i
  },
  {
    reason: 'direct_pii_email_or_phone',
    pattern:
      /\b([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\(?\d{2}\)?\s*9?\d{4}-?\d{4})\b/i
  },
  {
    reason: 'direct_pii_birth_or_rg',
    pattern: /\b(data\s+de\s+nascimento|nascid[oa]\s+em|rg\s*[:#-]?\s*\d{5,})\b/i
  },

  // Referências a prontuário / histórico clínico individual (mesmo sem nome!)
  {
    reason: 'personal_medical_record',
    pattern:
      /\b(prontuario|meu\s+(historico\s+medico|historico\s+clinico|laudo|resultado|exame|prontuario|diagnostico)|meus\s+(exames|resultados|medicamentos|remedios|laudos)|minha\s+(ultima\s+consulta|receita|cirurgia|internacao|glicemia|pressao|hemoglobina|creatinina|tireoide))\b/i
  },
  {
    reason: 'clinical_record_header_or_cid',
    pattern:
      /\b(paciente\s*[:#-]|laudo\s+(medico|laboratorial|de\s+exame)|cid[\s-]?10\s*[:#-]?\s*[a-z]\d{2}|evolucao\s+clinica|anamnese\s*[:#-]|crm[\s/-]*[a-z]{2}\s*\d{3,})\b/i
  },

  // Valores laboratoriais ou medições clínicas pessoais (mesmo anonimizados sem nome!)
  {
    reason: 'personal_lab_values',
    pattern:
      /\b(glicemia|glicose|hemoglobina(\s+glicada)?|hba1c|colesterol|ldl|hdl|triglicerideos|creatinina|ureia|tsh|t4\s+livre|plaquetas|leucocitos|ferritina|vitamina\s+d|psa)\s*(deu|esta|foi|em|de|=|:)?\s*\d+([.,]\d+)?\s*(mg\/dl|g\/dl|%|u\/l|ui\/l|ng\/ml|mm3|mil|mmol)?\b/i
  },
  {
    reason: 'personal_vital_signs',
    pattern:
      /\b(pressao\s+(esta|deu|em|de)?\s*\d{2,3}\s*(x|por|\/)\s*\d{2,3}|saturacao\s+(em|de)?\s*\d{2,3}%|febre\s+de\s+\d{2}([.,]\d)?)\b/i
  },

  // Medicamentos/posologias individuais relatados como uso próprio ou de prontuário
  {
    reason: 'personal_medication_regimen',
    pattern:
      /\b((eu\s+)?(tomo|uso|estou\s+tomando|faco\s+uso\s+de|me\s+receitaram|foi\s+prescrito)\s+[a-z0-9\s-]{2,40}\d+\s*(mg|mcg|ml|ui|g|gotas|comprimido)|losartana\s+\d+|metformina\s+\d+|insulina\s+\d+|amoxicilina\s+\d+|omeprazol\s+\d+|sinvastatina\s+\d+|levotiroxina\s+\d+)\b/i
  },

  // Estruturas técnicas de prontuário serializado acidentalmente
  {
    reason: 'serialized_patient_payload',
    pattern: /"(patientId|patient_exams|patient_medications|patient_appointments|summaryForPatient|prescribedBy)"/i
  }
];

export class OutboundDataGuard {
  constructor(private readonly strictMode = true) {}

  inspectText(text: string): OutboundGuardAssessment {
    const normalized = normalizeText(text);
    const reasons: string[] = [];

    for (const rule of OUTBOUND_BLOCK_RULES) {
      if (rule.pattern.test(normalized) || rule.pattern.test(text)) {
        reasons.push(rule.reason);
      }
    }

    return {
      allowed: reasons.length === 0,
      reasons
    };
  }

  /**
   * Inspeciona todas as mensagens de usuário e assistente prestes a sair para a API externa.
   * Mensagens `system` controladas pelo PromptManager (contendo apenas instruções e RAG público revisado)
   * ainda são verificadas contra vazamento de estruturas serializadas de prontuário e CPF.
   */
  inspectOutboundMessages(messages: ChatMessage[]): OutboundGuardAssessment {
    const reasons = new Set<string>();

    for (const msg of messages) {
      if (msg.role === 'system') {
        // Verifica até o prompt de sistema contra vazamento acidental de CPF ou payload de prontuário
        if (/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/.test(msg.content)) {
          reasons.add('system_prompt_pii_leak');
        }
        if (/"(patientId|patient_exams|patient_medications|patient_appointments)"/i.test(msg.content)) {
          reasons.add('system_prompt_patient_record_leak');
        }
        continue;
      }

      const check = this.inspectText(msg.content);
      if (!check.allowed) {
        for (const r of check.reasons) reasons.add(r);
      }
    }

    if (reasons.size > 0 && this.strictMode) {
      return {
        allowed: false,
        reasons: [...reasons]
      };
    }

    return {
      allowed: true,
      reasons: []
    };
  }

  assertOutboundAllowed(messages: ChatMessage[]): void {
    const result = this.inspectOutboundMessages(messages);
    if (!result.allowed) {
      throw new OutboundDataBlockedError(result.reasons);
    }
  }
}

/**
 * Decorator fail-closed sobre qualquer AIProvider.
 * Garante em nível arquitetural que NENHUMA chamada a `chat` ou `chatStream`
 * encaminhe dados clínicos pessoais à API externa.
 */
export class GuardedAIProvider implements AIProvider {
  readonly name: string;
  readonly defaultModel: string;

  constructor(
    private readonly inner: AIProvider,
    private readonly guard: OutboundDataGuard = new OutboundDataGuard(true),
    private readonly logger: SafeLogger = safeLogger
  ) {
    this.name = inner.name;
    this.defaultModel = inner.defaultModel;
  }

  getInnerProvider(): AIProvider {
    return this.inner;
  }

  async chat(request: AIChatRequest): Promise<AIChatResponse> {
    const check = this.guard.inspectOutboundMessages(request.messages);
    if (!check.allowed) {
      this.logger.security('outbound_guard.blocked', {
        provider: this.name,
        channel: 'chat',
        reasonCount: check.reasons.length,
        reasons: check.reasons.join(',')
      });
      throw new OutboundDataBlockedError(check.reasons);
    }
    return this.inner.chat(request);
  }

  async *chatStream(request: AIChatRequest): AsyncGenerator<AIStreamChunk, AIChatResponse, void> {
    const check = this.guard.inspectOutboundMessages(request.messages);
    if (!check.allowed) {
      this.logger.security('outbound_guard.blocked', {
        provider: this.name,
        channel: 'stream',
        reasonCount: check.reasons.length,
        reasons: check.reasons.join(',')
      });
      throw new OutboundDataBlockedError(check.reasons);
    }
    return yield* this.inner.chatStream(request);
  }

  listModels(signal?: AbortSignal): Promise<AIModelInfo[]> {
    return this.inner.listModels(signal);
  }

  checkStatus(signal?: AbortSignal): Promise<AIProviderStatus> {
    return this.inner.checkStatus(signal);
  }
}

export const outboundDataGuard = new OutboundDataGuard(true);
