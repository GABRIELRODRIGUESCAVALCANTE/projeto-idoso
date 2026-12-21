import crypto from 'node:crypto';
import type { RetrievedSourceChunk } from '../ai/PromptManager.js';
import type { RagRetriever } from '../modules/chat/ChatService.js';
import { safeLogger, type SafeLogger } from '../utils/safeLogger.js';
import {
  assertSafeKnowledgeText,
  parseUploadedKnowledgeFile
} from './DocumentParser.js';
import type { EmbeddingProvider } from './EmbeddingProvider.js';
import { chunkMedicalText } from './TextChunker.js';
import type {
  KnowledgeDocumentDetail,
  KnowledgeDocumentSummary,
  VectorStore
} from './VectorStore.js';

export interface IngestTextDocumentInput {
  title: string;
  source: string;
  category: string;
  version: string;
  reviewedBy: string;
  reviewedAt: string;
  content: string;
  isActive?: boolean;
  createdBy?: string | null;
}

export interface IngestFileDocumentInput {
  title: string;
  source: string;
  category: string;
  version: string;
  reviewedBy: string;
  reviewedAt: string;
  buffer: Buffer;
  filename?: string;
  isActive?: boolean;
  createdBy?: string | null;
}

export interface UpdateDocumentMetadataOrContentInput {
  title?: string;
  source?: string;
  category?: string;
  version?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  isActive?: boolean;
  content?: string;
}

export interface RagServiceOptions {
  vectorStore: VectorStore;
  embeddingProvider: EmbeddingProvider;
  defaultTopK?: number;
  minSimilarity?: number;
  logger?: SafeLogger;
}

export class RagService implements RagRetriever {
  private readonly vectorStore: VectorStore;
  private readonly embeddingProvider: EmbeddingProvider;
  private readonly defaultTopK: number;
  private readonly minSimilarity: number;
  private readonly logger: SafeLogger;

  constructor(options: RagServiceOptions) {
    this.vectorStore = options.vectorStore;
    this.embeddingProvider = options.embeddingProvider;
    this.defaultTopK = options.defaultTopK ?? 4;
    this.minSimilarity = options.minSimilarity ?? 0.12;
    this.logger = options.logger ?? safeLogger;
  }

  async ingestTextDocument(input: IngestTextDocumentInput): Promise<KnowledgeDocumentSummary> {
    const safeText = assertSafeKnowledgeText(input.content);
    return this.indexValidatedDocument({
      ...input,
      rawText: safeText
    });
  }

  async ingestUploadedFile(input: IngestFileDocumentInput): Promise<KnowledgeDocumentSummary> {
    const parsed = await parseUploadedKnowledgeFile(input.buffer, input.filename);
    return this.indexValidatedDocument({
      title: input.title,
      source: input.source,
      category: input.category,
      version: input.version,
      reviewedBy: input.reviewedBy,
      reviewedAt: input.reviewedAt,
      rawText: parsed.text,
      isActive: input.isActive,
      createdBy: input.createdBy
    });
  }

  private async indexValidatedDocument(input: {
    title: string;
    source: string;
    category: string;
    version: string;
    reviewedBy: string;
    reviewedAt: string;
    rawText: string;
    isActive?: boolean;
    createdBy?: string | null;
  }): Promise<KnowledgeDocumentSummary> {
    const chunks = chunkMedicalText(input.rawText);
    const embeddings = await this.embeddingProvider.embed(chunks.map((c) => c.content));
    const contentSha256 = crypto.createHash('sha256').update(input.rawText).digest('hex');

    const created = await this.vectorStore.createDocument({
      title: input.title.trim(),
      source: input.source.trim(),
      category: input.category.trim().toLowerCase(),
      version: input.version.trim(),
      reviewedBy: input.reviewedBy.trim(),
      reviewedAt: input.reviewedAt,
      contentSha256,
      rawText: input.rawText,
      isActive: input.isActive ?? true,
      createdBy: input.createdBy ?? null,
      chunks: chunks.map((chunk, i) => ({
        chunkIndex: chunk.index,
        content: chunk.content,
        tokenEstimate: chunk.tokenEstimate,
        embedding: embeddings[i]!
      }))
    });

    this.logger.info('rag.document.indexed', {
      documentId: created.id,
      category: created.category,
      version: created.version,
      chunkCount: created.chunkCount,
      embeddingProvider: this.embeddingProvider.provider
    });

    return created;
  }

  async listDocuments(options?: {
    category?: string;
    includeInactive?: boolean;
  }): Promise<KnowledgeDocumentSummary[]> {
    return this.vectorStore.listDocuments(options);
  }

  async getDocumentById(id: string): Promise<KnowledgeDocumentDetail | null> {
    return this.vectorStore.findDocumentById(id);
  }

  async updateDocument(
    id: string,
    patch: UpdateDocumentMetadataOrContentInput
  ): Promise<KnowledgeDocumentSummary | null> {
    let rawText: string | undefined;
    let contentSha256: string | undefined;
    let chunksWithEmbeddings:
      | Array<{ chunkIndex: number; content: string; tokenEstimate: number; embedding: number[] }>
      | undefined;

    if (patch.content !== undefined) {
      rawText = assertSafeKnowledgeText(patch.content);
      contentSha256 = crypto.createHash('sha256').update(rawText).digest('hex');
      const chunks = chunkMedicalText(rawText);
      const embeddings = await this.embeddingProvider.embed(chunks.map((c) => c.content));
      chunksWithEmbeddings = chunks.map((c, idx) => ({
        chunkIndex: c.index,
        content: c.content,
        tokenEstimate: c.tokenEstimate,
        embedding: embeddings[idx]!
      }));
    }

    const updated = await this.vectorStore.updateDocument(id, {
      title: patch.title?.trim(),
      source: patch.source?.trim(),
      category: patch.category?.trim().toLowerCase(),
      version: patch.version?.trim(),
      reviewedBy: patch.reviewedBy?.trim(),
      reviewedAt: patch.reviewedAt,
      isActive: patch.isActive,
      rawText,
      contentSha256,
      chunks: chunksWithEmbeddings
    });

    if (updated) {
      this.logger.info('rag.document.updated', {
        documentId: updated.id,
        version: updated.version,
        isActive: updated.isActive,
        reindexed: Boolean(chunksWithEmbeddings)
      });
    }

    return updated;
  }

  async deleteDocument(id: string): Promise<boolean> {
    const deleted = await this.vectorStore.deleteDocument(id);
    if (deleted) {
      this.logger.info('rag.document.deleted', { documentId: id });
    }
    return deleted;
  }

  async retrieve(
    query: string,
    options: { topK?: number; minSimilarity?: number; category?: string; signal?: AbortSignal } = {}
  ): Promise<RetrievedSourceChunk[]> {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];

    const [queryEmbedding] = await this.embeddingProvider.embed([cleanQuery], options.signal);
    if (!queryEmbedding) return [];

    const results = await this.vectorStore.searchSimilar({
      queryText: cleanQuery,
      queryEmbedding,
      topK: options.topK ?? this.defaultTopK,
      minSimilarity: options.minSimilarity ?? this.minSimilarity,
      category: options.category
    });

    this.logger.info('rag.retrieve.completed', {
      resultCount: results.length,
      topK: options.topK ?? this.defaultTopK
    });

    return results;
  }
}
