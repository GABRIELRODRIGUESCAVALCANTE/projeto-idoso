import { describe, expect, it } from 'vitest';
import {
  getSafeConfigSummary,
  isApiKeyConfigured,
  loadEnvConfig,
  maskSecret,
  normalizeGroqSdkBaseUrl
} from '../../src/config/env.js';

describe('Configuração de ambiente (env.ts)', () => {
  it('carrega valores padrão seguros conforme especificação', () => {
    const config = loadEnvConfig({});

    expect(config.AI_PROVIDER).toBe('groq');
    expect(config.GROQ_BASE_URL).toBe('https://api.groq.com/openai/v1');
    expect(config.GROQ_MODEL).toBe('qwen/qwen3.8-27b');
    expect(config.AI_MAX_TOKENS).toBe(1000);
    expect(config.AI_TIMEOUT).toBe(30000);
    expect(config.OUTBOUND_DATA_GUARD_STRICT).toBe(true);
  });

  it('permite trocar modelo e limites por variáveis de ambiente', () => {
    const config = loadEnvConfig({
      AI_PROVIDER: 'groq',
      GROQ_API_KEY: 'gsk_test_fake_1234567890',
      GROQ_MODEL: 'openai/gpt-oss-20b',
      AI_MAX_TOKENS: '800',
      AI_TIMEOUT: '15000'
    });

    expect(config.GROQ_MODEL).toBe('openai/gpt-oss-20b');
    expect(config.AI_MAX_TOKENS).toBe(800);
    expect(config.AI_TIMEOUT).toBe(15000);
  });

  it('rejeita configuração inválida (URL malformada ou limite fora de faixa)', () => {
    expect(() =>
      loadEnvConfig({
        GROQ_BASE_URL: 'nao-e-url'
      })
    ).toThrow(/Configuração de ambiente inválida/);

    expect(() =>
      loadEnvConfig({
        AI_MAX_TOKENS: '999999'
      })
    ).toThrow(/Configuração de ambiente inválida/);
  });

  it('normaliza GROQ_BASE_URL para evitar duplicação de /openai/v1 no groq-sdk', () => {
    expect(normalizeGroqSdkBaseUrl('https://api.groq.com/openai/v1')).toBe('https://api.groq.com');
    expect(normalizeGroqSdkBaseUrl('https://api.groq.com/openai/v1/')).toBe('https://api.groq.com');
    expect(normalizeGroqSdkBaseUrl('https://api.groq.com')).toBe('https://api.groq.com');
  });

  it('detecta chaves placeholder e mascara segredos no resumo de configuração', () => {
    expect(isApiKeyConfigured('')).toBe(false);
    expect(isApiKeyConfigured('sua_chave_aqui')).toBe(false);
    expect(isApiKeyConfigured('gsk_abc1234567890')).toBe(true);

    expect(maskSecret('')).toBe('[NOT_CONFIGURED]');
    expect(maskSecret('gsk_abc1234567890')).toBe('gsk_***90');

    const config = loadEnvConfig({
      GROQ_API_KEY: 'gsk_secret_do_not_leak_998877'
    });
    const summaryJson = JSON.stringify(getSafeConfigSummary(config));
    expect(summaryJson).not.toContain('gsk_secret_do_not_leak_998877');
    expect(summaryJson).toContain('"groqApiKeyConfigured":true');
  });
});
