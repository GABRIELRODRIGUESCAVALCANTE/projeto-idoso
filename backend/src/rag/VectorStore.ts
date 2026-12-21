import crypto from 'node:crypto';
import type { Pool } from 'pg';
import type { RetrievedSourceChunk } from '../ai/PromptManager.js';
import {
  cosineSimilarity,
  formatPgVector,
  normalizePortugueseTokens
} from './EmbeddingProvider.js';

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

export interface KnowledgeDocumentDetail extends KnowledgeDocumentSummary {
  rawText: string;
}

export interface ChunkInsertInput {
  chunkIndex: number;
  content: string;
  tokenEstimate: number;
  embedding: number[];
}

export interface CreateKnowledgeDocumentInput {
  title: string;
  source: string;
  category: string;
  version: string;
  reviewedBy: string;
  reviewedAt: string;
  contentSha256: string;
  rawText: string;
  isActive?: boolean;
  createdBy?: string | null;
  chunks: ChunkInsertInput[];
}

export interface UpdateKnowledgeDocumentInput {
  title?: string;
  source?: string;
  category?: string;
  version?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  isActive?: boolean;
  rawText?: string;
  contentSha256?: string;
  chunks?: ChunkInsertInput[];
}

export interface VectorSearchParams {
  queryText: string;
  queryEmbedding: number[];
  topK: number;
  minSimilarity: number;
  category?: string;
}

export interface VectorStore {
  createDocument(input: CreateKnowledgeDocumentInput): Promise<KnowledgeDocumentSummary>;
  listDocuments(options?: {
    category?: string;
    includeInactive?: boolean;
  }): Promise<KnowledgeDocumentSummary[]>;
  findDocumentById(id: string): Promise<KnowledgeDocumentDetail | null>;
  updateDocument(
    id: string,
    patch: UpdateKnowledgeDocumentInput
  ): Promise<KnowledgeDocumentSummary | null>;
  deleteDocument(id: string): Promise<boolean>;
  searchSimilar(params: VectorSearchParams): Promise<RetrievedSourceChunk[]>;
}

function lexicalOverlapScore(queryText: string, chunkText: string, titleText: string): number {
  const queryTokens = new Set(normalizePortugueseTokens(queryText));
  if (queryTokens.size === 0) return 0;

  const targetTokens = new Set(normalizePortugueseTokens(`${titleText} ${chunkText}`));
  let matches = 0;
  for (const token of queryTokens) {
    if (targetTokens.has(token)) {
      matches += 1;
    } else if (token.length >= 5) {
      const stem = token.slice(0, 5);
      for (const target of targetTokens) {
        if (target.startsWith(stem)) {
          matches += 0.7;
          break;
        }
      }
    }
  }
  return Math.min(1, matches / queryTokens.size);
}

interface StoredChunkInMemory {
  id: string;
  documentId: string;
  chunkIndex: number;
  content: string;
  tokenEstimate: number;
  embedding: number[];
}

export class InMemoryVectorStore implements VectorStore {
  private readonly documents = new Map<string, KnowledgeDocumentDetail>();
  private readonly chunksByDoc = new Map<string, StoredChunkInMemory[]>();

  async createDocument(input: CreateKnowledgeDocumentInput): Promise<KnowledgeDocumentSummary> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    const doc: KnowledgeDocumentDetail = {
      id,
      title: input.title,
      source: input.source,
      category: input.category,
      version: input.version,
      reviewedBy: input.reviewedBy,
      reviewedAt: input.reviewedAt,
      contentSha256: input.contentSha256,
      rawText: input.rawText,
      isActive: input.isActive ?? true,
      chunkCount: input.chunks.length,
      createdBy: input.createdBy ?? null,
      createdAt: now,
      updatedAt: now
    };

    const chunks: StoredChunkInMemory[] = input.chunks.map((c) => ({
      id: crypto.randomUUID(),
      documentId: id,
      chunkIndex: c.chunkIndex,
      content: c.content,
      tokenEstimate: c.tokenEstimate,
      embedding: [...c.embedding]
    }));

    this.documents.set(id, doc);
    this.chunksByDoc.set(id, chunks);

