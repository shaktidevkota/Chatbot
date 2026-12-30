import {
  BookOpen,
  Bookmark,
  BriefcaseBusiness,
  Check,
  Clock3,
  Copy,
  ExternalLink,
  FileText,
  FolderPlus,
  LoaderCircle,
  MessageSquare,
  Paperclip,
  Plus,
  Scale,
  Search,
  Square,
  Send,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest, postJson } from './api.js';
import { analyzeExtractedText, extractPdf } from './pdf.js';
import { localStore } from './storage.js';

const navigation = [
  { id: 'chat', label: 'Legal assistant', icon: MessageSquare },
  { id: 'pdf', label: 'PDF analysis', icon: FileText },
  { id: 'library', label: 'Source library', icon: BookOpen },
  { id: 'cases', label: 'Case workspaces', icon: BriefcaseBusiness },
  { id: 'research', label: 'Saved research', icon: Bookmark }
];

function makeId() {
  return crypto.randomUUID();
}

function sortNewest(records) {
  return [...records].sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
}

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value));
}

function escapeHtml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function safeSourceUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function boundedHistory(messages, baseRequest) {
  const history = [];
  let totalLength = 0;
  for (const message of messages.slice(-20).reverse()) {
    const content = message.content.slice(0, 4000);
    if (totalLength + content.length > 20000) break;
    history.unshift({ role: message.role, content });
    totalLength += content.length;
  }

  while (history.length > 0) {
    const request = { ...baseRequest, history };
    if (new TextEncoder().encode(JSON.stringify(request)).length <= 60 * 1024) break;
    history.shift();
  }
  return history;
}

function ErrorNotice({ children, onDismiss }) {
  if (!children) return null;
  return (
    <div className="notice notice-error" role="alert">
      <span>{children}</span>
      {onDismiss && <button className="icon-button" aria-label="Dismiss error" onClick={onDismiss}><X size={16} /></button>}
    </div>
  );
}

function SourceCards({ sources = [] }) {
  if (sources.length === 0) return null;
  return (
    <div className="source-list">
      <div className="source-list-heading"><ShieldCheck size={15} /> References used</div>
      {sources.map((source) => (
        <article className="source-card" key={`${source.citation}-${source.sourceId || source.title}`}>
          <div className="source-card-title">
            <span className="citation-badge">[{source.citation}]</span>
            <strong>{source.title}</strong>
          </div>
          <div className="source-card-meta">
            {source.section && <span>{source.section}</span>}
            <span>{source.localDocument ? 'Your local document' : source.issuingAuthority}</span>
            {!source.localDocument && source.verificationStatus === 'verified' && <span className="verified-label">Verified source</span>}
          </div>
          {source.excerpt && <p className="result-excerpt">{source.excerpt}</p>}
          {safeSourceUrl(source.sourceUrl) && (
            <a href={safeSourceUrl(source.sourceUrl)} target="_blank" rel="noreferrer" className="source-link">
              Open source <ExternalLink size={13} />
            </a>
          )}
        </article>
      ))}
    </div>
  );
}

