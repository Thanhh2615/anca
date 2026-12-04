import { useRef, useState } from 'react';
import type { AncaAiCase, AncaAiCaseSummary, AncaAiThinking, AncaAiModel } from '../../shared/anca-ai';

const field = 'w-full rounded-lg border border-canvas-border bg-canvas-subtle px-2.5 py-2 text-xs text-slate-200 outline-none focus:border-brand-400 disabled:opacity-50';
const button = 'rounded-lg border border-canvas-border px-3 py-2 text-xs text-slate-300 hover:bg-canvas-cardHover disabled:opacity-40';

export function ModelTrialsPanel({ models }: { models: AncaAiModel[] }) {
  const [cases, setCases] = useState<AncaAiCaseSummary[]>([]);
  const [selected, setSelected] = useState<AncaAiCase | null>(null);
  const [task, setTask] = useState('');
  const [context, setContext] = useState('');
  const [criteria, setCriteria] = useState('');
  const [model, setModel] = useState('coder');
  const [thinking, setThinking] = useState<AncaAiThinking>('low');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const mounted = useRef(false);
  const loaded = useRef(false);
  const inFlight = useRef(false);

  const perform = async (label: string, action: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(label); setNotice('');
    try { await action(); }
    catch (error) {
      if (mounted.current) setNotice(error instanceof Error && /already in progress/i.test(error.message)
        ? 'Task này đang được thử. Hãy đợi lượt hiện tại hoàn tất.' : 'Thao tác chưa hoàn tất. Kiểm tra nguồn AI và thử lại.');
    } finally { inFlight.current = false; if (mounted.current) setBusy(''); }
  };

  const list = async () => {
    const next = await window.electronAPI.listModelTrials();
    if (mounted.current) setCases(next);
  };

  const create = async () => {
    if (!task.trim()) return;
    await perform('Đang lưu task…', async () => {
      const result = await window.electronAPI.createModelTrial({ title: task.trim().slice(0, 100), task, context, criteria });
      if (mounted.current) { setSelected(result); setTask(''); setContext(''); setCriteria(''); }
      await list();
    });
  };

  const run = async () => {
    if (!selected) return;
    const caseId = selected.id;
    await perform('Đang thử model…', async () => {
      await window.electronAPI.runModelTrial({ caseId, source: 'omniroute', model, thinking });
      const updated = await window.electronAPI.getModelTrial(caseId);
      if (mounted.current) setSelected(updated);
      await list();
    });
  };

  const compare = async () => {
    if (!selected) return;
    const caseId = selected.id;
    await perform('AI Anca đang đánh giá…', async () => {
      await window.electronAPI.compareModelTrial(caseId);
      const updated = await window.electronAPI.getModelTrial(caseId);
      if (mounted.current) setSelected(updated);
    });
  };

  const successful = selected?.results.filter(result => result.status === 'completed') ?? [];
  const comparison = selected?.comparison;
  return <details ref={node => { mounted.current = node !== null; }} className="rounded-xl border border-canvas-border bg-canvas-card" onToggle={event => {
    if (event.currentTarget.open && !loaded.current) {
      loaded.current = true;
      void perform('Đang đọc task…', list);
    }
  }}>
    <summary className="cursor-pointer px-3 py-2.5 text-xs font-medium text-slate-200">Thử và so sánh model trên cùng task</summary>
    <div className="space-y-3 border-t border-canvas-border p-3">
      <p className="text-xs leading-5 text-slate-500">Giữ nguyên task, context và tiêu chí cho mọi lượt thử. AI chung của Anca đánh giá câu trả lời; Codex vẫn nghiệm thu code và test.</p>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Task kiểm thử đã lưu" className={`${field} min-w-0 flex-1`} value={selected?.id ?? ''} disabled={Boolean(busy)} onChange={event => {
          const id = event.target.value;
          if (!id) { setSelected(null); return; }
          void perform('Đang đọc task…', async () => { const item = await window.electronAPI.getModelTrial(id); if (mounted.current) setSelected(item); });
        }}><option value="">Task mới</option>{cases.map(item => <option key={item.id} value={item.id}>{item.title} · {item.resultCount} lượt</option>)}</select>
        <button type="button" className={button} disabled={Boolean(busy)} onClick={() => void perform('Đang làm mới…', async () => { await list(); if (selected) { const item = await window.electronAPI.getModelTrial(selected.id); if (mounted.current) setSelected(item); } })}>Làm mới task</button>
      </div>
      {!selected ? <div className="space-y-2">
        <label className="block text-xs text-slate-400">Task<textarea aria-label="Task cần thử" rows={3} className={`${field} mt-1`} maxLength={12000} value={task} disabled={Boolean(busy)} onChange={event => setTask(event.target.value)} placeholder="Kết quả cần model thực hiện…" /></label>
        <label className="block text-xs text-slate-400">Context<textarea aria-label="Context kiểm thử" rows={4} className={`${field} mt-1 font-mono`} maxLength={60000} value={context} disabled={Boolean(busy)} onChange={event => setContext(event.target.value)} placeholder="Mã nguồn, dữ kiện và ràng buộc liên quan…" /></label>
        <label className="block text-xs text-slate-400">Tiêu chí đạt<textarea aria-label="Tiêu chí kiểm thử" rows={2} className={`${field} mt-1`} maxLength={6000} value={criteria} disabled={Boolean(busy)} onChange={event => setCriteria(event.target.value)} placeholder="Điều kiện đúng, trường hợp cần xử lý…" /></label>
        <button type="button" className={button} disabled={Boolean(busy) || !task.trim()} onClick={() => void create()}>Chốt task và context</button>
      </div> : <>
        <details className="rounded-lg border border-canvas-border p-2.5"><summary className="cursor-pointer text-xs text-slate-300">{selected.title}</summary><div className="mt-2 space-y-2 text-xs text-slate-400"><p className="whitespace-pre-wrap break-words">{selected.task}</p><pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words text-[11px]">{selected.context}</pre><p className="whitespace-pre-wrap break-words">{selected.criteria}</p></div></details>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Model cần kiểm thử" className={`${field} min-w-48 flex-1`} disabled={Boolean(busy)} value={model} onChange={event => setModel(event.target.value)}>{models.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
          <select aria-label="Suy luận model kiểm thử" className={`${field} w-28`} disabled={Boolean(busy)} value={thinking} onChange={event => { const value = event.target.value; if (value === 'low' || value === 'medium' || value === 'high') setThinking(value); }}><option>low</option><option>medium</option><option>high</option></select>
          <button type="button" className={button} disabled={Boolean(busy) || selected.results.length >= 10 || !models.some(item => item.id === model)} onClick={() => void run()}>Thử model</button>
          <button type="button" className="rounded-lg bg-brand-500 px-3 py-2 text-xs font-medium text-white hover:bg-brand-400 disabled:opacity-40" disabled={Boolean(busy) || successful.length < 2} onClick={() => void compare()}>AI đánh giá 2 kết quả gần nhất</button>
        </div>
        <p className="text-[11px] text-slate-500">Lượt thử gọi model qua OmniRoute với context đã chốt, chưa thực thi code trong project. Tối đa 10 lượt mỗi task.</p>
        <div className="grid gap-3 md:grid-cols-2">{selected.results.map((result, index) => <article key={result.id} className="rounded-lg border border-canvas-border bg-canvas-subtle p-3">
          <p className="text-xs font-semibold text-slate-200">Lượt {index + 1} · {result.model} <span className={result.status === 'completed' ? 'text-emerald-400' : 'text-rose-300'}>{result.status === 'completed' ? 'Đã trả lời' : 'Thất bại'}</span></p>
          <p className="mt-1 text-[11px] text-slate-500">{result.thinking} · {result.durationSeconds.toFixed(1)} giây · {result.tokens ? `${result.tokens.total.toLocaleString('vi-VN')} token` : 'Chưa có dữ liệu token'}</p>
          <p className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words text-xs leading-5 text-slate-300">{result.error ?? result.text}</p>
        </article>)}</div>
        {comparison && <section className="rounded-lg border border-brand-500/30 bg-brand-500/5 p-3">
          <h3 className="text-xs font-semibold text-brand-200">{comparison.status === 'completed' ? 'Nhận xét của AI Anca' : 'Chưa đánh giá được'}</h3>
          <p className="mt-1 text-[11px] text-slate-500">{comparison.source === 'cockpit' ? 'Cockpit Codex' : 'OmniRoute'} · {comparison.model} · {comparison.thinking}</p>
          <p className="mt-1 text-[11px] text-slate-400">{comparison.resultIds.map((id, index) => `${index === 0 ? 'A' : 'B'}: ${selected.results.find(result => result.id === id)?.model ?? 'Chưa rõ'}`).join(' · ')}</p>
          <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-5 text-slate-300">{comparison.error ?? comparison.text}</p>
        </section>}
      </>}
      {busy && <p role="status" className="text-xs text-brand-300">{busy}</p>}
      {notice && <p role="alert" className="text-xs text-amber-300">{notice}</p>}
    </div>
  </details>;
}
