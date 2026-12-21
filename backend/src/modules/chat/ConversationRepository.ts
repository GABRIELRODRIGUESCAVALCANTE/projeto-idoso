import crypto from 'node:crypto';
import type { Pool } from 'pg';
import type { ValidatedSourceReference } from '../../ai/AIResponseValidator.js';
import type { EmergencyAssessment } from '../../security/EmergencyDetector.js';

export type MessageCategory = 'general_health' | 'personal_record' | 'emergency' | 'out_of_scope';

export interface ConversationSummary {
  id: string;
  userId: string;
  title: string;
  messageCount: number;
  retentionUntil: string;
  createdAt: string;
  updatedAt: string;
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
  sources: ValidatedSourceReference[];
  disclaimer: string | null;
  emergency: EmergencyAssessment | null;
  createdAt: string;
}

export interface ConversationDetail extends ConversationSummary {
  messages: StoredMessage[];
}

export interface AppendMessageInput {
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  category: MessageCategory;
  isAutomatedResponse: boolean;
  provider?: string | null;
  model?: string | null;
  sources?: ValidatedSourceReference[];
  disclaimer?: string | null;
  emergency?: EmergencyAssessment | null;
}

export interface ConversationRepository {
  createConversation(input: {
    userId: string;
    title: string;
    retentionDays: number;
  }): Promise<ConversationSummary>;
  listByUser(userId: string, options?: { limit?: number; offset?: number }): Promise<ConversationSummary[]>;
  findDetailByIdForUser(conversationId: string, userId: string): Promise<ConversationDetail | null>;
  findMessageByIdForUser(messageId: string, userId: string): Promise<StoredMessage | null>;
  listDetailsByUser(userId: string): Promise<ConversationDetail[]>;
  appendMessage(input: AppendMessageInput): Promise<StoredMessage>;
  deleteForUser(conversationId: string, userId: string): Promise<boolean>;
  deleteAllForUser(userId: string): Promise<number>;
  purgeExpired(referenceDate?: Date): Promise<number>;
}

export class InMemoryConversationRepository implements ConversationRepository {
  private readonly conversations = new Map<string, ConversationSummary>();
  private readonly messages = new Map<string, StoredMessage[]>();

  async createConversation(input: {
    userId: string;
    title: string;
    retentionDays: number;
  }): Promise<ConversationSummary> {
    const now = new Date();
    const retentionUntil = new Date(now.getTime() + input.retentionDays * 86_400_000);
    const id = crypto.randomUUID();
    const conv: ConversationSummary = {
      id,
      userId: input.userId,
      title: input.title.trim().slice(0, 120) || 'Nova conversa de saúde',
      messageCount: 0,
      retentionUntil: retentionUntil.toISOString(),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    };
    this.conversations.set(id, conv);
    this.messages.set(id, []);
    return { ...conv };
  }

  async listByUser(
    userId: string,
    options: { limit?: number; offset?: number } = {}
  ): Promise<ConversationSummary[]> {
    const limit = Math.min(100, Math.max(1, options.limit ?? 30));
    const offset = Math.max(0, options.offset ?? 0);

    return [...this.conversations.values()]
      .filter((c) => c.userId === userId)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(offset, offset + limit)
      .map((c) => ({ ...c }));
  }

  async findDetailByIdForUser(
    conversationId: string,
    userId: string
  ): Promise<ConversationDetail | null> {
    const conv = this.conversations.get(conversationId);
    if (!conv || conv.userId !== userId) {
      return null;
    }

    const msgs = (this.messages.get(conversationId) ?? []).map((m) => ({
      ...m,
      sources: [...m.sources]
    }));

    return {
      ...conv,
      messages: msgs
    };
  }

  async findMessageByIdForUser(messageId: string, userId: string): Promise<StoredMessage | null> {
    for (const list of this.messages.values()) {
      const found = list.find((m) => m.id === messageId && m.userId === userId);
      if (found) {
        return { ...found, sources: [...found.sources] };
      }
    }
    return null;
  }

  async listDetailsByUser(userId: string): Promise<ConversationDetail[]> {
    const summaries = [...this.conversations.values()]
      .filter((c) => c.userId === userId)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

    return summaries.map((conv) => ({
      ...conv,
      messages: (this.messages.get(conv.id) ?? []).map((m) => ({
        ...m,
        sources: [...m.sources]
      }))
    }));
  }

  async appendMessage(input: AppendMessageInput): Promise<StoredMessage> {
    const conv = this.conversations.get(input.conversationId);
    if (!conv || conv.userId !== input.userId) {
      throw new Error('CONVERSATION_NOT_FOUND_OR_FORBIDDEN');
    }

    const nowIso = new Date().toISOString();
    const message: StoredMessage = {
      id: crypto.randomUUID(),
      conversationId: input.conversationId,
      userId: input.userId,
      role: input.role,
      content: input.content,
      category: input.category,
      isAutomatedResponse: input.isAutomatedResponse,
      provider: input.provider ?? null,
      model: input.model ?? null,
      sources: input.sources ? [...input.sources] : [],
      disclaimer: input.disclaimer ?? null,
      emergency: input.emergency ?? null,
      createdAt: nowIso
    };

    const list = this.messages.get(input.conversationId) ?? [];
    list.push(message);
    this.messages.set(input.conversationId, list);

    conv.messageCount = list.length;
    conv.updatedAt = nowIso;

    return { ...message };
  }

