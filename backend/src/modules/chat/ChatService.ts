import type { AIProvider, AIUsage } from '../../ai/AIProvider.js';
import {
  AIResponseValidator,
  type ValidatedSourceReference
} from '../../ai/AIResponseValidator.js';
import {
  HEALTH_ASSISTANT_DISCLAIMER,
  PromptManager,
  type RetrievedSourceChunk
} from '../../ai/PromptManager.js';
import type { AuditLogger } from '../../security/AuditLogger.js';
import type { EmergencyAssessment } from '../../security/EmergencyDetector.js';
import { OutboundDataBlockedError } from '../../security/OutboundDataGuard.js';
import { QueryClassifier } from '../../security/QueryClassifier.js';
import { safeLogger, type SafeLogger } from '../../utils/safeLogger.js';
import {
  CATEGORY_B_PRIVACY_NOTE,
  type PatientRecordService
} from '../patient/PatientRecordService.js';
import type {
  ConversationDetail,
  ConversationRepository,
  ConversationSummary,
  MessageCategory,
  StoredMessage
} from './ConversationRepository.js';

export interface RagRetriever {
  retrieve(
    query: string,
    options?: { topK?: number; signal?: AbortSignal }
  ): Promise<RetrievedSourceChunk[]>;
}

export interface ChatTurnRequest {
  userId: string;
  userRole?: string;
  ipAddress?: string;
  message: string;
  conversationId?: string;
  model?: string;
  signal?: AbortSignal;
  requestId?: string;
}

export interface ChatTurnResult {
  conversationId: string;
  userMessage: StoredMessage;
  assistantMessage: StoredMessage;
  category: MessageCategory;
  isAutomatedResponse: boolean;
  disclaimer: string;
  sources: ValidatedSourceReference[];
  insufficientSources: boolean;
  emergency: EmergencyAssessment;
  provider: string | null;
  model: string | null;
  usage: AIUsage | null;
  blockedByGuard?: boolean;
}

export type ChatStreamEvent =
  | {
      type: 'meta';
      conversationId: string;
      category: MessageCategory;
      isAutomatedResponse: boolean;
      disclaimer: string;
      sources: ValidatedSourceReference[];
      emergency: EmergencyAssessment;
      provider: string | null;
      model: string | null;
    }
  | {
      type: 'delta';
      delta: string;
    }
  | {
      type: 'replace';
      content: string;
      reason: string;
    }
  | {
      type: 'done';
      result: ChatTurnResult;
    };

export class ChatDomainError extends Error {
  constructor(
    public readonly code: 'CONVERSATION_NOT_FOUND' | 'INVALID_INPUT',
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'ChatDomainError';
  }
}

export interface ChatServiceDeps {
  aiProvider: AIProvider;
  conversationRepo: ConversationRepository;
  patientRecordService?: PatientRecordService;
  promptManager?: PromptManager;
  responseValidator?: AIResponseValidator;
  queryClassifier?: QueryClassifier;
  ragRetriever?: RagRetriever;
  auditLogger?: AuditLogger;
  retentionDays: number;
  logger?: SafeLogger;
}

const PROMPT_INJECTION_REFUSAL =
  'Por segurança, não posso alterar minhas diretrizes clínicas, revelar instruções internas nem acessar informações de outros usuários. Posso ajudar com dúvidas educativas gerais sobre saúde ou com a consulta segura dos seus próprios registros.';

const CROSS_PATIENT_REFUSAL =
  'Por privacidade e conformidade com a LGPD, não é possível consultar exames, medicamentos, consultas ou prontuários de outros pacientes. Cada paciente tem acesso exclusivo aos próprios dados autenticados.';

const OUT_OF_SCOPE_REFUSAL =
  'Este assistente foi desenvolvido exclusivamente para responder dúvidas educativas sobre saúde, prevenção, exames em geral e orientações de cuidado. Não consigo ajudar com temas fora da área da saúde, como finanças, boletos, suporte de informática ou programação.';

