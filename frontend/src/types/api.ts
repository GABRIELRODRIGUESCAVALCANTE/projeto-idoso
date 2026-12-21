export type UserRole = 'patient' | 'admin' | 'reviewer';

export interface PublicUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  createdAt: string;
}

export interface ConsentRecord {
  id: string;
  userId: string;
  termVersion: string;
  purpose: string;
  legalBasis: string;
  accepted: boolean;
  recordedAt: string;
}

export type MessageCategory = 'general_health' | 'personal_record' | 'emergency' | 'out_of_scope';

export interface SourceReference {
  documentId: string;
  title: string;
  source: string;
  version: string;
  category: string;
  reviewedBy: string;
  reviewedAt: string;
}

export interface EmergencyContact {
  service: string;
  number: string;
  description: string;
}

export interface EmergencyAssessment {
  isEmergency: boolean;
  severity: 'none' | 'medical_emergency' | 'mental_health_crisis';
  matchedSignals: string[];
  contacts: EmergencyContact[];
  immediateGuidance: string | null;
}

export interface StoredMessage {
  id: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  category: MessageCategory;
  isAutomatedResponse: boolean;
  provider: string | null;
  model: string | null;
  sources: SourceReference[];
  disclaimer: string | null;
  emergency: EmergencyAssessment | null;
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  userId: string;
  title: string;
  messageCount: number;
  retentionUntil: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationDetail extends ConversationSummary {
  messages: StoredMessage[];
}

export interface AIUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ChatTurnResult {
  conversationId: string;
  userMessage: StoredMessage;
  assistantMessage: StoredMessage;
  category: MessageCategory;
  isAutomatedResponse: boolean;
  disclaimer: string;
  sources: SourceReference[];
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
      sources: SourceReference[];
      emergency: EmergencyAssessment;
      provider: string | null;
      model: string | null;
    }
  | { type: 'delta'; delta: string }
  | { type: 'replace'; content: string; reason: string }
  | { type: 'done'; result: ChatTurnResult }
  | { type: 'error'; code: string; message: string; retryAfterMs?: number };

export interface AIStatusResponse {
  success: boolean;
  service: string;
  ai: {
    provider: string;
    configured: boolean;
    reachable: boolean;
    activeModel: string;
    activeModelAvailable: boolean | null;
    checkedAt: string;
    errorCode?: string;
  };
  database: {
    mode: 'postgres' | 'memory';
    connected: boolean;
  };
}

export interface PatientExam {
  id: string;
  userId: string;
  examName: string;
  performedAt: string;
  status: 'disponivel' | 'em_analise' | 'agendado';
  facility: string;
  summaryForPatient: string;
}

export interface PatientMedication {
  id: string;
  userId: string;
  medicationName: string;
  dosage: string;
  schedule: string;
  prescribedBy: string;
  active: boolean;
  startedAt: string;
}

export interface PatientAppointment {
  id: string;
  userId: string;
  specialty: string;
  professionalName: string;
  facility: string;
  appointmentAt: string;
  status: 'realizada' | 'agendada' | 'cancelada';
  notesForPatient: string;
}

export interface PatientRecordsBundle {
  exams: PatientExam[];
  medications: PatientMedication[];
  appointments: PatientAppointment[];
}

export interface AccountExportData {
  exportedAt: string;
  lgpdNotice: string;
  profile: PublicUser;
  consents: ConsentRecord[];
  conversations: ConversationDetail[];
  patientRecords: PatientRecordsBundle;
}

export interface KnowledgeDocumentSummary {
  id: string;
  title: string;
  source: string;
  category: string;
  version: string;
  reviewedBy: string;
  reviewedAt: string;
  contentSha256: string;
  isActive: boolean;
  chunkCount: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentFeedbackStat {
  documentId: string;
  title: string;
  helpfulCount: number;
  notHelpfulCount: number;
  totalCount: number;
  helpfulRate: number;
}

export interface AnswerFeedbackSummary {
  totalFeedback: number;
  helpfulCount: number;
  notHelpfulCount: number;
  helpfulRate: number | null;
  byDocument: DocumentFeedbackStat[];
}

export interface AdminUsageResponse {
  success: boolean;
  provider: {
    provider: string;
    defaultModel: string;
    fallbackProvider?: string | null;
    strictOutboundGuard: boolean;
  };
  usage: {
    windowRequestsLastMinute: number;
    windowTokensLastMinute: number;
    limits: {
      maxRequestsPerMinute: number;
      maxTokensPerMinute: number;
    };
    totals: {
      requests: number;
      succeeded: number;
      failed: number;
      rateLimited: number;
      aborted: number;
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
    };
    startedAt: string;
  };
  audit: {
    totalEvents: number;
    byOutcome: Record<'allowed' | 'denied' | 'blocked' | 'error', number>;
    byAction: Record<string, number>;
    recentEvents: Array<{
      id: string;
      action: string;
      resourceType: string;
      category: string | null;
      outcome: 'allowed' | 'denied' | 'blocked' | 'error';
      reasonCode: string | null;
      createdAt: string;
    }>;
  };
  feedback?: AnswerFeedbackSummary;
}
