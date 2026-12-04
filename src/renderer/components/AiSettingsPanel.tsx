import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Eye,
  Filter,
  Globe,
  MessageSquare,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react';
import type { AncaAiConfig, AncaAiInspect, AncaAiSource, AncaAiThinking } from '../../shared/anca-ai';

const sourceNames = { cockpit: 'Cockpit Codex', omniroute: 'OmniRoute' };
const thinkingNames: Record<AncaAiThinking, string> = { low: 'Thấp', medium: 'Vừa', high: 'Cao' };
const PAGE_SIZE = 80;

function getModelCategoryIcon(id: string) {
  const lower = id.toLowerCase();
  if (lower.includes('code') || lower.includes('coder') || lower.includes('dev')) {
    return <Code2 className="h-3.5 w-3.5 text-sky-400 shrink-0" />;
  }
  if (lower.includes('reason') || lower.includes('think') || lower.includes('smart')) {
    return <Brain className="h-3.5 w-3.5 text-indigo-400 shrink-0" />;
  }
  if (lower.includes('fast') || lower.includes('flash') || lower.includes('speed') || lower.includes('instant')) {
    return <Zap className="h-3.5 w-3.5 text-amber-400 shrink-0" />;
  }
  if (lower.includes('vision') || lower.includes('image') || lower.includes('ocr')) {
    return <Eye className="h-3.5 w-3.5 text-emerald-400 shrink-0" />;
  }
  if (lower.includes('chat') || lower.includes('talk')) {
    return <MessageSquare className="h-3.5 w-3.5 text-slate-400 shrink-0" />;
  }
  return <Bot className="h-3.5 w-3.5 text-slate-400 shrink-0" />;
}