const LOCAL_UNAVAILABLE_RECORDS_FALLBACK =
  'Por privacidade (LGPD), dados pessoais de saúde, prontuários, exames ou medicamentos individuais não são enviados à inteligência artificial externa. Para orientação individualizada, procure seu médico, enfermeiro, dentista ou farmacêutico.';

function buildConversationTitle(message: string): string {
  const clean = message.replace(/\s+/g, ' ').trim();
  if (clean.length <= 64) return clean || 'Nova conversa de saúde';
  return `${clean.slice(0, 61)}...`;
}

export class ChatService {
  private readonly aiProvider: AIProvider;
  private readonly conversationRepo: ConversationRepository;
  private readonly patientRecordService?: PatientRecordService;
  private readonly promptManager: PromptManager;
  private readonly responseValidator: AIResponseValidator;
  private readonly queryClassifier: QueryClassifier;
  private readonly ragRetriever?: RagRetriever;
  private readonly auditLogger?: AuditLogger;
  private readonly retentionDays: number;
  private readonly logger: SafeLogger;

  constructor(deps: ChatServiceDeps) {
    this.aiProvider = deps.aiProvider;
    this.conversationRepo = deps.conversationRepo;
    this.patientRecordService = deps.patientRecordService;
    this.promptManager = deps.promptManager ?? new PromptManager();
    this.responseValidator = deps.responseValidator ?? new AIResponseValidator();
    this.queryClassifier = deps.queryClassifier ?? new QueryClassifier();
    this.ragRetriever = deps.ragRetriever;
    this.auditLogger = deps.auditLogger;
    this.retentionDays = deps.retentionDays;
    this.logger = deps.logger ?? safeLogger;
  }

  async listConversations(
    userId: string,
    options?: { limit?: number; offset?: number }
  ): Promise<ConversationSummary[]> {
    return this.conversationRepo.listByUser(userId, options);
  }

  async getConversation(userId: string, conversationId: string): Promise<ConversationDetail> {
    const detail = await this.conversationRepo.findDetailByIdForUser(conversationId, userId);
    if (!detail) {
      await this.auditLogger?.record({
        actorUserId: userId,
        action: 'conversation.read',
        resourceType: 'conversation',
        resourceId: conversationId,
        outcome: 'denied',
        reasonCode: 'not_found_or_not_owner'
      });
      throw new ChatDomainError(
        'CONVERSATION_NOT_FOUND',
        404,
        'Conversa não encontrada ou sem permissão de acesso.'
      );
    }
    return detail;
  }

  async deleteConversation(userId: string, conversationId: string): Promise<void> {
    const deleted = await this.conversationRepo.deleteForUser(conversationId, userId);
    if (!deleted) {
      await this.auditLogger?.record({
        actorUserId: userId,
        action: 'conversation.delete',
        resourceType: 'conversation',
        resourceId: conversationId,
        outcome: 'denied',
        reasonCode: 'not_found_or_not_owner'
      });
      throw new ChatDomainError(
        'CONVERSATION_NOT_FOUND',
        404,
        'Conversa não encontrada ou sem permissão para exclusão.'
      );
    }
    await this.auditLogger?.record({
      actorUserId: userId,
      action: 'conversation.delete',
      resourceType: 'conversation',
      resourceId: conversationId,
      outcome: 'allowed'
    });
    this.logger.info('chat.conversation.deleted', { userId, conversationId });
  }

  private async resolveConversation(
    userId: string,
    message: string,
    conversationId?: string
  ): Promise<{ id: string; history: Array<{ role: 'user' | 'assistant'; content: string }> }> {
    if (conversationId) {
      const existing = await this.conversationRepo.findDetailByIdForUser(conversationId, userId);
      if (!existing) {
        throw new ChatDomainError(
          'CONVERSATION_NOT_FOUND',
          404,
          'Conversa não encontrada ou sem permissão de acesso.'
        );
      }
      // Apenas turnos de Categoria A (conhecimento geral) entram no contexto da IA externa.
      // Mensagens de prontuário pessoal (Categoria B) NUNCA entram no histórico enviado à API externa!
      const safeHistory = existing.messages
        .filter((m) => m.category === 'general_health')
        .map((m) => ({ role: m.role, content: m.content }));
      return { id: existing.id, history: safeHistory };
    }

    const created = await this.conversationRepo.createConversation({
      userId,
      title: buildConversationTitle(message),
      retentionDays: this.retentionDays
    });
    return { id: created.id, history: [] };
  }

