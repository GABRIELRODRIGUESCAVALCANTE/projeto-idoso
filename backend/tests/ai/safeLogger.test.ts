import { describe, expect, it } from 'vitest';
import { SafeLogger, type SafeLogEntry } from '../../src/utils/safeLogger.js';

describe('SafeLogger — sanitização contra vazamento de dados clínicos e segredos', () => {
  it('redige chaves sensíveis de saúde, mensagens e credenciais', () => {
    const entries: SafeLogEntry[] = [];
    const logger = new SafeLogger((entry) => entries.push(entry));

    logger.info('ai.chat.request', {
      provider: 'groq',
      model: 'qwen/qwen3.8-27b',
      promptTokens: 120,
      completionTokens: 45,
      messageCount: 3,
      messages: [{ role: 'user', content: 'Tenho diabetes tipo 2' }],
      prompt: 'Prontuário do paciente João',
      prontuario: 'Exame glicemia 220 mg/dL',
      cpf: '123.456.789-00',
      apiKey: 'gsk_live_supersecret123456',
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9'
    });

    expect(entries).toHaveLength(1);
    const serialized = JSON.stringify(entries[0]);

    expect(serialized).toContain('"provider":"groq"');
    expect(serialized).toContain('"promptTokens":120');
    expect(serialized).toContain('"completionTokens":45');
    expect(serialized).toContain('"messageCount":3');
    expect(serialized).not.toContain('diabetes');
    expect(serialized).not.toContain('João');
    expect(serialized).not.toContain('220 mg/dL');
    expect(serialized).not.toContain('123.456.789-00');
    expect(serialized).not.toContain('gsk_live_supersecret123456');
    expect(serialized).not.toContain('eyJhbGciOiJIUzI1NiJ9');
  });

  it('redige padrões de segredos e CPF mesmo quando aparecem em strings genéricas', () => {
    const entries: SafeLogEntry[] = [];
    const logger = new SafeLogger((entry) => entries.push(entry));

    logger.warn('erro com chave gsk_1234567890abcdef e cpf 111.222.333-44', {
      detail: 'Bearer secret_token_xyz'
    });

    const serialized = JSON.stringify(entries[0]);
    expect(serialized).not.toContain('gsk_1234567890abcdef');
    expect(serialized).not.toContain('111.222.333-44');
    expect(serialized).not.toContain('secret_token_xyz');
    expect(serialized).toContain('[REDACTED]');
  });
});
