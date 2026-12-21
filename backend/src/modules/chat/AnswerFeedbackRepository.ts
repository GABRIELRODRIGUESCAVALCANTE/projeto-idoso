import crypto from 'node:crypto';
import type { Pool } from 'pg';

export interface AnswerFeedbackRecord {
  id: string;
  messageId: string;
  userId: string;
  helpful: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackSourceDocRef {
  documentId: string;
  title: string;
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

export interface AnswerFeedbackRepository {
  upsertFeedback(input: {
    messageId: string;
    userId: string;
    helpful: boolean;
    sources?: FeedbackSourceDocRef[];
  }): Promise<AnswerFeedbackRecord>;
  getSummary(): Promise<AnswerFeedbackSummary>;
  deleteAllForUser(userId: string): Promise<void>;
}

interface StoredMemoryFeedback {
  record: AnswerFeedbackRecord;
  sources: FeedbackSourceDocRef[];
}

export class InMemoryAnswerFeedbackRepository implements AnswerFeedbackRepository {
  private readonly items = new Map<string, StoredMemoryFeedback>();

  private key(messageId: string, userId: string): string {
    return `${messageId}:${userId}`;
  }

  async upsertFeedback(input: {
    messageId: string;
    userId: string;
    helpful: boolean;
    sources?: FeedbackSourceDocRef[];
  }): Promise<AnswerFeedbackRecord> {
    const k = this.key(input.messageId, input.userId);
    const nowIso = new Date().toISOString();
    const existing = this.items.get(k);

    if (existing) {
      existing.record.helpful = input.helpful;
      existing.record.updatedAt = nowIso;
      if (input.sources && input.sources.length > 0) {
        existing.sources = [...input.sources];
      }
      return { ...existing.record };
    }

    const record: AnswerFeedbackRecord = {
      id: crypto.randomUUID(),
      messageId: input.messageId,
      userId: input.userId,
      helpful: input.helpful,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    this.items.set(k, {
      record,
      sources: input.sources ? [...input.sources] : []
    });
    return { ...record };
  }

  async getSummary(): Promise<AnswerFeedbackSummary> {
    let helpfulCount = 0;
    let notHelpfulCount = 0;
    const byDocMap = new Map<
      string,
      { documentId: string; title: string; helpfulCount: number; notHelpfulCount: number }
    >();

    for (const entry of this.items.values()) {
      if (entry.record.helpful) helpfulCount += 1;
      else notHelpfulCount += 1;

      const seenDocIds = new Set<string>();
      for (const src of entry.sources) {
        if (seenDocIds.has(src.documentId)) continue;
        seenDocIds.add(src.documentId);
        const current = byDocMap.get(src.documentId) ?? {
          documentId: src.documentId,
          title: src.title,
          helpfulCount: 0,
          notHelpfulCount: 0
        };
        if (entry.record.helpful) current.helpfulCount += 1;
        else current.notHelpfulCount += 1;
        byDocMap.set(src.documentId, current);
      }
    }

    const totalFeedback = helpfulCount + notHelpfulCount;
    const byDocument: DocumentFeedbackStat[] = [...byDocMap.values()]
      .map((item) => {
        const totalCount = item.helpfulCount + item.notHelpfulCount;
        return {
          ...item,
          totalCount,
          helpfulRate: totalCount > 0 ? Math.round((item.helpfulCount / totalCount) * 100) : 0
        };
      })
      .sort((a, b) => b.totalCount - a.totalCount || a.helpfulRate - b.helpfulRate);

    return {
      totalFeedback,
      helpfulCount,
      notHelpfulCount,
      helpfulRate: totalFeedback > 0 ? Math.round((helpfulCount / totalFeedback) * 100) : null,
      byDocument
    };
  }

  async deleteAllForUser(userId: string): Promise<void> {
    for (const [k, entry] of this.items.entries()) {
      if (entry.record.userId === userId) {
        this.items.delete(k);
      }
    }
  }
}

export class PostgresAnswerFeedbackRepository implements AnswerFeedbackRepository {
  constructor(private readonly pool: Pool) {}

  async upsertFeedback(input: {
    messageId: string;
    userId: string;
    helpful: boolean;
  }): Promise<AnswerFeedbackRecord> {
    const id = crypto.randomUUID();
    const res = await this.pool.query<{
      id: string;
      message_id: string;
      user_id: string;
      helpful: boolean;
      created_at: Date;
      updated_at: Date;
    }>(
      `INSERT INTO answer_feedback (id, message_id, user_id, helpful)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (message_id, user_id)
       DO UPDATE SET helpful = EXCLUDED.helpful, updated_at = NOW()
       RETURNING id, message_id, user_id, helpful, created_at, updated_at`,
      [id, input.messageId, input.userId, input.helpful]
    );
    const row = res.rows[0]!;
    return {
      id: row.id,
      messageId: row.message_id,
      userId: row.user_id,
      helpful: row.helpful,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString()
    };
  }

  async getSummary(): Promise<AnswerFeedbackSummary> {
    const [totalsRes, docsRes] = await Promise.all([
      this.pool.query<{ helpful_count: string; not_helpful_count: string }>(
        `SELECT
           COUNT(*) FILTER (WHERE helpful = TRUE)::text AS helpful_count,
           COUNT(*) FILTER (WHERE helpful = FALSE)::text AS not_helpful_count
         FROM answer_feedback`
      ),
      this.pool.query<{
        document_id: string;
        title: string;
        helpful_count: string;
        not_helpful_count: string;
      }>(
        `SELECT
           src->>'documentId' AS document_id,
           MAX(src->>'title') AS title,
           COUNT(*) FILTER (WHERE f.helpful = TRUE)::text AS helpful_count,
           COUNT(*) FILTER (WHERE f.helpful = FALSE)::text AS not_helpful_count
         FROM answer_feedback f
         INNER JOIN messages m ON m.id = f.message_id
         CROSS JOIN LATERAL jsonb_array_elements(m.sources_json) AS src
         WHERE src->>'documentId' IS NOT NULL
         GROUP BY src->>'documentId'
         ORDER BY COUNT(*) DESC, (COUNT(*) FILTER (WHERE f.helpful = TRUE)::float / GREATEST(COUNT(*), 1)) ASC
         LIMIT 25`
      )
    ]);

    const helpfulCount = Number.parseInt(totalsRes.rows[0]?.helpful_count ?? '0', 10) || 0;
    const notHelpfulCount = Number.parseInt(totalsRes.rows[0]?.not_helpful_count ?? '0', 10) || 0;
    const totalFeedback = helpfulCount + notHelpfulCount;

    const byDocument: DocumentFeedbackStat[] = docsRes.rows.map((row) => {
      const h = Number.parseInt(row.helpful_count, 10) || 0;
      const nh = Number.parseInt(row.not_helpful_count, 10) || 0;
      const totalCount = h + nh;
      return {
        documentId: row.document_id,
        title: row.title || row.document_id,
        helpfulCount: h,
        notHelpfulCount: nh,
        totalCount,
        helpfulRate: totalCount > 0 ? Math.round((h / totalCount) * 100) : 0
      };
    });

    return {
      totalFeedback,
      helpfulCount,
      notHelpfulCount,
      helpfulRate: totalFeedback > 0 ? Math.round((helpfulCount / totalFeedback) * 100) : null,
      byDocument
    };
  }

  async deleteAllForUser(userId: string): Promise<void> {
    await this.pool.query('DELETE FROM answer_feedback WHERE user_id = $1', [userId]);
  }
}
