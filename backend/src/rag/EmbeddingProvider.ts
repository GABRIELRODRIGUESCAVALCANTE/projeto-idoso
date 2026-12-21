import type { EnvConfig } from '../config/env.js';

export const EMBEDDING_DIMENSIONS = 384;

export interface EmbeddingProvider {
  readonly provider: string;
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}

const PT_STOPWORDS = new Set([
  'a', 'o', 'e', 'de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas',
  'um', 'uma', 'uns', 'umas', 'para', 'por', 'com', 'sem', 'que', 'se', 'ou',
  'como', 'mais', 'menos', 'muito', 'muita', 'tambem', 'sobre', 'entre', 'apos',
  'antes', 'durante', 'ate', 'ser', 'estar', 'ter', 'fazer', 'pode', 'podem',
  'quando', 'onde', 'qual', 'quais', 'quem', 'isso', 'isto', 'este', 'esta',
  'esse', 'essa', 'seu', 'sua', 'seus', 'suas', 'meu', 'minha', 'sao', 'foi', 'era'
]);

/**
 * Expansão semântica leve em português para conceitos comuns de saúde pública,
 * melhorando recall quando o paciente usa linguagem popular (ex.: "pressão alta" -> "hipertensao").
 */
const MEDICAL_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['hipertensao', 'pressao', 'arterial', 'pressaoalta'],
  ['diabetes', 'glicemia', 'glicose', 'acucar', 'insulina'],
  ['gripe', 'influenza', 'resfriado', 'febre', 'tosse', 'coriza'],
  ['hemograma', 'sangue', 'hemoglobina', 'leucocitos', 'plaquetas', 'anemia'],
  ['vacina', 'vacinacao', 'imunizacao', 'dose', 'caderneta'],
  ['dente', 'dentista', 'odontologia', 'extracao', 'gengiva', 'protese', 'dentadura'],
  ['colesterol', 'lipidio', 'ldl', 'hdl', 'triglicerideos'],
  ['jejum', 'preparo', 'exame', 'coleta', 'laboratorio'],
  ['remedio', 'medicamento', 'posologia', 'farmacia', 'receita', 'comprimido']
];

const SYNONYM_MAP = new Map<string, string[]>();
for (const group of MEDICAL_SYNONYM_GROUPS) {
  for (const term of group) {
    SYNONYM_MAP.set(
      term,
      group.filter((other) => other !== term)
    );
  }
}

export function normalizePortugueseTokens(text: string): string[] {
  const cleaned = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');

  return cleaned
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !PT_STOPWORDS.has(token));
}

function fnv1aHash(str: string, seed = 2166136261): number {
  let hash = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash;
}

function l2Normalize(vec: number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i]!;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

/**
 * Provedor de embeddings local determinístico (384 dimensões, compatível com pgvector).
 * Combina tokens normalizados em PT-BR, prefixos radicais, sinônimos médicos populares,
 * bigramas e n-gramas de caracteres. Opera 100% offline sem chave externa.
 */
export class DeterministicLocalEmbeddingProvider implements EmbeddingProvider {
  readonly provider = 'local-hash';
  readonly model = 'local-ptbr-medical-384';
  readonly dimensions = EMBEDDING_DIMENSIONS;

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.embedSingle(text));
  }

  private addFeature(vec: number[], feature: string, weight: number): void {
    const h1 = fnv1aHash(feature, 2166136261);
    const h2 = fnv1aHash(feature, 2654435761);
    const idx = h1 % this.dimensions;
    const sign = (h2 & 1) === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign * weight;
  }

  private embedSingle(text: string): number[] {
    const vec = new Array<number>(this.dimensions).fill(0);
    const tokens = normalizePortugueseTokens(text);

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      // Token completo (peso maior)
      this.addFeature(vec, `t:${token}`, 2.5);

      // Radical aproximado (primeiros 5 caracteres) para flexões do português
      if (token.length >= 5) {
        this.addFeature(vec, `s:${token.slice(0, 5)}`, 1.4);
      }

      // Expansão leve de sinônimos médicos
      const synonyms = SYNONYM_MAP.get(token);
      if (synonyms) {
        for (const syn of synonyms) {
          this.addFeature(vec, `syn:${syn}`, 0.75);
        }
      }

      // Bigrama adjacente (ex.: "pressao_alta", "exame_sangue")
      const next = tokens[i + 1];
      if (next) {
        this.addFeature(vec, `bi:${token}_${next}`, 1.6);
      }

      // Trigramas de caracteres para robustez morfológica
      if (token.length >= 4) {
        for (let c = 0; c <= token.length - 3; c++) {
          this.addFeature(vec, `c3:${token.slice(c, c + 3)}`, 0.35);
        }
      }
    }

    return l2Normalize(vec);
  }
}

/**
 * Provedor HTTP compatível com /v1/embeddings (Ollama, NVIDIA NIM, OpenAI).
 * Permite trocar embeddings neurais por variável de ambiente sem alterar o RagService.
 */
export class OpenAICompatibleEmbeddingProvider implements EmbeddingProvider {
  readonly provider = 'openai-compatible';
  readonly model: string;
  readonly dimensions = EMBEDDING_DIMENSIONS;

  constructor(
    private readonly baseUrl: string,
    model: string,
    private readonly apiKey?: string,
    private readonly customFetch: typeof fetch = fetch
  ) {
    this.model = model;
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (!this.baseUrl) {
      throw new Error('EMBEDDING_API_URL não configurada para o provedor openai-compatible.');
    }

    const endpoint = `${this.baseUrl.replace(/\/+$/, '')}/embeddings`;
    const response = await this.customFetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {})
      },
      body: JSON.stringify({
        model: this.model,
        input: texts
      }),
      signal
    });

    if (!response.ok) {
      throw new Error(`Falha ao gerar embeddings no endpoint externo (HTTP ${response.status}).`);
    }

    const payload = (await response.json()) as {
      data?: Array<{ embedding?: number[]; index?: number }>;
    };

    const items = (payload.data ?? []).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (items.length !== texts.length) {
      throw new Error('Quantidade de embeddings retornada não corresponde aos trechos enviados.');
    }

    return items.map((item) => {
      const emb = item.embedding ?? [];
      if (emb.length === this.dimensions) return l2Normalize(emb);
      // Ajusta dimensionalidade se o modelo externo retornar tamanho diferente
      const resized = new Array<number>(this.dimensions).fill(0);
      for (let i = 0; i < Math.min(emb.length, this.dimensions); i++) {
        resized[i] = emb[i] ?? 0;
      }
      return l2Normalize(resized);
    });
  }
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function formatPgVector(vector: readonly number[]): string {
  const safeValues = vector.map((n) => (Number.isFinite(n) ? Number(n.toFixed(6)) : 0));
  return `[${safeValues.join(',')}]`;
}

export function createEmbeddingProvider(env: EnvConfig): EmbeddingProvider {
  if (env.EMBEDDING_PROVIDER === 'openai-compatible') {
    return new OpenAICompatibleEmbeddingProvider(
      env.EMBEDDING_API_URL,
      env.EMBEDDING_MODEL,
      env.EMBEDDING_API_KEY
    );
  }
  return new DeterministicLocalEmbeddingProvider();
}
