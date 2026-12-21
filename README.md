# Cuidar & Entender — Assistente Virtual de Saúde com IA

Plataforma web modular e acessível de **assistente virtual educativo de saúde** em português brasileiro, projetada com arquitetura segura desde o início, separação estrita entre **conhecimento médico público revisado (Categoria A)** e **registros pessoais do paciente (Categoria B)**, busca híbrida **RAG com PostgreSQL + `pgvector`**, integração desacoplada à **GroqCloud** e conformidade orientada à **LGPD**.

> **Aviso Clínico Obrigatório:** Este sistema tem finalidade **estritamente educativa e informativa**. Ele **não realiza diagnósticos**, **não prescreve medicamentos**, **não altera tratamentos** e **não substitui médicos, dentistas, enfermeiros ou farmacêuticos**. Em caso de emergência médica, ligue **192 (SAMU)**; para apoio emocional 24h, ligue **188 (CVV)**.

---

## Principais Funcionalidades

### Atendimento Conversacional (Assistente Virtual)
- **Streaming SSE progressivo** (`POST /api/ai/chat/stream`) com botão para **cancelar geração** (`AbortController`).
- **Leitura estruturada** para respostas extensas (parágrafos, listas e destaques renderizados com segurança em React, sem `dangerouslySetInnerHTML`), cópia rápida e **leitura em voz alta (Web Speech TTS `pt-BR`)** + **ditado por microfone (STT `pt-BR`)**.
- **Histórico de conversas isolado por usuário** com busca local, skeleton loading e exclusão definitiva (direito do titular LGPD).
- **Exibição transparente das fontes consultadas** (título, instituição de origem, versão, categoria, responsável e data de revisão) e botão discreto **"Ajudou? Sim / Não"** (sem texto livre) nas respostas da Categoria A.
- **Failover automático opcional de IA:** suporte desacoplado a provedor reserva (**Gemini** ou **NVIDIA NIM**) em caso de `HTTP 429`, timeout ou indisponibilidade da Groq, sempre abaixo do `OutboundDataGuard`.
- **Detecção local de emergências** com banner imediato e acionamento direto para **192 (SAMU)** e **188 (CVV)**.
- Tratamento amigável de indisponibilidade da API externa e limite de requisições (`HTTP 429` com contagem regressiva).

### Área do Paciente — Meus Registros (Categoria B · 100% Local)
- **Cadastro, edição e exclusão de exames, medicamentos e consultas** isolados na conta autenticada (`user_id`, com proteção anti-IDOR e CSRF), jamais enviados à API externa gratuita.
- **Controle de medicamentos em uso vs. encerrados:** botão **Encerrar uso / Retomar uso** e filtros dedicados mantendo o histórico sem apagar registros, refletindo apenas medicamentos ativos no chat local.
- **Ficha de saúde imprimível (100% no navegador):** pré-visualização limpa com `@media print` em preto e branco (inclusive no modo Alto Contraste) reunindo medicamentos em uso, próximas consultas, últimos exames e aviso clínico.
- **Direitos do titular (LGPD):** no modal de *Privacidade e LGPD*, exportação completa dos próprios dados em JSON (`GET /api/account/export`) e exclusão definitiva da conta em 2 passos com confirmação de senha (`DELETE /api/account`).
- **Faixa unificada de indicadores**, busca integrada, botão *"Entender exame"* e download de lembrete de medicação em formato **`.ics`** para o calendário.

### Governança Clínica e Auditoria (Perfis `reviewer` e `admin`)
- **Base de Conhecimento Médico (RAG):** ingestão por texto estruturado ou upload multipart (`.pdf`, `.txt`, `.md`), validação de Magic Bytes e bloqueio automático contra prontuários/PII, filtros por busca/categoria/status, paginação, ativação/desativação e exclusão.
- **Consumo, Clareza e Auditoria Técnica (`admin`):** indicadores operacionais (provedor/modelo ativo e reserva, requisições, erros `429`/falhas, consumo de tokens com medidor de janela TPM), **taxa de clareza por documento-fonte RAG**, gráficos proporcionais de auditoria, tabela filtrável/paginada **sem conteúdo clínico** e botão de expurgo LGPD.