export const AiSettingsPanel: React.FC<{ onClose?: () => void }> = ({ onClose }) => {
  const [snapshot, setSnapshot] = useState<AncaAiInspect | null>(null);
  const [draft, setDraft] = useState<AncaAiConfig | null>(null);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [selectedPrefix, setSelectedPrefix] = useState<string>('all');
  const [page, setPage] = useState(1);
  const mounted = useRef(false);
  const sequence = useRef(0);
  const selectedSource = useRef<AncaAiSource | undefined>(undefined);
  const currentDraft = useRef(draft);
  const currentSnapshot = useRef(snapshot);
  currentDraft.current = draft;
  currentSnapshot.current = snapshot;

  const load = useCallback(async (source?: AncaAiSource) => {
    const current = ++sequence.current;
    const previousDraft = currentDraft.current;
    const previousConfig = currentSnapshot.current?.config;
    const hasEdits = previousDraft && previousConfig && (previousDraft.source !== previousConfig.source
      || previousDraft.model !== previousConfig.model || previousDraft.thinking !== previousConfig.thinking);
    const requestedSource = source ?? (hasEdits ? selectedSource.current : undefined);
    selectedSource.current = requestedSource;
    if (requestedSource) {
      setDraft(previous => previous ? { ...previous, source: requestedSource, model: previous.source === requestedSource ? previous.model : '' } : previous);
      setSnapshot(previous => previous ? { ...previous, models: [], warning: null } : previous);
    }
    setBusy('loading');
    setNotice('');
    setQuery('');
    setSelectedPrefix('all');
    setPage(1);
    try {
      const next = await window.electronAPI.inspectAncaAi(requestedSource);
      if (!mounted.current || sequence.current !== current) return;
      setSnapshot(next);
      const selection = requestedSource ?? next.config.source;
      selectedSource.current = selection;
      const preferred = selection === 'cockpit' ? 'gpt-6.1-sol' : 'cx/gpt-6.1-sol';
      setDraft(hasEdits && previousDraft?.source === selection && previousDraft.model ? {
        ...previousDraft, revision: next.config.revision,
      } : selection === next.config.source ? next.config : {
        ...next.config, source: selection,
        model: next.models.some(model => model.id === preferred) ? preferred : next.models[0]?.id ?? '',
      });
      setQuery('');
    } catch {
      if (mounted.current && current === sequence.current) setNotice('Không đọc được cấu hình AI. Hãy kiểm tra dịch vụ đang chạy.');
    } finally { if (mounted.current && current === sequence.current) setBusy(''); }
  }, []);

  const attach = useCallback((node: HTMLDivElement | null) => {
    mounted.current = node !== null;
    if (node) void load();
    else sequence.current += 1;
  }, [load]);

  const save = async () => {
    if (!draft || busy) return;
    setBusy('saving'); setNotice('');
    try {
      const { revision, source, model, thinking } = draft;
      const config = await window.electronAPI.saveAncaAiConfig({ revision, source, model, thinking });
      if (!mounted.current) return;
      setDraft(config); setSnapshot(previous => previous ? { ...previous, config } : previous);
      setNotice('Đã lưu AI mặc định cho Anca.');
    } catch (error) {
      if (mounted.current) setNotice(error instanceof Error && /revision/i.test(error.message)
        ? 'Cấu hình đã thay đổi ở nơi khác. Bấm Làm mới rồi chọn lại.' : 'Không lưu được. Kiểm tra nguồn AI và model đã chọn.');
    } finally { if (mounted.current) setBusy(''); }
  };

  const probe = async () => {
    if (busy || !draft) return;
    setBusy('probing'); setNotice('');
    try {
      const { source, model, thinking } = draft;
      const result = await window.electronAPI.probeAncaAi({ source, model, thinking });
      if (mounted.current) setNotice(result.ok
        ? `${sourceNames[result.source]} · ${result.model} đã phản hồi (${result.durationSeconds.toFixed(1)} giây).`
        : `Gọi AI chưa thành công: ${result.error ?? 'Không nhận được kết quả đầy đủ.'}`);
    } catch { if (mounted.current) setNotice('Không kiểm tra được kết nối AI.'); }
    finally { if (mounted.current) setBusy(''); }
  };

  const dirty = Boolean(snapshot && draft && (snapshot.config.source !== draft.source || snapshot.config.model !== draft.model || snapshot.config.thinking !== draft.thinking));
  const models = snapshot?.models ?? [];

  // Group prefixes by first path segment
  const availablePrefixes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of models) {
      const slashIndex = m.id.indexOf('/');
      if (slashIndex > 0) {
        const prefix = m.id.slice(0, slashIndex);
        counts.set(prefix, (counts.get(prefix) || 0) + 1);
      } else {
        counts.set('khác', (counts.get('khác') || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([prefix, count]) => ({ prefix, count }));
  }, [models]);

  const matches = useMemo(() => {
    let result = models;
    if (selectedPrefix !== 'all') {
      if (selectedPrefix === 'khác') {
        result = result.filter(m => !m.id.includes('/'));
      } else {
        const prefixMatch = `${selectedPrefix}/`;
        result = result.filter(m => m.id.startsWith(prefixMatch));
      }
    }
    const search = query.trim().toLowerCase();
    if (search) {
      result = result.filter(model => `${model.name} ${model.id}`.toLowerCase().includes(search));
    }
    return result;
  }, [models, selectedPrefix, query]);

  const pageCount = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageModels = useMemo(
    () => matches.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [matches, currentPage],
  );
  const selected = models.find(model => model.id === draft?.model);
  const inCatalog = Boolean(selected);
  const outsideCatalog = Boolean(draft?.model) && !inCatalog;
  const selectModels = draft?.model && !pageModels.some(model => model.id === draft.model)
    ? [{ id: draft.model, name: draft.model }, ...pageModels] : pageModels;
  const sourceReady = Boolean(snapshot?.configured);
  const endpoint = snapshot?.endpoint ?? (draft?.source === 'cockpit' ? 'Cockpit Codex local' : 'OmniRoute local');
  const rangeStart = matches.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const rangeEnd = (currentPage - 1) * PAGE_SIZE + pageModels.length;
  const rangeLabel = query.trim() || selectedPrefix !== 'all'
    ? `Tìm thấy ${matches.length} / ${models.length} model`
    : `Hiển thị ${rangeStart}–${rangeEnd} / ${models.length} model`;

  return (
    <div ref={attach} className="flex flex-1 flex-col overflow-hidden min-h-0 text-slate-200">
      {/* Header */}
      <header className="flex h-14 items-center justify-between gap-3 border-b border-canvas-border px-5 shrink-0 bg-canvas-panel">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/20 text-indigo-300">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold tracking-tight text-white">Cấu hình AI</h2>
            <p className="truncate text-xs text-slate-400">
              AI dùng chung cho Anca · Thay đổi áp dụng sau khi Lưu mặc định
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span
            data-testid="anca-source-status"
            className="inline-flex items-center gap-1.5 rounded-full border border-canvas-border bg-canvas-card px-2.5 py-1 text-xs font-medium text-slate-300"
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${sourceReady ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.5)]' : 'bg-amber-400'}`} />
            {sourceReady ? 'Sẵn sàng' : 'Thiếu khóa'}
          </span>
          <button
            type="button"
            aria-label="Làm mới danh sách model"
            title="Làm mới danh sách model"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-canvas-border bg-canvas-card text-slate-400 transition-colors hover:border-slate-600 hover:bg-canvas-cardHover hover:text-white disabled:opacity-50"
            disabled={Boolean(busy)}
            onClick={() => void load()}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === 'loading' ? 'animate-spin text-indigo-400' : 'text-slate-400'}`} />
            <span className="sr-only">Làm mới</span>
          </button>
          {onClose && (
            <button
              type="button"
              autoFocus
              aria-label="Đóng cấu hình AI"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-canvas-border bg-canvas-card text-slate-400 transition-colors hover:border-slate-600 hover:bg-canvas-cardHover hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>

      {/* Notices */}
      {notice && (
        <div role="status" className="flex items-center gap-2 border-b border-indigo-500/20 bg-indigo-500/10 px-5 py-2 text-xs text-indigo-200 shrink-0">
          <Check className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
          <span className="truncate">{notice}</span>
        </div>
      )}

      {snapshot?.warning && (
        <div role="alert" className="flex items-center gap-2 border-b border-amber-500/20 bg-amber-500/10 px-5 py-2 text-xs text-amber-200 shrink-0">
          <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
          <span className="truncate">
            {snapshot.configured
              ? `Không tải được danh sách model từ ${sourceNames[draft?.source ?? snapshot.config.source]}. Bấm Làm mới để thử lại.`
              : `Anca chưa đọc được khóa kết nối ${sourceNames[draft?.source ?? snapshot.config.source]} trên máy này.`}
          </span>
        </div>
      )}

      {/* Body: Two panes */}
      <div className="flex flex-1 flex-col overflow-y-auto min-h-0 min-[760px]:flex-row min-[760px]:overflow-hidden">
        {/* Left rail: 240px sidebar */}
        <div className="flex w-full shrink-0 flex-col overflow-y-auto min-h-0 border-b border-canvas-border bg-canvas-subtle/90 p-4 space-y-3.5 min-[760px]:h-full min-[760px]:w-[240px] min-[760px]:border-b-0 min-[760px]:border-r">
          {/* Native select (hidden) */}
          <select
            aria-label="Nguồn AI Anca"
            tabIndex={-1}
            className="sr-only"
            value={draft?.source ?? 'cockpit'}
            disabled={Boolean(busy) || !draft}
            onChange={event => {
              const source = event.target.value;
              if (source === 'cockpit' || source === 'omniroute') void load(source);
            }}
          >
            <option value="cockpit">Cockpit Codex</option>
            <option value="omniroute">OmniRoute</option>
          </select>

          {/* Nguồn AI */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Nguồn AI</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl border border-canvas-border bg-canvas-card/60" role="radiogroup" aria-label="Nguồn AI">
              {([
                { id: 'cockpit' as const, name: 'Cockpit' },
                { id: 'omniroute' as const, name: 'OmniRoute' },
              ]).map(item => {
                const isSelected = (draft?.source ?? 'cockpit') === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={Boolean(busy) || !draft}
                    onClick={() => {
                      if (!busy && draft && draft.source !== item.id) {
                        void load(item.id);
                      }
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 px-2 text-xs transition-all ${
                      isSelected
                        ? 'bg-indigo-500/20 text-indigo-300 font-semibold border border-indigo-500/30 shadow-sm'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-white/5 font-medium border border-transparent'
                    } disabled:opacity-50`}
                  >
                    {isSelected && <Check className="h-3 w-3 stroke-[2.5] text-indigo-400" />}
                    <span>{item.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Mức suy luận */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Mức suy luận</span>
              <span className="text-[10px] font-normal normal-case text-indigo-400">
                {draft?.thinking === 'low' ? 'Ít token' : draft?.thinking === 'medium' ? 'Cân bằng' : 'Sâu'}
              </span>
            </div>
            <select
              aria-label="Suy luận AI Anca"
              tabIndex={-1}
              className="sr-only"
              value={draft?.thinking ?? 'low'}
              disabled={Boolean(busy) || !draft}
              onChange={event => {
                const thinking = event.target.value as AncaAiThinking;
                if (thinking === 'low' || thinking === 'medium' || thinking === 'high') {
                  setDraft(previous => previous ? { ...previous, thinking } : previous);
                }
              }}
            >
              {(['low', 'medium', 'high'] satisfies AncaAiThinking[]).map(value => (
                <option key={value} value={value}>{thinkingNames[value]}</option>
              ))}
            </select>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl border border-canvas-border bg-canvas-card/60">
              {(['low', 'medium', 'high'] satisfies AncaAiThinking[]).map(value => {
                const isSelected = (draft?.thinking ?? 'low') === value;
                return (
                  <button
                    key={value}
                    type="button"
                    disabled={Boolean(busy) || !draft}
                    onClick={() => setDraft(previous => previous ? { ...previous, thinking: value } : previous)}
                    className={`flex items-center justify-center rounded-lg py-1.5 text-xs transition-all ${
                      isSelected
                        ? 'bg-indigo-500/20 text-indigo-300 font-semibold border border-indigo-500/30 shadow-sm'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-white/5 font-medium border border-transparent'
                    } disabled:opacity-50`}
                  >
                    {thinkingNames[value]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Divider */}
          <div className="h-[1px] bg-canvas-border" />

          {/* Danh mục tiền tố (Prefix Category Filter) */}
          <div className="flex-1 min-h-0 flex flex-col space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <div className="flex items-center gap-1.5">
                <Filter className="h-3 w-3 text-indigo-400" />
                <span>Tiền tố / Danh mục</span>
              </div>
              {selectedPrefix !== 'all' && (
                <button
                  type="button"
                  onClick={() => { setSelectedPrefix('all'); setPage(1); }}
                  className="text-[10px] font-normal normal-case text-indigo-400 hover:text-indigo-300"
                >
                  Tất cả
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto min-h-0 space-y-1 pr-1">
              <button
                type="button"
                onClick={() => { setSelectedPrefix('all'); setPage(1); }}
                className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-all ${
                  selectedPrefix === 'all'
                    ? 'bg-indigo-500/20 text-indigo-300 font-semibold border border-indigo-500/30 shadow-sm'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <Bot className="h-3.5 w-3.5 shrink-0 opacity-70" />
                  <span>Tất cả model</span>
                </span>
                <span className={`text-[10px] tabular-nums px-1.5 py-0.5 rounded ${
                  selectedPrefix === 'all' ? 'bg-indigo-500/30 text-indigo-200 font-semibold border border-indigo-500/30' : 'bg-canvas-card border border-canvas-borderSubtle text-slate-400'
                }`}>
                  {models.length}
                </span>
              </button>

              {availablePrefixes.map(({ prefix, count }) => (
                <button
                  key={prefix}
                  type="button"
                  onClick={() => { setSelectedPrefix(prefix); setPage(1); }}
                  className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-all ${
                    selectedPrefix === prefix
                      ? 'bg-indigo-500/20 text-indigo-300 font-semibold border border-indigo-500/30 shadow-sm'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    {getModelCategoryIcon(prefix)}
                    <span className="font-mono truncate">{prefix}</span>
                  </span>
                  <span className={`text-[10px] tabular-nums px-1.5 py-0.5 rounded ${
                    selectedPrefix === prefix ? 'bg-indigo-500/30 text-indigo-200 font-semibold border border-indigo-500/30' : 'bg-canvas-card border border-canvas-borderSubtle text-slate-400'
                  }`}>
                    {count}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Endpoint box */}
          <div className="mt-auto pt-2 shrink-0">
            <div className="rounded-xl border border-canvas-border bg-canvas-card/60 p-2.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] font-medium text-slate-400 uppercase tracking-wider">
                <Globe className="h-3 w-3 text-indigo-400 shrink-0" />
                <span>Địa chỉ dịch vụ AI</span>
              </div>
              <div
                data-testid="anca-endpoint"
                className="font-mono text-[10px] text-slate-300 truncate select-all"
                title={endpoint}
              >
                {endpoint}
              </div>
            </div>
          </div>
        </div>

        {/* Right pane: Dense model catalog */}
        <div className="flex flex-1 min-w-0 flex-col gap-3 p-4 min-h-0 bg-canvas-panel/50">
          {/* Top Search bar */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                className="h-10 w-full rounded-xl border border-canvas-border bg-canvas-card/80 py-2 pl-10 pr-24 text-xs text-slate-200 outline-none placeholder:text-slate-500 transition-colors hover:border-slate-600 focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/30 disabled:opacity-50"
                aria-label="Tìm model AI Anca"
                placeholder="Tìm model hoặc combo…"
                value={query}
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                disabled={Boolean(busy) || models.length === 0}
                onChange={event => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
              />
              <span
                data-testid="anca-model-count"
                className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-md border border-canvas-border bg-canvas-subtle px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-400"
              >
                {models.length} model
              </span>
            </div>

            {selectedPrefix !== 'all' && (
              <div className="flex items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/20 px-3 py-2 text-xs text-indigo-300 shrink-0">
                <span className="text-slate-400 text-xs">Tiền tố:</span>
                <span className="font-mono font-semibold text-white">{selectedPrefix}</span>
                <button
                  type="button"
                  onClick={() => { setSelectedPrefix('all'); setPage(1); }}
                  className="ml-1 text-indigo-400 hover:text-white"
                  title="Xóa bộ lọc tiền tố"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Native select (hidden) */}
          <select
            className="sr-only"
            aria-label="Model mặc định Anca"
            tabIndex={-1}
            value={draft?.model ?? ''}
            disabled={Boolean(busy) || !draft || models.length === 0}
            onChange={event => setDraft(previous => previous ? { ...previous, model: event.target.value } : previous)}
          >
            {selectModels.map(model => (
              <option key={model.id} value={model.id}>{model.name}</option>
            ))}
          </select>

          {outsideCatalog && (
            <div
              data-testid="anca-model-outside"
              className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200"
            >
              <span className="truncate">
                Đang chọn ngoài danh mục: <span className="font-mono font-semibold">{draft?.model}</span>
              </span>
              <span className="shrink-0 text-xs text-amber-300">Chọn lại từ danh mục</span>
            </div>
          )}

          {/* 2-Column Model Grid + Sticky Pagination Bar */}
          <div className="flex flex-1 min-h-0 flex-col rounded-xl border border-canvas-border bg-canvas-bg/40 overflow-hidden shadow-subtle">
            <div className="flex-1 overflow-y-auto min-h-0 p-3">
              {busy === 'loading' && models.length === 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {Array.from({ length: 8 }, (_, index) => (
                    <div key={index} className="flex h-13 animate-pulse items-center gap-3 rounded-xl border border-canvas-border/50 bg-canvas-card/40 px-3.5">
                      <div className="h-4 w-4 rounded-full bg-canvas-subtle" />
                      <div className="flex-1 space-y-1.5">
                        <div className="h-3 w-1/3 rounded bg-canvas-subtle" />
                        <div className="h-2 w-1/2 rounded bg-canvas-subtle" />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {matches.length === 0 && busy !== 'loading' && (
                <div className="flex h-full min-h-[180px] flex-col items-center justify-center gap-2 text-center text-xs text-slate-400">
                  <span>Không tìm thấy model nào phù hợp.</span>
                  {(query.trim() || selectedPrefix !== 'all') && (
                    <button
                      type="button"
                      onClick={() => { setQuery(''); setSelectedPrefix('all'); setPage(1); }}
                      className="rounded-lg border border-canvas-border bg-canvas-card px-3 py-1.5 text-xs font-medium text-indigo-300 hover:bg-canvas-cardHover hover:text-white transition-colors"
                    >
                      Bỏ bộ lọc và tìm kiếm
                    </button>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {pageModels.map(model => {
                  const isSelected = draft?.model === model.id;
                  const parts = model.id.split('/');
                  const modelBaseName = parts[parts.length - 1];
                  const pathPrefix = parts.length > 1 ? parts.slice(0, -1).join(' / ') : '';

                  return (
                    <label
                      key={model.id}
                      data-testid="anca-model-row"
                      data-model-id={model.id}
                      title={model.id}
                      className={`group relative flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-2.5 transition-all ${
                        isSelected
                          ? 'border-indigo-500/40 bg-indigo-500/[0.12] text-white shadow-sm ring-1 ring-indigo-500/20'
                          : 'border-canvas-border bg-canvas-card/60 text-slate-200 hover:border-slate-600 hover:bg-canvas-cardHover'
                      }`}
                      onClick={() => {
                        if (!busy && draft) {
                          setDraft(previous => previous ? { ...previous, model: model.id } : previous);
                        }
                      }}
                    >
                      <div className="flex min-w-0 items-center gap-2.5 flex-1">
                        <input
                          type="radio"
                          name="anca-model"
                          value={model.id}
                          checked={isSelected}
                          disabled={Boolean(busy) || !draft}
                          onChange={() => {
                            if (!busy && draft) {
                              setDraft(previous => previous ? { ...previous, model: model.id } : previous);
                            }
                          }}
                          className="sr-only"
                        />
                        <div className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                          isSelected ? 'border-indigo-400 bg-indigo-500/30 text-indigo-200 shadow-sm' : 'border-slate-600 bg-canvas-subtle group-hover:border-slate-500'
                        }`}>
                          {isSelected && <Check className="h-2.5 w-2.5 stroke-[3] text-indigo-300" />}
                        </div>

                        <div className="flex min-w-0 flex-col leading-tight">
                          <div className="flex items-center gap-2 min-w-0">
                            {getModelCategoryIcon(model.id)}
                            <span className={`text-xs font-semibold truncate ${isSelected ? 'text-indigo-200 font-bold' : 'text-slate-100 group-hover:text-white'}`}>
                              {modelBaseName}
                            </span>
                          </div>
                          {pathPrefix && (
                            <span className="truncate font-mono text-[10px] text-slate-400 mt-1 pl-5.5 group-hover:text-slate-300">
                              {pathPrefix}
                            </span>
                          )}
                        </div>
                      </div>

                      {isSelected && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-indigo-500/20 border border-indigo-500/30 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                          <Check className="h-3 w-3" />
                          <span>Đang chọn</span>
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Sticky bar: selection + pagination */}
            <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-t border-canvas-border bg-canvas-subtle/90 px-4 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 text-xs font-medium text-slate-400">Đang chọn:</span>
                <span
                  data-testid="anca-selected-model"
                  className="truncate font-mono text-xs font-semibold text-indigo-300"
                  title={draft?.model ?? ''}
                >
                  {draft?.model || '—'}
                </span>
                {inCatalog && (
                  <span className="inline-flex shrink-0 items-center rounded-md border border-emerald-500/30 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                    Trong danh mục
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3">
                <span data-testid="anca-model-range" className="tabular-nums text-xs text-slate-400">
                  {rangeLabel}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Trang trước"
                    title="Trang trước"
                    disabled={Boolean(busy) || currentPage <= 1}
                    onClick={() => setPage(currentPage - 1)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-canvas-border bg-canvas-card text-slate-300 transition-colors hover:border-slate-600 hover:bg-canvas-cardHover hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    <span className="sr-only">Trang trước</span>
                  </button>
                  <span className="min-w-[48px] text-center text-xs font-medium tabular-nums text-slate-300">
                    {currentPage} / {pageCount}
                  </span>
                  <button
                    type="button"
                    aria-label="Trang sau"
                    title="Trang sau"
                    disabled={Boolean(busy) || currentPage >= pageCount}
                    onClick={() => setPage(currentPage + 1)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-canvas-border bg-canvas-card text-slate-300 transition-colors hover:border-slate-600 hover:bg-canvas-cardHover hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                    <span className="sr-only">Trang sau</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Footer */}
      <footer className="flex h-16 min-h-[64px] shrink-0 items-center justify-between gap-3 border-t border-canvas-border bg-canvas-panel px-6 py-3.5">
        <div className="flex items-center gap-2">
          {dirty ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-300">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
              Chưa lưu thay đổi
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/80" />
              Cấu hình AI đã đồng bộ
            </span>
          )}
          {busy === 'loading' && <span className="text-xs text-slate-400">Đang đọc cấu hình…</span>}
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={Boolean(busy) || !sourceReady || !draft?.model || models.length === 0}
            className="h-9 rounded-xl border border-canvas-border bg-canvas-card px-4 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-canvas-cardHover hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            onClick={() => void probe()}
          >
            {busy === 'probing' ? 'Đang gọi AI…' : 'Kiểm tra kết nối'}
          </button>
          <button
            type="button"
            disabled={Boolean(busy) || !dirty || !sourceReady || !models.some(model => model.id === draft?.model)}
            onClick={() => void save()}
            className="h-9 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-5 text-xs font-semibold text-white shadow-sm transition-all hover:shadow active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy === 'saving' ? 'Đang lưu…' : 'Lưu mặc định'}
          </button>
        </div>
      </footer>
    </div>
  );
};
