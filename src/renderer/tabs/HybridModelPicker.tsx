import React, { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface HybridModelChoice { ref: string; name: string; group: string; }
interface Props {
  role: string;
  value: string;
  choices: HybridModelChoice[];
  loading: boolean;
  onSelect: (model: string) => void;
  onRetry: () => void;
}

const MARGIN = 8;
const GAP = 6;
const PANEL_CHROME = 96;
const MOUNT_LIMIT = 80;

interface PanelLayout { top: number; left: number; width: number; maxHeight: number; listHeight: number; }

export const HybridModelPicker: React.FC<Props> = ({ role, value, choices, loading, onSelect, onRetry }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [layout, setLayout] = useState<PanelLayout | null>(null);
  const search = useDeferredValue(query.trim().toLowerCase());
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const activeOption = useRef<HTMLButtonElement | null>(null);
  const matches = useMemo(() => choices.filter(choice => `${choice.name} ${choice.ref} ${choice.group}`.toLowerCase().includes(search)), [choices, search]);
  const selected = choices.find(choice => choice.ref === value);

  useEffect(() => { setActive(-1); }, [search]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) return;
      if (container.current?.contains(event.target) || panel.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) { setLayout(null); return; }
    const place = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(Math.max(rect.width, 440), Math.max(320, Math.min(760, window.innerWidth - MARGIN * 2)));
      const left = Math.max(MARGIN, Math.min(rect.left, window.innerWidth - width - MARGIN));
      const below = window.innerHeight - rect.bottom - GAP - MARGIN;
      const above = rect.top - GAP - MARGIN;
      const openUp = below < 340 && above > below;
      const maxHeight = Math.max(260, Math.min(520, openUp ? above : below));
      setLayout({
        left, width, maxHeight,
        top: openUp ? Math.max(MARGIN, rect.top - GAP - maxHeight) : rect.bottom + GAP,
        listHeight: Math.max(180, maxHeight - PANEL_CHROME),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => { activeOption.current?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const close = () => { setOpen(false); setQuery(''); trigger.current?.focus(); };
  const choose = (ref: string) => { onSelect(ref); setOpen(false); setQuery(''); };
  const limit = Math.min(matches.length, MOUNT_LIMIT);

  const move = (delta: 1 | -1) => {
    if (!limit) return;
    setActive(previous => (previous + delta + limit) % limit);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key === 'ArrowDown') { event.preventDefault(); move(1); return; }
    if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); return; }
    if (event.key === 'Enter') {
      const choice = matches[active >= 0 ? active : 0];
      if (!choice) return;
      event.preventDefault();
      choose(choice.ref);
    }
  };

  const dialog = layout && open ? createPortal(
    <div ref={panel} role="dialog" aria-label={`Chọn model ${role}`} onKeyDown={onKeyDown}
      style={{ position: 'fixed', top: layout.top, left: layout.left, width: layout.width, maxHeight: layout.maxHeight }}
      className="z-[70] flex flex-col overflow-hidden rounded-xl border border-slate-600 bg-canvas-panel shadow-modal">
      <div className="flex shrink-0 items-center gap-2 border-b border-canvas-borderSubtle px-3 py-2.5">
        <Search className="h-4 w-4 shrink-0 text-slate-500" />
        <input autoFocus aria-label={`Tìm model ${role}`} className="min-w-0 flex-1 bg-transparent py-1 text-[13px] text-slate-200 outline-none placeholder:text-slate-500" placeholder="Tìm model, combo hoặc nhà cung cấp…" value={query} onChange={event => setQuery(event.target.value)} />
        <button type="button" aria-label="Đóng danh sách model" onClick={close} className="rounded p-1 text-slate-400 hover:bg-white/5 hover:text-white"><X className="h-4 w-4" /></button>
      </div>
      <div data-testid="omo-model-list" role="listbox" aria-label={`Danh sách model ${role}`}
        style={{ maxHeight: layout.listHeight }} className="grid min-h-0 flex-1 gap-1 overflow-y-auto p-2 sm:grid-cols-2">
        {matches.slice(0, MOUNT_LIMIT).map((choice, index) => <button key={choice.ref} ref={index === active ? activeOption : undefined} type="button" title={choice.ref} aria-pressed={value === choice.ref}
          onMouseEnter={() => setActive(index)} onClick={() => choose(choice.ref)}
          className={`min-w-0 rounded-lg border px-2.5 py-2 text-left ${choice.ref === value ? 'border-brand-500/40 bg-brand-500/10' : index === active ? 'border-slate-500/70 bg-white/[0.07]' : 'border-transparent hover:bg-white/5'}`}>
          <span className="flex items-center gap-1.5 text-[13px] text-slate-200"><span className="truncate">{choice.name}</span>{choice.ref === value && <Check className="h-3.5 w-3.5 shrink-0 text-brand-300" />}</span>
          <span className="mt-0.5 block truncate text-[11px] text-slate-500">{choice.group} · {choice.ref}</span>
        </button>)}
        {!matches.length && <p className="p-3 text-xs text-slate-400 sm:col-span-2">{loading ? 'Đang đọc danh sách model…' : 'Không tìm thấy model. Thử đồng bộ lại hoặc nhập model khác.'}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-canvas-borderSubtle px-3 py-2 text-[11px]">
        <span className="text-slate-500">{matches.length > MOUNT_LIMIT ? `Hiển thị ${MOUNT_LIMIT} / ${matches.length}. Tìm kiếm để thu hẹp.` : `${matches.length} lựa chọn`}</span>
        <div className="flex gap-3">
          <button type="button" disabled={loading} className="text-brand-300 disabled:opacity-40" onClick={onRetry}>Đồng bộ lại</button>
          <button type="button" className="text-brand-300" onClick={() => choose('__manual__')}>Nhập model khác</button>
        </div>
      </div>
    </div>,
    document.body,
  ) : null;

  return <div ref={container} className="relative min-w-0">
    <button ref={trigger} type="button" aria-label={`Model ${role}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(previous => !previous)}
      className="flex w-full items-center justify-between gap-2 rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2.5 text-left text-[13px] text-slate-100 focus:border-brand-400">
      <span className="truncate" title={value}>{selected?.name ?? value}{loading ? ' · Đang tải…' : ''}</span><ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
    {dialog}
  </div>;
};
