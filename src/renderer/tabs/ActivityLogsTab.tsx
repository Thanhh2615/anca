import React, { useState } from 'react';
import { ActivityLog } from '../../shared/types';
import { Search, Clock, Bot, Sparkles, CreditCard, Terminal, X, ScrollText, Trash2 } from 'lucide-react';
import { useCtrlScroll } from '../hooks/useCtrlScroll';

interface ActivityLogsTabProps {
  logs: ActivityLog[];
  loading: boolean;
  onRefresh: () => void;
  onClear: () => Promise<void>;
}

// Bản đồ Việt hóa nhãn hành động
const ACTION_LABELS: Record<string, string> = {
  CREATE_CHATGPT: 'Thêm tài khoản ChatGPT',
  UPDATE_CHATGPT: 'Cập nhật tài khoản ChatGPT',
  DELETE_CHATGPT: 'Xóa tài khoản ChatGPT',
  UPDATE_ACCOUNT: 'Cập nhật tài khoản ChatGPT',
  DELETE_ACCOUNT: 'Xóa tài khoản ChatGPT',
  BULK_INSERT: 'Thêm hàng loạt tài khoản ChatGPT',
  CHANGE_EMAIL: 'Đổi email',
  LINK_CARD: 'Gắn thẻ',
  UNLINK_CARD: 'Gỡ thẻ',
  CONFIRM_LINK_CARD: 'Xác nhận gắn thẻ',
  CREATE_CARD: 'Thêm thẻ',
  UPDATE_CARD: 'Cập nhật thẻ',
  DELETE_CARD: 'Xóa thẻ',
  CREATE_ANTIGRAVITY: 'Thêm nick Antigravity',
  ADD_ANTIGRAVITY: 'Thêm nick Antigravity',
  BULK_CREATE_ANTIGRAVITY: 'Thêm hàng loạt nick Antigravity',
  UPDATE_ANTIGRAVITY: 'Cập nhật nick Antigravity',
  CHECK_ANTIGRAVITY: 'Kiểm tra nick Antigravity',
  DELETE_ANTIGRAVITY: 'Xóa nick Antigravity',
  CHECK_ANTIGRAVITY_AUTO: 'Kiểm tra tự động Antigravity',
  CHECK_CHATGPT_AUTO: 'Kiểm tra tự động ChatGPT',
  CHECK_ALL_OMNI: 'Kiểm tra toàn bộ qua OmniRoute',
  CHECK_ALL_OMNIROUTE: 'Kiểm tra toàn bộ qua OmniRoute',
  SYNC_OMNIROUTE: 'Đồng bộ OmniRoute',
  SYNC_COCKPIT: 'Đồng bộ Cockpit',
  UPDATE_EMAIL_FIX: 'Cập nhật email hệ thống',
  ARCHIVE_CHATGPT: 'Chuyển tài khoản ChatGPT vào kho',
  RESTORE_CHATGPT: 'Khôi phục tài khoản ChatGPT',
  ARCHIVE_ANTIGRAVITY: 'Chuyển nick Antigravity vào kho',
  RESTORE_ANTIGRAVITY: 'Khôi phục nick Antigravity',
  EXPORT_DATA: 'Xuất dữ liệu',
  IMPORT_DATA: 'Nhập dữ liệu',
  SAVE_CHECK_RESULT: 'Lưu kết quả kiểm tra',
  CREATE_QUOTA: 'Thêm tài khoản quota',
  'CREATE': 'Thêm tài khoản quota',
  UPDATE_QUOTA: 'Cập nhật tài khoản quota',
  'UPDATE': 'Cập nhật tài khoản quota',
  APP_START: 'Khởi động ứng dụng',
  APP_QUIT: 'Thoát ứng dụng',
};

function getActionLabel(actionType: string): string {
  return ACTION_LABELS[actionType] || actionType;
}