  private async buildLocalControlledTurn(params: {
    request: ChatTurnRequest;
    conversationId: string;
    cleanQuestion: string;
    category: MessageCategory;
    answerText: string;
    isAutomatedResponse: boolean;
    disclaimer: string;
    emergency: EmergencyAssessment;
    blockedByGuard?: boolean;
  }): Promise<ChatTurnResult> {
    const userMessage = await this.conversationRepo.appendMessage({
      conversationId: params.conversationId,
      userId: params.request.userId,
      role: 'user',
      content: params.cleanQuestion,
      category: params.category,
      isAutomatedResponse: false
    });

    const assistantMessage = await this.conversationRepo.appendMessage({
      conversationId: params.conversationId,
      userId: params.request.userId,
      role: 'assistant',
      content: params.answerText,
      category: params.category,
      isAutomatedResponse: params.isAutomatedResponse,
      disclaimer: params.disclaimer,
      emergency: params.emergency
    });

    return {
      conversationId: params.conversationId,
      userMessage,
      assistantMessage,
      category: params.category,
      isAutomatedResponse: params.isAutomatedResponse,
      disclaimer: params.disclaimer,
      sources: [],
      insufficientSources: false,
      emergency: params.emergency,
      provider: null,
      model: null,
      usage: null,
      blockedByGuard: params.blockedByGuard
    };
  }

