# 🩺 Cuidar & Entender — Assistente Virtual de Saúde com IA 🇧🇷

Aplicação web modular e acessível de **assistente virtual educativo de saúde** em português brasileiro, construída com arquitetura segura desde o início, separação estrita entre **conhecimento médico público revisado (Categoria A)** e **informações pessoais do paciente (Categoria B)**, busca vetorial **RAG com PostgreSQL + `pgvector`**, integração desacoplada à **GroqCloud** e conformidade orientada à **LGPD**.

> **Aviso Clínico Obrigatório:** Este sistema tem finalidade **estritamente educativa e informativa**. Ele **não realiza diagnósticos**, **não prescreve medicamentos**, **não altera tratamentos** e **não substitui médicos, dentistas, enfermeiros ou farmacêuticos**. Em caso de emergência médica, ligue **192 (SAMU)**; para apoio emocional 24h, ligue **188 (CVV)**.

---

## 🧭 Arquitetura e Separação de Privacidade

```mermaid
flowchart TD
    U[Paciente Autenticado<br/>Cookie HttpOnly + CSRF] --> B[Backend Fastify + TypeScript]
    B --> C{QueryClassifier}

    C -- "Emergência (192 / 188)" --> E[EmergencyDetector Local<br/>Encaminhamento imediato]
    C -- "Prompt Injection / Outro Paciente" --> X[Bloqueio + AuditLogger]
    C -- "Fora de Escopo" --> O[Recusa Educativa Local]

    C -- "Categoria B<br/>(Exames, Remédios, Consultas)" --> P[PatientRecordService<br/>Banco PostgreSQL Isolado por user_id]
    P --> R1[Resposta Controlada Local<br/>ZERO envio à IA externa]

    C -- "Categoria A<br/>(Conhecimento Médico Geral)" --> RAG[RagService<br/>PostgreSQL + pgvector + tsvector PT-BR]
    RAG --> PM[PromptManager<br/>Contexto não confiável delimitado]
    PM --> OG[OutboundDataGuard<br/>Fail-Closed contra PII/PHI]
    OG --> AI[AIProviderFactory -> GroqProvider<br/>https://api.groq.com/openai/v1]
    AI --> VAL[AIResponseValidator<br/>Bloqueia diagnóstico/prescrição]
    VAL --> R2[Resposta Automática + Fontes Revisadas + Aviso Clínico]
```

---

## 🛠️ Stack Tecnológica

### Backend (`backend/`)
- **Runtime e Framework:** Node.js (ESM) + **Fastify 5** + **TypeScript**
- **Banco de Dados e Vetores:** **PostgreSQL** (`pg`) + **`pgvector`** (`vector(384)`, índice HNSW cosseno + busca híbrida `tsvector('portuguese')`)
- **IA (Camada Desacoplada):** **GroqCloud** via `groq-sdk` (`AIProvider`, `GroqProvider`, `AIProviderFactory`, `ModelRegistry`, `PromptManager`, `AIResponseValidator`, `UsageController`) — preparada para substituição por NVIDIA NIM, Gemini ou provedor OpenAI-compatível
- **RAG:** `EmbeddingProvider` desacoplado (`local-hash` 384d offline por padrão ou `openai-compatible` via `/v1/embeddings`), `DocumentParser` (`unpdf` + Magic Bytes), `TextChunker`, `VectorStore` e `RagService`
- **Segurança & LGPD:** cookies `HttpOnly` + `SameSite=Lax` + CSRF, `scrypt` + SHA-256, `@fastify/helmet`, `@fastify/cors`, `@fastify/rate-limit`, `QueryClassifier`, `OutboundDataGuard`, `PromptInjectionGuard`, `EmergencyDetector` e `AuditLogger`
- **Validação, Docs e Testes:** **Zod v4** (`fastify-type-provider-zod`), **OpenAPI 3 / Swagger UI** (`/docs`), **Vitest**

