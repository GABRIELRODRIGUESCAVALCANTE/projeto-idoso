# Relatório Técnico de Segurança, Privacidade (LGPD) e Limitações

> **Projeto:** Assistente Virtual de Saúde com IA (`Cuidar & Entender`)  
> **Escopo deste relatório:** controles técnicos implementados, garantias arquiteturais de privacidade, limites conhecidos e pontos que exigem validação jurídica, clínica e de segurança antes do uso com dados reais de pacientes.

---

## 1. Arquitetura de Privacidade — Separação Estrita de Fluxos

Os dados tratados em aplicações de saúde são **dados pessoais sensíveis** (LGPD, Art. 5º, II e Art. 11). Por isso, o sistema separa o processamento em dois fluxos independentes:

| Fluxo | Tipo de Informação | Destino do Processamento | Envio para API Externa Gratuita |
| :--- | :--- | :--- | :--- |
| **Categoria A** | Conhecimento médico geral e não identificável (ex.: *"O que é hipertensão?"*, *"Como funciona um hemograma?"*) | Backend → `QueryClassifier` → RAG público revisado (`pgvector`) → `OutboundDataGuard` → Provedor de IA (GroqCloud) → `AIResponseValidator` | **Permitido apenas após validação** |
| **Categoria B** | Informações pessoais do paciente (exames, medicamentos, consultas, histórico ou laudos) | Backend → Autenticação (`HttpOnly`) → Autorização por propriedade (`userId`) → Banco protegido PostgreSQL → Resposta determinística local | **PROIBIDO (bloqueio fail-closed)** |
| **Emergências** | Sinais de gravidade aguda (dor no peito, falta de ar intensa, AVC, hemorragia, risco de autoagressão) | Backend → `EmergencyDetector` → Encaminhamento imediato SAMU `192` / Bombeiros `193` / CVV `188` | **Não acionado** |

---

## 2. Controles Técnicos Implementados

### 2.1 Bloqueio de Saída (`OutboundDataGuard` + `GuardedAIProvider`)
- **Localização:** `backend/src/security/OutboundDataGuard.ts`
- Opera em modo seguro por padrão (`OUTBOUND_DATA_GUARD_STRICT=true`).
- Envolve o `AIProvider` como decorator arquitetural (`GuardedAIProvider`), tornando impossível que chamadas de `chat()` ou `chatStream()` transmitam dados bloqueados à API externa.
- **Não considera a remoção do nome suficiente para anonimização:** bloqueia valores laboratoriais individuais (glicemia, HbA1c, creatinina, TSH, hemoglobina etc.), sinais vitais pessoais, posologias/receitas individuais, códigos CID-10, CPF, CNS (Cartão SUS), e-mails, telefones e payloads serializados de prontuário — mesmo quando o nome do paciente não está presente.
- O histórico conversacional enviado como contexto à IA em turnos subsequentes filtra estritamente turnos `category === 'general_health'`, impedindo que respostas anteriores da Categoria B contaminem chamadas futuras à API externa.

### 2.2 Autenticação, Sessões, CSRF e Autorização (RBAC / Anti-IDOR)
- **Sessões em cookies `HttpOnly`:** tokens opacos aleatórios de 256 bits; apenas o hash `SHA-256` é armazenado no banco (`sessions.token_hash`). `SameSite=Lax` sempre ativo e `Secure=true` em produção. Nenhum token de sessão é gravado em `localStorage`.
- **Senhas:** hashing via `scrypt` nativo com salt aleatório de 16 bytes e comparação em tempo constante (`crypto.timingSafeEqual`).
- **Proteção CSRF:** todas as requisições mutáveis autenticadas (`POST`, `PATCH`, `PUT`, `DELETE`) exigem cabeçalho `X-CSRF-Token` validado em tempo constante contra a sessão ativa.
- **Isolamento por titular (Anti-IDOR):** todas as consultas a conversas (`/api/ai/conversations*`) e registros pessoais (`/api/patient/records*`) validam estritamente `WHERE user_id = $authenticatedUserId`. Tentativas cruzadas retornam `403`/`404` e geram evento em `audit_logs`.
- **RBAC:** rotas da base RAG (`/api/knowledge/documents*`) exigem papel `admin` ou `reviewer`; rotas de consumo e expurgo (`/api/ai/admin/usage`, `/api/ai/admin/retention/purge`) exigem papel `admin`.

