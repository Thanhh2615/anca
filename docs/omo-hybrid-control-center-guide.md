# Sử dụng Hybrid OmO trong Anca

## Đổi model hoặc effort

1. Mở **Hybrid OmO**, chọn đúng project và phiên.
2. Chọn phạm vi **Toàn cục** hoặc **Chỉ phiên đang chọn**. Toàn cục áp dụng cho phase/slice mới; override của phiên vẫn có ưu tiên.
3. Bấm **Lấy catalog Native / OpenCode** nếu cần danh sách model và capability. Catalog không gọi inference.
4. Chọn model/combo và effort ở đúng vai trò. Model không còn trong catalog vẫn được hiển thị; không tự thay bằng model khác. Capability chưa xác minh được ghi rõ.
5. Bấm **Xem thay đổi**, kiểm tra scope và diff, rồi **Áp dụng cấu hình**. Dropdown chỉ sửa bản nháp.

Coder/Debugger luôn chạy qua OmO Native. Model chỉ xuất hiện ở OpenCode chưa chứng minh Native truy cập được; ví dụ quyền Free trực tiếp của OpenCode không tự chuyển sang Native. Combo/provider/fallback vẫn do OmniRoute quản lý.

Thao tác lưu không đổi model thủ công hiện tại của parent. Worker đang chạy và continuation giữ route đã ghi. Nếu muốn đồng bộ Orchestrator thành default của phiên mới, chọn rõ checkbox riêng và xem diff; cấu hình này cần runtime reload/đọc lại.

**Kế thừa** xóa override của đúng role sau preview/apply. **Hủy chỉnh sửa** chỉ bỏ nháp.

## Explore và flow

Explore là agent riêng, không phải Utility. Editor hiện hỗ trợ global model/effort/steps và giữ nguyên quyền của agent. Project override có thể ưu tiên hơn global; saved không đồng nghĩa effective đã được xác nhận. Session Explore chưa được runtime chứng minh nên không có thao tác áp dụng giả cho scope đó.

Flow policy có các consumer:

- Worker timeout: giới hạn của Native runner, từ 1 đến 1800 giây.
- Correction limit: đếm theo lineage, không reset vì có run ID mới.
- Critical Review: khi bắt buộc, controller cần generation Critical thật trước accepted. Critical đã phản đối vẫn chặn acceptance ở chế độ conditional.
- Explore roles/output: hướng dẫn cho parent, không phải OS sandbox hay hard concurrency/token limit.

Policy được giữ cố định cho flow đang chạy. Thay global ảnh hưởng flow mới. Architect phải thực sự tạo generation thiết kế; route rồi dispatch trong cùng generation không được coi là đã thiết kế.

Trong chi tiết flow, **Xem kiểm tra độc lập của project** liệt kê các script kiểm tra được hỗ trợ từ `package.json` (test/typecheck/lint/check). Chọn script tin cậy rồi **Chạy check, không gọi AI**. Controller chạy lệnh thực, giữ exit code và đối chiếu artifact; không lấy worker tự báo PASS làm bằng chứng. Các script có thể thực thi code project dưới quyền người dùng, nên đây không phải OS sandbox. Nếu project không có check phù hợp, flow giữ trạng thái chưa được evaluator chấp nhận hoặc người dùng đưa quyết định thủ công có lý do.

```mermaid
flowchart LR
  A[Architect: đọc và thiết kế] --> N[OmO Native: Coder / Debugger]
  A -. câu hỏi tìm source .-> E[Explore chỉ đọc]
  E -. bằng chứng .-> A
  N --> W[ready_for_review]
  W --> R[Reviewer: generation độc lập]
  R --> C{Critical được yêu cầu?}
  C -->|Có| CR[Critical Reviewer]
  C -->|Không| V[Evaluator độc lập]
  CR --> V
  V -->|Đạt và không còn finding chặn| OK[accepted]
  R -->|Cần sửa| D[Continuation trong giới hạn]
  D --> N
```

`ready_for_review` chưa phải accepted. Controller giữ riêng evidence của worker, Reviewer, Critical và evaluator. Quyết định chấp nhận thủ công phải có lý do và hiện là `acceptedByHuman`.

## Thử model

Chọn level/deadline rồi bấm **Thử** tại role. Đây là hành động gọi model thật và có thể tốn quota.

- L1: phản hồi ngắn có nonce.
- L2: cần tool đọc thật, nonce đúng và fixture không bị sửa.
- L3: bài vai trò nhỏ; Coder/Debugger đi qua flow có contract thật, reviewer kiểm tra lỗi được cài trong fixture.
- L4: smoke Architect → Native → Reviewer và Critical khi policy yêu cầu, sau đó evaluator do controller sở hữu.

