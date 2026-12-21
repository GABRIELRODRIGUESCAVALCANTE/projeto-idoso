-- Migração 004: Avaliação de Clareza das Respostas Educativas (Categoria A)
-- IMPORTANTE: Armazena APENAS o voto booleano (helpful) vinculado à mensagem da IA,
-- sem campo de texto livre para evitar coleta acidental de dados clínicos sensíveis.

CREATE TABLE IF NOT EXISTS answer_feedback (
  id UUID PRIMARY KEY,
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  helpful BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_answer_feedback_message
  ON answer_feedback(message_id);

CREATE INDEX IF NOT EXISTS idx_answer_feedback_user
  ON answer_feedback(user_id);
