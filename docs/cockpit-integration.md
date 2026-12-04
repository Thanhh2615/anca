# Anca, OmniRoute và Cockpit Tools

Ngày kiểm tra: 21/10/2026. Cockpit cài trên máy: **1.3.72**.

**Cập nhật:** phần 1–5 ghi lại lần tích hợp inventory ban đầu. Phần 6 bổ sung quản lý quota/subscription/API pool theo yêu cầu tiếp theo; các giới hạn chỉ đọc index ở phần trước không còn mô tả toàn bộ bản tích hợp hiện tại.
Source GitHub đã đọc: [`jlcodes99/cockpit-tools`, commit `fe5f046c14d46b55da16d438eb853a2d2bfb89d4`](https://github.com/jlcodes99/cockpit-tools/tree/fe5f046c14d46b55da16d438eb853a2d2bfb89d4).

## Lịch đồng bộ và cập nhật hạn thủ công

- Đồng bộ tài khoản OmniRoute + Cockpit mặc định **00:00 mỗi ngày theo giờ máy**, trong main process, tiếp tục khi Anca ẩn ở khay hệ thống. Không thêm lịch/thiết lập lên UI, không mở modal hoặc toast cho lần chạy ngầm.
- `account-sync-schedule.json` trong userData lưu ngày đã **thử chạy** trước khi bắt đầu, kể cả nguồn lỗi; không tự thử lại trong cùng ngày. Nếu đã từng chạy và Anca nghỉ qua ngày, lần mở lại đồng bộ bù một lần cho ngày hiện tại. Máy ngủ qua 00:00 chạy khi thức; app thoát hoàn toàn không thể thực thi lúc 00:00.
- Nút **Đồng bộ tài khoản** chung ở sidebar vẫn dùng được bất cứ lúc nào; không thay đổi mốc lịch ngầm. Nút trùng trong tab Antigravity đã bỏ.
- Tab **ChatGPT Codex** có nút **Cập nhật hạn dùng**, khóa trong lúc đang xử lý. Nó đọc lại dữ liệu Cockpit đã lưu qua pipeline dùng chung, cập nhật cột hạn/số ngày còn lại và dashboard; không gọi OmniRoute hoặc tự kiểm tra billing upstream. Thiếu hạn/xung đột workspace vẫn giữ ngày cũ.
- Lịch ngầm, thao tác thủ công và watcher dùng chung cơ chế gộp request. Thoát app hoặc đóng hẳn cửa sổ sẽ hủy timer; kết quả đang chạy không tạo timer mới sau dispose.

File lịch: `src/main/account-sync-schedule.ts`. IPC đọc hạn riêng: `cockpit:sync-expiry`, không nhận tham số và tuân theo kiểm tra renderer đáng tin/Zod hiện có.

Kiểm chứng sau bổ sung lịch/nút: **215 tests passed, 0 failed**; typecheck main/preload và renderer qua. Fake-clock/runtime IPC kiểm tra 00:00 local, restart/catch-up, lỗi nguồn, dispose và thủ công cùng ngày. Electron fixture kiểm tra nút Codex, khóa khi đang chạy, cập nhật cột hiện có và bỏ nút Antigravity. Codex index lỗi được phân biệt với danh sách rỗng; UI giữ hạn cũ và báo lỗi/cảnh báo. Chưa build/restart phiên Anca đang mở hoặc kiểm chứng chạy qua một đêm trên máy thật.

## 1. Phạm vi và quyết định

Anca tiếp tục là danh sách tài khoản, thông tin cá nhân và thẻ. OmniRoute phụ trách gateway, model, connection và quota của các connection đó. Cockpit phụ trách đăng nhập, đổi nick, refresh token, instance và các công cụ IDE mà nó hỗ trợ.

Không thêm tab quản lý tài khoản cạnh tranh với Cockpit. Các nút **Đồng bộ tài khoản** hiện có nhập metadata của OmniRoute và Cockpit vào các tab ChatGPT Codex / Antigravity Google. Nút **Mở Cockpit Tools** chuyển sang ứng dụng đã cài.

Luồng hiện tại là **OmniRoute → Anca ← Cockpit**, không phải đồng bộ credential hai chiều. Thêm nick thủ công ở Anca không tạo phiên đăng nhập trong hai công cụ kia. Badge là nguồn đã nhập trước đây; không chứng minh account vẫn đang tồn tại ở nguồn hoặc đăng nhập còn hiệu lực.

## 2. Các luồng đã trace

### Anca

1. `App.handleSyncOmniRoute` gọi `electronAPI.syncAccountSources()`.
2. Preload gửi `app:sync-account-sources`; gateway IPC chỉ cho renderer chính đáng tin và không nhận đối số từ UI.
3. `createAccountSyncService` gộp các yêu cầu chồng nhau, đọc hai nguồn độc lập và trả kết quả/lỗi riêng từng nguồn.
4. OmniRoute dùng `OmniRouteClient.getConnections()` qua API loopback được xác thực; không ghi trực tiếp SQLite OmniRoute.
5. Cockpit dùng `readCockpitAccounts()` đọc `~/.cockpit_tools/accounts.json` và `codex_accounts.json`. Giới hạn 2 MiB và 1.000 mục mỗi index; không đọc detail, token hoặc khóa mã hóa.
6. `syncCockpitInventory` ghi inventory và các ID nguồn trong transaction. Mỗi provider + email là một hàng inventory Anca; các ID Cockpit khác nhau vẫn được giữ trong `account_sync_links`.
7. `AccountSyncResultModal` hiển thị số tìm thấy/mới/cập nhật, lỗi riêng, cảnh báo và thời điểm hoàn thành. Lỗi một nguồn không hủy dữ liệu đã nhập từ nguồn còn lại.

File chính: `src/main/account-sync.ts`, `cockpit-client.ts`, `database.ts`, `ipc.ts`, `ipc-validation.ts`; `src/preload/index.ts`; `src/shared/types.ts`, `ipc-events.ts`, `account-sources.ts`; `src/renderer/components/AccountSyncResultModal.tsx`, `AccountSourceBadge.tsx`.

### Contract của Cockpit đã xác minh

- WebSocket desktop khai báo `request.get_accounts`, `get_accounts_with_tokens`, `switch_account`, `add_account`, `delete_account`. Token export/add/delete có kiểm tra session auth. Tuy nhiên `get_accounts_info()` gọi `account::list_accounts()`: đây là luồng **Antigravity**, không phải API chung cho Codex. [Request/response types](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/modules/websocket.rs#L63), [auth](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/modules/websocket.rs#L277), [list implementation](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/modules/websocket.rs#L969).
- Codex import, switch, export, quota đi qua Tauri commands nội bộ; không thể gọi chúng từ renderer Electron như HTTP API. [Codex commands](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/commands/codex_account_commands.rs#L1098).
- Detail account được mã hóa AES-256-GCM; index summary để plaintext. [Storage](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/modules/secure_account_storage.rs#L1), [Antigravity summary](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/models/account.rs#L133), [Codex summary](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/models/codex.rs#L544).
- Endpoint `/report` có thể refresh xác thực khi đọc; không dùng nó làm snapshot metadata thụ động. [Report implementation](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/modules/web_report.rs#L510).
- Có bản WebSocket khác trong `crates/cockpit-core`; implementation desktop `src-tauri` là contract dùng cho bản cài hiện tại. Không suy ra khả năng desktop từ bản core trùng tên.

## 3. Dữ liệu, trạng thái và invariant

- Không sao chép OAuth, mật khẩu hoặc 2FA từ Cockpit. Không gọi refresh hoặc switch khi nhập danh sách.
- Giữ mật khẩu, ghi chú, hạn dùng, trạng thái archive/delete và health của Anca. Chỉ điền plan OmniRoute khi Anca chưa có giá trị; plan có trong index Cockpit không được coi là bằng chứng subscription.
- Nick mới nhập giữ `check_status = UNKNOWN`; Antigravity mới giữ `verification_status = UNVERIFIED`. Không suy ra sống/chết từ sự hiện diện trong index.
- Không phục hồi nick đã xóa/lưu trữ và không xóa dây chuyền khi nguồn mất nick. Các hàng Anca trùng email gây mơ hồ được bỏ qua thay vì chọn tùy ý.
- Nhiều Codex workspace có thể dùng chung email. Inventory gộp email không đồng nghĩa gộp phiên đăng nhập. Khi nhiều OmniRoute connections trùng email, không tự chọn một connection để đọc quota.
- Nếu đọc danh sách OmniRoute thất bại, quota sync trả thất bại và giữ connection ID cũ. Cockpit-only account không tự tạo hàng quota khi chưa có một connection OmniRoute phù hợp duy nhất.
- `account_sync_links` là cache nguồn có thể dựng lại bằng lần đồng bộ sau, không phải kho credential hoặc bằng chứng membership hiện tại. Nó không được đưa vào backup account hiện hữu.
- Launcher chỉ mở executable ở hai vị trí cài đặt cố định, `shell: false`, không nhận đường dẫn/lệnh từ renderer.

### Script đồng bộ cũ trên máy

Đã đọc `~/.cockpit_tools/sync_from_omniroute.js`; **không thực thi hoặc sửa script**. Script đi một chiều OmniRoute → Cockpit nhưng ghi trực tiếp encrypted detail/index, reset token generation và có fallback plan/subscription không dựa trên provider. Nó cũng có thể ghi đè metadata và đụng tiến trình Cockpit đang ghi. Không nối script này vào nút đồng bộ mới.

## 4. Những gì nên áp dụng và giới hạn còn lại

**Áp dụng ngay:** metadata inventory một nơi, provenance từng nguồn, lỗi từng nguồn độc lập, ID nguồn giữ riêng, mở Cockpit từ Anca. Quota và kiểm tra account tiếp tục sử dụng phần sẵn có của Anca/OmniRoute.

**Giữ trong Cockpit:** đổi nick, refresh, quản lý instance, wake-up, provider/proxy setup. Nhân đôi các màn này trong Anca sẽ tạo hai nơi chỉnh cùng cấu hình và hai chủ thể cùng refresh.

**Nếu cần đồng bộ phiên thật sau này:** cần một chủ thể sở hữu refresh token; bridge Codex chính thức với identity `account/workspace/organization`, version/generation và khóa phối hợp. Không dùng email hoặc mtime để quyết định token nào mới. Contract Codex công khai đáp ứng điều này chưa được tìm thấy trong phạm vi source đã đọc.

Mở executable và kiểm thử UI không chứng minh tài khoản đăng nhập còn dùng được, quota provider chính xác, hay switch thực tế thành công. Bản tích hợp này chưa tự động mở Cockpit hoặc ghi database Anca thật trong quá trình kiểm tra.

## 5. Kiểm chứng và cách điều phối native

- TDD qua API database/service: bắt lỗi thiếu implementation trước khi thêm; kiểm tra không trùng, giữ dữ liệu thủ công, không phục hồi xóa/archive, lỗi nguồn độc lập, coalescing, workspace mơ hồ, giữ liên kết khi mất mạng và đồng bộ lặp với plan UNKNOWN.
- Reader/launcher có tests giới hạn byte/số mục, dữ liệu lỗi một index, không lộ dữ liệu ngoài whitelist và không dùng shell.
- Electron fixture chạy dialog thật, kiểm tra trạng thái thành công một phần, cảnh báo, provenance, action mở ứng dụng qua callback, focus, kích thước và Esc; không launch Cockpit thật.
- Đọc live metadata trên máy: mỗi nguồn có **9 Antigravity, 5 Codex**. Nhập hai lần vào SQLite tạm cho **14 hàng mang nguồn cả hai**, **14 health UNKNOWN**, lần hai **0 hàng mới**, không có cảnh báo. Không đọc quota upstream trong probe này.
- Kết quả cuối: **190 tests passed, 0 failed**; TypeScript main/preload và renderer đều qua; `build:electron` và `build:renderer` thành công. Có cảnh báo annotation của thư viện Zod khi bundle, không làm build thất bại.

Theo yêu cầu dùng OmO native, phiên làm việc dùng **hai nhánh native có phạm vi riêng**, tái sử dụng chúng cho implementation/review thay vì sinh thêm nhiều nhánh. Một nhánh đọc contract Cockpit và làm reader; một nhánh đọc script/identity và ghép UI; agent chính giữ luồng DB/IPC và kiểm chứng. Hai vòng review tách Standards/Spec đã chỉ ra lỗi placeholder, nguy cơ xóa connection ID khi mất mạng, giữ plan và wording provenance; các điểm này đã được xử lý.

Đây là cách điều phối bằng công cụ native của phiên Codex, không phải bằng chứng plugin OmO/OpenCode được nạp vào Codex. Lợi ích quan sát được là giảm đọc trùng phạm vi và có reviewer độc lập. Không có đo token/quota đối chứng nên không kết luận phần trăm tiết kiệm, hay khẳng định chạy song song luôn rẻ hơn.

## 6. Quản lý quota, subscription và API pool Cockpit

### Giao diện và luồng đã triển khai

Trong tab **Quota**, chọn **Cockpit · Codex, gói & nhóm API**. Không thêm tab/sidebar mới. Phần Anca/OmniRoute sẵn có tiếp tục hoạt động như trước.

- Hiển thị từng Cockpit ID, email, workspace/account ID và organization. Hai workspace cùng email vẫn là hai hàng; không cộng chúng thành một phiên đăng nhập.
- Đọc quota chính/phụ dưới dạng **phần trăm còn lại**, thời lượng cửa sổ thực tế, thời gian reset, thời điểm cập nhật, số reset credits khi có. Không mặc định mọi cửa sổ chính đều là 5 giờ; dữ liệu thiếu không thành 0%.
- Hiển thị plan và `subscription_active_until` của Cockpit, ngày/giờ hết hạn và số ngày còn lại. Theo yêu cầu bổ sung, **Đồng bộ tài khoản** ghi hạn hợp lệ từ index Codex vào `chatgpt_accounts.trial_end_date`, tức cột **Hạn dùng thử**, dashboard và nhắc hạn hiện có. Không tạo cột hoặc chức năng đếm ngày thứ hai.
- API pool có endpoint, cấu hình bật/tắt, phạm vi truy cập, routing strategy, số thành viên, thành viên tạm dừng và OAuth đại diện theo ID/email. Endpoint phản hồi mới được ghi nhận ONLINE; thiếu quyền/endpoint chưa hỗ trợ/lỗi đọc ghi nhận chưa xác minh.
- Tổng quota pool lấy từ API thật của Cockpit; tổng dung lượng nhiều nick có thể lớn hơn 100%. Đây không phải một OAuth token mang tổng quota của mọi nick. Không cộng quota Cockpit với quota OmniRoute.
- File watcher debounce 500 ms nhận thay đổi index/detail Codex, collection/config/key liên quan; đồng bộ inventory/hạn từ index trước khi phát event để bảng tài khoản và dashboard đọc lại. Khi đang xem Cockpit, Anca cũng đọc lại snapshot; quay lại nguồn Cockpit đọc mới. Không tạo một lịch tự refresh provider/token thứ hai.
- Nút **Đọc lại dữ liệu** đọc cache đã lưu và API tổng pool. Nút **Yêu cầu Cockpit kiểm tra** chỉ khả dụng khi Web Report được cấu hình bật. `/report` có thể kiểm tra các dịch vụ đã đến lịch, không chỉ Codex; kết quả HTTP thành công không được coi là bằng chứng mọi provider vừa refresh thành công.

Luồng: `QuotaTab` → preload → IPC có kiểm tra trusted main frame + Zod strict → `readCockpitControlSnapshot` → snapshot DTO chỉ gồm metadata. Kích thước trang mặc định 20, tối đa 50; index tối đa 1.000 hàng và file tối đa 2 MiB. Chỉ tối đa 4 account detail được đọc đồng thời.

Account detail mã hóa được giải mã **chỉ đọc trong main process** bằng khóa Cockpit hiện có. Không tạo/rotate/ghi khóa, không sửa envelope hoặc detail, không sao chép credential vào database Anca. DTO loại token, password, 2FA, API key và raw response; lỗi trả UI được chuẩn hóa. Các HTTP request chỉ tới `127.0.0.1` với port đã kiểm tra, chặn redirect, giới hạn byte và timeout.

File triển khai: `src/shared/cockpit.ts`, `src/main/cockpit-control.ts`, `src/main/cockpit-watch.ts`, `src/renderer/components/CockpitControlPanel.tsx` và phần nối IPC/preload/`QuotaTab.tsx`.

### Quy tắc đồng bộ hạn vào bảng ChatGPT

- Chấp nhận ISO date/datetime có timezone, Unix seconds/milliseconds (kể cả chuỗi số). Timestamp đổi sang ngày theo múi giờ máy, khớp ngày Cockpit hiển thị; giá trị chỉ có ngày giữ nguyên ngày đó.
- Hạn Cockpit hợp lệ thay thế hạn cũ của tài khoản khớp **email hiện tại**. Nick mới nhận hạn ngay khi nhập. Không thay mật khẩu, gói thủ công hoặc trạng thái sức khỏe.
- Thiếu hạn, ngày lỗi hoặc nhiều ID cùng email không đồng thuận về hạn: giữ ngày cũ; không tự chọn workspace đầu tiên. Nhiều ID cùng báo một ngày hợp lệ được đồng bộ. Chỉ khớp email gốc sau khi đã đổi email không đủ để ghi hạn.
- Không suy ra hạn Antigravity từ dữ liệu Codex. Nick bị xóa/archive hoặc khớp nhiều hàng Anca tiếp tục được bỏ qua.
- Đây là hạn trong cache Cockpit; Anca không tự gọi billing để xác nhận lại. Bản main/preload mới cần được khởi động trước khi kiểm chứng trên phiên Anca thật.

Kiểm chứng bổ sung: **208 tests passed, 0 failed**, typecheck main/preload và renderer đều qua. Đọc index Cockpit thật cho **5/5 nick Codex có hạn hợp lệ**; nhập vào SQLite tạm cho **5/5 hàng ChatGPT có `trial_end_date`**. Có regression cho cập nhật nick cũ/mới, thiếu hạn, workspace xung đột/đồng thuận, đổi email, snapshot chồng nhau và phục hồi sau lỗi đọc. Review Standards/Spec không còn blocker backend. Chưa ghi database Anca thật hoặc build/restart phiên đang chạy.

### Source Cockpit đã kiểm chứng

Tất cả permalink dưới đây ghim commit `fe5f046c14d46b55da16d438eb853a2d2bfb89d4`, tương ứng bản cài 1.3.72:

- [`CodexAccount` và `CodexQuota`](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/models/codex.rs#L267): subscription, workspace, timestamps và quota windows. [`CodexAccountSummary`](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/models/codex.rs#L544) cũng lưu subscription. Nguồn/cache Cockpit không tự chứng minh dữ liệu billing upstream chính xác hoặc mới.
- [`save_refreshed_quota`](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/modules/codex_account_quota_sync.rs#L14) kiểm tra token generation và account/workspace trước khi ghi; Anca không tự thay thế luồng đó.
- [`GET /v1/cockpit/quota`](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/modules/codex_native_api/server.rs#L243) là endpoint thật trả aggregate của key-visible pool. [`native_quota_summary`](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/modules/codex_local_access_native_diagnostics.rs#L391) không trả quota/expiry từng account. Reader chỉ chọn key được thừa hưởng toàn pool theo semantics [`native_scoped_account_ids`](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/modules/codex_local_access_native.rs#L592), không dùng scoped key để giả làm quota toàn pool.
- [`Web Report`](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/modules/web_report.rs#L510) gọi policy refresh trước khi tạo report. Anca chỉ gọi khi người dùng yêu cầu, không gọi trong watcher hoặc đọc snapshot.
- [`save_local_access_accounts_with_official_bindings`](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/modules/codex_local_access_official_members.rs#L3) là luồng thay đổi thành viên pool.
- [`update_local_access_bound_oauth_account`](https://github.com/jlcodes99/cockpit-tools/blob/fe5f046c14d46b55da16d438eb853a2d2bfb89d4/src-tauri/src/modules/codex_local_access_commands.rs#L1431) kiểm tra account, OAuth preflight, lưu collection, đồng bộ runtime, khởi tạo lại gateway và cập nhật profile takeover. Chỉ sửa `boundOauthAccountId` trong JSON không chạy đủ các bước này.

### Chiều đồng bộ và phần chưa được hỗ trợ

**Cockpit → Anca:** đã có hiển thị quota/subscription/cấu hình pool/OAuth đại diện và nhận thay đổi file. **Anca → Cockpit:** có yêu cầu kiểm tra qua Web Report khi tính năng đó được bật.

**Chưa có** thao tác đổi thành viên pool, pause member, chọn OAuth đại diện, đổi tên/ghi chú/password hoặc token sync hai chiều từ Anca. Các thao tác pool/OAuth hiện là Tauri commands nội bộ; HTTP/WS/CLI/deeplink của bản cài chưa cung cấp management API tương ứng. Không dùng WebView injection, giả payload import, sửa JSON trực tiếp hoặc internal management key chỉ tồn tại trong memory để vượt giới hạn này. Nút Mở Cockpit đưa người dùng đến ứng dụng; chưa chứng minh được deeplink chỉ điều hướng đến Codex.

Để điều khiển hai chiều thực sự cần bổ sung bridge trong source/build Cockpit: `getSnapshot()` và `applyCommand({requestId, expectedRevision, command})`, allowlist `setPoolMembers`, `setBoundOAuth`, `refreshAccounts`; gọi các implementation hiện có, có xác thực loopback riêng, idempotency, kiểm tra revision và readback sau native acknowledgement. Timeout phải hiện trạng thái chưa xác định, không optimistic success. Chưa triển khai hoặc cài bản Cockpit tùy biến trong lượt này.

### Kiểm chứng lần mở rộng

- RED → GREEN cho IPC và reader; test AES-GCM đúng contract, identity mismatch, nhiều workspace cùng email, quota thiếu/out-of-range, expiry đã qua, file bounds, scoped keys, response lỗi và không rò credential.
- File watcher kiểm thử trên filesystem tạm: gộp sự kiện, bỏ qua log, ngừng sau dispose.
- Hai Electron fixtures kiểm tra panel và tích hợp tab Quota: đổi nguồn, nhận native change, giữ snapshot khi read lỗi, refresh/open callbacks, tìm kiếm/phân trang, unknown states và pool >100%.
- Kiểm chứng qua unit/integration tests trên dữ liệu fixture và mock endpoint; không chứa snapshot hoặc đường dẫn máy cá nhân.
