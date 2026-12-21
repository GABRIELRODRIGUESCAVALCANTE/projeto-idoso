/**
 * Logger sanitizado para aplicações de saúde (LGPD Art. 5º, II e Art. 11).
 *
 * Regras estritas:
 * - Nunca registra conteúdo clínico, mensagens de pacientes, respostas de IA,
 *   trechos de prontuário, documentos pessoais ou credenciais.
 * - Redige automaticamente chaves sensíveis caso sejam enviadas nos metadados.
 */

export type LogLevel = 'info' | 'warn' | 'error' | 'security';

export interface LogMetadata {
  [key: string]: unknown;
}

export interface SafeLogEntry {
  timestamp: string;
  level: LogLevel;
  event: string;
  meta?: Record<string, unknown>;
}

export type LogSink = (entry: SafeLogEntry) => void;

const FORBIDDEN_KEY_PATTERNS = [
  /message/i,
  /prompt/i,
  /content/i,
  /answer/i,
  /question/i,
  /query/i,
  /transcript/i,
  /prontuario/i,
  /exame/i,
  /medicament/i,
  /receita/i,
  /diagnosis/i,
  /diagnostico/i,
  /clinical/i,
  /clinico/i,
  /patientname/i,
  /nomepaciente/i,
  /cpf/i,
  /rg\b/i,
  /cns/i,
  /email/i,
  /phone/i,
  /telefone/i,
  /password/i,
  /senha/i,
  /secret/i,
  /token(?!s$|count$|limit|budget|usage|remaining|reset)/i,
  /apikey/i,
  /api_key/i,
  /authorization/i,
  /cookie/i,
  /bearer/i
];

const SECRET_VALUE_PATTERNS = [
  /gsk_[A-Za-z0-9_-]{10,}/g, // Groq API key
  /AIza[0-9A-Za-z_-]{20,}/g, // Google API key
  /sk-[A-Za-z0-9_-]{16,}/g,  // OpenAI-like key
  /Bearer\s+[A-Za-z0-9._-]+/gi,
  /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g // CPF
];

const SAFE_TECHNICAL_KEYS = new Set([
  'promptTokens',
  'completionTokens',
  'totalTokens',
  'maxTokens',
  'remainingTokens',
  'limitTokens',
  'resetTokens',
  'remainingRequests',
  'limitRequests',
  'resetRequests',
  'messageCount'
]);

function isForbiddenKey(key: string): boolean {
  if (SAFE_TECHNICAL_KEYS.has(key)) return false;
  return FORBIDDEN_KEY_PATTERNS.some((pattern) => pattern.test(key));
}

function sanitizeStringValue(value: string): string {
  let sanitized = value;
  for (const pattern of SECRET_VALUE_PATTERNS) {
    sanitized = sanitized.replace(pattern, '[REDACTED]');
  }
  if (sanitized.length > 240) {
    return `${sanitized.slice(0, 240)}...[TRUNCATED]`;
  }
  return sanitized;
}

export function sanitizeMetadata(meta?: LogMetadata, depth = 0): Record<string, unknown> | undefined {
  if (!meta || depth > 3) return undefined;

  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (isForbiddenKey(key)) {
      clean[key] = '[REDACTED]';
      continue;
    }

    if (value === null || value === undefined) {
      clean[key] = value;
    } else if (typeof value === 'string') {
      clean[key] = sanitizeStringValue(value);
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      clean[key] = value;
    } else if (Array.isArray(value)) {
      clean[key] = `[Array(${value.length})]`;
    } else if (typeof value === 'object') {
      clean[key] = sanitizeMetadata(value as LogMetadata, depth + 1) ?? '[Object]';
    }
  }

  return Object.keys(clean).length > 0 ? clean : undefined;
}

const defaultSink: LogSink = (entry) => {
  const line = JSON.stringify(entry);
  if (entry.level === 'error') {
    console.error(line);
  } else if (entry.level === 'warn' || entry.level === 'security') {
    console.warn(line);
  } else {
    console.log(line);
  }
};

export class SafeLogger {
  private readonly sink: LogSink;

  constructor(sink: LogSink = defaultSink) {
    this.sink = sink;
  }

  private emit(level: LogLevel, event: string, meta?: LogMetadata): void {
    const entry: SafeLogEntry = {
      timestamp: new Date().toISOString(),
      level,
      event: sanitizeStringValue(event)
    };
    const sanitizedMeta = sanitizeMetadata(meta);
    if (sanitizedMeta) {
      entry.meta = sanitizedMeta;
    }
    this.sink(entry);
  }

  info(event: string, meta?: LogMetadata): void {
    this.emit('info', event, meta);
  }

  warn(event: string, meta?: LogMetadata): void {
    this.emit('warn', event, meta);
  }

  error(event: string, meta?: LogMetadata): void {
    this.emit('error', event, meta);
  }

  security(event: string, meta?: LogMetadata): void {
    this.emit('security', event, meta);
  }
}

export const safeLogger = new SafeLogger();