### Frontend (`frontend/`)
- **Framework:** **React 18** + **TypeScript** + **Vite 6** + **Tailwind CSS 3**
- **Acessibilidade (WCAG 2.2 AA/AAA):** paleta acolhedora de alta legibilidade (`paper`, `pine`, `ink`), tipografia `Lexend` + `Fraunces`, zoom real em 4 níveis (`100%`–`145%`), modo Alto Contraste, alvos de toque `>= 44px`, leitura em voz alta (Web Speech TTS `pt-BR`) e entrada por microfone (STT `pt-BR`)
- **Interface Conversacional:** streaming SSE progressivo, botão de **cancelar geração** (`AbortController`), histórico isolado com exclusão definitiva, selos de resposta automática vs. consulta privada Categoria B, exibição das fontes médicas consultadas, alertas de emergência (`192`/`188`), estados amigáveis de indisponibilidade/HTTP `429`, painel de registros pessoais e painel administrativo de curadoria RAG/auditoria.

---

## 📁 Estrutura de Diretórios

```text
projeto-idoso/
├── backend/
│   ├── .env.example                 # Modelo completo de variáveis de ambiente
│   ├── package.json                 # Scripts: dev, build, typecheck, db:migrate, test, smoke:groq
│   ├── scripts/
│   │   └── testGroqSmoke.ts         # Teste manual com pergunta fictícia Categoria A
│   ├── src/
│   │   ├── app.ts                   # Bootstrap Fastify, segurança, Swagger e módulos
│   │   ├── server.ts                # Entrypoint HTTP + shutdown seguro
│   │   ├── config/env.ts            # Validação Zod das variáveis de ambiente
│   │   ├── ai/                      # AIProvider, GroqProvider, Factory, ModelRegistry, PromptManager, AIResponseValidator, UsageController
│   │   ├── rag/                     # EmbeddingProvider, DocumentParser, TextChunker, VectorStore (pgvector), RagService
│   │   ├── security/                # OutboundDataGuard, QueryClassifier, PromptInjectionGuard, EmergencyDetector, AuditLogger, authMiddleware
│   │   ├── db/                      # Pool pg + migrações SQL (001_core_chat_auth, 002_rag_knowledge, 003_patient_records_and_audit)
│   │   ├── modules/                 # auth, chat, knowledge, patient, admin
│   │   └── utils/                   # safeLogger, fileValidation (Magic Bytes)
│   └── tests/                       # Suítes Vitest (IA, Chat, RAG, 14 Testes Obrigatórios de Segurança, Contrato OpenAPI)
├── frontend/
│   └── src/
│       ├── types/api.ts             # Contratos TypeScript da API
│       ├── services/api.ts          # Cliente HTTP + CSRF + leitor SSE com AbortSignal
│       ├── utils/speech.ts          # Síntese de voz acessível pt-BR
│       └── components/              # AuthScreen, ChatWorkspace, MessageBubble, SourcesList, EmergencyBanner, ConsentModal, PatientRecordsPanel, AdminPanel, Header, ProfessionalDisclaimer
└── docs/
    ├── SEGURANCA_E_LIMITACOES.md
    └── CHECKLIST_VALIDACAO_CLINICA_REGULATORIA.md
```

---

## 📡 Endpoints da API REST (Documentados em `/docs`)

| Método | Endpoint | Acesso | Descrição |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Público | Cadastro de paciente + cookie de sessão `HttpOnly` + `csrfToken` |
| `POST` | `/api/auth/login` | Público | Login seguro + cookie `HttpOnly` + `csrfToken` |
| `POST` | `/api/auth/logout` | Autenticado + CSRF | Revoga sessão e limpa cookie |
| `GET` | `/api/auth/me` | Autenticado | Perfil autenticado, `csrfToken` e consentimento LGPD |
| `POST` | `/api/auth/consent` | Autenticado + CSRF | Registra consentimento, finalidade e base legal (LGPD) |
| `POST` | `/api/ai/chat` | Autenticado + CSRF | Envio de pergunta (Categoria A via RAG+IA; Categoria B local; Emergência local) |
| `POST` | `/api/ai/chat/stream` | Autenticado + CSRF | Streaming SSE com cancelamento real (`AbortSignal`) e validação pós-geração |
| `GET` | `/api/ai/models` | Autenticado | Lista modelos candidatos e disponibilidade real verificada na conta Groq |
| `GET` | `/api/ai/status` | Público (sanitizado) | Estado técnico do provedor de IA e banco (sem expor segredos) |
| `GET` | `/api/ai/conversations` | Autenticado | Lista conversas do próprio paciente |
| `GET` | `/api/ai/conversations/:id` | Autenticado (dono) | Detalhe e mensagens da conversa (isolamento anti-IDOR) |
| `DELETE` | `/api/ai/conversations/:id` | Autenticado (dono) + CSRF | Exclusão definitiva da conversa (direito do titular LGPD) |
| `GET` | `/api/patient/records` | Autenticado | Consulta controlada aos próprios exames, medicamentos e consultas (Categoria B) |
| `GET` | `/api/knowledge/documents` | `admin` / `reviewer` | Lista documentos médicos revisados na base RAG |
| `POST` | `/api/knowledge/documents` | `admin` / `reviewer` + CSRF | Indexa documento autorizado (JSON ou upload multipart PDF/TXT/MD) |
| `PATCH` | `/api/knowledge/documents/:id` | `admin` / `reviewer` + CSRF | Atualiza metadados, reindexa versão ou desativa documento desatualizado |
| `DELETE` | `/api/knowledge/documents/:id` | `admin` / `reviewer` + CSRF | Remove documento e vetores associados |
| `GET` | `/api/ai/admin/usage` | `admin` | Consumo agregado de tokens/requisições e resumo de auditoria técnica |
| `POST` | `/api/ai/admin/retention/purge` | `admin` + CSRF | Expurga conversas vencidas conforme política de retenção LGPD |