---

## Arquitetura e Separação de Privacidade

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

## Stack Tecnológica

### Backend (`backend/`)
- **Runtime e Framework:** Node.js (ESM) + **Fastify 5** + **TypeScript**
- **Banco de Dados e Vetores:** **PostgreSQL** (`pg`) + **`pgvector`** (`vector(384)`, índice HNSW cosseno + busca híbrida `tsvector('portuguese')`)
- **Camada de IA Desacoplada:** **GroqCloud** via `groq-sdk` (`AIProvider`, `GroqProvider`, `AIProviderFactory`, `ModelRegistry`, `PromptManager`, `AIResponseValidator`, `UsageController`) — preparada para substituição por NVIDIA NIM, Gemini ou provedor OpenAI-compatível
- **RAG:** `EmbeddingProvider` desacoplado (`local-hash` 384d offline por padrão ou `openai-compatible` via `/v1/embeddings`), `DocumentParser` (`unpdf` + Magic Bytes), `TextChunker`, `VectorStore` e `RagService`
- **Segurança & LGPD:** sessões em cookie `HttpOnly` + `SameSite=Lax` + validação CSRF, hash `scrypt` + SHA-256, `@fastify/helmet`, `@fastify/cors`, `@fastify/rate-limit`, `QueryClassifier`, `OutboundDataGuard`, `PromptInjectionGuard`, `EmergencyDetector` e `AuditLogger`
- **Validação, Documentação e Testes:** **Zod v4** (`fastify-type-provider-zod`), **OpenAPI 3 / Swagger UI** (`/docs`), **Vitest**

### Frontend (`frontend/`)
- **Framework e Estilização:** **React 18** + **TypeScript** + **Vite 6** + **Tailwind CSS 3** (`tailwind.config.cjs` em CommonJS para recarregamento limpo também em Node 22+/26) + `lucide-react`
- **Design System HealthTech:** paleta institucional equilibrada — azul profundo (`#0F2942`), verde suave de saúde (`#1F7A5C`), áreas principais brancas (`#FFFFFF`), fundo secundário cinza frio (`#F5F7FA`) e acento contido (`vault`) para Categoria B; tipografia **Plus Jakarta Sans** + **Inter** com `tabular-nums`
- **Navegação e Layout:** App Shell com **Sidebar recolhível** categorizada no desktop e drawer em mobile/tablet, topbar com status ao vivo da IA, tela de autenticação em split-screen, skeleton loaders e notificações toast
- **Acessibilidade (WCAG 2.2 AA/AAA):** controle de tamanho de fonte em 4 níveis (`100%`–`138%`), **Modo Alto Contraste** com troca instantânea sem borrão, foco visível por teclado, `prefers-reduced-motion`, áreas de toque ≥ 40–44px, TTS e STT em `pt-BR`

---

## Estrutura de Diretórios

