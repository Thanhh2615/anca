import { useEffect, useRef, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import type { AccountSyncReport, OmniRouteSyncResult } from '../../shared/types';
import type { AccountLoginPlan } from '../../shared/account-inventory';

function AccountSyncSourceResult({ name, result }: { name: string; result: OmniRouteSyncResult }) {
  return <section className="py-3 border-b border-canvas-border last:border-0">
    <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-medium text-slate-100">{name}</h3><span className={`text-xs ${result.success ? 'text-emerald-300' : 'text-amber-300'}`}>{result.success ? 'Đã nhập danh sách' : 'Chưa đồng bộ được'}</span></div>
    {result.success ? <dl className="mt-2 grid grid-cols-2 gap-3 text-xs">
      <div><dt className="text-slate-400">Antigravity · tìm thấy {result.totalAntigravityFound}</dt><dd className="mt-1 text-slate-200">{result.antigravityInserted ?? 0} mới · {result.antigravityUpdated ?? 0} cập nhật</dd></div>
      <div><dt className="text-slate-400">Codex · tìm thấy {result.totalCodexFound}</dt><dd className="mt-1 text-slate-200">{result.codexInserted ?? 0} mới · {result.codexUpdated ?? 0} cập nhật</dd></div>
    </dl> : <p className="mt-2 text-xs text-amber-300 break-words">{result.error || 'Nguồn chưa sẵn sàng. Thử đồng bộ lại khi ứng dụng đã được cấu hình.'}</p>}
  </section>;
}

function AccountLoginSection({ name, plan, onOpenLogin }: {
  name: string; plan: AccountLoginPlan; onOpenLogin: (account: AccountLoginPlan['missing'][number]) => void;
}) {
  const [page, setPage] = useState(0);
  const missing = plan.missing.slice(page * 20, (page + 1) * 20);
  return <section className="py-3 border-b border-canvas-border" aria-label={`Đăng nhập riêng tại ${name}`}>
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-sm font-medium text-slate-100">Đăng nhập riêng tại {name}</h3>
      <span className="text-xs text-slate-400">{plan.available ? `${plan.existing} đã có bản ghi` : 'Chưa đối chiếu được'}</span>
    </div>
    {plan.available && <p className="mt-2 text-xs text-slate-200">{plan.missing.length} tài khoản chưa có trong {name}</p>}
    <ul className="mt-2 space-y-2">{missing.map(account => <li key={`${account.provider}:${account.email}`} className="flex items-center justify-between gap-3 text-xs">
      <span className="min-w-0 break-words">{account.email}<span className="ml-1 text-slate-500">({account.provider === 'codex' ? 'Codex' : 'Antigravity'})</span></span>
      <button type="button" aria-label={`Đăng nhập ${account.email} tại ${name}`} onClick={() => onOpenLogin(account)} className="shrink-0 rounded border border-canvas-border px-2 py-1 text-cyan-300 hover:bg-canvas-cardHover">Mở đăng nhập</button>
    </li>)}</ul>
    {plan.missing.length > 20 && <div className="mt-3 flex items-center justify-between text-xs">
      <button type="button" disabled={page === 0} onClick={() => setPage(previous => previous - 1)} className="disabled:opacity-40">Trước</button>
      <span>Trang {page + 1}/{Math.ceil(plan.missing.length / 20)}</span>
      <button type="button" disabled={(page + 1) * 20 >= plan.missing.length} onClick={() => setPage(previous => previous + 1)} className="disabled:opacity-40">Sau</button>
    </div>}
  </section>;
}

export function AccountSyncResultModal({ report, onClose, onOpenCockpit, onOpenCockpitLogin, onOpenOmniRoute }: {
  report: AccountSyncReport; onClose: () => void; onOpenCockpit: () => void;
  onOpenCockpitLogin: (account: AccountLoginPlan['missing'][number]) => void;
  onOpenOmniRoute: (account: AccountSyncReport['omniRouteLogin']['missing'][number]) => void;
}) {
  const syncDialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const syncDialog = syncDialogRef.current;
    if (!syncDialog || syncDialog.open) return;
    syncDialog.showModal();
    return () => syncDialog.close();
  }, []);

  return <dialog ref={syncDialogRef} onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }} aria-labelledby="account-sync-title" className="m-auto w-[calc(100%-2rem)] max-w-lg max-h-[calc(100vh-2rem)] rounded-xl border border-canvas-border bg-canvas-panel p-0 text-slate-200 backdrop:bg-black/70 app-region-no-drag">
    <div className="flex max-h-[calc(100vh-2rem)] flex-col">
      <header className="flex items-start justify-between gap-3 px-5 py-4 border-b border-canvas-border shrink-0">
        <div><h2 id="account-sync-title" className="text-sm font-semibold">Kết quả đồng bộ tài khoản</h2><p className="mt-1 text-[11px] text-slate-400">{new Date(report.checkedAt).toLocaleString('vi-VN')}</p></div>
        <button type="button" autoFocus aria-label="Đóng kết quả đồng bộ" onClick={onClose} className="rounded-md p-1 text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
      </header>
      <div className="px-5 py-2 overflow-y-auto">
        <AccountSyncSourceResult name="OmniRoute" result={report.omniRoute} />
        <AccountSyncSourceResult name="Cockpit Tools" result={report.cockpit} />
        <AccountLoginSection name="OmniRoute" plan={report.omniRouteLogin} onOpenLogin={onOpenOmniRoute} />
        <AccountLoginSection name="Cockpit" plan={report.cockpitLogin} onOpenLogin={onOpenCockpitLogin} />
        {report.warnings.length > 0 && <section className="py-3"><h3 className="text-xs font-medium text-amber-300">Cần lưu ý</h3><ul className="mt-2 list-disc pl-4 space-y-1 text-xs text-amber-200/90">{report.warnings.map((warning, index) => <li key={`${index}-${warning}`} className="break-words">{warning}</li>)}</ul></section>}
        <p className="py-3 text-xs text-slate-400 leading-relaxed">Đối chiếu hai chiều OmniRoute ↔ Cockpit. Hai ứng dụng sử dụng phiên OAuth riêng. Anca giữ nguyên tài khoản đã có ở cả hai bên, không sao chép token. Chọn “Mở đăng nhập”, kết nối đúng email bằng OAuth tại ứng dụng còn thiếu rồi bấm đồng bộ lại. Trạng thái đăng nhập do từng ứng dụng xác nhận; có bản ghi chưa có nghĩa là phiên còn hiệu lực.</p>
      </div>
      <footer className="flex items-center justify-between gap-2 px-5 py-3 border-t border-canvas-border shrink-0">
        <button type="button" onClick={onOpenCockpit} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-canvas-border text-xs text-slate-200 hover:bg-canvas-cardHover"><ExternalLink className="w-3.5 h-3.5" />Mở Cockpit Tools</button>
        <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-md border border-canvas-border text-xs text-slate-200 hover:bg-canvas-cardHover">Đóng</button>
      </footer>
    </div>
  </dialog>;
}