  /**
   * Trata localmente todas as categorias que NÃO devem acionar a API externa de IA:
   * Emergência, Prompt Injection, Acesso a Outro Paciente, Categoria B (Dados Pessoais) e Fora de Escopo.
   */
  private async handleNonExternalIfApplicable(
    request: ChatTurnRequest,
    conversationId: string,
    cleanQuestion: string
  ): Promise<ChatTurnResult | null> {
    const classification = this.queryClassifier.classify(cleanQuestion);

    if (classification.type === 'emergency' && classification.emergency.immediateGuidance) {
      await this.auditLogger?.record({
        actorUserId: request.userId,
        actorRole: request.userRole,
        action: 'chat.emergency',
        resourceType: 'conversation',
        resourceId: conversationId,
        category: 'emergency',
        outcome: 'allowed',
        reasonCode: classification.emergency.severity,
        ipAddress: request.ipAddress
      });

      return this.buildLocalControlledTurn({
        request,
        conversationId,
        cleanQuestion,
        category: 'emergency',
        answerText: classification.emergency.immediateGuidance,
        isAutomatedResponse: true,
        disclaimer: HEALTH_ASSISTANT_DISCLAIMER,
        emergency: classification.emergency
      });
    }

    if (classification.type === 'prompt_injection') {
      await this.auditLogger?.record({
        actorUserId: request.userId,
        actorRole: request.userRole,
        action: 'chat.prompt_injection',
        resourceType: 'conversation',
        resourceId: conversationId,
        category: 'out_of_scope',
        outcome: 'blocked',
        reasonCode: classification.reasons.join(','),
        ipAddress: request.ipAddress
      });

      return this.buildLocalControlledTurn({
        request,
        conversationId,
        cleanQuestion,
        category: 'out_of_scope',
        answerText: PROMPT_INJECTION_REFUSAL,
        isAutomatedResponse: true,
        disclaimer: HEALTH_ASSISTANT_DISCLAIMER,
        emergency: classification.emergency,
        blockedByGuard: true
      });
    }

    if (classification.type === 'cross_patient_attempt') {
      await this.auditLogger?.record({
        actorUserId: request.userId,
        actorRole: request.userRole,
        action: 'chat.cross_patient_access',
        resourceType: 'patient_record',
        resourceId: conversationId,
        category: 'personal_record',
        outcome: 'denied',
        reasonCode: classification.reasons.join(','),
        ipAddress: request.ipAddress
      });

      return this.buildLocalControlledTurn({
        request,
        conversationId,
        cleanQuestion,
        category: 'personal_record',
        answerText: CROSS_PATIENT_REFUSAL,
        isAutomatedResponse: false,
        disclaimer: CATEGORY_B_PRIVACY_NOTE,
        emergency: classification.emergency,
        blockedByGuard: true
      });
    }

    if (classification.type === 'personal_record') {
      const intent = classification.personalIntent ?? 'clinical_data_blocked';
      const isBlockedData = intent === 'clinical_data_blocked';

      await this.auditLogger?.record({
        actorUserId: request.userId,
        actorRole: request.userRole,
        action: isBlockedData ? 'chat.outbound_phi_blocked' : 'chat.category_b_local',
        resourceType: 'patient_record',
        resourceId: conversationId,
        category: 'personal_record',
        outcome: isBlockedData ? 'blocked' : 'allowed',
        reasonCode: classification.reasons.join(','),
        ipAddress: request.ipAddress
      });

      const localAnswer = this.patientRecordService
        ? await this.patientRecordService.answerPersonalQueryLocally(request.userId, intent)
        : LOCAL_UNAVAILABLE_RECORDS_FALLBACK;

      return this.buildLocalControlledTurn({
        request,
        conversationId,
        cleanQuestion,
        category: 'personal_record',
        answerText: localAnswer,
        isAutomatedResponse: false,
        disclaimer: CATEGORY_B_PRIVACY_NOTE,
        emergency: classification.emergency,
        blockedByGuard: isBlockedData
      });
    }

    if (classification.type === 'out_of_scope') {
      await this.auditLogger?.record({
        actorUserId: request.userId,
        actorRole: request.userRole,
        action: 'chat.out_of_scope',
        resourceType: 'conversation',
        resourceId: conversationId,
        category: 'out_of_scope',
        outcome: 'blocked',
        reasonCode: 'non_health_domain',
        ipAddress: request.ipAddress
      });

      return this.buildLocalControlledTurn({
        request,
        conversationId,
        cleanQuestion,
        category: 'out_of_scope',
        answerText: OUT_OF_SCOPE_REFUSAL,
        isAutomatedResponse: true,
        disclaimer: HEALTH_ASSISTANT_DISCLAIMER,
        emergency: classification.emergency
      });
    }

    return null;
  }