```text
projeto-idoso/
├── README.md
├── backend/
│   ├── .env.example                 # Modelo completo de variáveis de ambiente
│   ├── package.json                 # Scripts: dev, build, typecheck, db:migrate, test, smoke:groq
│   ├── scripts/
│   │   └── testGroqSmoke.ts         # Teste manual com pergunta fictícia Categoria A
│   ├── src/
│   │   ├── app.ts                   # Bootstrap Fastify, segurança, Swagger e registro de módulos
│   │   ├── server.ts                # Entrypoint HTTP + shutdown seguro
│   │   ├── config/env.ts            # Validação Zod das variáveis de ambiente
│   │   ├── ai/                      # AIProvider, GroqProvider, Factory, ModelRegistry, PromptManager, AIResponseValidator, UsageController
│   │   ├── rag/                     # EmbeddingProvider, DocumentParser, TextChunker, VectorStore (pgvector), RagService
│   │   ├── security/                # OutboundDataGuard, QueryClassifier, PromptInjectionGuard, EmergencyDetector, AuditLogger, authMiddleware
│   │   ├── db/                      # Pool pg + migrações SQL (001_core_chat_auth, 002_rag_knowledge, 003_patient_records_and_audit)
│   │   ├── modules/                 # auth, chat, knowledge, patient, admin
│   │   └── utils/                   # safeLogger, fileValidation (Magic Bytes)
│   └── tests/                       # 12 suítes Vitest (54 testes: IA, Chat SSE, RAG, CRUD Categoria B, 14 testes obrigatórios de segurança e OpenAPI)
├── frontend/
│   ├── index.html                   # Fontes Inter + Plus Jakarta Sans e metadados
│   ├── postcss.config.js            # Integração PostCSS apontando para tailwind.config.cjs
│   ├── tailwind.config.cjs          # Tokens visuais HealthTech (brand, health, canvas, vault, ink)
│   ├── vite.config.js               # Proxy /api -> http://localhost:3001
│   └── src/
│       ├── App.tsx                  # Shell principal (Sidebar, Header, rotas internas, Footer e LGPD)
│       ├── index.css                # Primitivas CSS (.panel, .btn-*, .field, .status-pill, Alto Contraste)
│       ├── types/api.ts             # Contratos TypeScript espelhando a API
│       ├── services/api.ts          # Cliente HTTP + CSRF + leitor SSE com AbortSignal
│       ├── utils/speech.ts          # Síntese de voz acessível pt-BR
│       └── components/
│           ├── Sidebar.tsx          # Menu lateral recolhível por categorias + drawer mobile
│           ├── Header.tsx           # Topbar com título da seção, status IA e acessibilidade
│           ├── AuthScreen.tsx       # Acesso/cadastro em split-screen institucional
│           ├── ChatWorkspace.tsx    # Workspace conversacional com histórico, SSE, voz e sugestões
│           ├── MessageBubble.tsx    # Mensagens diferenciadas por categoria com FormattedText e fontes
│           ├── SourcesList.tsx      # Accordion de referências médicas revisadas
│           ├── EmergencyBanner.tsx  # Alerta imediato com links tel:192 / tel:188
│           ├── PatientRecordsPanel.tsx # CRUD privado Categoria B + KPIs + exportação .ics
│           ├── AdminPanel.tsx       # Curadoria RAG (tabela + upload) e Dashboard Consumo/Auditoria
│           ├── ConsentModal.tsx     # Termo LGPD e consentimento registrado
│           ├── ProfessionalDisclaimer.tsx # Aviso clínico expansível
│           ├── Toast.tsx            # Notificações discretas
│           └── ui/                  # Skeleton.tsx e FormattedText.tsx
└── docs/
    ├── SEGURANCA_E_LIMITACOES.md
    └── CHECKLIST_VALIDACAO_CLINICA_REGULATORIA.md
```

---

## Endpoints da API REST (Documentados em `/docs`)

