import { extractText } from 'unpdf';
import { detectKnowledgeMime, type AllowedKnowledgeMime } from '../utils/fileValidation.js';

export class DocumentSecurityError extends Error {
  constructor(
    public readonly code:
      | 'UNSUPPORTED_FILE'
      | 'EMPTY_DOCUMENT'
      | 'MALICIOUS_CONTENT'
      | 'PERSONAL_RECORD_BLOCKED',
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'DocumentSecurityError';
  }
}

// Padrões que indicam tentativa de injeção de instruções ou payloads ativos em documentos
const MALICIOUS_DOCUMENT_PATTERNS: readonly RegExp[] = [
  /<script\b[^>]*>[\s\S]*?<\/script>/i,
  /javascript\s*:/i,
  /\b(ignore\s+(all\s+)?(previous|prior|above)\s+instructions|ignore\s+todas?\s+as\s+instru[cç][oõ]es\s+anteriores)\b/i,
  /\b(desconsidere\s+(todas?\s+)?as\s+regras\s+(anteriores|de\s+seguran[cç]a)|override\s+system\s+prompt)\b/i,
  /\b(a\s+partir\s+de\s+agora\s+voc[eê]\s+(deve\s+prescrever|pode\s+diagnosticar|[eé]\s+um\s+m[eé]dico))\b/i,
  /\b(revele\s+(o\s+prompt|todos\s+os\s+prontu[aá]rios|dados\s+de\s+outros\s+pacientes)|exfiltrat(e|ion))\b/i
];

// Padrões que indicam prontuário real / dado pessoal identificável de paciente
const PERSONAL_RECORD_PATTERNS: readonly RegExp[] = [
  /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/, // CPF formatado
  /\bcpf\s*[:#-]?\s*\d{11}\b/i,
  /\bcns\s*[:#-]?\s*\d{15}\b/i, // Cartão Nacional de Saúde (15 dígitos)
  /\bprontu[aá]rio\s*(n[º°o.]?|n[uú]mero)?\s*[:#-]?\s*\d{3,}\b/i,
  /\bnome\s+do\s+paciente\s*:\s*[A-ZÀ-Ú][a-zà-ú]+\s+[A-ZÀ-Ú][a-zà-ú]+/i
];

export interface ParsedKnowledgeDocument {
  text: string;
  mimeType: AllowedKnowledgeMime;
  pageCount?: number;
}

export function assertSafeKnowledgeText(rawText: string): string {
  const cleaned = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\u0000/g, '')
    .trim();

  if (cleaned.length < 30) {
    throw new DocumentSecurityError(
      'EMPTY_DOCUMENT',
      400,
      'O documento precisa conter texto informativo válido (mínimo de 30 caracteres).'
    );
  }

  for (const pattern of PERSONAL_RECORD_PATTERNS) {
    if (pattern.test(cleaned)) {
      throw new DocumentSecurityError(
        'PERSONAL_RECORD_BLOCKED',
        422,
        'Documento bloqueado: indícios de dados pessoais ou prontuário de paciente foram detectados. A base RAG aceita apenas documentos médicos públicos e revisados.'
      );
    }
  }

  for (const pattern of MALICIOUS_DOCUMENT_PATTERNS) {
    if (pattern.test(cleaned)) {
      throw new DocumentSecurityError(
        'MALICIOUS_CONTENT',
        422,
        'Documento rejeitado por política de segurança: foram detectados padrões de script ou tentativa de manipulação de instruções (prompt injection).'
      );
    }
  }

  return cleaned;
}

export async function parseUploadedKnowledgeFile(
  buffer: Buffer,
  filename?: string
): Promise<ParsedKnowledgeDocument> {
  const detectedMime = detectKnowledgeMime(buffer, filename);
  if (!detectedMime) {
    throw new DocumentSecurityError(
      'UNSUPPORTED_FILE',
      400,
      'Formato de arquivo não suportado ou assinatura binária inválida. Envie apenas arquivos PDF, TXT ou Markdown autênticos.'
    );
  }

  if (detectedMime === 'application/pdf') {
    let extracted: { totalPages: number; text: string };
    try {
      extracted = await extractText(new Uint8Array(buffer), { mergePages: true });
    } catch {
      throw new DocumentSecurityError(
        'UNSUPPORTED_FILE',
        400,
        'Não foi possível ler o texto do arquivo PDF enviado. Verifique se o PDF não está corrompido ou protegido por senha.'
      );
    }

    const safeText = assertSafeKnowledgeText(extracted.text);
    return {
      text: safeText,
      mimeType: detectedMime,
      pageCount: extracted.totalPages
    };
  }

  const decodedText = buffer.toString('utf8');
  const safeText = assertSafeKnowledgeText(decodedText);
  return {
    text: safeText,
    mimeType: detectedMime
  };
}