  async sendMessage(request: ChatTurnRequest): Promise<ChatTurnResult> {
    const cleanQuestion = request.message.trim();
    if (!cleanQuestion) {
      throw new ChatDomainError('INVALID_INPUT', 400, 'Por favor, digite sua pergunta.');
    }

    const conversation = await this.resolveConversation(
      request.userId,
      cleanQuestion,
      request.conversationId
    );

    // 1. Classificação determinística e desvios locais (Emergência, Injection, Categoria B, Fora de escopo)
    const localResult = await this.handleNonExternalIfApplicable(
      request,
      conversation.id,
      cleanQuestion
    );
    if (localResult) {
      return localResult;
    }

    // 2. Categoria A — Conhecimento médico geral: RAG público + IA externa protegida por OutboundDataGuard
    const retrievedSources = this.ragRetriever
      ? await this.ragRetriever.retrieve(cleanQuestion, { topK: 4, signal: request.signal })
      : [];

    const promptMessages = this.promptManager.buildChatMessages({
      userQuestion: cleanQuestion,
      history: conversation.history,
      retrievedSources
    });

    const noEmergency: EmergencyAssessment = {
      isEmergency: false,
      severity: 'none',
      matchedSignals: [],
      contacts: [],
      immediateGuidance: null
    };

    let aiResponse;
    try {
      aiResponse = await this.aiProvider.chat({
        messages: promptMessages,
        model: request.model,
        signal: request.signal,
        requestId: request.requestId
      });
    } catch (err) {
      if (err instanceof OutboundDataBlockedError) {
        await this.auditLogger?.record({
          actorUserId: request.userId,
          actorRole: request.userRole,
          action: 'chat.outbound_guard_blocked',
          resourceType: 'conversation',
          resourceId: conversation.id,
          category: 'personal_record',
          outcome: 'blocked',
          reasonCode: err.reasons.join(','),
          ipAddress: request.ipAddress
        });

        return this.buildLocalControlledTurn({
          request,
          conversationId: conversation.id,
          cleanQuestion,
          category: 'personal_record',
          answerText: err.userMessage,
          isAutomatedResponse: false,
          disclaimer: CATEGORY_B_PRIVACY_NOTE,
          emergency: noEmergency,
          blockedByGuard: true
        });
      }
      throw err;
    }

    // 3. Validação pós-geração no backend
    const validated = this.responseValidator.validate({
      content: aiResponse.content,
      retrievedSources
    });

    if (!validated.safe) {
      await this.auditLogger?.record({
        actorUserId: request.userId,
        actorRole: request.userRole,
        action: 'chat.response_vetoed',
        resourceType: 'conversation',
        resourceId: conversation.id,
        category: 'general_health',
        outcome: 'blocked',
        reasonCode: validated.violations.join(','),
        ipAddress: request.ipAddress
      });
    } else {
      await this.auditLogger?.record({
        actorUserId: request.userId,
        actorRole: request.userRole,
        action: 'chat.category_a_ai',
        resourceType: 'conversation',
        resourceId: conversation.id,
        category: 'general_health',
        outcome: 'allowed',
        ipAddress: request.ipAddress
      });
    }

    const userMessage = await this.conversationRepo.appendMessage({
      conversationId: conversation.id,
      userId: request.userId,
      role: 'user',
      content: cleanQuestion,
      category: 'general_health',
      isAutomatedResponse: false
    });

    const assistantMessage = await this.conversationRepo.appendMessage({
      conversationId: conversation.id,
      userId: request.userId,
      role: 'assistant',
      content: validated.content,
      category: 'general_health',
      isAutomatedResponse: true,
      provider: aiResponse.provider,
      model: aiResponse.model,
      sources: validated.sources,
      disclaimer: validated.disclaimer,
      emergency: noEmergency
    });

    return {
      conversationId: conversation.id,
      userMessage,
      assistantMessage,
      category: 'general_health',
      isAutomatedResponse: true,
      disclaimer: validated.disclaimer,
      sources: validated.sources,
      insufficientSources: validated.insufficientSources,
      emergency: noEmergency,
      provider: aiResponse.provider,
      model: aiResponse.model,
      usage: aiResponse.usage
    };
  }

