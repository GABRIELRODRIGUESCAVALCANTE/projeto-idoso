import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  FileUp,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react';
import { api, ApiError } from '../services/api';
import type { AdminUsageResponse, KnowledgeDocumentSummary, PublicUser } from '../types/api';
import { TableRowsSkeleton } from './ui/Skeleton';

interface AdminPanelProps {
  user: PublicUser;
  section: 'knowledge' | 'usage';
  onNotify: (tone: 'success' | 'info' | 'error', message: string) => void;
}

const DOCS_PAGE_SIZE = 8;
const AUDIT_PAGE_SIZE = 10;

const OUTCOME_META: Record<
  'allowed' | 'blocked' | 'denied' | 'error',
  { label: string; pill: string; bar: string }
> = {
  allowed: {
    label: 'Permitido',
    pill: 'bg-health-50 text-health-800 border-health-200',
    bar: 'bg-health-600'
  },
  blocked: {
    label: 'Bloqueado (Guard)',
    pill: 'bg-vault-50 text-vault-700 border-vault-200',
    bar: 'bg-vault-600'
  },
  denied: {
    label: 'Negado (Acesso)',
    pill: 'bg-rose-50 text-rose-800 border-rose-200',
    bar: 'bg-rose-700'
  },
  error: {
    label: 'Erro técnico',
    pill: 'bg-canvas text-ink-soft border-canvas-border',
    bar: 'bg-slate-400'
  }
};