export const ActivityLogsTab: React.FC<ActivityLogsTabProps> = ({
  logs,
  loading,
  onRefresh: _onRefresh,
  onClear,
}) => {
  const [search, setSearch] = useState('');
  const [entityFilter, setEntityFilter] = useState<string>('ALL');
  const [timeFilter, setTimeFilter] = useState<string>('ALL');
  const [actionFilter, setActionFilter] = useState<string>('ALL');
  const [detailFilter, setDetailFilter] = useState<string>('');
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const tableScrollRef = useCtrlScroll<HTMLDivElement>();

  // Danh sách các loại hành động có trong log (để lọc)
  const availableActions = Array.from(new Set(logs.map((log) => log.action_type)));

  const filteredLogs = logs.filter((log) => {
    if (entityFilter !== 'ALL' && log.entity_type !== entityFilter) return false;
    if (actionFilter !== 'ALL' && log.action_type !== actionFilter) return false;

    // Lọc theo khoảng thời gian
    if (timeFilter !== 'ALL') {
      const logDate = new Date(log.created_at);
      const now = new Date();
      const diffMs = now.getTime() - logDate.getTime();
      const diffHours = diffMs / (1000 * 60 * 60);
      const diffDays = diffMs / (1000 * 60 * 60 * 24);

      if (timeFilter === 'TODAY' && logDate.toDateString() !== now.toDateString()) return false;
      if (timeFilter === 'LAST_24H' && diffHours > 24) return false;
      if (timeFilter === 'LAST_7D' && diffDays > 7) return false;
      if (timeFilter === 'LAST_30D' && diffDays > 30) return false;
    }

    // Lọc theo chi tiết (description + details_json)
    if (detailFilter.trim() !== '') {
      const q = detailFilter.toLowerCase();
      const matchDesc = log.description.toLowerCase().includes(q);
      const matchDetails = log.details_json?.toLowerCase().includes(q);
      if (!matchDesc && !matchDetails) return false;
    }

    if (search.trim() !== '') {
      const q = search.toLowerCase();
      const matchDesc = log.description.toLowerCase().includes(q);
      const matchAction = log.action_type.toLowerCase().includes(q);
      if (!matchDesc && !matchAction) return false;
    }
    return true;
  });

  const formatTime = (isoString: string) => {
    try {
      const d = new Date(isoString);
      return d.toLocaleDateString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return isoString;
    }
  };

  const getEntityIcon = (type: string) => {
    switch (type) {
      case 'CHATGPT':
        return <Bot className="w-3.5 h-3.5 text-indigo-400" />;
      case 'ANTIGRAVITY':
        return <Sparkles className="w-3.5 h-3.5 text-sky-400" />;
      case 'CARD':
        return <CreditCard className="w-3.5 h-3.5 text-emerald-400" />;
      default:
        return <Terminal className="w-3.5 h-3.5 text-slate-400" />;
    }
  };

  const handleClearRequest = () => {
    if (logs.length === 0) return;
    setConfirmClear(true);
  };

  const handleClearConfirm = async () => {
    setConfirmClear(false);
    setClearing(true);
    try {
      await onClear();
    } finally {
      setClearing(false);
    }
  };

  const selectClass =
    'bg-canvas-card border border-canvas-border rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none focus:border-indigo-500';

  return (
    <div className="space-y-3">
      {/* Confirm Clear Dialog */}
      {confirmClear && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-canvas-panel border border-canvas-border rounded-xl shadow-2xl p-5 w-[340px] space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-red-500/10 border border-red-500/20 flex items-center justify-center shrink-0">
                <Trash2 className="w-4 h-4 text-red-400" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">Xóa toàn bộ nhật ký?</p>
                <p className="text-[11px] text-slate-400 mt-0.5">Thao tác này không thể hoàn tác. Tất cả {logs.length} bản ghi sẽ bị xóa vĩnh viễn.</p>
              </div>
            </div>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setConfirmClear(false)}
                className="px-3 py-1.5 text-xs rounded-md border border-canvas-border text-slate-300 hover:text-white hover:bg-canvas-card transition-colors"
              >
                Hủy
              </button>
              <button
                onClick={() => void handleClearConfirm()}
                className="px-3 py-1.5 text-xs rounded-md bg-red-600 hover:bg-red-500 text-white font-medium transition-colors flex items-center gap-1.5"
              >
                <Trash2 className="w-3 h-3" />
                Xóa tất cả
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header and Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-1 border-b border-canvas-borderSubtle">
        <div className="flex items-center space-x-2.5">
          <div className="w-7 h-7 rounded-md bg-canvas-panel border border-canvas-border flex items-center justify-center text-slate-300">
            <ScrollText className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white tracking-tight flex items-center gap-2">
              <span>Nhật Ký Hoạt Động</span>
              <span className="text-[11px] text-slate-400 font-normal">
                ({logs.length} bản ghi)
              </span>
            </h2>
            <p className="text-[11px] text-slate-500">Lịch sử thêm, cập nhật, đổi email, gắn thẻ và sao lưu hệ thống</p>
          </div>
        </div>

        {/* Clear button */}
        <button
          onClick={handleClearRequest}
          disabled={clearing || logs.length === 0}
          title="Xóa toàn bộ nhật ký hoạt động"
          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md border border-canvas-border text-slate-400 hover:text-red-400 hover:border-red-500/40 hover:bg-red-500/5 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
          {clearing ? 'Đang xóa...' : 'Xóa nhật ký'}
        </button>
      </div>

      <div className="bg-canvas-panel border border-canvas-border rounded-xl overflow-hidden shadow-subtle flex flex-col h-[calc(100vh-175px)]">
        {/* Search and Filters */}
        <div className="px-3 py-2 border-b border-canvas-borderSubtle bg-canvas-subtle/50 flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[240px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
            <input
              type="text"
              placeholder="Tìm kiếm nhật ký, hành động..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-canvas-card border border-canvas-border rounded-md pl-8 pr-2.5 py-1 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-colors"
            />
          </div>

          <div className="flex items-center space-x-1.5 flex-wrap">
            {/* Bộ lọc Thời Gian */}
            <select
              value={timeFilter}
              onChange={(e) => setTimeFilter(e.target.value)}
              className={selectClass}
              title="Lọc theo thời gian"
            >
              <option value="ALL">Mọi thời gian</option>
              <option value="TODAY">Hôm nay</option>
              <option value="LAST_24H">24 giờ qua</option>
              <option value="LAST_7D">7 ngày qua</option>
              <option value="LAST_30D">30 ngày qua</option>
            </select>

            {/* Bộ lọc Đối Tượng */}
            <select
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value)}
              className={selectClass}
              title="Lọc theo đối tượng"
            >
              <option value="ALL">Tất cả đối tượng</option>
              <option value="CHATGPT">ChatGPT</option>
              <option value="ANTIGRAVITY">Antigravity</option>
              <option value="CARD">Thẻ ngân hàng</option>
              <option value="SYSTEM">Hệ thống</option>
            </select>

            {/* Bộ lọc Hành Động */}
            <select
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className={selectClass}
              title="Lọc theo hành động"
            >
              <option value="ALL">Tất cả hành động</option>
              {availableActions.map((action) => (
                <option key={action} value={action}>
                  {getActionLabel(action)}
                </option>
              ))}
            </select>

            {/* Bộ lọc Chi Tiết */}
            <div className="relative">
              <input
                type="text"
                placeholder="Lọc chi tiết..."
                value={detailFilter}
                onChange={(e) => setDetailFilter(e.target.value)}
                className="w-[160px] bg-canvas-card border border-canvas-border rounded-md px-2.5 py-1 pr-6 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-colors"
              />
              {detailFilter && (
                <button
                  onClick={() => setDetailFilter('')}
                  className="absolute right-1.5 top-1.5 text-slate-500 hover:text-slate-300"
                  title="Xóa bộ lọc chi tiết"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Logs Table */}
        <div ref={tableScrollRef} className="flex-1 overflow-auto">
          <table className="w-full text-left text-xs border-collapse min-w-[800px]">
            <thead className="bg-canvas-subtle sticky top-0 z-10 border-b border-canvas-border text-slate-400 uppercase text-[10px] font-semibold tracking-wider">
              <tr>
                <th className="py-2 px-3 w-14 text-center">ID</th>
                <th className="py-2 px-3 min-w-[150px]">Thời Gian</th>
                <th className="py-2 px-3 min-w-[120px]">Đối Tượng</th>
                <th className="py-2 px-3 min-w-[130px]">Hành Động</th>
                <th className="py-2 px-3 min-w-[300px]">Chi Tiết Hoạt Động</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-canvas-borderSubtle text-slate-300">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-14 text-center text-slate-500 text-xs">
                    Đang tải nhật ký...
                  </td>
                </tr>
              ) : filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-14 text-center text-slate-500 text-xs">
                    Chưa có nhật ký hoạt động nào.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-canvas-cardHover/50 transition-colors">
                    <td className="py-2 px-3 text-center text-slate-500 text-[11px]">
                      #{log.id}
                    </td>
                    <td className="py-2 px-3 text-slate-400 text-[11px]">
                      <div className="flex items-center space-x-1.5">
                        <Clock className="w-3 h-3 text-slate-500" />
                        <span>{formatTime(log.created_at)}</span>
                      </div>
                    </td>
                    <td className="py-2 px-3">
                      <span className="inline-flex items-center space-x-1.5 px-2 py-0.5 rounded text-[10px] font-medium bg-canvas-card border border-canvas-border">
                        {getEntityIcon(log.entity_type)}
                        <span>{log.entity_type}</span>
                      </span>
                    </td>
                    <td className="py-2 px-3 text-slate-300 text-[11px]">
                      {getActionLabel(log.action_type)}
                    </td>
                    <td className="py-2 px-3 text-slate-200">
                      <div>{log.description}</div>
                      {log.details_json && (
                        <pre className="mt-1 text-[10px] text-slate-400 bg-canvas-card/80 p-1.5 rounded border border-canvas-borderSubtle overflow-x-auto max-w-xl font-mono">
                          {log.details_json}
                        </pre>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