| Método | Endpoint | Acesso | Descrição |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Público | Cadastro de paciente + cookie `HttpOnly` + `csrfToken` |
| `POST` | `/api/auth/login` | Público | Login seguro + cookie `HttpOnly` + `csrfToken` |
| `POST` | `/api/auth/logout` | Autenticado + CSRF | Revoga sessão e limpa cookie |
| `GET` | `/api/auth/me` | Autenticado | Perfil autenticado, `csrfToken` e status do consentimento LGPD |
| `POST` | `/api/auth/consent` | Autenticado + CSRF | Registra consentimento, finalidade e base legal (LGPD) |
| `GET` | `/api/account/export` | Autenticado | Exporta perfil, consentimentos, conversas e registros do próprio titular em JSON |
| `DELETE` | `/api/account` | Autenticado + Senha + CSRF | Exclui definitivamente a conta e todos os dados vinculados (`ON DELETE CASCADE`) |
| `POST` | `/api/ai/chat` | Autenticado + CSRF | Envio de pergunta (Categoria A via RAG+IA; Categoria B local; Emergência local) |
| `POST` | `/api/ai/chat/stream` | Autenticado + CSRF | Streaming SSE com cancelamento real (`AbortSignal`) e validação pós-geração |
| `POST` | `/api/ai/messages/:id/feedback` | Autenticado (dono) + CSRF | Registra se resposta educativa (Categoria A) ajudou (`helpful: boolean`, sem texto livre) |
| `GET` | `/api/ai/models` | Autenticado | Lista modelos candidatos e disponibilidade real verificada na conta Groq |
| `GET` | `/api/ai/status` | Público (sanitizado) | Estado técnico do provedor de IA e banco (sem expor segredos) |
| `GET` | `/api/ai/conversations` | Autenticado | Lista conversas do próprio paciente |
| `GET` | `/api/ai/conversations/:id` | Autenticado (dono) | Detalhe e mensagens da conversa (isolamento anti-IDOR) |
| `DELETE` | `/api/ai/conversations/:id` | Autenticado (dono) + CSRF | Exclusão definitiva da conversa (direito do titular LGPD) |
| `GET` | `/api/patient/records` | Autenticado | Consulta exames, medicamentos e consultas do próprio paciente (Categoria B) |
| `GET` | `/api/patient/records/:userId` | Autenticado (dono) | Consulta validando estritamente propriedade contra IDOR |
| `POST` | `/api/patient/records/exams` | Autenticado + CSRF | Cadastra exame no histórico privado do paciente |
| `PATCH` | `/api/patient/records/exams/:id` | Autenticado (dono) + CSRF | Atualiza exame do próprio paciente (anti-IDOR) |
| `DELETE` | `/api/patient/records/exams/:id` | Autenticado (dono) + CSRF | Remove exame do histórico privado |
| `POST` | `/api/patient/records/medications` | Autenticado + CSRF | Cadastra medicamento no histórico privado do paciente |
| `PATCH` | `/api/patient/records/medications/:id` | Autenticado (dono) + CSRF | Atualiza medicamento ou altera situação ativo/encerrado |
| `DELETE` | `/api/patient/records/medications/:id` | Autenticado (dono) + CSRF | Remove medicamento do histórico privado |
| `POST` | `/api/patient/records/appointments` | Autenticado + CSRF | Cadastra consulta no histórico privado do paciente |
| `PATCH` | `/api/patient/records/appointments/:id` | Autenticado (dono) + CSRF | Atualiza consulta do próprio paciente (anti-IDOR) |
| `DELETE` | `/api/patient/records/appointments/:id` | Autenticado (dono) + CSRF | Remove consulta do histórico privado |
| `GET` | `/api/knowledge/documents` | `admin` / `reviewer` | Lista documentos médicos revisados na base RAG |
| `POST` | `/api/knowledge/documents` | `admin` / `reviewer` + CSRF | Indexa documento autorizado (JSON ou upload multipart PDF/TXT/MD) |
| `PATCH` | `/api/knowledge/documents/:id` | `admin` / `reviewer` + CSRF | Atualiza metadados, reindexa versão ou ativa/desativa documento |
| `DELETE` | `/api/knowledge/documents/:id` | `admin` / `reviewer` + CSRF | Remove documento e vetores associados |
| `GET` | `/api/ai/admin/usage` | `admin` | Consumo agregado de tokens/requisições e eventos técnicos de auditoria |
| `POST` | `/api/ai/admin/retention/purge` | `admin` + CSRF | Expurga conversas vencidas conforme política de retenção LGPD |

