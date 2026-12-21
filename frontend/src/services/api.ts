import type {
  AccountExportData,
  AdminUsageResponse,
  AIStatusResponse,
  ChatStreamEvent,
  ConsentRecord,
  ConversationDetail,
  ConversationSummary,
  KnowledgeDocumentSummary,
  PatientAppointment,
  PatientExam,
  PatientMedication,
  PatientRecordsBundle,
  PublicUser
} from '../types/api';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryAfterMs?: number
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let currentCsrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  currentCsrfToken = token;
}

async function requestJson<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    formData?: FormData;
    signal?: AbortSignal;
  } = {}
): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {};

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (method !== 'GET' && currentCsrfToken) {
    headers['X-CSRF-Token'] = currentCsrfToken;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'include',
      headers,
      body: options.formData
        ? options.formData
        : options.body !== undefined
          ? JSON.stringify(options.body)
          : undefined,
      signal: options.signal
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(499, 'ABORTED', 'A solicitação foi cancelada.');
    }
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Não foi possível conectar ao servidor de saúde. Verifique sua internet ou se o backend está ativo.'
    );
  }

  const retryHeader = response.headers.get('retry-after');
  const retryHeaderMs = retryHeader && !Number.isNaN(Number(retryHeader))
    ? Number(retryHeader) * 1000
    : undefined;

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      typeof data.code === 'string' ? data.code : response.status === 429 ? 'RATE_LIMIT' : 'API_ERROR',
      typeof data.error === 'string'
        ? data.error
        : response.status === 429
          ? 'Limite de requisições atingido. Aguarde alguns instantes e tente novamente.'
          : 'Não foi possível concluir sua solicitação agora.',
      typeof data.retryAfterMs === 'number' ? data.retryAfterMs : retryHeaderMs
    );
  }

  return data as T;
}

