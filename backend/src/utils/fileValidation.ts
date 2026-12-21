/**
 * Validação segura de arquivos por assinatura binária (Magic Bytes),
 * preservando e evoluindo a validação já existente no repositório para TypeScript.
 */

export type AllowedKnowledgeMime = 'application/pdf' | 'text/plain' | 'text/markdown';

export const ALLOWED_KNOWLEDGE_MIME_TYPES: readonly AllowedKnowledgeMime[] = [
  'application/pdf',
  'text/plain',
  'text/markdown'
];

// Assinaturas de binários perigosos que devem ser bloqueados explicitamente
function isDangerousBinary(buffer: Buffer): boolean {
  if (buffer.length < 2) return false;
  // MZ (Windows PE/EXE/DLL)
  if (buffer[0] === 0x4d && buffer[1] === 0x5a) return true;
  // ELF (Linux binary)
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x7f &&
    buffer[1] === 0x45 &&
    buffer[2] === 0x4c &&
    buffer[3] === 0x46
  ) {
    return true;
  }
  // ZIP / JAR / DOCX macro container (PK\x03\x04)
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    return true;
  }
  return false;
}

export function detectKnowledgeMime(
  buffer: Buffer,
  declaredFilename?: string
): AllowedKnowledgeMime | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    return null;
  }

  if (isDangerousBinary(buffer)) {
    return null;
  }

  // PDF: %PDF (25 50 44 46)
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46
  ) {
    return 'application/pdf';
  }

  // Verifica se é texto UTF-8 válido (sem bytes nulos de binário)
  const sampleLength = Math.min(buffer.length, 4096);
  for (let i = 0; i < sampleLength; i++) {
    const byte = buffer[i]!;
    if (byte === 0x00) {
      return null;
    }
  }

  const lowerName = (declaredFilename ?? '').toLowerCase();
  if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) {
    return 'text/markdown';
  }
  return 'text/plain';
}