    return this.toSummary(doc);
  }

  async listDocuments(
    options: { category?: string; includeInactive?: boolean } = {}
  ): Promise<KnowledgeDocumentSummary[]> {
    const includeInactive = options.includeInactive ?? true;
    return [...this.documents.values()]
      .filter((doc) => {
        if (!includeInactive && !doc.isActive) return false;
        if (options.category && doc.category !== options.category) return false;
        return true;
      })
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .map((doc) => this.toSummary(doc));
  }

  async findDocumentById(id: string): Promise<KnowledgeDocumentDetail | null> {
    const doc = this.documents.get(id);
    return doc ? { ...doc } : null;
  }

  async updateDocument(
    id: string,
    patch: UpdateKnowledgeDocumentInput
  ): Promise<KnowledgeDocumentSummary | null> {
    const existing = this.documents.get(id);
    if (!existing) return null;

    const updated: KnowledgeDocumentDetail = {
      ...existing,
      title: patch.title ?? existing.title,
      source: patch.source ?? existing.source,
      category: patch.category ?? existing.category,
      version: patch.version ?? existing.version,
      reviewedBy: patch.reviewedBy ?? existing.reviewedBy,
      reviewedAt: patch.reviewedAt ?? existing.reviewedAt,
      isActive: patch.isActive ?? existing.isActive,
      rawText: patch.rawText ?? existing.rawText,
      contentSha256: patch.contentSha256 ?? existing.contentSha256,
      chunkCount: patch.chunks ? patch.chunks.length : existing.chunkCount,
      updatedAt: new Date().toISOString()
    };

    this.documents.set(id, updated);

    if (patch.chunks) {
      this.chunksByDoc.set(
        id,
        patch.chunks.map((c) => ({
          id: crypto.randomUUID(),
          documentId: id,
          chunkIndex: c.chunkIndex,
          content: c.content,
          tokenEstimate: c.tokenEstimate,
          embedding: [...c.embedding]
        }))
      );
    }

    return this.toSummary(updated);
  }

  async deleteDocument(id: string): Promise<boolean> {
    const existed = this.documents.delete(id);
    this.chunksByDoc.delete(id);
    return existed;
  }

  async searchSimilar(params: VectorSearchParams): Promise<RetrievedSourceChunk[]> {
    const scored: Array<{ score: number; chunk: RetrievedSourceChunk }> = [];

    for (const doc of this.documents.values()) {
      if (!doc.isActive) continue;
      if (params.category && doc.category !== params.category) continue;

      const chunks = this.chunksByDoc.get(doc.id) ?? [];
      for (const chunk of chunks) {
        const vectorScore = Math.max(0, cosineSimilarity(params.queryEmbedding, chunk.embedding));
        const lexicalScore = lexicalOverlapScore(params.queryText, chunk.content, doc.title);
        const combined = Number((0.65 * vectorScore + 0.35 * lexicalScore).toFixed(4));

        if (combined >= params.minSimilarity) {
          scored.push({
            score: combined,
            chunk: {
              documentId: doc.id,
              title: doc.title,
              source: doc.source,
              version: doc.version,
              category: doc.category,
              reviewedBy: doc.reviewedBy,
              reviewedAt: doc.reviewedAt,
              excerpt: chunk.content,
              similarity: combined
            }
          });
        }
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, params.topK).map((entry) => entry.chunk);
  }

  private toSummary(doc: KnowledgeDocumentDetail): KnowledgeDocumentSummary {
    const { rawText: _raw, ...summary } = doc;
    return { ...summary };
  }
}

export class PostgresVectorStore implements VectorStore {
  constructor(private readonly pool: Pool) {}