### 2.3 Proteção Contra Prompt Injection, XSS, SQL Injection e Documentos Maliciosos
- **SQL Injection:** todas as queries PostgreSQL utilizam parâmetros posicionais (`$1`, `$2`...) via `pg`.
- **Prompt Injection:** bloqueio na entrada (`PromptInjectionGuard`), delimitação explícita `<untrusted_reference_context>` no `PromptManager` com neutralização de tags XML, e bloqueio na ingestão da base RAG (`DocumentParser`).
- **Upload seguro:** validação por Magic Bytes reais (`%PDF`, UTF-8 sem bytes nulos, rejeição de binários `MZ`/`ELF`/`PK`), limite de 10 MB e rejeição automática de `<script>` e de documentos contendo prontuários/CPF/CNS.
- **Validação pós-geração (`AIResponseValidator`):** substitui deterministicamente no backend respostas vazias ou contendo prescrições, doses, alterações de tratamento, diagnósticos definitivos ou vazamento de prompt (inclusive via evento `replace` no SSE).
- **Cabeçalhos HTTP e Rate Limiting:** `@fastify/helmet`, `@fastify/cors` restrito a origens autorizadas, `@fastify/rate-limit` global e por rota de chat + `UsageController` interno por janela móvel (RPM/TPM).

### 2.4 Auditoria, Minimização de Dados e LGPD
- **Logs sanitizados (`SafeLogger` e `AuditLogger`):** registram apenas identificadores técnicos (`actorUserId`, `action`, `resourceType`, `category`, `outcome`, `reasonCode`, hash truncado de IP, contadores de tokens e latência). **Nunca** registram conteúdo de perguntas, respostas, prontuários, CPF ou chaves de API.
- **Consentimento:** registro versionado em `user_consents` com finalidade e base legal (`POST /api/auth/consent`).
- **Retenção e Exclusão:** cada conversa recebe prazo `retention_until` configurável (`CONVERSATION_RETENTION_DAYS`), com exclusão definitiva pelo próprio titular (`DELETE /api/ai/conversations/:id`) e rotina administrativa de expurgo (`POST /api/ai/admin/retention/purge`).

---

## 3. Limitações Conhecidas e Riscos Residuais

1. **Detecção heurística do `OutboundDataGuard`:** o bloqueio de saída usa regras determinísticas robustas, porém texto livre altamente criativo ou abreviado por um paciente pode eventualmente evadir heurísticas lexicais. Antes de produção com pacientes reais, recomenda-se complementar com revisão humana/DLP dedicado ou uso de infraestrutura de IA contratualmente aprovada (DPA/BAA ou inferência soberana local).
2. **Qualidade clínica não certificada:** a aprovação da suíte de 53 testes automatizados valida **controles técnicos de engenharia e segurança**, mas **NÃO** constitui validação clínica, certificação médica ou enquadramento regulatório (Anvisa/CFM).
3. **Embeddings padrão (`local-hash`):** o provedor padrão de embeddings em 384 dimensões funciona offline sem custo adicional e combina busca vetorial com `tsvector('portuguese')`. Para acurácia semântica superior em grandes acervos médicos, recomenda-se configurar um modelo neural multilíngue em português via `EMBEDDING_PROVIDER=openai-compatible` (ex.: Ollama local com `bge-m3` / `nomic-embed-text` ou serviço gerenciado compatível).
4. **Banco de dados em memória no modo dev sem `DATABASE_URL`:** quando `DATABASE_URL` não está definida, o servidor usa repositórios em memória apenas para facilitar testes locais. Em produção, `DATABASE_URL` (PostgreSQL + extensão `pgvector` + TLS `DATABASE_SSL=true`) e `SESSION_SECRET` forte (>= 32 caracteres) são obrigatórios.
5. **Criptografia em repouso e TLS de borda:** TLS em trânsito deve ser encerrado em proxy reverso confiável (Nginx/Caddy/Cloud Load Balancer com HTTPS obrigatório e HSTS) e a criptografia em repouso dos volumes/backups do PostgreSQL deve ser habilitada na infraestrutura de hospedagem.
6. **Contas de demonstração:** os usuários sintéticos de desenvolvimento (`paciente.demo@saude.local` e `admin.demo@saude.local`) só são populados quando `NODE_ENV !== 'production'` e sem `DATABASE_URL`. Jamais devem existir em produção.
