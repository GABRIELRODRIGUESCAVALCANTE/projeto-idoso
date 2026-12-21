import { buildApp } from '../src/app.js';
import type { AIChatRequest, AIChatResponse, AIProvider, AIStreamChunk } from '../src/ai/AIProvider.js';
import { loadEnvConfig } from '../src/config/env.js';
import { SafeLogger } from '../src/utils/safeLogger.js';

/**
 * Provedor determinístico de IA exclusivo para testes E2E locais/CI.
 * Nunca faz chamadas externas e não consome cota da GroqCloud.
 */
function createMockE2EProvider(): AIProvider {
  const buildResponse = (request: AIChatRequest): AIChatResponse => {
    const userPrompt =
      [...request.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const lower = userPrompt.toLowerCase();

    let content =
      'Esta é uma orientação educativa baseada nos documentos revisados da plataforma. Em caso de dúvida clínica individual, converse com um profissional de saúde na sua UBS.';

    if (lower.includes('hipertens') || lower.includes('press')) {
      content =
        'A hipertensão arterial (pressão alta) acontece quando a força do sangue contra as artérias permanece elevada de forma persistente.\n\n- Aferir a pressão regularmente na UBS ou em consultas médicas ajuda no acompanhamento.\n- Nunca interrompa ou altere medicamentos por conta própria.\n\nConsulte sempre um profissional de saúde para avaliação individualizada.';
    } else if (lower.includes('hemograma')) {
      content =
        'O hemograma completo é um exame de sangue que avalia glóbulos vermelhos, glóbulos brancos e plaquetas. A interpretação do resultado deve ser feita sempre pelo médico solicitante.';
    }

    return {
      id: `e2e-mock-${Date.now()}`,
      provider: 'groq',
      model: 'qwen/qwen3.8-27b',
      content,
      finishReason: 'stop',
      usage: { promptTokens: 45, completionTokens: 40, totalTokens: 85 },
      latencyMs: 15
    };
  };

  return {
    name: 'groq',
    defaultModel: 'qwen/qwen3.8-27b',
    async chat(request: AIChatRequest): Promise<AIChatResponse> {
      return buildResponse(request);
    },
    async *chatStream(
      request: AIChatRequest
    ): AsyncGenerator<AIStreamChunk, AIChatResponse, void> {
      const response = buildResponse(request);
      yield {
        delta: response.content,
        done: true,
        finishReason: response.finishReason,
        usage: response.usage,
        model: response.model,
        provider: response.provider
      };
      return response;
    },
    async listModels() {
      return [
        {
          id: 'qwen/qwen3.8-27b',
          provider: 'groq',
          label: 'qwen/qwen3.8-27b',
          availableOnAccount: true,
          tier: 'primary'
        }
      ];
    },
    async checkStatus() {
      return {
        provider: 'groq',
        configured: true,
        reachable: true,
        activeModel: 'qwen/qwen3.8-27b',
        activeModelAvailable: true,
        checkedAt: new Date().toISOString()
      };
    }
  };
}

async function startE2EServer() {
  const port = Number(process.env.E2E_BACKEND_PORT || 3101);
  const env = loadEnvConfig({
    NODE_ENV: 'test',
    PORT: String(port),
    CORS_ORIGIN: 'http://127.0.0.1:4173,http://localhost:4173',
    DATABASE_URL: ''
  });

  const { app } = await buildApp({
    env,
    aiProvider: createMockE2EProvider(),
    seedDefaultKnowledge: true,
    seedDemoAccounts: true,
    logger: new SafeLogger(() => {})
  });

  await app.listen({ port, host: '127.0.0.1' });
  console.log(`E2E mock backend listening on http://127.0.0.1:${port}`);

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

startE2EServer().catch((err) => {
  console.error('Failed to start E2E mock backend:', err);
  process.exit(1);
});
