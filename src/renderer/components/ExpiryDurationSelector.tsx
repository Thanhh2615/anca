import React from 'react';
import { Calendar, Clock } from 'lucide-react';

export interface ExpiryDurationSelectorProps {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  onStartDateChange?: (date: string) => void;
  onEndDateChange: (date: string) => void;
  allowStartDateEdit?: boolean;
}

const PRESET_MONTHS = [
  { label: '1 Tháng', months: 1 },
  { label: '2 Tháng', months: 2 },
  { label: '6 Tháng', months: 6 },
  { label: '1 Năm (12T)', months: 12 },
  { label: '18 Tháng', months: 18 },
  { label: '2 Năm (24T)', months: 24 },
];

export const calculateEndDate = (startIso: string, monthsToAdd: number): string => {
  const base = startIso ? new Date(startIso) : new Date();
  if (isNaN(base.getTime())) {
    const fallback = new Date();
    fallback.setMonth(fallback.getMonth() + monthsToAdd);
    return fallback.toISOString().split('T')[0];
  }
  const result = new Date(base.getTime());
  result.setMonth(result.getMonth() + monthsToAdd);
  return result.toISOString().split('T')[0];
};

export const calculateEndDateByDays = (startIso: string, daysToAdd: number): string => {
  const base = startIso ? new Date(startIso) : new Date();
  if (isNaN(base.getTime())) {
    const fallback = new Date();
    fallback.setDate(fallback.getDate() + daysToAdd);
    return fallback.toISOString().split('T')[0];
  }
  const result = new Date(base.getTime());
  result.setDate(result.getDate() + daysToAdd);
  return result.toISOString().split('T')[0];
};

export const ExpiryDurationSelector: React.FC<ExpiryDurationSelectorProps> = ({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  allowStartDateEdit = false,
}) => {
  const handleSelectMonths = (months: number) => {
    const newEnd = calculateEndDate(startDate, months);
    onEndDateChange(newEnd);
  };

  const handleCustomDays = (days: number) => {
    const newEnd = calculateEndDateByDays(startDate, days);
    onEndDateChange(newEnd);
  };

  return (
    <div className="space-y-2.5 p-3 rounded-lg bg-canvas-card/60 border border-canvas-border">
      <div className="flex items-center justify-between text-xs text-slate-300">
        <span className="font-medium flex items-center gap-1.5 text-brand-300">
          <Clock className="w-3.5 h-3.5" />
          <span>Mốc thời hạn (Preset Quick Select)</span>
        </span>
        <span className="text-[11px] text-slate-400">
          Tự động tính ngày hết hạn
        </span>
      </div>

      {/* Preset buttons: 1m, 2m, 6m, 12m, 18m, 24m */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
        {PRESET_MONTHS.map((preset) => (
          <button
            key={preset.months}
            type="button"
            onClick={() => handleSelectMonths(preset.months)}
            className="px-2 py-1.5 text-[11px] font-medium rounded-md bg-canvas-panel hover:bg-brand-500/10 hover:border-brand-500/40 border border-canvas-border text-slate-300 hover:text-brand-300 transition-colors text-center"
          >
            {preset.label}
          </button>
        ))}
      </div>

      {/* Quick custom days */}
      <div className="flex items-center gap-1.5 pt-1 text-[11px] text-slate-400">
        <span className="text-[10px] text-slate-500 shrink-0">Thêm ngày nhanh:</span>
        {[7, 14, 30, 45, 90].map((days) => (
          <button
            key={days}
            type="button"
            onClick={() => handleCustomDays(days)}
            className="px-1.5 py-0.5 text-[10px] rounded bg-canvas-subtle hover:bg-canvas-card border border-canvas-border text-slate-400 hover:text-slate-200"
          >
            +{days} ngày
          </button>
        ))}
      </div>

      {/* Date input fields */}
      <div className={`grid ${allowStartDateEdit ? 'grid-cols-2' : 'grid-cols-1'} gap-3 pt-1 border-t border-canvas-borderSubtle`}>
        {allowStartDateEdit && (
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1 flex items-center gap-1">
              <Calendar className="w-3 h-3 text-slate-500" />
              <span>Ngày bắt đầu</span>
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => onStartDateChange && onStartDateChange(e.target.value)}
              className="w-full bg-canvas-subtle border border-canvas-border rounded-md px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80"
            />
          </div>
        )}

        <div>
          <label className="block text-[11px] font-medium text-slate-300 mb-1 flex items-center justify-between">
            <span className="flex items-center gap-1 text-amber-400">
              <Calendar className="w-3 h-3" />
              <span>Ngày hết hạn (Trial / Subscription End) (tuỳ chọn)</span>
            </span>
            {endDate && (
              <span className="flex items-center gap-2 text-[10px] text-slate-400">
                <span>{endDate}</span>
                <button
                  type="button"
                  onClick={() => onEndDateChange('')}
                  className="text-rose-400 hover:text-rose-300 underline"
                >
                  Xóa hạn
                </button>
              </span>
            )}
          </label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => onEndDateChange(e.target.value)}
            className="w-full bg-canvas-subtle border border-canvas-border rounded-md px-2.5 py-1 text-xs text-amber-300 focus:outline-none focus:border-brand-500/80"
          />
        </div>
      </div>
    </div>
  );
};