export const api = {
  getStatus(): Promise<AIStatusResponse> {
    return requestJson<AIStatusResponse>('/api/ai/status');
  },

  async getMe(): Promise<{ user: PublicUser; csrfToken: string; consent: ConsentRecord | null }> {
    const res = await requestJson<{
      success: boolean;
      user: PublicUser;
      csrfToken: string;
      consent: ConsentRecord | null;
    }>('/api/auth/me');
    setCsrfToken(res.csrfToken);
    return { user: res.user, csrfToken: res.csrfToken, consent: res.consent };
  },

  async login(payload: {
    email: string;
    password: string;
  }): Promise<{ user: PublicUser; csrfToken: string }> {
    const res = await requestJson<{ success: boolean; user: PublicUser; csrfToken: string }>(
      '/api/auth/login',
      { method: 'POST', body: payload }
    );
    setCsrfToken(res.csrfToken);
    return { user: res.user, csrfToken: res.csrfToken };
  },

  async register(payload: {
    email: string;
    fullName: string;
    password: string;
  }): Promise<{ user: PublicUser; csrfToken: string }> {
    const res = await requestJson<{ success: boolean; user: PublicUser; csrfToken: string }>(
      '/api/auth/register',
      { method: 'POST', body: payload }
    );
    setCsrfToken(res.csrfToken);
    return { user: res.user, csrfToken: res.csrfToken };
  },

  async logout(): Promise<void> {
    try {
      await requestJson<{ success: boolean }>('/api/auth/logout', { method: 'POST' });
    } finally {
      setCsrfToken(null);
    }
  },

  async recordConsent(accepted: boolean): Promise<ConsentRecord> {
    const res = await requestJson<{ success: boolean; consent: ConsentRecord }>(
      '/api/auth/consent',
      {
        method: 'POST',
        body: {
          termVersion: '2.0.0',
          purpose:
            'Uso educativo do Assistente Virtual de Saúde (Categoria A via IA com fontes revisadas; Categoria B restrita ao banco protegido)',
          legalBasis: 'LGPD Art. 7º, I e Art. 11, I — Consentimento específico do titular',
          accepted
        }
      }
    );
    return res.consent;
  },

  async listConversations(): Promise<ConversationSummary[]> {
    const res = await requestJson<{ success: boolean; conversations: ConversationSummary[] }>(
      '/api/ai/conversations'
    );
    return res.conversations;
  },

  async getConversation(id: string): Promise<ConversationDetail> {
    const res = await requestJson<{ success: boolean; conversation: ConversationDetail }>(
      `/api/ai/conversations/${id}`
    );
    return res.conversation;
  },

  async deleteConversation(id: string): Promise<void> {
    await requestJson<{ success: boolean }>(`/api/ai/conversations/${id}`, { method: 'DELETE' });
  },

  async submitMessageFeedback(messageId: string, helpful: boolean): Promise<void> {
    await requestJson<{ success: boolean }>(`/api/ai/messages/${messageId}/feedback`, {
      method: 'POST',
      body: { helpful }
    });
  },

  async getPatientRecords(): Promise<{ privacyNote: string; records: PatientRecordsBundle }> {
    const res = await requestJson<{
      success: boolean;
      privacyNote: string;
      records: PatientRecordsBundle;
    }>('/api/patient/records');
    return { privacyNote: res.privacyNote, records: res.records };
  },

  async createPatientExam(payload: {
    examName: string;
    performedAt: string;
    status: 'disponivel' | 'em_analise' | 'agendado';
    facility: string;
    summaryForPatient: string;
  }): Promise<PatientExam> {
    const res = await requestJson<{ success: boolean; exam: PatientExam }>(
      '/api/patient/records/exams',
      { method: 'POST', body: payload }
    );
    return res.exam;
  },

  async updatePatientExam(
    id: string,
    patch: Partial<{
      examName: string;
      performedAt: string;
      status: 'disponivel' | 'em_analise' | 'agendado';
      facility: string;
      summaryForPatient: string;
    }>
  ): Promise<PatientExam> {
    const res = await requestJson<{ success: boolean; exam: PatientExam }>(
      `/api/patient/records/exams/${id}`,
      { method: 'PATCH', body: patch }
    );
    return res.exam;
  },

  async deletePatientExam(id: string): Promise<void> {
    await requestJson<{ success: boolean }>(`/api/patient/records/exams/${id}`, {
      method: 'DELETE'
    });
  },

  async createPatientMedication(payload: {
    medicationName: string;
    dosage: string;
    schedule: string;
    prescribedBy: string;
    active?: boolean;
    startedAt: string;
  }): Promise<PatientMedication> {
    const res = await requestJson<{ success: boolean; medication: PatientMedication }>(
      '/api/patient/records/medications',
      { method: 'POST', body: payload }
    );
    return res.medication;
  },

  async updatePatientMedication(
    id: string,
    patch: Partial<{
      medicationName: string;
      dosage: string;
      schedule: string;
      prescribedBy: string;
      active: boolean;
      startedAt: string;
    }>
  ): Promise<PatientMedication> {
    const res = await requestJson<{ success: boolean; medication: PatientMedication }>(
      `/api/patient/records/medications/${id}`,
      { method: 'PATCH', body: patch }
    );
    return res.medication;
  },

  async deletePatientMedication(id: string): Promise<void> {
    await requestJson<{ success: boolean }>(`/api/patient/records/medications/${id}`, {
      method: 'DELETE'
    });
  },

  async createPatientAppointment(payload: {
    specialty: string;
    professionalName: string;
    facility: string;
    appointmentAt: string;
    status: 'realizada' | 'agendada' | 'cancelada';
    notesForPatient: string;
  }): Promise<PatientAppointment> {
    const res = await requestJson<{ success: boolean; appointment: PatientAppointment }>(
      '/api/patient/records/appointments',
      { method: 'POST', body: payload }
    );
    return res.appointment;
  },

  async updatePatientAppointment(
    id: string,
    patch: Partial<{
      specialty: string;
      professionalName: string;
      facility: string;
      appointmentAt: string;
      status: 'realizada' | 'agendada' | 'cancelada';
      notesForPatient: string;
    }>
  ): Promise<PatientAppointment> {
    const res = await requestJson<{ success: boolean; appointment: PatientAppointment }>(
      `/api/patient/records/appointments/${id}`,
      { method: 'PATCH', body: patch }
    );
    return res.appointment;
  },

  async deletePatientAppointment(id: string): Promise<void> {
    await requestJson<{ success: boolean }>(`/api/patient/records/appointments/${id}`, {
      method: 'DELETE'
    });
  },

  async exportAccountData(): Promise<AccountExportData> {
    const res = await requestJson<{ success: boolean; export: AccountExportData }>(
      '/api/account/export'
    );
    return res.export;
  },

  async deleteAccount(password: string): Promise<void> {
    await requestJson<{ success: boolean; message: string }>('/api/account', {
      method: 'DELETE',
      body: { password }
    });
    setCsrfToken(null);
  },

  async listKnowledgeDocuments(): Promise<KnowledgeDocumentSummary[]> {
    const res = await requestJson<{ success: boolean; documents: KnowledgeDocumentSummary[] }>(
      '/api/knowledge/documents?includeInactive=true'
    );
    return res.documents;
  },

  async createKnowledgeDocumentJson(payload: {
    title: string;
    source: string;
    category: string;
    version: string;
    reviewedBy: string;
    reviewedAt: string;
    content: string;
  }): Promise<KnowledgeDocumentSummary> {
    const res = await requestJson<{ success: boolean; document: KnowledgeDocumentSummary }>(
      '/api/knowledge/documents',
      { method: 'POST', body: payload }
    );
    return res.document;
  },

  async createKnowledgeDocumentFile(formData: FormData): Promise<KnowledgeDocumentSummary> {
    const res = await requestJson<{ success: boolean; document: KnowledgeDocumentSummary }>(
      '/api/knowledge/documents',
      { method: 'POST', formData }
    );
    return res.document;
  },

  async updateKnowledgeDocument(
    id: string,
    patch: Partial<{
      title: string;
      source: string;
      category: string;
      version: string;
      reviewedBy: string;
      reviewedAt: string;
      isActive: boolean;
      content: string;
    }>
  ): Promise<KnowledgeDocumentSummary> {
    const res = await requestJson<{ success: boolean; document: KnowledgeDocumentSummary }>(
      `/api/knowledge/documents/${id}`,
      { method: 'PATCH', body: patch }
    );
    return res.document;
  },

  async deleteKnowledgeDocument(id: string): Promise<void> {
    await requestJson<{ success: boolean }>(`/api/knowledge/documents/${id}`, {
      method: 'DELETE'
    });
  },

  getAdminUsage(): Promise<AdminUsageResponse> {
    return requestJson<AdminUsageResponse>('/api/ai/admin/usage');
  },

  purgeExpiredConversations(): Promise<{ purgedConversations: number }> {
    return requestJson<{ success: boolean; purgedConversations: number }>(
      '/api/ai/admin/retention/purge',
      { method: 'POST' }
    );
  },

  /**
   * Consome streaming SSE de POST /api/ai/chat/stream com cancelamento real por AbortSignal.
   */
  async streamChatMessage(
    payload: { message: string; conversationId?: string },
    handlers: {
      onEvent: (event: ChatStreamEvent) => void;
      signal: AbortSignal;
    }
  ): Promise<void> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream'
    };
    if (currentCsrfToken) {
      headers['X-CSRF-Token'] = currentCsrfToken;
    }

    let response: Response;
    try {
      response = await fetch('/api/ai/chat/stream', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify(payload),
        signal: handlers.signal
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new ApiError(499, 'ABORTED', 'Geração cancelada pelo usuário.');
      }
      throw new ApiError(
        0,
        'NETWORK_ERROR',
        'Não foi possível conectar ao assistente. Verifique sua conexão e tente novamente.'
      );
    }

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      const retryHeader = response.headers.get('retry-after');
      const retryAfterMs =
        typeof data.retryAfterMs === 'number'
          ? data.retryAfterMs
          : retryHeader && !Number.isNaN(Number(retryHeader))
            ? Number(retryHeader) * 1000
            : undefined;
      throw new ApiError(
        response.status,
        typeof data.code === 'string'
          ? data.code
          : response.status === 429
            ? 'RATE_LIMIT'
            : 'STREAM_ERROR',
        typeof data.error === 'string'
          ? data.error
          : response.status === 429
            ? 'Limite de requisições atingido. Aguarde alguns instantes e tente novamente.'
            : 'O assistente está temporariamente indisponível. Tente novamente em instantes.',
        retryAfterMs
      );
    }

    if (!response.body) {
      throw new ApiError(502, 'EMPTY_STREAM', 'O servidor não retornou fluxo de resposta.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const rawBlocks = buffer.split('\n\n');
        buffer = rawBlocks.pop() ?? '';

        for (const block of rawBlocks) {
          const lines = block.split('\n');
          let eventName = 'message';
          const dataLines: string[] = [];

          for (const line of lines) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }

          if (dataLines.length === 0) continue;
          const rawJson = dataLines.join('\n');
          try {
            const parsed = JSON.parse(rawJson) as Record<string, unknown>;
            if (eventName === 'error') {
              handlers.onEvent({
                type: 'error',
                code: String(parsed.code ?? 'STREAM_ERROR'),
                message: String(parsed.message ?? 'Erro durante a geração da resposta.'),
                retryAfterMs:
                  typeof parsed.retryAfterMs === 'number' ? parsed.retryAfterMs : undefined
              });
            } else {
              handlers.onEvent(parsed as unknown as ChatStreamEvent);
            }
          } catch {
            // Ignora linhas SSE parciais/comentários
          }
        }
      }
    } catch (err) {
      if (handlers.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw new ApiError(499, 'ABORTED', 'Geração cancelada pelo usuário.');
      }
      throw err;
    } finally {
      reader.releaseLock();
    }
  }
};
