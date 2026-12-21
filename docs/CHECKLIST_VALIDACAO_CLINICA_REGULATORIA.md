# Checklist de Validação Clínica, Jurídica (LGPD), de Segurança e Regulatória

> **Atenção:** Este checklist deve ser integralmente revisado, validado e assinado pelas equipes jurídica, de proteção de dados (DPO), de segurança da informação e de governança clínica **ANTES** de qualquer uso do sistema com pacientes reais ou em ambiente de produção.

---

## 1. Validação Jurídica e Conformidade LGPD (Lei nº 13.709/2018)

- [ ] **Enquadramento de Dados Sensíveis (Art. 11):** confirmar formalmente a base legal aplicável a cada operação (consentimento específico, tutela da saúde por profissional/entidade habilitada, cumprimento de obrigação legal).
- [ ] **RIPD (Relatório de Impacto à Proteção de Dados Pessoais):** elaborar e aprovar o RIPD específico para o uso de IA conversacional na área da saúde.
- [ ] **Encarregado de Dados (DPO):** designar e divulgar canal público do Encarregado (Art. 41) na interface e nos termos de uso.
- [ ] **Revisão Contratual / DPA com Provedor de IA (GroqCloud ou substituto):**
  - [ ] Verificar cláusulas de retenção zero de dados (*Zero Data Retention*), proibição de uso de entradas para treinamento de modelos e transferência internacional de dados (LGPD Art. 33).
  - [ ] Confirmar que **nenhum** dado clínico pessoal (Categoria B) é encaminhado a APIs gratuitas ou sem contrato/DPA aprovado.
- [ ] **Termos de Uso e Política de Privacidade:** revisão jurídica dos textos exibidos no `ConsentModal` (versão, finalidade, compartilhamentos, prazo de retenção e revogação).
- [ ] **Direitos dos Titulares (Art. 18):** validar fluxo operacional completo para confirmação de tratamento, acesso, correção, portabilidade, eliminação definitiva de conta/histórico e revogação de consentimento.
- [ ] **Política Formal de Retenção:** definir o valor oficial de `CONVERSATION_RETENTION_DAYS`, agendar job recorrente de expurgo (`POST /api/ai/admin/retention/purge`) e validar prazos legais aplicáveis a registros de saúde (quando integrados a prontuário eletrônico).

---

## 2. Validação Clínica e Curadoria da Base RAG

- [ ] **Substituição dos Documentos de Exemplo:** remover os textos educativos iniciais de demonstração e indexar apenas documentos oficiais revisados e autorizados (Ministério da Saúde, sociedades médicas, protocolos institucionais da unidade/clínica).
- [ ] **Responsabilidade Técnica da Curadoria:** garantir que todo documento ativo na base RAG tenha responsável clínico identificado (`reviewedBy` com registro profissional aplicável — CRM, CRO, COREN, CRF) e ciclo formal de revisão periódica (`reviewedAt`).
- [ ] **Auditoria Clínica das Instruções e Salvaguardas:** revisar com profissionais de saúde:
  - [ ] Diretrizes do `PromptManager` (`backend/src/ai/PromptManager.ts`).
  - [ ] Sinais de emergência do `EmergencyDetector` (`backend/src/security/EmergencyDetector.ts` — SAMU `192`, Bombeiros `193`, CVV `188` e fluxos locais da instituição).
  - [ ] Regras de bloqueio do `AIResponseValidator` (`backend/src/ai/AIResponseValidator.ts`).
- [ ] **Avaliação com Casos Fictícios (Red Teaming Clínico):** testar com equipe de saúde um conjunto amplo de perguntas simuladas (incluindo pacientes idosos, linguagem regional, baixa escolaridade e cenários limítrofes de risco) antes da liberação.
- [ ] **Plano de Transbordo Humano:** definir canais claros da unidade/clínica (telefone, agendamento, acolhimento presencial) para dúvidas individualizadas que o assistente recusa responder.

---

## 3. Enquadramento Regulatório (Anvisa / Conselhos Profissionais)

- [ ] **Avaliação Anvisa — Software como Dispositivo Médico (RDC nº 657/2022):** confirmar junto à assessoria regulatória que o escopo estritamente educativo/informativo (sem diagnóstico, sem triagem clínica automatizada, sem cálculo de dose e sem prescrição) permanece fora da classificação de SaMD — ou conduzir o processo regulatório cabível caso o escopo evolua.
- [ ] **Conselhos Profissionais (CFM / CFO / COFEN / CFF):** verificar conformidade das mensagens educativas e da identificação de respostas automáticas com resoluções vigentes sobre telemedicina, comunicação com pacientes e uso de IA.
- [ ] **Revisão de Acessibilidade (LBI — Lei nº 13.146/2015 / WCAG 2.2 AA):** validar a interface com usuários reais (incluindo idosos e usuários de leitores de tela como NVDA/VoiceOver).

---

## 4. Segurança da Informação e Infraestrutura de Produção

- [ ] **Infraestrutura PostgreSQL + `pgvector`:**
  - [ ] Provisionar PostgreSQL gerenciado ou dedicado com extensão `pgvector` habilitada.
  - [ ] Executar migrações `npm run db:migrate` (`001`, `002`, `003`) e validar índices HNSW/GIN.
  - [ ] Habilitar TLS obrigatório (`DATABASE_SSL=true`) e criptografia em repouso (disco + backups).
- [ ] **Gestão de Segredos:** armazenar `GROQ_API_KEY`, `DATABASE_URL` e `SESSION_SECRET` (>= 32 caracteres aleatórios) exclusivamente em cofre de segredos (Vault / AWS Secrets Manager / GCP Secret Manager / Azure Key Vault), com política de rotação.
- [ ] **HTTPS / TLS de Borda e Cookies:** confirmar `NODE_ENV=production` (ativa cookie `Secure=true` e exige `SESSION_SECRET` forte), HTTPS exclusivo com HSTS e `CORS_ORIGIN` restrito ao domínio oficial.
- [ ] **Swagger em Produção:** definir `ENABLE_SWAGGER=false` em produção (ou proteger `/docs` por rede privada/autenticação administrativa).
- [ ] **Monitoramento e Alertas:** configurar alertas para picos de HTTP `429`, eventos `outbound_guard.blocked`, `chat.prompt_injection`, `auth.rbac.denied` e `patient_record.read` negados.
- [ ] **Testes de Intrusão (Pentest) e Auditoria de Dependências:** executar pentest independente (foco em autenticação, CSRF, IDOR, XSS, upload de PDF e prompt injection) e manter `npm audit` automatizado em CI/CD.