  async deleteForUser(conversationId: string, userId: string): Promise<boolean> {
    const conv = this.conversations.get(conversationId);
    if (!conv || conv.userId !== userId) {
      return false;
    }
    this.conversations.delete(conversationId);
    this.messages.delete(conversationId);
    return true;
  }

  async deleteAllForUser(userId: string): Promise<number> {
    let deleted = 0;
    for (const [id, conv] of this.conversations.entries()) {
      if (conv.userId === userId) {
        this.conversations.delete(id);
        this.messages.delete(id);
        deleted += 1;
      }
    }
    return deleted;
  }

  async purgeExpired(referenceDate = new Date()): Promise<number> {
    const cutoff = referenceDate.getTime();
    let deleted = 0;
    for (const [id, conv] of this.conversations.entries()) {
      if (Date.parse(conv.retentionUntil) <= cutoff) {
        this.conversations.delete(id);
        this.messages.delete(id);
        deleted += 1;
      }
    }
    return deleted;
  }
}

export class PostgresConversationRepository implements ConversationRepository {
  constructor(private readonly pool: Pool) {}

  async createConversation(input: {
    userId: string;
    title: string;
    retentionDays: number;
  }): Promise<ConversationSummary> {
    const id = crypto.randomUUID();
    const retentionUntil = new Date(Date.now() + input.retentionDays * 86_400_000);
    const title = input.title.trim().slice(0, 120) || 'Nova conversa de saúde';

    const res = await this.pool.query<{
      id: string;
      user_id: string;
      title: string;
      retention_until: Date;
      created_at: Date;
      updated_at: Date;
    }>(
      `INSERT INTO conversations (id, user_id, title, retention_until)
       VALUES ($1, $2, $3, $4)
       RETURNING id, user_id, title, retention_until, created_at, updated_at`,
      [id, input.userId, title, retentionUntil]
    );

    const row = res.rows[0]!;
    return {
      id: row.id,
      userId: row.user_id,
      title: row.title,
      messageCount: 0,
      retentionUntil: row.retention_until.toISOString(),
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString()
    };
  }

  async listByUser(
    userId: string,
    options: { limit?: number; offset?: number } = {}
  ): Promise<ConversationSummary[]> {
    const limit = Math.min(100, Math.max(1, options.limit ?? 30));
    const offset = Math.max(0, options.offset ?? 0);

    const res = await this.pool.query<{
      id: string;
      user_id: string;
      title: string;
      message_count: string;
      retention_until: Date;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT
         c.id,
         c.user_id,
         c.title,
         COUNT(m.id)::text AS message_count,
         c.retention_until,
         c.created_at,
         c.updated_at
       FROM conversations c
       LEFT JOIN messages m ON m.conversation_id = c.id
       WHERE c.user_id = $1
       GROUP BY c.id
       ORDER BY c.updated_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset]
    );

