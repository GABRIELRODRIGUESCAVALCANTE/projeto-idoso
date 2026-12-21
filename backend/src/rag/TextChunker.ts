export interface ChunkOptions {
  maxChars?: number;
  overlapChars?: number;
}

export interface TextChunk {
  index: number;
  content: string;
  tokenEstimate: number;
}

/**
 * Divide documentos médicos em trechos semanticamente coerentes respeitando
 * parágrafos e sentenças, com sobreposição controlada para preservar contexto.
 */
export function chunkMedicalText(text: string, options: ChunkOptions = {}): TextChunk[] {
  const maxChars = Math.max(200, options.maxChars ?? 700);
  const overlapChars = Math.min(Math.floor(maxChars / 3), Math.max(0, options.overlapChars ?? 120));

  const normalized = text.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  if (!normalized) return [];

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const units: string[] = [];
  for (const para of paragraphs) {
    if (para.length <= maxChars) {
      units.push(para);
      continue;
    }
    // Divide parágrafos extensos por frases
    const sentences = para.split(/(?<=[.!?])\s+/).filter(Boolean);
    let current = '';
    for (const sentence of sentences) {
      if (sentence.length > maxChars) {
        if (current) {
          units.push(current.trim());
          current = '';
        }
        // Fallback por tamanho fixo para blocos muito longos sem pontuação
        for (let start = 0; start < sentence.length; start += maxChars - overlapChars) {
          units.push(sentence.slice(start, start + maxChars).trim());
        }
      } else if ((current ? `${current} ${sentence}` : sentence).length > maxChars) {
        if (current) units.push(current.trim());
        current = sentence;
      } else {
        current = current ? `${current} ${sentence}` : sentence;
      }
    }
    if (current.trim()) units.push(current.trim());
  }

  const chunks: TextChunk[] = [];
  let buffer = '';

  for (const unit of units) {
    const candidate = buffer ? `${buffer}\n\n${unit}` : unit;
    if (candidate.length <= maxChars) {
      buffer = candidate;
    } else {
      if (buffer) {
        chunks.push({
          index: chunks.length,
          content: buffer,
          tokenEstimate: Math.max(1, Math.ceil(buffer.length / 4))
        });
        const overlap = overlapChars > 0 ? buffer.slice(-overlapChars).trim() : '';
        buffer = overlap ? `${overlap}\n${unit}`.slice(0, maxChars) : unit;
      } else {
        buffer = unit;
      }
    }
  }

  if (buffer.trim()) {
    chunks.push({
      index: chunks.length,
      content: buffer.trim(),
      tokenEstimate: Math.max(1, Math.ceil(buffer.trim().length / 4))
    });
  }

  return chunks;
}