---

## ⚙️ Variáveis de Ambiente (`backend/.env`)

Copie `backend/.env.example` para `backend/.env` e configure localmente (**nunca** faça commit do `.env` nem coloque chaves no frontend):

| Variável | Padrão | Descrição |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | `development`, `test` ou `production` |
| `PORT` | `3001` | Porta HTTP do servidor Fastify |
| `CORS_ORIGIN` | `http://localhost:5173,http://localhost:3000` | Origens permitidas separadas por vírgula |
| `AI_PROVIDER` | `groq` | Provedor ativo (`groq`; extensível para `nvidia-nim`, `gemini`, `openai-compatible`) |
| `GROQ_API_KEY` | *(vazio)* | Chave da API GroqCloud (obrigatória para chamadas reais na Groq) |
| `GROQ_BASE_URL` | `https://api.groq.com/openai/v1` | Endpoint OpenAI-compatível oficial da GroqCloud |
| `GROQ_MODEL` | `qwen/qwen3.8-27b` | Modelo inicial configurável (ex.: `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `openai/gpt-oss-safeguard-20b`) |
| `AI_MAX_TOKENS` | `1000` | Teto rígido de tokens por resposta (64–4096) |
| `AI_TIMEOUT` | `30000` | Timeout máximo por tentativa em milissegundos |
| `AI_TEMPERATURE` | `0.2` | Temperatura de geração (baixa para maior consistência informativa) |
| `AI_MAX_RETRIES` | `2` | Retries controlados apenas para erros transitórios (5xx / 429 curto) |
| `AI_MAX_REQUESTS_PER_MINUTE` | `20` | Rate limit preventivo interno (RPM) |
| `AI_MAX_TOKENS_PER_MINUTE` | `6000` | Orçamento preventivo interno de tokens por minuto (TPM) |
| `OUTBOUND_DATA_GUARD_STRICT` | `true` | Mantém o bloqueio de saída fail-closed ativo (não desabilitar em produção) |
| `DATABASE_URL` | *(vazio)* | URL PostgreSQL (`postgresql://user:pass@host:5432/db`). Vazio usa modo memória apenas em dev/testes |
| `DATABASE_SSL` | `false` | Habilita TLS na conexão com o PostgreSQL (recomendado `true` em produção) |
| `SESSION_SECRET` | *(aleatório em dev)* | Segredo mínimo de 32 caracteres (**obrigatório em produção**) |
| `SESSION_COOKIE_NAME` | `saude_sid` | Nome do cookie `HttpOnly` de sessão |
| `SESSION_TTL_HOURS` | `24` | Validade da sessão em horas |
| `CONVERSATION_RETENTION_DAYS` | `90` | Prazo de retenção das conversas antes de expurgo LGPD |
| `ENABLE_SWAGGER` | `true` | Exposição do Swagger UI em `/docs` (recomendado `false` em produção) |
| `EMBEDDING_PROVIDER` | `local-hash` | `local-hash` (384d offline) ou `openai-compatible` (`/v1/embeddings`) |
| `EMBEDDING_MODEL` | `local-ptbr-medical-384` | Modelo de embedding utilizado na indexação RAG |
| `EMBEDDING_API_URL` | *(vazio)* | URL base do endpoint `/v1/embeddings` quando `EMBEDDING_PROVIDER=openai-compatible` |
| `EMBEDDING_API_KEY` | *(vazio)* | Chave opcional para provedor externo de embeddings |
| `RAG_TOP_K` | `4` | Quantidade máxima de trechos recuperados por pergunta |
| `RAG_MIN_SIMILARITY` | `0.12` | Limiar mínimo de relevância híbrida |

---

## 📊 Limites, Modelos e Custos do Provedor (GroqCloud)

- **Disponibilidade dinâmica:** a plataforma **não presume** que todos os modelos candidatos (`qwen/qwen3.8-27b`, `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `openai/gpt-oss-safeguard-20b`) estejam liberados ou gratuitos indefinidamente na sua conta. Use `GET /api/ai/models?refresh=true` ou o console da Groq (`https://console.groq.com/settings/limits`) para consultar os modelos ativos e limites exatos da sua organização.
- **Limites do plano gratuito (referência):** aplicados por organização e por modelo com cotas de **RPM** (requisições/minuto, tipicamente ~10–30), **RPD** (requisições/dia, tipicamente ~1.000), **TPM** (tokens/minuto, tipicamente ~8.000) e **TPD** (tokens/dia, tipicamente ~200.000). Ao atingir o teto, a Groq retorna HTTP `429` com cabeçalhos `retry-after` e `x-ratelimit-*`, tratados automaticamente pelo `GroqProvider`.
- **Custos e escalabilidade:** para uso real contínuo, recomenda-se migrar para plano pago (*Developer* ou superior) com limites maiores, controle de gastos (*spend limits*) e análise contratual/DPA, ou alternar o provedor via `AI_PROVIDER` registrando um adaptador na `AIProviderFactory`.
- **Embeddings:** a GroqCloud **não** fornece endpoint `/openai/v1/embeddings`; por isso a geração de vetores do RAG é totalmente desacoplada via `EmbeddingProvider`.

---

## 🚀 Guia de Instalação e Execução

### Pré-requisitos
- **Node.js 18+** (testado em Node `v26.15.1` e npm `11.21.3`)
- **PostgreSQL 15+** com a extensão **`pgvector`** habilitada (opcional apenas para demonstração local em memória; obrigatório para persistência real e produção)

### 1. Instalar e configurar o Backend
```powershell
cd projeto-idoso/backend
npm install
Copy-Item .env.example .env
# Edite backend/.env adicionando GROQ_API_KEY e (opcionalmente) DATABASE_URL
```

Se estiver usando PostgreSQL com `pgvector`, aplique as migrações SQL:
```powershell
npm run db:migrate
```

Inicie o servidor backend (porta `3001`, Swagger em `http://localhost:3001/docs`):
```powershell
npm run dev
```
> *Em modo desenvolvimento sem `DATABASE_URL`, o backend inicializa automaticamente documentos públicos educativos de exemplo e duas contas **fictícias** (`paciente.demo@saude.local` / `PacienteDemo#2026` e `admin.demo@saude.local` / `AdminDemo#2026`) exclusivamente para testes locais.*

### 2. Instalar e iniciar o Frontend
```powershell
cd projeto-idoso/frontend
npm install
npm run dev
```
Acesse **`http://localhost:5173`** no navegador.

---

## 🧪 Testes Automatizados e Verificação

```powershell
# Backend: tipagem, build e 53 testes (IA, Chat SSE, RAG, 14 testes obrigatórios de segurança e contrato OpenAPI)
cd projeto-idoso/backend
npm run typecheck
npm run build
npm test

# Teste manual contra a GroqCloud real (usa apenas pergunta fictícia Categoria A; requer GROQ_API_KEY no .env)
npm run smoke:groq

# Frontend: tipagem estrita e build de produção
cd ../frontend
npm run typecheck
npm run build
```

---

## 🔒 Segurança, Limitações e Validação Pré-Produção

Antes de utilizar o sistema com pacientes reais, consulte obrigatoriamente:
- [Relatório de Segurança, Privacidade e Limitações](docs/SEGURANCA_E_LIMITACOES.md)
- [Checklist de Validação Clínica, Jurídica (LGPD) e Regulatória](docs/CHECKLIST_VALIDACAO_CLINICA_REGULATORIA.md)