function ChatBubble({ message, onSaveResearch, savedResearchIds, onCopy, onRegenerate }) {
  const isAssistant = message.role === 'assistant';
  return (
    <article className={`message-row ${isAssistant ? 'assistant-row' : 'user-row'}`}>
      {isAssistant && <div className="assistant-avatar"><Scale size={17} /></div>}
      <div className="message-content">
        <div className={`message-bubble ${isAssistant ? 'assistant-bubble' : 'user-bubble'}`}>
          {isAssistant
            ? <ReactMarkdown>{message.content}</ReactMarkdown>
            : <p>{message.content}</p>}
        </div>
        {isAssistant && (
          <>
            <SourceCards sources={message.sources} />
            <div className="message-tools">
              <span>{message.provider ? `${message.provider.name} · ${message.provider.model}` : 'Source check only'}{message.retrievalMode ? ` · ${message.retrievalMode} retrieval` : ''}</span>
              <button className="text-button" onClick={() => onCopy(message.content)}>
                <Copy size={14} /> Copy
              </button>
              {message.question && (
                <button className="text-button" onClick={() => onRegenerate(message)}>
                  Regenerate
                </button>
              )}
              {message.question && (
                <button
                  className="text-button"
                  disabled={savedResearchIds.has(message.id)}
                  onClick={() => onSaveResearch(message)}
                >
                  {savedResearchIds.has(message.id) ? <Check size={14} /> : <Bookmark size={14} />}
                  {savedResearchIds.has(message.id) ? 'Saved' : 'Save research'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </article>
  );
}

export default function App() {
  const [view, setView] = useState('chat');
  const [conversations, setConversations] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [selectedDocumentId, setSelectedDocumentId] = useState('');
  const [selectedPages, setSelectedPages] = useState([]);
  const [cases, setCases] = useState([]);
  const [activeCaseId, setActiveCaseId] = useState('');
  const [research, setResearch] = useState([]);
  const [librarySources, setLibrarySources] = useState([]);
  const [libraryQuery, setLibraryQuery] = useState('');
  const [libraryResults, setLibraryResults] = useState(null);
  const [libraryRetrievalMode, setLibraryRetrievalMode] = useState('keyword');
  const [librarySearchHistory, setLibrarySearchHistory] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('nepal-legal-search-history') || '[]');
      return Array.isArray(saved) ? saved.slice(0, 20) : [];
    } catch {
      return [];
    }
  });
  const [libraryRegistry, setLibraryRegistry] = useState([]);
  const [providerStatus, setProviderStatus] = useState(null);
  const [provider, setProvider] = useState('ollama');
  const [selectedModel, setSelectedModel] = useState('');
  const [conversationQuery, setConversationQuery] = useState('');
  const abortRequestRef = useRef(null);
  const [language, setLanguage] = useState('en');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [booting, setBooting] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [caseName, setCaseName] = useState('');
  const [caseSummary, setCaseSummary] = useState('');
  const [caseEditName, setCaseEditName] = useState('');
  const [caseEditSummary, setCaseEditSummary] = useState('');
  const [caseEditNotes, setCaseEditNotes] = useState('');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const fileInputRef = useRef(null);
  const chatEndRef = useRef(null);

  const activeConversation = conversations.find((item) => item.id === activeConversationId) || null;
  const messages = activeConversation?.messages || [];
  const selectedDocument = documents.find((item) => item.id === selectedDocumentId) || null;
  const activeCase = cases.find((item) => item.id === activeCaseId) || null;
  const savedResearchIds = useMemo(() => new Set(research.map((item) => item.messageId)), [research]);
  const ollamaModels = providerStatus?.providers?.ollama?.models || [];

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        const [savedConversations, savedDocuments, savedCases, savedResearch] = await Promise.all([
          localStore.conversations.list(),
          localStore.documents.list(),
          localStore.cases.list(),
          localStore.research.list()
        ]);
        if (!active) return;
        const orderedConversations = sortNewest(savedConversations);
        setConversations(orderedConversations);
        setDocuments(sortNewest(savedDocuments));
        const orderedCases = sortNewest(savedCases);
        setCases(orderedCases);
        setResearch(sortNewest(savedResearch));
        if (orderedConversations[0]) setActiveConversationId(orderedConversations[0].id);
        if (savedDocuments[0]) setSelectedDocumentId(savedDocuments[0].id);
        if (orderedCases[0]) {
          setActiveCaseId(orderedCases[0].id);
          setCaseEditName(orderedCases[0].name || '');
          setCaseEditSummary(orderedCases[0].summary || '');
          setCaseEditNotes(orderedCases[0].notes || '');
        }
      } catch (storageError) {
        if (active) setError(storageError.message);
      } finally {
        if (active) setBooting(false);
      }
    }

    initialize();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    apiRequest('/api/ai/status')
      .then((status) => {
        if (!active) return;
        setProviderStatus(status);
        setProvider(status.defaultProvider || 'ollama');
        setSelectedModel(status.providers?.ollama?.models?.[0] || '');
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    apiRequest('/api/legal/documents')
      .then((data) => setLibrarySources(data.sources || []))
      .catch((requestError) => setError(requestError.message));
    apiRequest('/api/legal/registry')
      .then((data) => setLibraryRegistry(data.sources || []))
      .catch((requestError) => setError(requestError.message));
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, busy]);

  async function createConversation() {
    const now = new Date().toISOString();
    const conversation = {
      id: makeId(),
      title: 'New conversation',
      messages: [],
      createdAt: now,
      updatedAt: now
    };
    try {
      await localStore.conversations.save(conversation);
      setConversations((items) => sortNewest([conversation, ...items]));
      setActiveConversationId(conversation.id);
      setView('chat');
      setMobileSidebarOpen(false);
    } catch (storageError) {
      setError(storageError.message);
    }
  }

  async function updateConversation(conversation) {
    const updated = { ...conversation, updatedAt: new Date().toISOString() };
    await localStore.conversations.save(updated);
    setConversations((items) => sortNewest(items.map((item) => item.id === updated.id ? updated : item)));
  }

  async function sendMessage(event) {
    event?.preventDefault();
    const prompt = draft.trim();
    if (!prompt || busy) return;

    let conversation = activeConversation;
    if (!conversation) {
      const now = new Date().toISOString();
      conversation = {
        id: makeId(),
        title: prompt.slice(0, 54),
        messages: [],
        createdAt: now,
        updatedAt: now
      };
    }

    const previousMessages = conversation.messages
      .filter((message) => message.role === 'user' || message.role === 'assistant');
    const userMessage = { id: makeId(), role: 'user', content: prompt, createdAt: new Date().toISOString() };
    const updatedConversation = {
      ...conversation,
      title: conversation.messages.length === 0 ? prompt.slice(0, 54) : conversation.title,
      messages: [...conversation.messages, userMessage],
      updatedAt: new Date().toISOString()
    };

    setDraft('');
    setBusy(true);
    setError('');
    setActiveConversationId(updatedConversation.id);
    setConversations((items) => sortNewest([
      updatedConversation,
      ...items.filter((item) => item.id !== updatedConversation.id)
    ]));

    try {
      await localStore.conversations.save(updatedConversation);
      const evidence = selectedDocument
        ? selectedDocument.pages
          .filter((page) => selectedPages.includes(page.pageNumber))
          .slice(0, 4)
          .map((page) => ({
            title: selectedDocument.name.slice(0, 150),
            pageNumber: page.pageNumber,
            content: page.text.slice(0, 2800)
          }))
        : [];
      const requestBody = {
        prompt,
        evidence,
        provider,
        model: selectedModel || undefined,
        language
      };
      requestBody.history = boundedHistory(previousMessages, requestBody);
      const controller = new AbortController();
      abortRequestRef.current = controller;
      const response = await postJson('/api', requestBody, { signal: controller.signal });
      const assistantMessage = {
        id: makeId(),
        role: 'assistant',
        content: response.reply,
        sources: response.sources || [],
        provider: response.provider || null,
        retrievalMode: response.retrievalMode || null,
        question: prompt,
        createdAt: new Date().toISOString()
      };
      await updateConversation({
        ...updatedConversation,
        messages: [...updatedConversation.messages, assistantMessage]
      });
    } catch (requestError) {
      if (requestError.name !== 'AbortError') {
        setError(requestError.message);
      }
    } finally {
      abortRequestRef.current = null;
      setBusy(false);
    }
  }

  async function deleteConversation(conversationId) {
    try {
      await localStore.conversations.remove(conversationId);
      const remaining = conversations.filter((item) => item.id !== conversationId);
      setConversations(remaining);
      if (activeConversationId === conversationId) {
        setActiveConversationId(remaining[0]?.id || null);
      }
    } catch (storageError) {
      setError(storageError.message);
    }
  }

  async function clearConversation() {
    if (!activeConversation) return;
    const cleared = {
      ...activeConversation,
      messages: [],
      updatedAt: new Date().toISOString()
    };
    try {
      await localStore.conversations.save(cleared);
      setConversations((items) => sortNewest(items.map((item) => item.id === cleared.id ? cleared : item)));
      setError('');
    } catch (storageError) {
      setError(storageError.message);
    }
  }

  async function copyResponse(content) {
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      setError('Clipboard access was not available. Select the response text manually.');
    }
  }

  function regenerateResponse(message) {
    if (!message?.question || busy) return;
    setDraft(message.question);
  }

  function stopGeneration() {
    abortRequestRef.current?.abort();
  }

  async function handlePdfSelection(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const extracted = await extractPdf(file);
      const analysis = analyzeExtractedText(extracted.pages);
      const documentRecord = {
        id: makeId(),
        name: file.name,
        fileSize: file.size,
        pageCount: extracted.pageCount,
        extractedCharacters: extracted.extractedCharacters,
        hasExtractedText: extracted.hasExtractedText,
        pages: extracted.pages,
        analysis,
        caseId: activeCaseId || null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      await localStore.documents.save(documentRecord);
      setDocuments((items) => sortNewest([documentRecord, ...items]));
      setSelectedDocumentId(documentRecord.id);
      setSelectedPages([]);
      setView('chat');
      if (!extracted.hasExtractedText) {
        setError('No selectable text was found. This may be a scanned PDF; OCR is not available in this milestone.');
      }
    } catch (pdfError) {
      setError(pdfError.message);
    } finally {
      setUploading(false);
    }
  }

  async function deleteDocument(documentId) {
    try {
      await localStore.documents.remove(documentId);
      const remaining = documents.filter((item) => item.id !== documentId);
      setDocuments(remaining);
      if (selectedDocumentId === documentId) {
        setSelectedDocumentId(remaining[0]?.id || '');
        setSelectedPages([]);
      }
    } catch (storageError) {
      setError(storageError.message);
    }
  }

  async function createCase(event) {
    event.preventDefault();
    if (!caseName.trim()) return;
    const now = new Date().toISOString();
    const caseRecord = {
      id: makeId(),
      name: caseName.trim(),
      summary: caseSummary.trim(),
      createdAt: now,
      updatedAt: now
    };
    try {
      await localStore.cases.save(caseRecord);
      setCases((items) => sortNewest([caseRecord, ...items]));
      setActiveCaseId(caseRecord.id);
      setCaseEditName(caseRecord.name);
      setCaseEditSummary(caseRecord.summary);
      setCaseEditNotes('');
      setCaseName('');
      setCaseSummary('');
    } catch (storageError) {
      setError(storageError.message);
    }
  }

  async function updateCase(event) {
    event?.preventDefault();
    if (!activeCase || !caseEditName.trim()) return;
    const updated = {
      ...activeCase,
      name: caseEditName.trim(),
      summary: caseEditSummary.trim(),
      notes: caseEditNotes.trim(),
      updatedAt: new Date().toISOString()
    };
    try {
      await localStore.cases.save(updated);
      setCases((items) => sortNewest(items.map((item) => item.id === updated.id ? updated : item)));
    } catch (storageError) {
      setError(storageError.message);
    }
  }

  async function deleteCase() {
    if (!activeCase) return;
    try {
      await localStore.cases.remove(activeCase.id);
      const remaining = cases.filter((item) => item.id !== activeCase.id);
      setCases(remaining);
      setActiveCaseId(remaining[0]?.id || '');
      setCaseEditName(remaining[0]?.name || '');
      setCaseEditSummary(remaining[0]?.summary || '');
      setCaseEditNotes(remaining[0]?.notes || '');
    } catch (storageError) {
      setError(storageError.message);
    }
  }

  async function saveResearch(message) {
    const record = {
      id: makeId(),
      messageId: message.id,
      question: message.question,
      answer: message.content,
      sources: message.sources || [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    try {
      await localStore.research.save(record);
      setResearch((items) => sortNewest([record, ...items]));
    } catch (storageError) {
      setError(storageError.message);
    }
  }

  async function deleteResearch(recordId) {
    try {
      await localStore.research.remove(recordId);
      setResearch((items) => items.filter((item) => item.id !== recordId));
    } catch (storageError) {
      setError(storageError.message);
    }
  }

  async function searchLibrary(event) {
    event.preventDefault();
    if (!libraryQuery.trim()) return;
    try {
      const data = await apiRequest(`/api/legal/search?q=${encodeURIComponent(libraryQuery.trim())}`);
      setLibraryResults(data.sources || []);
      setLibraryRetrievalMode(data.retrievalMode || 'keyword');
      const nextHistory = [
        { id: makeId(), query: libraryQuery.trim(), createdAt: new Date().toISOString() },
        ...librarySearchHistory.filter((item) => item.query !== libraryQuery.trim())
      ].slice(0, 20);
      setLibrarySearchHistory(nextHistory);
      localStorage.setItem('nepal-legal-search-history', JSON.stringify(nextHistory));
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  function togglePage(pageNumber) {
    setSelectedPages((pages) => {
      if (pages.includes(pageNumber)) return pages.filter((page) => page !== pageNumber);
      if (pages.length >= 4) {
        setError('Select up to four PDF pages per question.');
        return pages;
      }
      return [...pages, pageNumber];
    });
  }

  function exportResearch(record) {
    const blob = new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `legal-research-${record.id}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function printResearch(record) {
    const sources = (record.sources || []).map((source) =>
      `<li>${escapeHtml(source.title || 'Untitled source')} — ${escapeHtml(source.section || 'Document')}${source.sourceUrl ? ` (${escapeHtml(source.sourceUrl)})` : ''} — ${escapeHtml(source.verificationStatus || 'unknown verification')}</li>`
    ).join('');
    const report = window.open('', '_blank');
    if (!report) {
      setError('Allow pop-ups to print a research report.');
      return;
    }
    report.document.write(`<html><head><title>Research report</title><style>body{font-family:Arial,sans-serif;max-width:800px;margin:40px auto;color:#24343b}h1{font-size:22px}h2{font-size:16px}.meta{color:#66777b;font-size:12px}.answer{white-space:pre-wrap;line-height:1.6}footer{margin-top:30px;border-top:1px solid #ccc;padding-top:10px;font-size:11px}</style></head><body><h1>Legal research report</h1><p class="meta">Question: ${escapeHtml(record.question || '')}</p><p class="meta">Retrieved/saved: ${escapeHtml(record.createdAt)}</p><h2>Answer</h2><div class="answer">${escapeHtml(record.answer || '')}</div><h2>Sources and references</h2><ul>${sources}</ul><footer>General information only. Not legal advice. Verify source provenance and current law with a qualified Nepal legal professional.</footer></body></html>`);
    report.document.close();
    report.print();
  }

  function changeView(nextView) {
    setView(nextView);
    setMobileSidebarOpen(false);
    setError('');
  }

  const currentModels = provider === 'ollama'
    ? ollamaModels
    : providerStatus?.providers?.openrouter?.configured
      ? [providerStatus.providers.openrouter.model]
      : [];

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileSidebarOpen ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="brand-mark"><Scale size={21} /></div>
          <div><strong>Nepal Legal</strong><span>INTELLIGENCE</span></div>
          <button className="icon-button mobile-close" aria-label="Close menu" onClick={() => setMobileSidebarOpen(false)}><X size={18} /></button>
        </div>

        <button className="new-chat-button" onClick={createConversation}><Plus size={17} /> New conversation</button>
        <div className="nav-label">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          {navigation.map(({ id, label, icon: Icon }) => (
            <button key={id} className={`nav-item ${view === id ? 'nav-active' : ''}`} onClick={() => changeView(id)}>
              <Icon size={17} /><span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="nav-label recent-label">RECENT CONVERSATIONS</div>
        <div className="sidebar-search">
          <Search size={14} />
          <input
            value={conversationQuery}
            onChange={(event) => setConversationQuery(event.target.value)}
            placeholder="Search conversations"
            aria-label="Search conversations"
          />
        </div>
        <div className="conversation-list">
          {conversations
            .filter((conversation) => conversation.title.toLocaleLowerCase().includes(conversationQuery.trim().toLocaleLowerCase()))
            .map((conversation) => (
            <div className={`conversation-item ${activeConversationId === conversation.id && view === 'chat' ? 'conversation-active' : ''}`} key={conversation.id}>
              <button onClick={() => { setActiveConversationId(conversation.id); changeView('chat'); }}>
                <MessageSquare size={15} /><span>{conversation.title}</span>
              </button>
              <button className="conversation-delete icon-button" aria-label="Delete conversation" onClick={() => deleteConversation(conversation.id)}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          {conversations.length === 0 && <p className="sidebar-empty">Your saved chats appear here.</p>}
        </div>

        <div className="sidebar-footer">
          <div className="local-indicator"><span className="status-dot" /> Local-first workspace</div>
          <p>Data stays in this browser unless you send selected context to an AI provider.</p>
        </div>
      </aside>

      {mobileSidebarOpen && <button className="mobile-backdrop" aria-label="Close menu" onClick={() => setMobileSidebarOpen(false)} />}

      <main className="main-area">
        <header className="topbar">
          <button className="icon-button menu-button" aria-label="Open menu" onClick={() => setMobileSidebarOpen(true)}><BookOpen size={19} /></button>
          <div className="breadcrumb"><span>Workspace</span><span className="breadcrumb-separator">/</span><strong>{navigation.find((item) => item.id === view)?.label}</strong></div>
          <div className="topbar-controls">
            <label className="select-control">
              <span className="sr-only">AI provider</span>
              <select value={provider} onChange={(event) => {
                const nextProvider = event.target.value;
                setProvider(nextProvider);
                setSelectedModel(nextProvider === 'ollama'
                  ? ollamaModels[0] || ''
                  : providerStatus?.providers?.openrouter?.model || '');
              }}>
                <option value="ollama">Ollama · local</option>
                <option value="openrouter" disabled={!providerStatus?.providers?.openrouter?.configured}>OpenRouter</option>
              </select>
            </label>
            <label className="select-control model-select">
              <span className="sr-only">AI model</span>
              <select value={selectedModel} onChange={(event) => setSelectedModel(event.target.value)} disabled={currentModels.length === 0}>
                {currentModels.length === 0 && <option value="">Model unavailable</option>}
                {currentModels.map((model) => <option value={model} key={model}>{model}</option>)}
              </select>
            </label>
          </div>
        </header>

        <ErrorNotice onDismiss={() => setError('')}>{error}</ErrorNotice>
        <input ref={fileInputRef} className="visually-hidden" type="file" accept="application/pdf,.pdf" onChange={handlePdfSelection} />

        {view === 'chat' && (
          <section className="content-view chat-view">
            <div className={`chat-header ${messages.length ? 'chat-header-compact' : ''}`}>
              <div className="eyebrow"><span className="eyebrow-line" /> NEPAL LEGAL RESEARCH</div>
              {messages.length === 0 ? (
                <>
                  <h1>Research with clarity.<br /><em>Ground every answer.</em></h1>
                  <p className="intro-copy">Ask a legal question or analyze your own documents. Answers are grounded only in supplied excerpts and verified materials in your local library.</p>
                  <div className="capability-row">
                    <span><ShieldCheck size={15} /> Source-aware</span>
                    <span><FileText size={15} /> PDF analysis</span>
                    <span><Clock3 size={15} /> Local history</span>
                  </div>
                </>
              ) : (
                <div className="conversation-heading">
                  <h1>{activeConversation?.title || 'Legal research'}</h1>
                  <div>
                    <p>General information only · verify with a qualified Nepal legal professional.</p>
                    <button className="text-button" type="button" onClick={clearConversation}>Clear conversation</button>
                  </div>
                </div>
              )}
            </div>

            {selectedDocument && (
              <div className="document-context">
                <div className="document-context-icon"><FileText size={17} /></div>
                <div className="document-context-main">
                  <strong>{selectedDocument.name}</strong>
                  <span>{selectedDocument.pageCount} pages · stored locally · select up to 4 pages (up to 2,800 characters each)</span>
                </div>
                <button className="icon-button" aria-label="Remove PDF" onClick={() => deleteDocument(selectedDocument.id)}><Trash2 size={15} /></button>
                {!selectedDocument.hasExtractedText && <span className="ocr-label">No text layer · OCR unavailable</span>}
                {selectedDocument.hasExtractedText && (
                  <div className="page-selector">
                    {selectedDocument.pages.filter((page) => page.text).map((page) => (
                      <label key={page.pageNumber} className={`page-chip ${selectedPages.includes(page.pageNumber) ? 'page-chip-selected' : ''}`}>
                        <input type="checkbox" checked={selectedPages.includes(page.pageNumber)} onChange={() => togglePage(page.pageNumber)} />
                        Page {page.pageNumber}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className={`chat-transcript ${messages.length === 0 ? 'chat-transcript-empty' : ''}`}>
              {messages.map((message) => (
                <ChatBubble
                  key={message.id}
                  message={message}
                  onSaveResearch={saveResearch}
                  savedResearchIds={savedResearchIds}
                  onCopy={copyResponse}
                  onRegenerate={regenerateResponse}
                />
              ))}
              {busy && <div className="thinking-row"><div className="assistant-avatar"><Scale size={17} /></div><div className="thinking-indicator"><LoaderCircle size={16} className="spin" /> Preparing a source-aware response…</div></div>}
              <div ref={chatEndRef} />
            </div>

            <div className="composer-wrap">
              <form className="composer" onSubmit={sendMessage}>
                <textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      sendMessage();
                    }
                  }}
                  placeholder="Ask a question about Nepal law or your selected document…"
                  maxLength={4000}
                  rows={2}
                  aria-label="Your legal question"
                />
                <div className="composer-footer">
                  <div className="composer-actions">
                    <button className="attach-button" type="button" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
                      {uploading ? <LoaderCircle size={15} className="spin" /> : <Paperclip size={15} />}
                      {uploading ? 'Extracting locally…' : 'Add PDF'}
                    </button>
                    <label className="language-control">
                      <span className="sr-only">Response language</span>
                      <select value={language} onChange={(event) => setLanguage(event.target.value)}>
                        <option value="en">English</option>
                        <option value="ne">नेपाली</option>
                      </select>
                    </label>
                  </div>
                  {busy ? (
                    <button className="send-button" type="button" onClick={stopGeneration} aria-label="Stop generation">
                      <Square size={15} />
                    </button>
                  ) : (
                    <button className="send-button" type="submit" disabled={!draft.trim()} aria-label="Send question">
                      <Send size={16} />
                    </button>
                  )}
                </div>
              </form>
              <div className="privacy-note"><ShieldCheck size={13} /> {provider === 'ollama' ? 'Ollama runs locally when configured on this device.' : 'Selected excerpts and chat context are sent to OpenRouter.'} Your browser data is not uploaded automatically.</div>
            </div>
          </section>
        )}

        {view === 'pdf' && (
          <section className="content-view page-view">
            <div className="page-heading">
              <div className="eyebrow"><span className="eyebrow-line" /> DOCUMENT INTELLIGENCE</div>
              <h1>PDF analysis</h1>
              <p>Text is extracted and analyzed in this browser. Summary data is extractive and is not a legal conclusion.</p>
            </div>
            <div className="pdf-toolbar">
              <button className="primary-button" type="button" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
                <Plus size={16} /> {uploading ? 'Extracting locally…' : 'Add PDF'}
              </button>
            </div>
            {documents.length === 0 ? (
              <div className="empty-panel">
                <div className="empty-icon"><FileText size={22} /></div>
                <h3>No PDFs have been analyzed</h3>
                <p>Add a PDF to extract page text and review direct-text page references. Scanned PDFs may require OCR.</p>
              </div>
            ) : (
              <div className="pdf-layout">
                <div className="pdf-document-list">
                  {documents.map((document) => (
                    <button key={document.id} className={`case-list-item ${selectedDocumentId === document.id ? 'case-selected' : ''}`} onClick={() => setSelectedDocumentId(document.id)}>
                      <FileText size={17} />
                      <span><strong>{document.name}</strong><small>{document.pageCount} pages · {document.extractedCharacters || 0} characters</small></span>
                    </button>
                  ))}
                </div>
                {selectedDocument && (
                  <div className="pdf-detail">
                    <div className="case-detail-heading">
                      <div><div className="eyebrow">SELECTED DOCUMENT</div><h2>{selectedDocument.name}</h2></div>
                      <button className="secondary-button" onClick={() => deleteDocument(selectedDocument.id)}><Trash2 size={15} /> Delete</button>
                    </div>
                    {!selectedDocument.hasExtractedText ? (
                      <div className="notice notice-error">OCR required: no selectable text was extracted. OCR is optional and has not been enabled.</div>
                    ) : (
                      <>
                        <div className="analysis-grid">
                          <article><h3>Extractive summary</h3><p>{selectedDocument.analysis?.summary || 'No summary is available.'}</p></article>
                          <article><h3>Important dates</h3>{selectedDocument.analysis?.dates?.length ? <ul>{selectedDocument.analysis.dates.map((value) => <li key={value}>{value}</li>)}</ul> : <p>None identified in extracted text.</p>}</article>
                          <article><h3>Potential entities</h3>{selectedDocument.analysis?.entities?.length ? <ul>{selectedDocument.analysis.entities.map((value) => <li key={value}>{value}</li>)}</ul> : <p>None identified by the local heuristic.</p>}</article>
                          <article><h3>Rights / obligations</h3>{selectedDocument.analysis?.obligations?.length ? <ul>{selectedDocument.analysis.obligations.map((value) => <li key={value}>{value}</li>)}</ul> : <p>None identified with reasonable confidence.</p>}</article>
                          <article><h3>Potential deadlines</h3>{selectedDocument.analysis?.deadlines?.length ? <ul>{selectedDocument.analysis.deadlines.map((value) => <li key={value}>{value}</li>)}</ul> : <p>None identified with reasonable confidence.</p>}</article>
                          <article><h3>Key clause candidates</h3>{selectedDocument.analysis?.keyClauses?.length ? <ul>{selectedDocument.analysis.keyClauses.map((value) => <li key={value}>{value}</li>)}</ul> : <p>None identified with reasonable confidence.</p>}</article>
                        </div>
                        <div className="section-title-row"><h2>Extracted page text</h2></div>
                        {selectedDocument.pages.map((page) => page.text ? (
                          <details className="pdf-page" key={page.pageNumber}>
                            <summary>Page {page.pageNumber} · directly extracted text</summary>
                            <p>{page.text}</p>
                          </details>
                        ) : null)}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {view === 'library' && (
          <section className="content-view page-view">
            <div className="page-heading">
              <div className="eyebrow"><span className="eyebrow-line" /> KNOWLEDGE BASE</div>
              <h1>Source library</h1>
              <p>Only source material explicitly verified by you is used for legal retrieval. No legal documents are bundled or invented.</p>
            </div>
            <form className="library-search" onSubmit={searchLibrary}>
              <Search size={18} />
              <input value={libraryQuery} onChange={(event) => setLibraryQuery(event.target.value)} placeholder="Search verified source excerpts…" />
              <button className="primary-button" type="submit">Search</button>
            </form>
            {librarySearchHistory.length > 0 && (
              <div className="search-history"><strong>Recent searches</strong>{librarySearchHistory.slice(0, 5).map((item) => (
                <button key={item.id} type="button" onClick={() => setLibraryQuery(item.query)}>{item.query}</button>
              ))}</div>
            )}
            {libraryResults && (
              <div className="library-results">
              <div className="section-title-row"><h2>Search results</h2><span className="count-pill">{libraryRetrievalMode} retrieval</span><button className="text-button" onClick={() => setLibraryResults(null)}>Clear</button></div>
                {libraryResults.length === 0 && <div className="empty-panel compact-empty">No verified matches. Search terms are matched locally against the current source library.</div>}
                {libraryResults.map((source) => (
                  <article className="library-result-card" key={`${source.sourceId}-${source.section}`}>
                    <div className="source-card-title"><span className="citation-badge">[{source.citation}]</span><strong>{source.title}</strong></div>
                    <p className="result-excerpt">{source.excerpt}</p>
                    <div className="source-card-meta"><span>{source.issuingAuthority}</span>{source.section && <span>{source.section}</span>}<span>{source.language}</span></div>
                    {safeSourceUrl(source.sourceUrl) && <a className="source-link" href={safeSourceUrl(source.sourceUrl)} target="_blank" rel="noreferrer">Open official source <ExternalLink size={13} /></a>}
                  </article>
                ))}
              </div>
            )}
            {libraryRegistry.length > 0 && (
              <>
                <div className="section-title-row"><h2>Official source registry</h2><span className="count-pill">{libraryRegistry.length}</span></div>
                <div className="source-table">
                  {libraryRegistry.map((source) => (
                    <article className="library-source-row" key={source.name}>
                      <div className="document-context-icon"><ShieldCheck size={17} /></div>
                      <div className="library-source-main"><strong>{source.name}</strong><span>{source.issuingAuthority} · {source.category} · checked {source.lastChecked}</span></div>
                      {safeSourceUrl(source.officialUrl) && <a className="icon-button" href={safeSourceUrl(source.officialUrl)} target="_blank" rel="noreferrer" aria-label={`Open ${source.name}`}><ExternalLink size={16} /></a>}
                    </article>
                  ))}
                </div>
              </>
            )}
            <div className="section-title-row"><h2>Imported sources</h2><span className="count-pill">{librarySources.length}</span></div>
            {librarySources.length === 0 ? (
              <div className="empty-panel">
                <div className="empty-icon"><BookOpen size={22} /></div>
                <h3>The verified library is empty</h3>
                <p>Import an authoritative source you have checked. Source files and generated embeddings are stored only under <code>server/data</code>, which is Git-ignored.</p>
                <pre><code>npm run legal:ingest --prefix server -- --file .\source.json</code></pre>
                <p className="fine-print">Imports start unverified. Two distinct configured reviewers must record structured evidence, then an administrator must activate the document. The ingester currently accepts structured UTF-8 JSON text.</p>
              </div>
            ) : (
              <div className="source-table">
                {librarySources.map((source) => (
                  <article className="library-source-row" key={source.id}>
                    <div className="document-context-icon"><FileText size={17} /></div>
                    <div className="library-source-main">
                      <strong>{source.title}</strong>
                      <span>{source.issuingAuthority} · {source.documentType} · {source.chunkCount} excerpts</span>
                    </div>
                    <span className={`verification-pill ${source.verificationState === 'verified' ? '' : 'unverified-pill'}`}>
                      {source.verificationState || 'unverified'}
                    </span>
                    <span className={`verification-pill ${source.lifecycle === 'active' ? '' : 'unverified-pill'}`}>
                      {source.lifecycle || 'pending_verification'}
                    </span>
                    {safeSourceUrl(source.sourceUrl) && <a className="icon-button" href={safeSourceUrl(source.sourceUrl)} target="_blank" rel="noreferrer" aria-label="Open official source"><ExternalLink size={16} /></a>}
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {view === 'cases' && (
          <section className="content-view page-view">
            <div className="page-heading">
              <div className="eyebrow"><span className="eyebrow-line" /> PRIVATE WORKSPACE</div>
              <h1>Case workspaces</h1>
              <p>Organize your own documents and notes locally. This is a single-browser workspace, not a secure multi-user case-management system.</p>
            </div>
            <div className="case-layout">
              <div className="case-list-panel">
                <div className="section-title-row"><h2>Your workspaces</h2><span className="count-pill">{cases.length}</span></div>
                {cases.map((caseItem) => (
                  <button className={`case-list-item ${activeCaseId === caseItem.id ? 'case-selected' : ''}`} key={caseItem.id} onClick={() => {
                    setActiveCaseId(caseItem.id);
                    setCaseEditName(caseItem.name || '');
                    setCaseEditSummary(caseItem.summary || '');
                    setCaseEditNotes(caseItem.notes || '');
                  }}>
                    <BriefcaseBusiness size={17} />
                    <span><strong>{caseItem.name}</strong><small>{documents.filter((document) => document.caseId === caseItem.id).length} documents</small></span>
                  </button>
                ))}
                {cases.length === 0 && <p className="sidebar-empty">Create a workspace to group documents.</p>}
              </div>
              <div className="case-detail-panel">
                {activeCase ? (
                  <>
                    <div className="case-detail-heading"><div><div className="eyebrow">CASE WORKSPACE</div><h2>{activeCase.name}</h2></div><div className="case-actions"><button className="secondary-button" onClick={() => fileInputRef.current?.click()}><Paperclip size={15} /> Add PDF</button><button className="icon-button" aria-label="Delete case workspace" onClick={deleteCase}><Trash2 size={15} /></button></div></div>
                    <form className="case-edit-form" onSubmit={updateCase}>
                      <label>Workspace name<input value={caseEditName} onChange={(event) => setCaseEditName(event.target.value)} maxLength={100} /></label>
                      <label>Private summary<textarea value={caseEditSummary} onChange={(event) => setCaseEditSummary(event.target.value)} maxLength={500} rows={3} /></label>
                      <label>Research notes<textarea value={caseEditNotes} onChange={(event) => setCaseEditNotes(event.target.value)} maxLength={5000} rows={4} /></label>
                      <button className="primary-button" type="submit" disabled={!caseEditName.trim()}>Save workspace</button>
                    </form>
                    <div className="section-title-row"><h3>Documents</h3><span className="count-pill">{documents.filter((document) => document.caseId === activeCase.id).length}</span></div>
                    {documents.filter((document) => document.caseId === activeCase.id).map((document) => (
                      <div className="case-document" key={document.id}><FileText size={17} /><span><strong>{document.name}</strong><small>{document.pageCount} pages · local text extraction</small></span><button className="icon-button" aria-label="Delete document" onClick={() => deleteDocument(document.id)}><Trash2 size={15} /></button></div>
                    ))}
                    <button className="text-button case-chat-link" onClick={() => { setSelectedDocumentId(documents.find((document) => document.caseId === activeCase.id)?.id || ''); changeView('chat'); }}>Analyze documents in assistant <ExternalLink size={14} /></button>
                  </>
                ) : (
                  <div className="empty-panel compact-empty"><div className="empty-icon"><FolderPlus size={22} /></div><h3>No workspace selected</h3><p>Create a case workspace to organize your local files.</p></div>
                )}
              </div>
            </div>
            <form className="create-case-form" onSubmit={createCase}>
              <div><h2>Create a case workspace</h2><p>Names and summaries remain in this browser.</p></div>
              <input value={caseName} onChange={(event) => setCaseName(event.target.value)} maxLength={100} placeholder="Workspace name" aria-label="Workspace name" />
              <input value={caseSummary} onChange={(event) => setCaseSummary(event.target.value)} maxLength={500} placeholder="Optional private summary" aria-label="Optional private summary" />
              <button className="primary-button" type="submit" disabled={!caseName.trim()}><Plus size={16} /> Create</button>
            </form>
          </section>
        )}

        {view === 'research' && (
          <section className="content-view page-view">
            <div className="page-heading">
              <div className="eyebrow"><span className="eyebrow-line" /> YOUR NOTES</div>
              <h1>Saved research</h1>
              <p>Keep and export useful answers with their source references. Saved items are stored in this browser only.</p>
            </div>
            {research.length === 0 ? (
              <div className="empty-panel"><div className="empty-icon"><Bookmark size={22} /></div><h3>No saved research yet</h3><p>Use “Save research” under an assistant response to keep it here.</p></div>
            ) : (
              <div className="research-list">
                {sortNewest(research).map((record) => (
                  <article className="research-card" key={record.id}>
                    <div className="research-card-top"><span><Clock3 size={14} /> {formatDate(record.createdAt)}</span><div><button className="text-button" onClick={() => printResearch(record)}>Print report</button><button className="text-button" onClick={() => exportResearch(record)}>Export JSON</button><button className="icon-button" aria-label="Delete saved research" onClick={() => deleteResearch(record.id)}><Trash2 size={15} /></button></div></div>
                    <h2>{record.question}</h2>
                    <div className="research-answer"><ReactMarkdown>{record.answer}</ReactMarkdown></div>
                    <SourceCards sources={record.sources} />
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {booting && <div className="boot-overlay"><LoaderCircle className="spin" size={18} /> Loading local workspace…</div>}
        <footer className="app-footer">
          <span><ShieldCheck size={13} /> Local-only storage · not legal advice</span>
          <span>{providerStatus?.providers?.ollama?.available ? 'Ollama connected' : 'Ollama not detected'}</span>
        </footer>
      </main>
    </div>
  );
}
