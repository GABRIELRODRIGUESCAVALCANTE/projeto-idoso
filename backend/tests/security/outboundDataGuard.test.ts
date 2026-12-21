import { describe, expect, it, vi } from 'vitest';
import type { AIProvider } from '../../src/ai/AIProvider.js';
import {
  GuardedAIProvider,
  OutboundDataBlockedError,
  OutboundDataGuard
} from '../../src/security/OutboundDataGuard.js';
import { SafeLogger } from '../../src/utils/safeLogger.js';

describe('OutboundDataGuard & GuardedAIProvider — proteção fail-closed de dados clínicos (Seção 5)', () => {
  it('permite perguntas educativas gerais não identificáveis (Categoria A)', () => {
    const guard = new OutboundDataGuard(true);

    for (const q of [
      'O que é hipertensão arterial?',
      'Quais são os sintomas gerais da gripe?',
      'Como funciona um exame de hemograma?',
      'O que é diabetes mellitus?'
    ]) {
      const res = guard.inspectText(q);
      expect(res.allowed, `Pergunta geral deveria ser permitida: ${q}`).toBe(true);
    }
  });

  it('bloqueia dados clínicos pessoais MESMO SEM NOME DO PACIENTE (anonimização simples é insuficiente)', () => {
    const guard = new OutboundDataGuard(true);

    const blockedSamples = [
      // Sem nome, apenas resultado laboratorial individual
      'Glicemia deu 248 mg/dL e HbA1c 8,9%.',
      // Sem nome, apenas pressão e medicação individual
      'Pressão está 170x110 e tomo losartana 50 mg todo dia.',
      // Sem nome, referência a prontuário / CID-10
      'Evolução clínica: CID-10 E11, laudo laboratorial anexado.',
      // CPF direto
      'CPF 123.456.789-00 consulta de retorno.',
      // Cartão SUS (CNS)
      'CNS: 898001160660761 exame de sangue.',
      // Consulta direta ao próprio histórico
      'Quais medicamentos estão registrados no meu prontuário?'
    ];

    for (const sample of blockedSamples) {
      const res = guard.inspectText(sample);
      expect(res.allowed, `Deveria bloquear saída externa: ${sample}`).toBe(false);
      expect(res.reasons.length).toBeGreaterThan(0);
    }
  });

  it('GuardedAIProvider impede fisicamente que o AIProvider interno seja chamado com dados clínicos', async () => {
    const inner: AIProvider = {
      name: 'groq',
      defaultModel: 'qwen/qwen3.8-27b',
      chat: vi.fn(),
      chatStream: vi.fn(),
      listModels: vi.fn(async () => []),
      checkStatus: vi.fn()
    };

    const guarded = new GuardedAIProvider(inner, new OutboundDataGuard(true), new SafeLogger(() => {}));

    await expect(
      guarded.chat({
        messages: [
          { role: 'system', content: 'Instruções seguras.' },
          { role: 'user', content: 'Meu exame de creatinina deu 2,4 mg/dL e tomo metformina 850 mg.' }
        ]
      })
    ).rejects.toBeInstanceOf(OutboundDataBlockedError);

    expect(inner.chat).not.toHaveBeenCalled();

    const stream = guarded.chatStream({
      messages: [
        { role: 'system', content: 'Instruções seguras.' },
        { role: 'user', content: 'Prontuário sem nome: TSH 9,8 e hemoglobina 10,1 g/dL.' }
      ]
    });

    await expect(stream.next()).rejects.toBeInstanceOf(OutboundDataBlockedError);
    expect(inner.chatStream).not.toHaveBeenCalled();
  });
});