  async createDocument(input: CreateKnowledgeDocumentInput): Promise<KnowledgeDocumentSummary> {
    const id = crypto.randomUUID();
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');
      const docRes = await client.query<{
        id: string;
        title: string;
        source: string;
        category: string;
        version: string;
        reviewed_by: string;
        reviewed_at: Date;
        content_sha256: string;
        is_active: boolean;
        created_by: string | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `INSERT INTO knowledge_documents (
           id, title, source, category, version, reviewed_by, reviewed_at,
           content_sha256, raw_text, is_active, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING
           id, title, source, category, version, reviewed_by, reviewed_at,
           content_sha256, is_active, created_by, created_at, updated_at`,
        [
          id,
          input.title,
          input.source,
          input.category,
          input.version,
          input.reviewedBy,
          new Date(input.reviewedAt),
          input.contentSha256,
          input.rawText,
          input.isActive ?? true,
          input.createdBy ?? null
        ]
      );

      for (const chunk of input.chunks) {
        await client.query(
          `INSERT INTO knowledge_chunks (
             id, document_id, chunk_index, content, token_estimate, embedding
           )
           VALUES ($1, $2, $3, $4, $5, $6::vector)`,
          [
            crypto.randomUUID(),
            id,
            chunk.chunkIndex,
            chunk.content,
            chunk.tokenEstimate,
            formatPgVector(chunk.embedding)
          ]
        );
      }

      await client.query('COMMIT');
      const row = docRes.rows[0]!;
      return {
        id: row.id,
        title: row.title,
        source: row.source,
        category: row.category,
        version: row.version,
        reviewedBy: row.reviewed_by,
        reviewedAt: row.reviewed_at.toISOString(),
        contentSha256: row.content_sha256,
        isActive: row.is_active,
        chunkCount: input.chunks.length,
        createdBy: row.created_by,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString()
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async listDocuments(
    options: { category?: string; includeInactive?: boolean } = {}
  ): Promise<KnowledgeDocumentSummary[]> {
    const includeInactive = options.includeInactive ?? true;
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (!includeInactive) {
      conditions.push('d.is_active = TRUE');
    }
    if (options.category) {
      params.push(options.category);
      conditions.push(`d.category = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await this.pool.query<{
      id: string;
      title: string;
      source: string;
      category: string;
      version: string;
      reviewed_by: string;
      reviewed_at: Date;
      content_sha256: string;
      is_active: boolean;
      chunk_count: string;
      created_by: string | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT
         d.id, d.title, d.source, d.category, d.version, d.reviewed_by,
         d.reviewed_at, d.content_sha256, d.is_active, d.created_by,
         d.created_at, d.updated_at,
         COUNT(c.id)::text AS chunk_count
       FROM knowledge_documents d
       LEFT JOIN knowledge_chunks c ON c.document_id = d.id
       ${whereClause}
       GROUP BY d.id
       ORDER BY d.updated_at DESC`,
      params
    );

    return res.rows.map((row) => ({
      id: row.id,
      title: row.title,
      source: row.source,
      category: row.category,
      version: row.version,
      reviewedBy: row.reviewed_by,
      reviewedAt: row.reviewed_at.toISOString(),
      contentSha256: row.content_sha256,
      isActive: row.is_active,
      chunkCount: Number.parseInt(row.chunk_count, 10) || 0,
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString()
    }));
  }

  async findDocumentById(id: string): Promise<KnowledgeDocumentDetail | null> {
    const res = await this.pool.query<{
      id: string;
      title: string;
      source: string;
      category: string;
      version: string;
      reviewed_by: string;
      reviewed_at: Date;
      content_sha256: string;
      raw_text: string;
      is_active: boolean;
      chunk_count: string;
      created_by: string | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT
         d.id, d.title, d.source, d.category, d.version, d.reviewed_by,
         d.reviewed_at, d.content_sha256, d.raw_text, d.is_active, d.created_by,
         d.created_at, d.updated_at,
         COUNT(c.id)::text AS chunk_count
       FROM knowledge_documents d
       LEFT JOIN knowledge_chunks c ON c.document_id = d.id
       WHERE d.id = $1
       GROUP BY d.id`,
      [id]
    );

    const row = res.rows[0];
    if (!row) return null;

    return {
      id: row.id,
      title: row.title,
      source: row.source,
      category: row.category,
      version: row.version,
      reviewedBy: row.reviewed_by,
      reviewedAt: row.reviewed_at.toISOString(),
      contentSha256: row.content_sha256,
      rawText: row.raw_text,
      isActive: row.is_active,
      chunkCount: Number.parseInt(row.chunk_count, 10) || 0,
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString()
    };
  }

  async updateDocument(
    id: string,
    patch: UpdateKnowledgeDocumentInput
  ): Promise<KnowledgeDocumentSummary | null> {
    const existing = await this.findDocumentById(id);
    if (!existing) return null;

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const res = await client.query<{
        id: string;
        title: string;
        source: string;
        category: string;
        version: string;
        reviewed_by: string;
        reviewed_at: Date;
        content_sha256: string;
        is_active: boolean;
        created_by: string | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `UPDATE knowledge_documents
         SET
           title = $2,
           source = $3,
           category = $4,
           version = $5,
           reviewed_by = $6,
           reviewed_at = $7,
           is_active = $8,
           raw_text = $9,
           content_sha256 = $10,
           updated_at = NOW()
         WHERE id = $1
         RETURNING
           id, title, source, category, version, reviewed_by, reviewed_at,
           content_sha256, is_active, created_by, created_at, updated_at`,
        [
          id,
          patch.title ?? existing.title,
          patch.source ?? existing.source,
          patch.category ?? existing.category,
          patch.version ?? existing.version,
          patch.reviewedBy ?? existing.reviewedBy,
          new Date(patch.reviewedAt ?? existing.reviewedAt),
          patch.isActive ?? existing.isActive,
          patch.rawText ?? existing.rawText,
          patch.contentSha256 ?? existing.contentSha256
        ]
      );

      if (patch.chunks) {
        await client.query('DELETE FROM knowledge_chunks WHERE document_id = $1', [id]);
        for (const chunk of patch.chunks) {
          await client.query(
            `INSERT INTO knowledge_chunks (
               id, document_id, chunk_index, content, token_estimate, embedding
             )
             VALUES ($1, $2, $3, $4, $5, $6::vector)`,
            [
              crypto.randomUUID(),
              id,
              chunk.chunkIndex,
              chunk.content,
              chunk.tokenEstimate,
              formatPgVector(chunk.embedding)
            ]
          );
        }
      }

      await client.query('COMMIT');
      const row = res.rows[0]!;
      return {
        id: row.id,
        title: row.title,
        source: row.source,
        category: row.category,
        version: row.version,
        reviewedBy: row.reviewed_by,
        reviewedAt: row.reviewed_at.toISOString(),
        contentSha256: row.content_sha256,
        isActive: row.is_active,
        chunkCount: patch.chunks ? patch.chunks.length : existing.chunkCount,
        createdBy: row.created_by,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString()
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async deleteDocument(id: string): Promise<boolean> {
    const res = await this.pool.query('DELETE FROM knowledge_documents WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  async searchSimilar(params: VectorSearchParams): Promise<RetrievedSourceChunk[]> {
    const vecLiteral = formatPgVector(params.queryEmbedding);
    const queryParams: unknown[] = [vecLiteral, params.queryText, params.minSimilarity, params.topK];
    let categoryFilter = '';

    if (params.category) {
      queryParams.push(params.category);
      categoryFilter = `AND d.category = $${queryParams.length}`;
    }

    // Busca híbrida: similaridade vetorial (pgvector cosseno) + relevância lexical (tsvector português)
    const res = await this.pool.query<{
      document_id: string;
      title: string;
      source: string;
      version: string;
      category: string;
      reviewed_by: string;
      reviewed_at: Date;
      content: string;
      combined_score: number;
    }>(
      `SELECT
         d.id AS document_id,
         d.title,
         d.source,
         d.version,
         d.category,
         d.reviewed_by,
         d.reviewed_at,
         c.content,
         (
           0.70 * GREATEST(0, 1 - (c.embedding <=> $1::vector)) +
           0.30 * LEAST(1, ts_rank_cd(c.search_tsv, plainto_tsquery('portuguese', $2)))
         )::double precision AS combined_score
       FROM knowledge_chunks c
       INNER JOIN knowledge_documents d ON d.id = c.document_id
       WHERE d.is_active = TRUE
         ${categoryFilter}
         AND (
           0.70 * GREATEST(0, 1 - (c.embedding <=> $1::vector)) +
           0.30 * LEAST(1, ts_rank_cd(c.search_tsv, plainto_tsquery('portuguese', $2)))
         ) >= $3
       ORDER BY combined_score DESC
       LIMIT $4`,
      queryParams
    );

    return res.rows.map((row) => ({
      documentId: row.document_id,
      title: row.title,
      source: row.source,
      version: row.version,
      category: row.category,
      reviewedBy: row.reviewed_by,
      reviewedAt: row.reviewed_at.toISOString(),
      excerpt: row.content,
      similarity: Number(row.combined_score.toFixed(4))
    }));
  }
}