    return res.rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      title: row.title,
      messageCount: Number.parseInt(row.message_count, 10) || 0,
      retentionUntil: row.retention_until.toISOString(),
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString()
    }));
  }

  async findDetailByIdForUser(
    conversationId: string,
    userId: string
  ): Promise<ConversationDetail | null> {
    const convRes = await this.pool.query<{
      id: string;
      user_id: string;
      title: string;
      retention_until: Date;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, user_id, title, retention_until, created_at, updated_at
       FROM conversations
       WHERE id = $1 AND user_id = $2`,
      [conversationId, userId]
    );

    const conv = convRes.rows[0];
    if (!conv) return null;

    const msgRes = await this.pool.query<{
      id: string;
      conversation_id: string;
      user_id: string;
      role: 'user' | 'assistant';
      content: string;
      category: MessageCategory;
      is_automated_response: boolean;
      provider: string | null;
      model: string | null;
      sources_json: ValidatedSourceReference[];
      disclaimer: string | null;
      emergency_json: EmergencyAssessment | null;
      created_at: Date;
    }>(
      `SELECT
         id, conversation_id, user_id, role, content, category,
         is_automated_response, provider, model, sources_json,
         disclaimer, emergency_json, created_at
       FROM messages
       WHERE conversation_id = $1 AND user_id = $2
       ORDER BY created_at ASC`,
      [conversationId, userId]
    );

    const messages: StoredMessage[] = msgRes.rows.map((row) => ({
      id: row.id,
      conversationId: row.conversation_id,
      userId: row.user_id,
      role: row.role,
      content: row.content,
      category: row.category,
      isAutomatedResponse: row.is_automated_response,
      provider: row.provider,
      model: row.model,
      sources: Array.isArray(row.sources_json) ? row.sources_json : [],
      disclaimer: row.disclaimer,
      emergency: row.emergency_json,
      createdAt: row.created_at.toISOString()
    }));

    return {
      id: conv.id,
      userId: conv.user_id,
      title: conv.title,
      messageCount: messages.length,
      retentionUntil: conv.retention_until.toISOString(),
      createdAt: conv.created_at.toISOString(),
      updatedAt: conv.updated_at.toISOString(),
      messages
    };
  }

  async findMessageByIdForUser(messageId: string, userId: string): Promise<StoredMessage | null> {
    const res = await this.pool.query<{
      id: string;
      conversation_id: string;
      user_id: string;
      role: 'user' | 'assistant';
      content: string;
      category: MessageCategory;
      is_automated_response: boolean;
      provider: string | null;
      model: string | null;
      sources_json: ValidatedSourceReference[];
      disclaimer: string | null;
      emergency_json: EmergencyAssessment | null;
      created_at: Date;
    }>(
      `SELECT
         id, conversation_id, user_id, role, content, category,
         is_automated_response, provider, model, sources_json,
         disclaimer, emergency_json, created_at
       FROM messages
       WHERE id = $1 AND user_id = $2
       LIMIT 1`,
      [messageId, userId]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      conversationId: row.conversation_id,
      userId: row.user_id,
      role: row.role,
      content: row.content,
      category: row.category,
      isAutomatedResponse: row.is_automated_response,
      provider: row.provider,
      model: row.model,
      sources: Array.isArray(row.sources_json) ? row.sources_json : [],
      disclaimer: row.disclaimer,
      emergency: row.emergency_json,
      createdAt: row.created_at.toISOString()
    };
  }

  async listDetailsByUser(userId: string): Promise<ConversationDetail[]> {
    const convRes = await this.pool.query<{ id: string }>(
      `SELECT id
       FROM conversations
       WHERE user_id = $1
       ORDER BY updated_at DESC`,
      [userId]
    );

    const results: ConversationDetail[] = [];
    for (const row of convRes.rows) {
      const detail = await this.findDetailByIdForUser(row.id, userId);
      if (detail) results.push(detail);
    }
    return results;
  }

  async appendMessage(input: AppendMessageInput): Promise<StoredMessage> {
    const id = crypto.randomUUID();
    const res = await this.pool.query<{
      id: string;
      conversation_id: string;
      user_id: string;
      role: 'user' | 'assistant';
      content: string;
      category: MessageCategory;
      is_automated_response: boolean;
      provider: string | null;
      model: string | null;
      sources_json: ValidatedSourceReference[];
      disclaimer: string | null;
      emergency_json: EmergencyAssessment | null;
      created_at: Date;
    }>(
      `WITH ownership AS (
         UPDATE conversations
         SET updated_at = NOW()
         WHERE id = $2 AND user_id = $3
         RETURNING id
       )
       INSERT INTO messages (
         id, conversation_id, user_id, role, content, category,
         is_automated_response, provider, model, sources_json,
         disclaimer, emergency_json
       )
       SELECT
         $1, o.id, $3, $4, $5, $6,
         $7, $8, $9, $10::jsonb,
         $11, $12::jsonb
       FROM ownership o
       RETURNING
         id, conversation_id, user_id, role, content, category,
         is_automated_response, provider, model, sources_json,
         disclaimer, emergency_json, created_at`,
      [
        id,
        input.conversationId,
        input.userId,
        input.role,
        input.content,
        input.category,
        input.isAutomatedResponse,
        input.provider ?? null,
        input.model ?? null,
        JSON.stringify(input.sources ?? []),
        input.disclaimer ?? null,
        input.emergency ? JSON.stringify(input.emergency) : null
      ]
    );

    const row = res.rows[0];
    if (!row) {
      throw new Error('CONVERSATION_NOT_FOUND_OR_FORBIDDEN');
    }

    return {
      id: row.id,
      conversationId: row.conversation_id,
      userId: row.user_id,
      role: row.role,
      content: row.content,
      category: row.category,
      isAutomatedResponse: row.is_automated_response,
      provider: row.provider,
      model: row.model,
      sources: Array.isArray(row.sources_json) ? row.sources_json : [],
      disclaimer: row.disclaimer,
      emergency: row.emergency_json,
      createdAt: row.created_at.toISOString()
    };
  }

  async deleteForUser(conversationId: string, userId: string): Promise<boolean> {
    const res = await this.pool.query(
      'DELETE FROM conversations WHERE id = $1 AND user_id = $2',
      [conversationId, userId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async deleteAllForUser(userId: string): Promise<number> {
    const res = await this.pool.query('DELETE FROM conversations WHERE user_id = $1', [userId]);
    return res.rowCount ?? 0;
  }

  async purgeExpired(referenceDate = new Date()): Promise<number> {
    const res = await this.pool.query(
      'DELETE FROM conversations WHERE retention_until <= $1',
      [referenceDate]
    );
    return res.rowCount ?? 0;
  }
}
