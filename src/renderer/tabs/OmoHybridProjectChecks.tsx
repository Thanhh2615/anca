import React, { useEffect, useState } from 'react';
import type { HybridFlow, HybridProjectCheckOperation, HybridProjectChecks } from '../../shared/omo-hybrid-control';
import { useToast } from '../components/Toast';

export const OmoHybridProjectChecks: React.FC<{ projectId: string; sessionId: string; flow: HybridFlow; active?: boolean }> = ({ projectId, sessionId, flow, active = true }) => {
  const { showToast } = useToast();
  const [catalog, setCatalog] = useState<HybridProjectChecks | null>(null);
  const [selected, setSelected] = useState('');
  const [operation, setOperation] = useState<HybridProjectCheckOperation | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (operation?.status !== 'running' || !active) return;
    const lifecycle = { disposed: false };
    const scheduled = { timer: 0 };
    const poll = async () => {
      if (lifecycle.disposed) return;
      if (document.hidden) { scheduled.timer = window.setTimeout(poll, 1500); return; }
      try {
        const value = await window.electronAPI.hybridControl('inspectProjectChecks', { projectId, sessionId, operationId: operation.operationId });
        if (lifecycle.disposed) return;
        setOperation(value);
        if (value.status === 'running') scheduled.timer = window.setTimeout(poll, 1500);
      } catch { if (!lifecycle.disposed) showToast('Mất kết nối khi đọc kết quả check. Không tự chạy lại lệnh.', 'error'); }
    };
    scheduled.timer = window.setTimeout(poll, 1500);
    return () => { lifecycle.disposed = true; window.clearTimeout(scheduled.timer); };
  }, [operation?.status, operation?.operationId, projectId, sessionId, active, showToast]);
  const inspect = async () => {
    setBusy(true);
    try { const result = await window.electronAPI.hybridControl('projectChecks', { projectId, sessionId, flowID: flow.flowID }); setCatalog(result); setSelected(result.scripts[0]?.name ?? ''); }
    catch (failure) { showToast(failure instanceof Error ? failure.message : 'Không đọc được project checks.', 'error'); }
    finally { setBusy(false); }
  };
  const start = async () => {
    if (!flow.artifactHash || !selected) return;
    setBusy(true);
    try { setOperation(await window.electronAPI.hybridControl('startProjectChecks', { projectId, sessionId, flowID: flow.flowID, expectedArtifactHash: flow.artifactHash, operationId: crypto.randomUUID(), scripts: [selected] })); }
    catch (failure) { showToast(failure instanceof Error ? failure.message : 'Check chưa được bắt đầu.', 'error'); }
    finally { setBusy(false); }
  };
  if (['implementing', 'accepted', 'acceptedByHuman', 'abandonedByHuman'].includes(flow.state)) return null;
  return <div className="mt-3 rounded border border-canvas-border p-2 text-[11px]">
    <button className="rounded border border-canvas-border px-2 py-1 disabled:opacity-40" disabled={busy} onClick={() => void inspect()}>Xem kiểm tra độc lập của project</button>
    {catalog && <><p className="mt-1">Lệnh từ package.json của project tin cậy; chạy code thật, không có OS sandbox. Deadline 180 giây/check.</p><select className="my-2 rounded bg-canvas-subtle p-1" value={selected} onChange={event => setSelected(event.target.value)}>{catalog.scripts.map(script => <option key={script.name} value={script.name}>{script.name}: {script.command}</option>)}</select><button className="ml-2 rounded border border-canvas-border px-2 py-1 disabled:opacity-40" disabled={busy || !selected || operation?.status === 'running'} onClick={() => void start()}>Chạy check, không gọi AI</button>{catalog.scripts.length === 0 && <p>Không có script kiểm tra được hỗ trợ; giữ trạng thái chưa được evaluator chấp nhận.</p>}</>}
    {operation && <p>Evaluator: {operation.status}{operation.state ? ` · Flow: ${operation.state}` : ''}{operation.reason ? ` · ${operation.reason}` : ''}</p>}
    {operation?.results?.map(result => <p key={result.name}>{result.name}: {result.passed ? 'đạt' : 'không đạt'} · exit {result.exitCode ?? 'unknown'}</p>)}
  </div>;
};
