# Đồng bộ phiên Command Code và OpenCode Go với Anca

## Cài một lần trên mỗi profile

1. Mở `chrome://extensions` hoặc `edge://extensions`.
2. Bật **Developer mode**, chọn **Load unpacked**, chọn thư mục `<path-to-repo>\extension`.
3. Đăng nhập [Command Code Studio](https://commandcode.ai/studio) bằng tài khoản Google cần theo dõi.
4. Trong Anca → **Kiểm Tra Quota**, thêm tài khoản (có thể để trống Cookie), chọn **Kết nối trình duyệt** ở dòng tài khoản.
5. Nhập email tài khoản Command Code, tạo mã, copy mã vào popup extension rồi bấm **Kết nối**. Mã dùng một lần và hết hạn sau 5 phút.

Giữ Anca và trình duyệt chạy để tự đồng bộ. Mỗi profile kết nối một tài khoản cho mỗi dịch vụ; Command Code và OpenCode có thể hoạt động cùng lúc. Nếu đổi tài khoản đích, ngắt liên kết cũ trong Anca trước khi ghép lại. Nếu thay đổi vị trí thư mục extension hoặc đổi máy, tải lại extension và ghép nối lại.

## Thêm OpenCode Go vào extension đang dùng

1. Mở trang Extensions trong Chrome/Edge và **Reload** extension Anca sau khi cập nhật mã. Cho phép quyền truy cập `https://opencode.ai/*` nếu trình duyệt hỏi. Kết nối Command Code cũ được giữ nguyên.
2. Đăng nhập [OpenCode Console](https://opencode.ai/console/login) bằng Google.
3. Trong Anca → Quota, thêm tài khoản **OpenCode**, để trống cookie/endpoint, lưu rồi chọn **Kết nối trình duyệt** và tạo mã với email OpenCode.
4. Mở popup extension, chọn **OpenCode Go**, bấm **Tải workspace**, chọn workspace có gói Go, dán mã rồi bấm **Kết nối**.

OpenCode dùng cookie `__Host-console_session`; xác minh danh tính qua `/console/auth/session` và quyền workspace qua `/console/api/orgs`. Khi session trả 401, extension thử `POST /console/auth/refresh` trước khi yêu cầu đăng nhập Google. Cookie Google hoặc refresh cookie không được gửi sang Anca. Quota lấy từ `/console/api/go/status` với header `x-org-id`, hiển thị 5 giờ / tuần / tháng. Giao diện dùng tỷ lệ `usedMicroCents / limitMicroCents` để hiển thị phần trăm đã dùng và còn lại; không diễn giải meter thành số dư USD. Ba chu kỳ có giới hạn và thời điểm reset riêng.

## Tự động hoạt động

- Cookie Command Code thay đổi sẽ được gửi đến Anca. Mỗi phút extension gọi endpoint session để thử làm mới phiên, đồng bộ cookie hiện tại và cập nhật quota, kể cả khi tab Quota đang đóng.
- Anca xác minh email và user ID qua `https://api.commandcode.ai/auth/get-session` trước khi lưu. Đăng nhập Google khác sẽ không ghi đè tài khoản cũ.
- Nếu phiên hết hạn, extension mở hoặc dùng lại một tab Studio và chờ hoàn tất đăng nhập. Việc chọn tài khoản, bấm Google login hoặc xác minh 2FA có thể cần thao tác của bạn. Extension không tự nhập mật khẩu hoặc vượt qua xác minh Google.
- Nếu Anca/mạng tạm ngắt, kết nối được giữ và sẽ thử lại ở chu kỳ sau. Không mở liên tục nhiều tab đăng nhập.
- **Ngắt kết nối** trong Anca thu hồi token extension. Cookie đã lưu vẫn dùng được cho kiểm tra thủ công; muốn ngừng hoàn toàn, xóa tài khoản quota hoặc xóa cookie trong form chỉnh sửa.

## Phạm vi truy cập

Extension chỉ đọc cookie `__Secure-commandcode_prod_.session_token` của Command Code và `__Host-console_session` của OpenCode. Không yêu cầu quyền cookie Google; không gửi cookie đến dịch vụ trung gian. Bridge chỉ nghe `127.0.0.1:51889`, dùng credential riêng cho từng tài khoản/profile/dịch vụ. Anca lưu credential ghép nối trong `browser-sessions.enc` được mã hóa bằng Electron safeStorage trên Windows. Cookie quota vẫn được lưu trong cơ sở dữ liệu hiện có của Anca.

Nếu báo không mở được kết nối local, thoát các phiên Anca đang chạy rồi mở lại một phiên. Nếu cổng 51889 đang được ứng dụng khác sử dụng, đóng ứng dụng chiếm cổng trước khi mở Anca.

## Kiểm tra phát triển

Chạy `npm test` từ thư mục dự án để kiểm tra ghép nối, cookie rotation, sai tài khoản, hủy kết nối, khởi động lại, race quota, lỗi mạng và giới hạn HTTP. Test provider dùng fixture, không thay thế kiểm thử Google login trên tài khoản thật.

Nguồn đối chiếu giao thức: [Command Code auth client](https://commandcode.ai/assets/auth-client-DR7oY-YF.js), [Chrome Cookies API](https://developer.chrome.com/docs/extensions/reference/api/cookies), [Chrome Alarms API](https://developer.chrome.com/docs/extensions/reference/api/alarms).