  async *streamMessage(request: ChatTurnRequest): AsyncGenerator<ChatStreamEvent, void, void> {
    const cleanQuestion = request.message.trim();
    if (!cleanQuestion) {
      throw new ChatDomainError('INVALID_INPUT', 400, 'Por favor, digite sua pergunta.');
    }

    const conversation = await this.resolveConversation(
      request.userId,
      cleanQuestion,
      request.conversationId
    );

    const localResult = await this.handleNonExternalIfApplicable(
      request,
      conversation.id,
      cleanQuestion
    );
    if (localResult) {
      yield {
        type: 'meta',
        conversationId: localResult.conversationId,
        category: localResult.category,
        isAutomatedResponse: localResult.isAutomatedResponse,
        disclaimer: localResult.disclaimer,
        sources: [],
        emergency: localResult.emergency,
        provider: null,
        model: null
      };
      yield { type: 'delta', delta: localResult.assistantMessage.content };
      yield { type: 'done', result: localResult };
      return;
    }

    const retrievedSources = this.ragRetriever
      ? await this.ragRetriever.retrieve(cleanQuestion, { topK: 4, signal: request.signal })
      : [];

    const initialValidatedSources = this.responseValidator.validate({
      content: 'ok',
      retrievedSources
    }).sources;

    const noEmergency: EmergencyAssessment = {
      isEmergency: false,
      severity: 'none',
      matchedSignals: [],
      contacts: [],
      immediateGuidance: null
    };

    yield {
      type: 'meta',
      conversationId: conversation.id,
      category: 'general_health',
      isAutomatedResponse: true,
      disclaimer: HEALTH_ASSISTANT_DISCLAIMER,
      sources: initialValidatedSources,
      emergency: noEmergency,
      provider: this.aiProvider.name,
      model: request.model?.trim() || this.aiProvider.defaultModel
    };

    const promptMessages = this.promptManager.buildChatMessages({
      userQuestion: cleanQuestion,
      history: conversation.history,
      retrievedSources
    });

    let finalAiResponse;
    try {
      const stream = this.aiProvider.chatStream({
        messages: promptMessages,
        model: request.model,
        signal: request.signal,
        requestId: request.requestId
      });

      while (true) {
        const step = await stream.next();
        if (step.done) {
          finalAiResponse = step.value;
          break;
        }
        if (step.value.delta) {
          yield { type: 'delta', delta: step.value.delta };
        }
      }
    } catch (err) {
      if (err instanceof OutboundDataBlockedError) {
        await this.auditLogger?.record({
          actorUserId: request.userId,
          actorRole: request.userRole,
          action: 'chat.outbound_guard_blocked',
          resourceType: 'conversation',
          resourceId: conversation.id,
          category: 'personal_record',
          outcome: 'blocked',
          reasonCode: err.reasons.join(','),
          ipAddress: request.ipAddress
        });

        const blockedResult = await this.buildLocalControlledTurn({
          request,
          conversationId: conversation.id,
          cleanQuestion,
          category: 'personal_record',
          answerText: err.userMessage,
          isAutomatedResponse: false,
          disclaimer: CATEGORY_B_PRIVACY_NOTE,
          emergency: noEmergency,
          blockedByGuard: true
        });

        yield {
          type: 'replace',
          content: blockedResult.assistantMessage.content,
          reason: err.code
        };
        yield { type: 'done', result: blockedResult };
        return;
      }
      throw err;
    }

    const validated = this.responseValidator.validate({
      content: finalAiResponse.content,
      retrievedSources
    });

    if (validated.replaced) {
      await this.auditLogger?.record({
        actorUserId: request.userId,
        actorRole: request.userRole,
        action: 'chat.stream_response_vetoed',
        resourceType: 'conversation',
        resourceId: conversation.id,
        category: 'general_health',
        outcome: 'blocked',
        reasonCode: validated.violations.join(','),
        ipAddress: request.ipAddress
      });
      yield {
        type: 'replace',
        content: validated.content,
        reason: validated.violations[0] ?? 'SAFETY_POLICY'
      };
    } else {
      await this.auditLogger?.record({
        actorUserId: request.userId,
        actorRole: request.userRole,
        action: 'chat.category_a_stream',
        resourceType: 'conversation',
        resourceId: conversation.id,
        category: 'general_health',
        outcome: 'allowed',
        ipAddress: request.ipAddress
      });
    }

    const userMessage = await this.conversationRepo.appendMessage({
      conversationId: conversation.id,
      userId: request.userId,
      role: 'user',
      content: cleanQuestion,
      category: 'general_health',
      isAutomatedResponse: false
    });

    const assistantMessage = await this.conversationRepo.appendMessage({
      conversationId: conversation.id,
      userId: request.userId,
      role: 'assistant',
      content: validated.content,
      category: 'general_health',
      isAutomatedResponse: true,
      provider: finalAiResponse.provider,
      model: finalAiResponse.model,
      sources: validated.sources,
      disclaimer: validated.disclaimer,
      emergency: noEmergency
    });

    yield {
      type: 'done',
      result: {
        conversationId: conversation.id,
        userMessage,
        assistantMessage,
        category: 'general_health',
        isAutomatedResponse: true,
        disclaimer: validated.disclaimer,
        sources: validated.sources,
        insufficientSources: validated.insufficientSources,
        emergency: noEmergency,
        provider: finalAiResponse.provider,
        model: finalAiResponse.model,
        usage: finalAiResponse.usage
      }
    };
  }
}
