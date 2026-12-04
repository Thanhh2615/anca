import type { OmniRouteCallLog } from '../../shared/types';
import { getOmniRouteOutputSpeed } from '../../shared/omniroute-output-speed';

export function OmniRouteRequestSpeed({ log }: { log: OmniRouteCallLog }) {
  const speed = getOmniRouteOutputSpeed(log);
  return <span className="whitespace-nowrap text-slate-400" title={speed?.kind === 'gateway-output'
    ? 'Tốc độ đầu ra do gateway đo từ token đầu tiên đến token cuối cùng; chỉ có khi có đầy đủ dữ liệu thời gian.'
    : speed?.kind === 'request-average'
      ? 'Tốc độ trung bình: token đầu ra / tổng thời gian yêu cầu, gồm thời gian chờ; không phải tốc độ sinh token thuần.'
      : 'Không có tốc độ tok/s: cần yêu cầu thành công, số token đầu ra hợp lệ lớn hơn 0 và thời lượng hợp lệ hoặc dữ liệu thời gian gateway đầy đủ.'}>
    {speed ? `${speed.kind === 'request-average' ? '≈ ' : ''}${speed.value.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tok/s` : '— tok/s'}
  </span>;
}
