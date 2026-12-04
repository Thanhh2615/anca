import React, { useState } from 'react';
import type { HybridFlowTrace } from '../../shared/omo-hybrid-control';
import { useToast } from '../components/Toast';

export const OmoHybridFlowTrace: React.FC<{ projectId: string; sessionId: string; flowID: string }> = ({ projectId, sessionId, flowID }) => {
  const { showToast } = useToast();
  const [trace, setTrace] = useState<HybridFlowTrace | null>(null);
  const [loading, setLoading] = useState(false);
  const inspect = async () => {
    setLoading(true);
    try { setTrace(await window.electronAPI.hybridControl('flowTrace', { projectId, sessionId, flowID })); }
    catch (failure) { showToast(failure instanceof Error ? failure.message : 'Chưa đọc được chi tiết flow.', 'error'); }
    finally { setLoading(false); }
  };
  return <div className="mt-2 text-[11px]">
    <button className="rounded border border-canvas-border px-2 py-1 disabled:opacity-40" disabled={loading} onClick={() => void inspect()}>Xem token và các lượt Explore của flow</button>
    {trace && <div className="mt-2 space-y-1"><p>{trace.requests.length} request parent · {trace.childSessions.length} child có parent ID · {trace.nativeAttempts.length} Native attempt</p>{(['parent', 'children', 'native'] as const).map(source => <p key={source}>{source}: {trace.totals[source] ? `${trace.totals[source].input} input / ${trace.totals[source].output} output` : 'unknown / incomplete'}</p>)}<p>Coverage parent: {trace.coverage.parentMessagesComplete ? 'đủ segment đã truy vấn' : 'chưa đầy đủ'} · child list: {trace.coverage.childListComplete ? 'đủ danh sách' : 'chưa đầy đủ'}</p>{trace.childSessions.map(child => <p key={child.sessionID}>{child.agent} · {child.model ?? 'unknown model'} · {child.status} · {child.attribution}</p>)}<p>Chi phí, upstream sau combo và overhead chưa gắn được: unknown. Không cộng session total vào request total; không cộng reasoning/cache lần hai.</p></div>}
  </div>;
};