export default function AdminPanel({ user, section, onNotify }: AdminPanelProps) {
  const isAdmin = user.role === 'admin';
  const activeSection: 'knowledge' | 'usage' = section === 'usage' && isAdmin ? 'usage' : 'knowledge';

  // Base de conhecimento
  const [documents, setDocuments] = useState<KnowledgeDocumentSummary[]>([]);
  const [docSearch, setDocSearch] = useState('');
  const [docCategoryFilter, setDocCategoryFilter] = useState('all');
  const [docStatusFilter, setDocStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [docPage, setDocPage] = useState(1);
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [docError, setDocError] = useState<string | null>(null);
  const [pendingDeleteDocId, setPendingDeleteDocId] = useState<string | null>(null);

  // Formulário recolhível de ingestão
  const [ingestOpen, setIngestOpen] = useState(false);
  const [inputMode, setInputMode] = useState<'text' | 'file'>('text');
  const [title, setTitle] = useState('');
  const [source, setSource] = useState('');
  const [category, setCategory] = useState('cardiovascular');
  const [version, setVersion] = useState('1.0.0');
  const [reviewedBy, setReviewedBy] = useState(user.fullName);
  const [reviewedAt, setReviewedAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [content, setContent] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [submittingDoc, setSubmittingDoc] = useState(false);

  // Consumo e auditoria
  const [usageData, setUsageData] = useState<AdminUsageResponse | null>(null);
  const [loadingUsage, setLoadingUsage] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'allowed' | 'blocked' | 'denied' | 'error'>('all');
  const [auditPage, setAuditPage] = useState(1);

  const loadDocuments = async () => {
    setLoadingDocs(true);
    setDocError(null);
    try {
      const list = await api.listKnowledgeDocuments();
      setDocuments(list);
    } catch (err) {
      setDocError(err instanceof ApiError ? err.message : 'Erro ao listar documentos.');
    } finally {
      setLoadingDocs(false);
    }
  };

  const loadUsage = async () => {
    if (!isAdmin) return;
    setLoadingUsage(true);
    setUsageError(null);
    try {
      const res = await api.getAdminUsage();
      setUsageData(res);
    } catch (err) {
      setUsageError(
        err instanceof ApiError ? err.message : 'Erro ao carregar consumo e auditoria.'
      );
    } finally {
      setLoadingUsage(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    if (activeSection === 'knowledge') {
      api
        .listKnowledgeDocuments()
        .then((list) => {
          if (cancelled) return;
          setDocuments(list);
          setDocError(null);
        })
        .catch((err) => {
          if (cancelled) return;
          setDocError(err instanceof ApiError ? err.message : 'Erro ao listar documentos.');
        })
        .finally(() => {
          if (!cancelled) setLoadingDocs(false);
        });
    } else if (isAdmin) {
      api
        .getAdminUsage()
        .then((res) => {
          if (cancelled) return;
          setUsageData(res);
          setUsageError(null);
        })
        .catch((err) => {
          if (cancelled) return;
          setUsageError(
            err instanceof ApiError ? err.message : 'Erro ao carregar consumo e auditoria.'
          );
        })
        .finally(() => {
          if (!cancelled) setLoadingUsage(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [activeSection, isAdmin]);

  useEffect(() => {
    if (!pendingDeleteDocId && !ingestOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingDeleteDocId) setPendingDeleteDocId(null);
        else if (ingestOpen) setIngestOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingDeleteDocId, ingestOpen]);

  const availableCategories = useMemo(() => {
    const set = new Set(documents.map((d) => d.category));
    return Array.from(set).sort();
  }, [documents]);

  const filteredDocuments = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    return documents.filter((d) => {
      if (docCategoryFilter !== 'all' && d.category !== docCategoryFilter) return false;
      if (docStatusFilter === 'active' && !d.isActive) return false;
      if (docStatusFilter === 'inactive' && d.isActive) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.source.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q) ||
        d.reviewedBy.toLowerCase().includes(q)
      );
    });
  }, [documents, docSearch, docCategoryFilter, docStatusFilter]);

  const docTotalPages = Math.max(1, Math.ceil(filteredDocuments.length / DOCS_PAGE_SIZE));
  const paginatedDocuments = useMemo(() => {
    const start = (docPage - 1) * DOCS_PAGE_SIZE;
    return filteredDocuments.slice(start, start + DOCS_PAGE_SIZE);
  }, [filteredDocuments, docPage]);

  const activeDocsCount = useMemo(() => documents.filter((d) => d.isActive).length, [documents]);
  const totalChunksCount = useMemo(
    () => documents.reduce((acc, d) => acc + d.chunkCount, 0),
    [documents]
  );

  const filteredAuditEvents = useMemo(() => {
    if (!usageData) return [];
    if (outcomeFilter === 'all') return usageData.audit.recentEvents;
    return usageData.audit.recentEvents.filter((evt) => evt.outcome === outcomeFilter);
  }, [usageData, outcomeFilter]);

  const auditTotalPages = Math.max(1, Math.ceil(filteredAuditEvents.length / AUDIT_PAGE_SIZE));
  const paginatedAuditEvents = useMemo(() => {
    const start = (auditPage - 1) * AUDIT_PAGE_SIZE;
    return filteredAuditEvents.slice(start, start + AUDIT_PAGE_SIZE);
  }, [filteredAuditEvents, auditPage]);

  const topActions = useMemo(() => {
    if (!usageData) return [];
    return Object.entries(usageData.audit.byAction)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
  }, [usageData]);

  const handleCreateDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    setDocError(null);
    setSubmittingDoc(true);

    const reviewedAtIso = `${reviewedAt}T00:00:00.000Z`;

    try {
      if (inputMode === 'file') {
        if (!file) {
          setDocError('Selecione um arquivo PDF, TXT ou Markdown autorizado.');
          return;
        }
        const formData = new FormData();
        formData.append('title', title.trim());
        formData.append('source', source.trim());
        formData.append('category', category.trim());
        formData.append('version', version.trim());
        formData.append('reviewedBy', reviewedBy.trim());
        formData.append('reviewedAt', reviewedAtIso);
        formData.append('file', file);
        await api.createKnowledgeDocumentFile(formData);
      } else {
        await api.createKnowledgeDocumentJson({
          title: title.trim(),
          source: source.trim(),
          category: category.trim(),
          version: version.trim(),
          reviewedBy: reviewedBy.trim(),
          reviewedAt: reviewedAtIso,
          content: content.trim()
        });
      }

      setTitle('');
      setSource('');
      setContent('');
      setFile(null);
      setIngestOpen(false);
      onNotify('success', 'Documento validado e indexado na base RAG.');
      await loadDocuments();
    } catch (err) {
      setDocError(err instanceof ApiError ? err.message : 'Não foi possível indexar o documento.');
    } finally {
      setSubmittingDoc(false);
    }
  };

  const handleToggleActive = async (doc: KnowledgeDocumentSummary) => {
    setDocError(null);
    try {
      await api.updateKnowledgeDocument(doc.id, { isActive: !doc.isActive });
      onNotify(
        'info',
        doc.isActive ? `"${doc.title}" desativado da busca.` : `"${doc.title}" reativado na busca.`
      );
      await loadDocuments();
    } catch (err) {
      setDocError(err instanceof ApiError ? err.message : 'Não foi possível atualizar o status.');
    }
  };

  const handleConfirmDeleteDoc = async (doc: KnowledgeDocumentSummary) => {
    setDocError(null);
    try {
      await api.deleteKnowledgeDocument(doc.id);
      setPendingDeleteDocId(null);
      onNotify('success', `Documento "${doc.title}" excluído permanentemente.`);
      await loadDocuments();
    } catch (err) {
      setDocError(err instanceof ApiError ? err.message : 'Não foi possível excluir o documento.');
    }
  };

  const handlePurgeRetention = async () => {
    try {
      const res = await api.purgeExpiredConversations();
      onNotify(
        'success',
        `Expurgo concluído: ${res.purgedConversations} conversa(s) expirada(s) removida(s).`
      );
      await loadUsage();
    } catch (err) {
      setUsageError(
        err instanceof ApiError ? err.message : 'Erro ao executar política de retenção.'
      );
    }
  };

  /* =========================================================
     SEÇÃO 1: BASE DE CONHECIMENTO MÉDICO (RAG)
     ========================================================= */
  if (activeSection === 'knowledge') {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        {/* Intro + ação principal */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-health-700">
              <ShieldCheck className="w-3.5 h-3.5 text-health-600" strokeWidth={2} />
              <span>Curadoria pública revisada · Proteção automática contra dados pessoais</span>
            </div>
            <p className="text-sm text-ink-soft max-w-[66ch]">
              Gerencie documentos públicos autorizados utilizados nas respostas educativas
              (Categoria A). Arquivos contendo prontuários ou dados sensíveis são recusados na
              ingestão.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setDocError(null);
              setIngestOpen((prev) => !prev);
            }}
            aria-expanded={ingestOpen}
            className="btn-primary self-start sm:self-auto flex-shrink-0"
          >
            {ingestOpen ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            {ingestOpen ? 'Fechar formulário' : 'Indexar documento'}
          </button>
        </div>

        {/* KPIs unificados da base RAG */}
        <section
          aria-label="Resumo da base de conhecimento"
          className="panel grid grid-cols-2 lg:grid-cols-4 overflow-hidden"
        >
          <div className="px-4 sm:px-5 py-3.5">
            <p className="text-xs font-medium text-ink-muted">Documentos cadastrados</p>
            <p className="font-display text-2xl font-semibold text-ink mt-0.5 tabular-nums">
              {documents.length}
            </p>
            <p className="text-xs text-ink-muted mt-0.5">Acervo institucional</p>
          </div>
          <div className="px-4 sm:px-5 py-3.5 border-l border-canvas-border">
            <p className="text-xs font-medium text-ink-muted">Ativos na busca RAG</p>
            <p className="font-display text-2xl font-semibold text-health-700 mt-0.5 tabular-nums">
              {activeDocsCount}
            </p>
            <p className="text-xs text-ink-muted mt-0.5">Elegíveis como fonte</p>
          </div>
          <div className="px-4 sm:px-5 py-3.5 border-t lg:border-t-0 lg:border-l border-canvas-border">
            <p className="text-xs font-medium text-ink-muted">Desativados</p>
            <p className="font-display text-2xl font-semibold text-ink mt-0.5 tabular-nums">
              {documents.length - activeDocsCount}
            </p>
            <p className="text-xs text-ink-muted mt-0.5">Fora da recuperação</p>
          </div>
          <div className="px-4 sm:px-5 py-3.5 border-t border-l lg:border-t-0 border-canvas-border">
            <p className="text-xs font-medium text-ink-muted">Trechos indexados</p>
            <p className="font-display text-2xl font-semibold text-ink mt-0.5 tabular-nums">
              {totalChunksCount}
            </p>
            <p className="text-xs text-ink-muted mt-0.5">Segmentos vetoriais</p>
          </div>
        </section>

        {/* Formulário recolhível de ingestão */}
        {ingestOpen && (
          <section
            aria-labelledby="ingest-heading"
            className="panel overflow-hidden motion-safe:animate-modal-in"
          >
            <div className="px-5 py-4 border-b border-canvas-border bg-canvas/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 id="ingest-heading" className="font-display text-base font-semibold text-ink">
                  Indexar documento médico revisado
                </h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Envie texto estruturado ou arquivo PDF/TXT/MD de fonte pública autorizada.
                </p>
              </div>

              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setInputMode('text')}
                  className={`rounded-lg px-3.5 min-h-[38px] text-xs sm:text-sm font-medium border transition-colors ${
                    inputMode === 'text'
                      ? 'bg-brand-800 text-white border-brand-800'
                      : 'bg-white text-ink-soft border-canvas-border hover:text-ink'
                  }`}
                >
                  Texto estruturado
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode('file')}
                  className={`rounded-lg px-3.5 min-h-[38px] text-xs sm:text-sm font-medium border transition-colors ${
                    inputMode === 'file'
                      ? 'bg-brand-800 text-white border-brand-800'
                      : 'bg-white text-ink-soft border-canvas-border hover:text-ink'
                  }`}
                >
                  Arquivo PDF / TXT / MD
                </button>
              </div>
            </div>

            <div className="p-5">
              {docError && (
                <div
                  role="alert"
                  className="mb-4 rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-900 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-700 flex-shrink-0 mt-0.5" />
                  <span>{docError}</span>
                </div>
              )}

              <form onSubmit={handleCreateDocument} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="kb-title" className="field-label">
                      Título do documento
                    </label>
                    <input
                      id="kb-title"
                      type="text"
                      required
                      minLength={3}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Ex.: Guia de Cuidados com Diabetes"
                      className="field"
                    />
                  </div>
                  <div>
                    <label htmlFor="kb-source" className="field-label">
                      Origem institucional
                    </label>
                    <input
                      id="kb-source"
                      type="text"
                      required
                      minLength={3}
                      value={source}
                      onChange={(e) => setSource(e.target.value)}
                      placeholder="Ex.: Ministério da Saúde — Atenção Básica"
                      className="field"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label htmlFor="kb-cat" className="field-label">
                      Categoria médica
                    </label>
                    <select
                      id="kb-cat"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="field"
                    >
                      <option value="cardiovascular">Cardiovascular</option>
                      <option value="endocrinologia">Endocrinologia</option>
                      <option value="respiratoria">Respiratória</option>
                      <option value="exames">Exames gerais</option>
                      <option value="imunizacao">Imunização / vacinas</option>
                      <option value="odontologia">Odontologia</option>
                      <option value="prevencao">Prevenção e rotina</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="kb-ver" className="field-label">
                      Versão
                    </label>
                    <input
                      id="kb-ver"
                      type="text"
                      required
                      value={version}
                      onChange={(e) => setVersion(e.target.value)}
                      className="field tabular-nums"
                    />
                  </div>

                  <div>
                    <label htmlFor="kb-rev" className="field-label">
                      Responsável pela revisão
                    </label>
                    <input
                      id="kb-rev"
                      type="text"
                      required
                      value={reviewedBy}
                      onChange={(e) => setReviewedBy(e.target.value)}
                      className="field"
                    />
                  </div>

                  <div>
                    <label htmlFor="kb-date" className="field-label">
                      Data da revisão
                    </label>
                    <input
                      id="kb-date"
                      type="date"
                      required
                      value={reviewedAt}
                      onChange={(e) => setReviewedAt(e.target.value)}
                      className="field tabular-nums"
                    />
                  </div>
                </div>

                {inputMode === 'text' ? (
                  <div>
                    <label htmlFor="kb-content" className="field-label">
                      Conteúdo educativo revisado
                    </label>
                    <textarea
                      id="kb-content"
                      required
                      minLength={30}
                      rows={5}
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                      placeholder="Cole o texto informativo revisado (sem dados pessoais de pacientes)…"
                      className="field"
                    />
                  </div>
                ) : (
                  <div>
                    <label htmlFor="kb-file" className="field-label">
                      Arquivo autorizado (.pdf, .txt ou .md)
                    </label>
                    <input
                      id="kb-file"
                      type="file"
                      accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
                      onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                      className="field file:mr-3 file:rounded-md file:border-0 file:bg-brand-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand-800"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-canvas-border">
                  <button type="submit" disabled={submittingDoc} className="btn-primary">
                    {submittingDoc ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FileUp className="w-4 h-4" />
                    )}
                    {submittingDoc ? 'Processando e indexando…' : 'Validar e indexar documento'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIngestOpen(false)}
                    className="btn-secondary"
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            </div>
          </section>
        )}

        {docError && !ingestOpen && (
          <div
            role="alert"
            className="rounded-lg bg-rose-50 border border-rose-200 p-3.5 text-sm text-rose-900 flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 text-rose-700 flex-shrink-0 mt-0.5" />
            <span>{docError}</span>
          </div>
        )}

        {/* Tabela unificada do acervo RAG */}
        <section aria-label="Documentos cadastrados na base" className="panel overflow-hidden">
          <div className="px-5 py-3.5 border-b border-canvas-border flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <label htmlFor="kb-search" className="sr-only">
                  Filtrar documentos cadastrados
                </label>
                <input
                  id="kb-search"
                  type="search"
                  value={docSearch}
                  onChange={(e) => {
                    setDocSearch(e.target.value);
                    setDocPage(1);
                  }}
                  placeholder="Buscar por título, origem ou revisor…"
                  className="field pl-9 py-1.5 min-h-[38px] text-sm"
                />
              </div>

              <select
                aria-label="Filtrar por categoria"
                value={docCategoryFilter}
                onChange={(e) => {
                  setDocCategoryFilter(e.target.value);
                  setDocPage(1);
                }}
                className="field w-auto min-h-[38px] py-1.5 text-xs sm:text-sm"
              >
                <option value="all">Todas as categorias</option>
                {availableCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrar por status"
                value={docStatusFilter}
                onChange={(e) => {
                  setDocStatusFilter(e.target.value as 'all' | 'active' | 'inactive');
                  setDocPage(1);
                }}
                className="field w-auto min-h-[38px] py-1.5 text-xs sm:text-sm"
              >
                <option value="all">Todos os status</option>
                <option value="active">Ativos no RAG</option>
                <option value="inactive">Desativados</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => void loadDocuments()}
              className="btn-secondary btn-sm min-h-[38px] text-xs self-start lg:self-auto"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Atualizar
            </button>
          </div>

          {loadingDocs ? (
            <TableRowsSkeleton rows={5} />
          ) : filteredDocuments.length === 0 ? (
            <div className="px-5 py-12 text-center space-y-2">
              <BookOpenCheck className="w-7 h-7 text-slate-300 mx-auto" strokeWidth={1.6} />
              <p className="text-sm text-ink-muted">
                {docSearch || docCategoryFilter !== 'all' || docStatusFilter !== 'all'
                  ? 'Nenhum documento corresponde aos filtros aplicados.'
                  : 'Nenhum documento revisado cadastrado ainda.'}
              </p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto scroll-contain">
                <table className="w-full text-left text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-canvas-border bg-canvas/70 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                      <th className="py-2.5 pl-5 pr-3">Documento e origem</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Categoria / Versão</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Revisão clínica</th>
                      <th className="py-2.5 px-3 whitespace-nowrap text-right">Trechos</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                      <th className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-canvas-border">
                    {paginatedDocuments.map((doc) => {
                      const confirming = pendingDeleteDocId === doc.id;
                      return (
                        <tr
                          key={doc.id}
                          className={`hover:bg-canvas/40 transition-colors ${
                            doc.isActive ? '' : 'opacity-70'
                          }`}
                        >
                          <td className="py-3.5 pl-5 pr-3 min-w-[240px]">
                            <p className="font-semibold text-ink">{doc.title}</p>
                            <p className="text-xs text-ink-muted mt-0.5">{doc.source}</p>
                          </td>
                          <td className="py-3.5 px-3 whitespace-nowrap">
                            <span className="block text-xs font-medium text-ink capitalize">
                              {doc.category}
                            </span>
                            <span className="block text-xs text-ink-muted tabular-nums">
                              v{doc.version}
                            </span>
                          </td>
                          <td className="py-3.5 px-3 whitespace-nowrap">
                            <span className="block text-xs font-medium text-ink-soft">
                              {doc.reviewedBy}
                            </span>
                            <span className="block text-xs text-ink-muted tabular-nums">
                              {new Date(doc.reviewedAt).toLocaleDateString('pt-BR')}
                            </span>
                          </td>
                          <td className="py-3.5 px-3 text-right whitespace-nowrap text-xs font-medium text-ink tabular-nums">
                            {doc.chunkCount}
                          </td>
                          <td className="py-3.5 px-3 whitespace-nowrap">
                            <span
                              className={`status-pill ${
                                doc.isActive
                                  ? 'bg-health-50 text-health-800 border-health-200'
                                  : 'bg-canvas text-ink-muted border-canvas-border'
                              }`}
                            >
                              {doc.isActive ? 'Ativo' : 'Desativado'}
                            </span>
                          </td>
                          <td className="py-3.5 pl-3 pr-5 whitespace-nowrap text-right">
                            {confirming ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleConfirmDeleteDoc(doc)}
                                  className="btn-danger btn-sm min-h-[34px] text-xs"
                                >
                                  Confirmar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteDocId(null)}
                                  className="btn-secondary btn-sm min-h-[34px] text-xs"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleToggleActive(doc)}
                                  className="btn-secondary btn-sm min-h-[34px] text-xs"
                                >
                                  <Power className="w-3.5 h-3.5" />
                                  {doc.isActive ? 'Desativar' : 'Reativar'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteDocId(doc.id)}
                                  aria-label={`Excluir documento ${doc.title}`}
                                  title="Excluir documento"
                                  className="btn-icon w-9 h-9 min-h-[34px] hover:text-rose-700 hover:bg-rose-50"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {docTotalPages > 1 && (
                <div className="px-5 py-3 border-t border-canvas-border bg-canvas/40 flex items-center justify-between gap-2 text-xs text-ink-muted">
                  <span className="tabular-nums">
                    Página {docPage} de {docTotalPages} · {filteredDocuments.length} documento(s)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={docPage <= 1}
                      onClick={() => setDocPage((p) => Math.max(1, p - 1))}
                      className="btn-secondary btn-sm min-h-[34px] text-xs"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Anterior
                    </button>
                    <button
                      type="button"
                      disabled={docPage >= docTotalPages}
                      onClick={() => setDocPage((p) => Math.min(docTotalPages, p + 1))}
                      className="btn-secondary btn-sm min-h-[34px] text-xs"
                    >
                      Próxima
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    );
  }

  /* =========================================================
     SEÇÃO 2: CONSUMO DE IA E AUDITORIA TÉCNICA (ADMIN)
     ========================================================= */
  const tpmRatio = usageData
    ? Math.min(
        100,
        Math.round(
          (usageData.usage.windowTokensLastMinute /
            Math.max(1, usageData.usage.limits.maxTokensPerMinute)) *
            100
        )
      )
    : 0;

  const rpmRatio = usageData
    ? Math.min(
        100,
        Math.round(
          (usageData.usage.windowRequestsLastMinute /
            Math.max(1, usageData.usage.limits.maxRequestsPerMinute)) *
            100
        )
      )
    : 0;

  const totalAuditOutcomes = usageData
    ? usageData.audit.byOutcome.allowed +
      usageData.audit.byOutcome.blocked +
      usageData.audit.byOutcome.denied +
      usageData.audit.byOutcome.error
    : 0;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {usageError && (
        <div
          role="alert"
          className="rounded-lg bg-rose-50 border border-rose-200 p-4 text-sm text-rose-900 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-rose-700 flex-shrink-0 mt-0.5" />
          <span>{usageError}</span>
        </div>
      )}

      {loadingUsage || !usageData ? (
        <div className="panel overflow-hidden">
          <TableRowsSkeleton rows={5} />
        </div>
      ) : (
        <>
          {/* Faixa unificada de KPIs operacionais */}
          <section
            aria-label="Indicadores de consumo e auditoria"
            className="panel grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 overflow-hidden"
          >
            <div className="px-5 py-4">
              <p className="text-xs font-medium text-ink-muted">Provedor e modelo</p>
              <p className="font-display text-lg font-semibold text-ink mt-1 uppercase tracking-tight">
                {usageData.provider.provider}
              </p>
              <p className="text-xs text-ink-soft truncate mt-0.5 tabular-nums">
                {usageData.provider.defaultModel}
              </p>
              <p className="text-[11px] text-health-700 mt-1 font-medium">
                {usageData.provider.strictOutboundGuard
                  ? 'Outbound Guard estrito ativo'
                  : 'Outbound Guard padrão'}
              </p>
              {usageData.provider.fallbackProvider && (
                <p className="text-[11px] text-ink-muted mt-0.5">
                  Reserva: <strong className="text-ink-soft">{usageData.provider.fallbackProvider}</strong>
                </p>
              )}
            </div>

            <div className="px-5 py-4 border-t sm:border-t-0 sm:border-l border-canvas-border">
              <p className="text-xs font-medium text-ink-muted">Requisições de IA</p>
              <p className="font-display text-2xl font-semibold text-ink mt-1 tabular-nums">
                {usageData.usage.totals.requests.toLocaleString('pt-BR')}
              </p>
              <p className="text-xs text-ink-muted tabular-nums mt-1">
                OK: {usageData.usage.totals.succeeded} · 429: {usageData.usage.totals.rateLimited} ·
                Falhas: {usageData.usage.totals.failed}
              </p>
            </div>

            <div className="px-5 py-4 border-t lg:border-t-0 lg:border-l border-canvas-border">
              <p className="text-xs font-medium text-ink-muted">Tokens consumidos</p>
              <p className="font-display text-2xl font-semibold text-ink mt-1 tabular-nums">
                {usageData.usage.totals.totalTokens.toLocaleString('pt-BR')}
              </p>
              <div className="mt-2 space-y-1">
                <div className="h-1.5 w-full rounded-full bg-canvas-subtle overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-[width] duration-300 ${
                      tpmRatio >= 90
                        ? 'bg-rose-600'
                        : tpmRatio >= 70
                          ? 'bg-vault-600'
                          : 'bg-health-600'
                    }`}
                    style={{ width: `${tpmRatio}%` }}
                  />
                </div>
                <p className="text-[11px] text-ink-muted tabular-nums">
                  Janela 1 min: {usageData.usage.windowTokensLastMinute.toLocaleString('pt-BR')} /{' '}
                  {usageData.usage.limits.maxTokensPerMinute.toLocaleString('pt-BR')} TPM
                </p>
              </div>
            </div>

            <div className="px-5 py-4 border-t sm:border-l lg:border-t-0 border-canvas-border">
              <p className="text-xs font-medium text-ink-muted">Eventos de auditoria</p>
              <p className="font-display text-2xl font-semibold text-ink mt-1 tabular-nums">
                {usageData.audit.totalEvents.toLocaleString('pt-BR')}
              </p>
              <p className="text-xs text-ink-muted tabular-nums mt-1">
                Bloqueios: {usageData.audit.byOutcome.blocked} · Negados:{' '}
                {usageData.audit.byOutcome.denied}
              </p>
            </div>
          </section>

          {/* Visualizações analíticas reais (dados 100% da API) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Distribuição de resultados de auditoria */}
            <section className="lg:col-span-5 panel p-5 space-y-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-ink">
                  Distribuição por resultado de auditoria
                </h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Proporção acumulada entre acessos permitidos, bloqueios LGPD e recusas.
                </p>
              </div>

              <div
                className="h-3 w-full rounded-md bg-canvas-subtle overflow-hidden flex"
                role="img"
                aria-label="Barra proporcional de resultados de auditoria"
              >
                {totalAuditOutcomes > 0 &&
                  (['allowed', 'blocked', 'denied', 'error'] as const).map((key) => {
                    const count = usageData.audit.byOutcome[key];
                    if (count <= 0) return null;
                    const pct = (count / totalAuditOutcomes) * 100;
                    return (
                      <div
                        key={key}
                        className={`${OUTCOME_META[key].bar} h-full`}
                        style={{ width: `${pct}%` }}
                        title={`${OUTCOME_META[key].label}: ${count}`}
                      />
                    );
                  })}
              </div>

              <dl className="space-y-2 text-xs">
                {(['allowed', 'blocked', 'denied', 'error'] as const).map((key) => {
                  const count = usageData.audit.byOutcome[key];
                  const pct =
                    totalAuditOutcomes > 0 ? Math.round((count / totalAuditOutcomes) * 100) : 0;
                  return (
                    <div key={key} className="flex items-center justify-between gap-2">
                      <dt className="flex items-center gap-2 text-ink-soft">
                        <span
                          aria-hidden="true"
                          className={`w-2.5 h-2.5 rounded-sm flex-shrink-0 ${OUTCOME_META[key].bar}`}
                        />
                        <span>{OUTCOME_META[key].label}</span>
                      </dt>
                      <dd className="font-medium text-ink tabular-nums">
                        {count}{' '}
                        <span className="text-ink-muted font-normal">({pct}%)</span>
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </section>

            {/* Ações mais frequentes e medidores de limite em tempo real */}
            <section className="lg:col-span-7 panel p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-semibold text-ink">
                    Ações registradas e janela de consumo (1 min)
                  </h2>
                  <p className="text-xs text-ink-muted mt-0.5">
                    Principais operações técnicas registradas desde o início do serviço.
                  </p>
                </div>
                <span className="text-[11px] text-ink-muted tabular-nums">
                  RPM atual: {usageData.usage.windowRequestsLastMinute}/
                  {usageData.usage.limits.maxRequestsPerMinute} ({rpmRatio}%)
                </span>
              </div>

              {topActions.length === 0 ? (
                <p className="text-xs text-ink-muted py-4">
                  Nenhuma ação auditada registrada nesta sessão ainda.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {topActions.map(([action, count]) => {
                    const maxCount = topActions[0]?.[1] ?? 1;
                    const widthPct = Math.max(4, Math.round((count / Math.max(1, maxCount)) * 100));
                    return (
                      <div key={action} className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="font-medium text-ink truncate">{action}</span>
                          <span className="text-ink-muted tabular-nums flex-shrink-0">{count}</span>
                        </div>
                        <div className="h-2 w-full rounded-sm bg-canvas-subtle overflow-hidden">
                          <div
                            className="h-full rounded-sm bg-brand-700"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Clareza das respostas por documento-fonte (RAG) */}
          {usageData.feedback && (
            <section
              aria-label="Clareza das respostas por documento-fonte"
              className="panel overflow-hidden"
            >
              <div className="px-5 py-3.5 border-b border-canvas-border flex flex-wrap items-center justify-between gap-2 bg-white">
                <div>
                  <h2 className="font-display text-sm sm:text-base font-semibold text-ink">
                    Clareza das respostas por documento-fonte (RAG)
                  </h2>
                  <p className="text-xs text-ink-muted mt-0.5">
                    Avaliações &ldquo;Essa explicação ajudou?&rdquo; (sem texto livre) para
                    priorizar melhorias editoriais na base revisada.
                  </p>
                </div>
                <div className="text-xs text-ink-soft tabular-nums">
                  {usageData.feedback.totalFeedback === 0 ? (
                    <span className="text-ink-muted">Sem avaliações ainda</span>
                  ) : (
                    <span>
                      Taxa geral:{' '}
                      <strong className="font-semibold text-ink">
                        {usageData.feedback.helpfulRate}%
                      </strong>{' '}
                      ({usageData.feedback.helpfulCount} sim · {usageData.feedback.notHelpfulCount}{' '}
                      não)
                    </span>
                  )}
                </div>
              </div>

              {usageData.feedback.byDocument.length === 0 ? (
                <div className="px-5 py-8 text-center text-xs sm:text-sm text-ink-muted">
                  Nenhuma avaliação vinculada a documentos da base foi registrada ainda.
                </div>
              ) : (
                <div className="overflow-x-auto scroll-contain">
                  <table className="w-full text-left text-xs sm:text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-canvas-border bg-canvas/70 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                        <th className="py-2.5 pl-5 pr-3">Documento-fonte</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Ajudou</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Não ficou claro</th>
                        <th className="py-2.5 pl-3 pr-5 whitespace-nowrap">Taxa de clareza</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-canvas-border">
                      {usageData.feedback.byDocument.map((doc) => (
                        <tr key={doc.documentId} className="hover:bg-canvas/40 transition-colors">
                          <td className="py-3 pl-5 pr-3 font-medium text-ink">{doc.title}</td>
                          <td className="py-3 px-3 text-right tabular-nums text-health-700 font-medium">
                            {doc.helpfulCount}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums text-vault-700 font-medium">
                            {doc.notHelpfulCount}
                          </td>
                          <td className="py-3 pl-3 pr-5 min-w-[160px]">
                            <div className="flex items-center gap-2.5">
                              <div className="flex-1 h-2 rounded-sm bg-canvas-subtle overflow-hidden">
                                <div
                                  className={`h-full rounded-sm ${
                                    doc.helpfulRate >= 70
                                      ? 'bg-health-600'
                                      : doc.helpfulRate >= 40
                                        ? 'bg-vault-600'
                                        : 'bg-rose-600'
                                  }`}
                                  style={{ width: `${doc.helpfulRate}%` }}
                                />
                              </div>
                              <span className="text-xs font-semibold text-ink tabular-nums w-9 text-right">
                                {doc.helpfulRate}%
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* Tabela de eventos recentes de auditoria */}
          <section aria-label="Eventos recentes de auditoria" className="panel overflow-hidden">
            <div className="px-5 py-3.5 border-b border-canvas-border flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white">
              <div>
                <h2 className="font-display text-sm sm:text-base font-semibold text-ink">
                  Eventos recentes de auditoria técnica (LGPD)
                </h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Registra apenas identificadores técnicos, ações e resultados — sem conteúdo
                  clínico.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filtrar eventos por resultado"
                  value={outcomeFilter}
                  onChange={(e) => {
                    setOutcomeFilter(
                      e.target.value as 'all' | 'allowed' | 'blocked' | 'denied' | 'error'
                    );
                    setAuditPage(1);
                  }}
                  className="field w-auto min-h-[38px] py-1.5 text-xs"
                >
                  <option value="all">Todos os resultados</option>
                  <option value="allowed">Permitidos</option>
                  <option value="blocked">Bloqueados (Guard)</option>
                  <option value="denied">Negados</option>
                  <option value="error">Erros</option>
                </select>

                <button
                  type="button"
                  onClick={() => void handlePurgeRetention()}
                  className="btn-secondary btn-sm min-h-[38px] text-xs"
                >
                  Executar expurgo LGPD
                </button>

                <button
                  type="button"
                  onClick={() => void loadUsage()}
                  className="btn-secondary btn-sm min-h-[38px] text-xs"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Atualizar
                </button>
              </div>
            </div>

            {filteredAuditEvents.length === 0 ? (
              <div className="px-5 py-10 text-center text-sm text-ink-muted">
                Nenhum evento de auditoria encontrado para o filtro selecionado.
              </div>
            ) : (
              <>
                <div className="overflow-x-auto scroll-contain">
                  <table className="w-full text-left text-xs sm:text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-canvas-border bg-canvas/70 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                        <th className="py-2.5 pl-5 pr-3 whitespace-nowrap">Horário</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Ação</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Categoria</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Resultado</th>
                        <th className="py-2.5 pl-3 pr-5">Motivo técnico</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-canvas-border">
                      {paginatedAuditEvents.map((evt) => {
                        const meta = OUTCOME_META[evt.outcome];
                        return (
                          <tr key={evt.id} className="hover:bg-canvas/40 transition-colors">
                            <td className="py-3 pl-5 pr-3 whitespace-nowrap text-xs text-ink-muted tabular-nums">
                              {new Date(evt.createdAt).toLocaleString('pt-BR')}
                            </td>
                            <td className="py-3 px-3 font-medium text-ink">{evt.action}</td>
                            <td className="py-3 px-3 text-ink-soft">{evt.category ?? '—'}</td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span className={`status-pill ${meta.pill}`}>{meta.label}</span>
                            </td>
                            <td className="py-3 pl-3 pr-5 text-xs text-ink-muted">
                              {evt.reasonCode ?? '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {auditTotalPages > 1 && (
                  <div className="px-5 py-3 border-t border-canvas-border bg-canvas/40 flex items-center justify-between gap-2 text-xs text-ink-muted">
                    <span className="tabular-nums">
                      Página {auditPage} de {auditTotalPages} · {filteredAuditEvents.length}{' '}
                      evento(s)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={auditPage <= 1}
                        onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                        className="btn-secondary btn-sm min-h-[34px] text-xs"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Anterior
                      </button>
                      <button
                        type="button"
                        disabled={auditPage >= auditTotalPages}
                        onClick={() => setAuditPage((p) => Math.min(auditTotalPages, p + 1))}
                        className="btn-secondary btn-sm min-h-[34px] text-xs"
                      >
                        Próxima
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
