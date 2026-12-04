import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Smartphone } from 'lucide-react';
import { usePhoneConnection } from '../hooks/usePhoneConnection';
import { normalizePhoneOrigin } from '../../shared/card-vault-phone';

export const PhoneConnectionBadge: React.FC<{ showAccess?: boolean }> = ({ showAccess = false }) => {
  const connection = usePhoneConnection();
  const [qrUrl, setQrUrl] = useState('');
  const phoneOrigin = normalizePhoneOrigin(connection?.phoneUrl);
  const phoneUrl = showAccess && phoneOrigin && (!connection?.networkState || connection.networkState === 'READY') ? `${phoneOrigin}/` : null;

  useEffect(() => {
    const request = { active: true };
    setQrUrl('');
    if (phoneUrl) void QRCode.toDataURL(phoneUrl, { width: 132, margin: 1 }).then((url) => {
      if (request.active) setQrUrl(url);
    }).catch(() => {});
    return () => { request.active = false; };
  }, [phoneUrl]);

  const online = connection?.state === 'ONLINE';
  const paired = connection?.deviceId;
  const hostname = phoneOrigin ? new URL(phoneOrigin).hostname : '';
  const statusLabel = !connection ? 'Đang kiểm tra điện thoại' : !paired ? 'Chưa ghép nối điện thoại' : online ? 'Đang kết nối' : 'Chưa kết nối trang duyệt';

  return (
    <div className="space-y-2" aria-live="polite">
      <div role="status" className={`inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] ${online ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-amber-500/25 bg-amber-500/5 text-amber-300'}`}
        title={paired ? `Thiết bị: ${connection.deviceId}\nTín hiệu cuối: ${connection.lastSeenAt ? new Date(connection.lastSeenAt).toLocaleString('vi-VN') : 'Chưa nhận'}\n${hostname}` : statusLabel}>
        <Smartphone className="h-3.5 w-3.5 shrink-0" />
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${online ? 'bg-emerald-400' : 'bg-amber-400'}`} />
        <span className="min-w-0 break-words">{paired ? `${connection.deviceLabel} · ${connection.deviceId?.slice(-6)} · ` : ''}{statusLabel}</span>
      </div>
      {showAccess && connection && !phoneUrl && (
        <div role="alert" className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-[11px] text-amber-200 space-y-1">
          <p className="font-medium">{connection.networkState === 'BRIDGE_UNAVAILABLE' ? 'Không mở được kết nối trang duyệt trên PC.' : connection.networkState === 'TAILSCALE_OFFLINE' ? 'Tailscale trên PC chưa kết nối.' : connection.networkState === 'HTTPS_NOT_READY' ? 'Trang duyệt qua HTTPS chưa sẵn sàng.' : 'Chưa xác định được domain HTTPS để mở trên iPhone.'}</p>
          <p>{connection.networkState === 'BRIDGE_UNAVAILABLE' ? 'Kiểm tra tiến trình đang giữ cổng 51890 hoặc bộ giao diện điện thoại của Anca, rồi mở lại ứng dụng.' : 'Kiểm tra Tailscale trên PC, cấu hình Tailscale Serve cho trang duyệt rồi mở lại Anca. QR sẽ xuất hiện khi có địa chỉ hợp lệ.'}</p>
        </div>
      )}
      {showAccess && phoneUrl && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-canvas-border bg-canvas-subtle p-3">
          {qrUrl && <img src={qrUrl} width={104} height={104} alt="Mở trang duyệt trên iPhone đã ghép nối" className="rounded-md bg-white p-1" />}
          <div className="min-w-0 flex-1 space-y-1 text-[11px] text-slate-400">
            <p>Mở địa chỉ này bằng đúng Safari đã ghép nối và giữ trang mở.</p>
            <p className="break-all font-mono text-indigo-300">{phoneUrl}</p>
            <p>{hostname.endsWith('.ts.net') ? 'Qua Tailscale HTTPS. Bật Tailscale trên cả PC và iPhone.' : 'Dùng cùng kết nối mạng riêng đã cấu hình.'}</p>
            <p>Trang duyệt cần đang mở để nhận yêu cầu; không có thông báo đẩy.</p>
          </div>
        </div>
      )}
    </div>
  );
};
