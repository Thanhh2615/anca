/**
 * Định dạng thời gian còn lại trực quan:
 * - Nếu > 1 năm: "X năm Y tháng"
 * - Nếu >= 1 tháng: "X tháng" (hoặc "X tháng Y ngày")
 * - Nếu < 1 tháng: "X ngày"
 * - Nếu đã hết hạn: trả về số ngày âm hoặc trạng thái quá hạn
 */
export function formatRemainingTime(endDateStr?: string | null): {
  isExpired: boolean;
  isExpiringSoon: boolean;
  daysLeft: number;
  text: string;
} {
  if (!endDateStr) {
    return {
      isExpired: false,
      isExpiringSoon: false,
      daysLeft: 9999,
      text: 'Không xác định',
    };
  }

  const end = new Date(endDateStr);
  if (isNaN(end.getTime())) {
    return {
      isExpired: false,
      isExpiringSoon: false,
      daysLeft: 9999,
      text: 'Không xác định',
    };
  }

  const now = new Date();
  const diffTime = end.getTime() - now.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays <= 0) {
    return {
      isExpired: true,
      isExpiringSoon: false,
      daysLeft: diffDays,
      text: 'Đã hết hạn',
    };
  }

  const isExpiringSoon = diffDays <= 5;

  // Tính năm, tháng, ngày còn lại
  if (diffDays >= 365) {
    const years = Math.floor(diffDays / 365);
    const remainingDays = diffDays % 365;
    const months = Math.floor(remainingDays / 30);
    const text = months > 0 ? `${years} năm ${months} tháng` : `${years} năm`;
    return { isExpired: false, isExpiringSoon, daysLeft: diffDays, text };
  }

  if (diffDays >= 30) {
    const months = Math.floor(diffDays / 30);
    const remDays = diffDays % 30;
    const text = remDays >= 5 ? `${months} tháng ${remDays} ngày` : `${months} tháng`;
    return { isExpired: false, isExpiringSoon, daysLeft: diffDays, text };
  }

  return {
    isExpired: false,
    isExpiringSoon,
    daysLeft: diffDays,
    text: `${diffDays} ngày`,
  };
}

export function formatRelativeTime(timestamp: number | string): string {
  const time = typeof timestamp === 'string' ? new Date(timestamp).getTime() : timestamp;
  if (!time || isNaN(time)) return 'vừa xong';
  const diffSec = Math.floor((Date.now() - time) / 1000);
  if (diffSec < 10) return 'vừa xong';
  if (diffSec < 60) return `${diffSec} giây trước`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ trước`;
  return `${Math.floor(diffHour / 24)} ngày trước`;
}