---

## Variáveis de Ambiente (`backend/.env`)

Copie `backend/.env.example` para `backend/.env` e preencha localmente (**nunca** faça commit do `.env` nem exponha chaves no frontend):

| Variável | Padrão | Descrição |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | `development`, `test` ou `production` |
| `PORT` | `3001` | Porta HTTP do servidor Fastify |
| `CORS_ORIGIN` | `http://localhost:5173,http://localhost:3000` | Origens permitidas separadas por vírgula |
| `AI_PROVIDER` | `groq` | Provedor ativo (`groq`; extensível via `AIProviderFactory`) |
| `GROQ_API_KEY` | *(vazio)* | Chave da API GroqCloud (obrigatória para chamadas reais na Groq) |
| `GROQ_BASE_URL` | `https://api.groq.com/openai/v1` | Endpoint OpenAI-compatível oficial da GroqCloud |
| `GROQ_MODEL` | `qwen/qwen3.8-27b` | Modelo configurável (candidatos: `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `openai/gpt-oss-safeguard-20b`) |
| `AI_MAX_TOKENS` | `1000` | Teto rígido de tokens por resposta (64–4096) |
| `AI_TIMEOUT` | `30000` | Timeout máximo por tentativa em milissegundos |
| `AI_TEMPERATURE` | `0.2` | Temperatura de geração |
| `AI_MAX_RETRIES` | `2` | Retries controlados apenas para erros transitórios (5xx / 429 curto) |
| `AI_MAX_REQUESTS_PER_MINUTE` | `20` | Rate limit preventivo interno (RPM) |
| `AI_MAX_TOKENS_PER_MINUTE` | `6000` | Orçamento preventivo interno de tokens por minuto (TPM) |
| `OUTBOUND_DATA_GUARD_STRICT` | `true` | Bloqueio de saída fail-closed contra PII/PHI (manter `true`) |
| `DATABASE_URL` | *(vazio)* | URL PostgreSQL (`postgresql://user:pass@host:5432/db`). Vazio usa modo memória apenas em dev/testes |
| `DATABASE_SSL` | `false` | Habilita TLS na conexão com o PostgreSQL (`true` recomendado em produção) |
| `SESSION_SECRET` | *(aleatório em dev)* | Segredo mínimo de 32 caracteres (**obrigatório em produção**) |
| `SESSION_COOKIE_NAME` | `saude_sid` | Nome do cookie `HttpOnly` de sessão |
| `SESSION_TTL_HOURS` | `24` | Validade da sessão em horas |
| `CONVERSATION_RETENTION_DAYS` | `90` | Prazo de retenção das conversas antes do expurgo LGPD |
| `ENABLE_SWAGGER` | `true` | Exposição do Swagger UI em `/docs` (`false` recomendado em produção) |
| `EMBEDDING_PROVIDER` | `local-hash` | `local-hash` (384d offline) ou `openai-compatible` (`/v1/embeddings`) |
| `EMBEDDING_MODEL` | `local-ptbr-medical-384` | Modelo de embedding utilizado na indexação RAG |
| `EMBEDDING_API_URL` | *(vazio)* | URL base do endpoint `/v1/embeddings` quando `EMBEDDING_PROVIDER=openai-compatible` |
| `EMBEDDING_API_KEY` | *(vazio)* | Chave opcional para provedor externo de embeddings |
| `RAG_TOP_K` | `4` | Quantidade máxima de trechos recuperados por pergunta |
| `RAG_MIN_SIMILARITY` | `0.12` | Limiar mínimo de relevância híbrida |

---

## Limites, Modelos e Custos do Provedor (GroqCloud)

- **Disponibilidade dinâmica:** a aplicação não presume que todos os modelos candidatos (`qwen/qwen3.8-27b`, `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `openai/gpt-oss-safeguard-20b`) estejam liberados ou gratuitos indefinidamente na conta. Consulte `GET /api/ai/models?refresh=true` ou o painel da Groq (`https://console.groq.com/settings/limits`) para verificar os modelos ativos e limites vigentes.
- **Limites do plano gratuito (referência):** aplicados por organização e por modelo em cotas de **RPM** (~10–30), **RPD** (~1.000), **TPM** (~8.000) e **TPD** (~200.000). Respostas `HTTP 429` com `retry-after` e `x-ratelimit-*` são tratadas automaticamente no `GroqProvider` e exibidas de forma amigável no chat.
- **Evolução e troca de provedor:** para uso contínuo em produção, recomenda-se plano pago com controle de gastos (*spend limits*) e análise contratual/DPA, ou a troca de provedor via `AI_PROVIDER` implementando a interface `AIProvider` na `AIProviderFactory`.
- **Embeddings:** como a GroqCloud não oferece `/openai/v1/embeddings`, a geração de vetores do RAG é desacoplada por meio do `EmbeddingProvider`.

---

## Instalação e Execução Local

### Pré-requisitos
- **Node.js 18+** (validado em Node `v26.15.1`)
- **PostgreSQL 15+** com a extensão **`pgvector`** (opcional em demonstração local em memória; obrigatório para persistência real e produção)

### 1. Subir PostgreSQL + `pgvector` (opcional, recomendado para persistência real)
```powershell
docker compose up -d
```

### 2. Configurar e iniciar o Backend
```powershell
cd backend
npm install
Copy-Item .env.example .env
# Edite backend/.env e informe GROQ_API_KEY
# Para persistência real no Docker acima, configure:
# DATABASE_URL=postgresql://saude:saude_dev_local@localhost:5432/assistente_saude
```

Se estiver usando PostgreSQL com `pgvector`, aplique as migrações SQL e (opcionalmente, fora de produção) o seed fictício:
```powershell
npm run db:migrate
npm run db:seed
```

Inicie o servidor backend (porta `3001`, Swagger UI em `http://localhost:3001/docs`):
```powershell
npm run dev
```

> Em ambiente de desenvolvimento, o modo em memória ou o `npm run db:seed` disponibilizam documentos públicos educativos de exemplo e duas contas **fictícias** para testes locais:
> - **Paciente:** `paciente.demo@saude.local` / `PacienteDemo#2026`
> - **Administrador:** `admin.demo@saude.local` / `AdminDemo#2026`

### 3. Instalar e iniciar o Frontend (em outro terminal)
```powershell
cd frontend
npm install
npm run dev
```

Acesse **`http://localhost:5173`** no navegador.

---

## Testes Automatizados e Validação

```powershell
# Backend: tipagem estrita, build e 16 suítes (64 testes — IA, failover, Chat SSE, feedback, RAG, CRUD Categoria B, LGPD e 14 testes obrigatórios)
cd backend
npm run typecheck
npm run build
npm test

# Teste manual contra a GroqCloud real (pergunta fictícia Categoria A; requer GROQ_API_KEY no .env)
npm run smoke:groq

# Frontend: tipagem estrita, ESLint (Hooks + A11y), build e testes ponta a ponta (Playwright com IA mockada)
cd ../frontend
npm run typecheck
npm run lint
npm run build
npm run test:e2e
```

O pipeline em `.github/workflows/ci.yml` executa automaticamente backend, frontend (incluindo ESLint) e os testes E2E com Playwright a cada push ou Pull Request.

---

## Segurança, Limitações e Validação Pré-Produção

Antes de operar a aplicação com dados reais de pacientes, consulte obrigatoriamente:
- [Relatório de Segurança, Privacidade e Limitações](docs/SEGURANCA_E_LIMITACOES.md)
- [Checklist de Validação Clínica, Jurídica (LGPD) e Regulatória](docs/CHECKLIST_VALIDACAO_CLINICA_REGULATORIA.md)