Fixture là project Node.js riêng, không dùng tài khoản/card vault thật hoặc sửa source Anca. Evaluator được kiểm tra hash và phải hoàn tất assertions; process exit 0 đơn lẻ không tạo pass. Evaluator độc lập nhưng cùng OS user nên không được gọi là hidden/access-isolated.

Deadline của probe là tổng thời gian cho cả lượt, bao gồm Architect, Native và Reviewer; nó khác worker timeout trong policy. Worker đã xong mà Reviewer chưa kịp hoàn tất vẫn có thể hiện timedOut. Một continuation được review/evaluator chấp nhận sau đó không đổi kết quả timeout ban đầu.

Chỉ một probe/evaluation chạy một lúc. Không tự retry hoặc tăng deadline đến khi đạt. Hủy chỉ tác động operation/session/process do lượt test sở hữu. Nếu mất bằng chứng về trạng thái dừng, UI hiện `outcomeUnknown`; dùng **Đối soát quyền sở hữu / trạng thái**. Restart không gửi lại prompt.

## Snapshot, khôi phục và A/B

**Lưu snapshot** lưu cấu hình hiện tại đã đọc, không lưu bản nháp chưa áp dụng và không gọi model. Khôi phục tạo nháp theo field; phải preview/apply với revision hiện tại để tránh đè external edit.

Snapshot cấu hình chưa phải baseline đầy đủ của một project lịch sử. Fingerprint owner được lưu; nguồn/combo/skills/permissions còn thiếu phải giữ nhãn giới hạn, không biến thành exact workload baseline.

Chọn baseline A và candidate B, xác nhận ngân sách rồi chạy paired pilot. Pack hiện gồm 6 bài Node.js: numeric payload, authorization, retry, concurrency, JSONL worker và stable deduplication. Hai variant dùng fixture/session riêng và chạy tuần tự xen kẽ. Mọi bài đã giao, kể cả chưa chạy do cancel, vẫn nằm trong denominator.

Chất lượng là gate trước thời gian/token. Không tự áp dụng winner. Pilot ít mẫu không chứng minh tối ưu cho mọi workload; held-out evaluation và provenance đầy đủ cần được kiểm tra trước khi đưa kết luận nâng cấp. Model nền sau combo, cache provider, billing hoặc usage chưa biết phải hiện unknown/incomplete.

## Lịch sử, quota và dữ liệu

Đóng tab không hủy job do plugin sở hữu. Lịch sử có trạng thái, checks, phase/attempt và lineage. Usage Native và parent không được cộng đôi; coverage chưa đủ không được quy thành 0.

**Đọc usage / Explore theo ID** đọc một segment message có giới hạn của parent, các child có quan hệ parent ID và Native run ID. Hiện riêng tổng từng nguồn, không gộp nếu coverage/semantics chưa đủ. Các request title/compaction/nested child chưa gắn được vẫn là overhead chưa phân bổ; thông tin upstream sau combo và giá billing vẫn có thể unknown.

Anca checkpoint projection đã qua schema dưới userData/omo-hybrid; credential ở main, không gửi lên renderer. Báo cáo xuất là projection, không phải raw config/database/transcript.

**Ghim bằng chứng** giữ record khỏi cleanup; bỏ ghim là hành động riêng. Kiểm tra dung lượng trước khi cần dọn. Cleanup chỉ xử lý fixture terminal đã hết 7 ngày và summary hết 90 ngày; giữ pinned, đang chạy và chưa rõ kết quả. Không tự xóa khi mở tab. Native raw logs do owner Native giữ riêng và không bị Anca xóa theo tên process hoặc đường dẫn tùy ý.

## Khi có conflict hoặc cần reload

Conflict nghĩa là cấu hình đã đổi sau khi đọc/preview. Đọc lại, kiểm tra draft rồi preview lại; không retry apply mù. Cùng operation ID/cùng payload có receipt idempotent; cùng ID/khác payload bị từ chối.

Pending reload là đã lưu/read-back nhưng chưa có runtime acknowledgment cho resource cần reload. Không báo nó thành model hiệu lực của phiên đang chạy. Đợi công việc đang chạy kết thúc trước khi chủ động reload OpenCode.

Plugin đang được cập nhật có thể đóng owner và hủy probe nó sở hữu. Kết quả này giữ là cancelled, không được tính pass. Khi kiểm tra cuối, giữ nguyên source plugin trong suốt lượt test.
