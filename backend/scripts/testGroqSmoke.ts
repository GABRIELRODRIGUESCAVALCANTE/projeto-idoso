/**
 * Script manual de verificação da integração com a GroqCloud (Fase 2).
 *
 * IMPORTANTE:
 * - Utiliza EXCLUSIVAMENTE uma pergunta fictícia de conhecimento médico geral (Categoria A).
 * - Nunca utiliza dados reais de pacientes ou prontuários.
 * - Exige GROQ_API_KEY configurada localmente em backend/.env.
 *
 * Execução: npm run smoke:groq
 */
import { getSafeConfigSummary, isApiKeyConfigured, loadEnvConfig } from '../src/config/env.js';
import { createAIProvider, ModelRegistry } from '../src/ai/index.js';

async function main() {
  const config = loadEnvConfig();
  console.log('Configuração sanitizada:', getSafeConfigSummary(config));

  if (!isApiKeyConfigured(config.GROQ_API_KEY)) {
    console.error('GROQ_API_KEY não configurada em backend/.env. Abortando teste real.');
    process.exit(1);
  }

  const provider = createAIProvider(config);
  const registry = new ModelRegistry({ cacheTtlMs: config.AI_MODELS_CACHE_TTL_MS });

  console.log('\n1) Consultando status e disponibilidade real de modelos na conta Groq...');
  const status = await provider.checkStatus();
  console.log('Status do provedor:', status);

  const discovery = await registry.getModels(provider, { forceRefresh: true });
  const activeModels = discovery.models.filter((m) => m.availableOnAccount);
  console.log(`Modelos disponíveis na conta (${activeModels.length}):`, activeModels.map((m) => m.id));

  if (!status.activeModelAvailable) {
    console.warn(
      `\nAVISO: O modelo configurado (${config.GROQ_MODEL}) não apareceu como disponível nesta conta.`
    );
    return;
  }

  console.log('\n2) Testando chamada de chat (Categoria A - conhecimento geral fictício)...');
  const response = await provider.chat({
    messages: [
      {
        role: 'system',
        content:
          'Você é um assistente virtual educativo de saúde em português brasileiro. Explique termos de forma simples, sem fazer diagnóstico ou prescrever medicamentos.'
      },
      {
        role: 'user',
        content: 'O que significa o termo hipertensão arterial em palavras simples?'
      }
    ],
    maxTokens: 250
  });

  console.log('Modelo respondente:', response.model);
  console.log('Latência (ms):', response.latencyMs);
  console.log('Uso de tokens:', response.usage);
  console.log('Rate limit headers:', response.rateLimit);
  console.log('\nResposta recebida:\n', response.content);
}

main().catch((err) => {
  console.error('Falha no teste de integração Groq:', err instanceof Error ? err.message : err);
  process.exit(1);
});
