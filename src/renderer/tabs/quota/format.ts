export const getStatusBadge = (status?: string | null) => {
  switch (status) {
    case 'OK':
      return {
        className: 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30',
        label: '🟢 OK',
      };
    case 'EXHAUSTED':
      return {
        className: 'bg-rose-500/15 text-rose-400 border border-rose-500/30',
        label: '🔴 HẾT QUOTA',
      };
    case 'ERROR':
      return {
        className: 'bg-amber-500/15 text-amber-400 border border-amber-500/30',
        label: '⚠️ LỖI KIỂM TRA',
      };
    default:
      return {
        className: 'bg-slate-500/15 text-slate-400 border border-slate-500/30',
        label: '⚪ Chưa check',
      };
  }
};

export const formatTime = (epochMs?: number | null) => {
  if (!epochMs) return '—';
  try {
    const d = new Date(epochMs);
    return d.toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return '—';
  }
};

export const formatCountdown = (resetAtEpochMs?: number | null, nowMs = Date.now()) => {
  if (!resetAtEpochMs) return null;
  const diffMs = resetAtEpochMs - nowMs;
  if (diffMs <= 0) return 'Đã đến giờ reset';
  const totalMinutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return `còn ${days}d ${remHours}h`;
  }
  if (hours > 0) {
    return `còn ${hours}h ${minutes}m`;
  }
  return `còn ${minutes}m`;
};

export const formatTimeAgo = (epochMs?: number | null, nowMs = Date.now()) => {
  if (!epochMs) return 'Chưa check';
  const diffMs = nowMs - epochMs;
  if (diffMs < 30000) return 'Vừa xong';
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ trước`;
  return formatTime(epochMs);
};
