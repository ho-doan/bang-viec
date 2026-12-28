# BảngViệc

Bám theo chức năng và hợp đồng hiện tại của web, CLI worker và API. Đọc [README của ứng dụng](my-app-web/README.md) để biết hành vi và lệnh chạy. Repo này là một project sử dụng BảngViệc. Skill [bangviec](skills/bangviec/SKILL.md) dùng chung cho mọi project kết nối ứng dụng.

## Nạp công việc từ Jira

Áp dụng mục **Nạp task có đủ ngữ cảnh** trong skill `bangviec`. Với Jira AstroStage, dùng skill `astrostage-rovo` để đọc ticket, ticket cha và trao đổi liên quan khi cần. Nạp vào bảng AstroStage ở cột Backlog mặc định và gắn mẫu FE Spike hoặc PR Review khi đúng loại việc. Mỗi thẻ cần có bối cảnh, phạm vi, cách kiểm tra đề xuất, link nguồn và phần mô tả Jira đã nhập. Khi làm giàu thẻ đã có, cập nhật theo mã Jira và đọc lại thẻ sau khi lưu.

Bảng AstroStage trong workspace của repo này dùng để theo dõi việc đã nạp. Trước khi giao việc cần checkout, lưu `repoUrl` và `baseBranch` đã xác minh trên thẻ, rồi dùng workspace có worker chạy từ checkout tương ứng. Giữ ở Backlog khi repo, nhánh hoặc workspace chưa khớp.

## Tra cứu code

Trong repo có `.codegraph/`, dùng `codegraph_explore` hoặc `codegraph explore` trước khi tìm hay đọc source. Khi chưa có index, dùng Serena để tìm symbol và `rg` để tìm văn bản. Khi cần tham chiếu kiến trúc Codex, dùng checkout cục bộ `~/Documents/code/rust/openai-codex`.

## Ranh giới các phần

- `my-app-web` chứa Astro, React và Redux. Bảng, Danh sách và Lịch dùng chung workspace. Lịch xếp thẻ theo `dueDate`. Tổng quan ghép kết quả API với đúng phiên bản workspace trong Redux.
- Giữ cách tổ chức Codex trong `my-flow-server`. Kiểu dữ liệu đi qua API nằm trong `app-server-protocol`. HTTP, WebSocket và các request processor nằm trong `app-server`.
- `my-flow-server/mcp-server` là MCP stdio bằng Rust. Mỗi tool gọi một route đã có trên Axum. Khi đổi hợp đồng HTTP, đối chiếu schema MCP và kiểm thử liên quan.
- WebSocket chỉ báo nhóm dữ liệu đã đổi. Redux tải lại qua API và giữ các bản nháp đang chờ lưu. CLI worker tiếp tục nhận việc và báo tiến độ qua `/api/queue/*`.
- Workspace, quy trình, cấu hình agent và memory nằm trong kho theo project ở `~/.bangviec/projects/` mặc định. Khi kiểm thử ghi, dùng kho tạm với `BANGVIEC_MEMORY_FILE`. Thao tác trên kho đang chạy khi người dùng yêu cầu cập nhật dữ liệu thật.
- Memory nối với thẻ bằng `taskId`. Giữ cơ chế `ifMissing` khi nạp lại ghi chú từ cache. Thẻ hoàn thành và ghi chú có thể mở từ nhau khi có cùng `taskId`.
- Worker cục bộ dùng Cursor Agent, Kiro CLI và Codex `gpt-6-luna` theo cấu hình project. Rà soát Perplexity do Axum chạy ở nền, dùng Chrome đã đăng nhập và mở tab riêng cho từng lượt.

## Kiểm tra thay đổi

- Rust chạy `cargo test --locked --workspace` và `cargo clippy --locked --workspace --all-targets -- -D warnings` trong `my-flow-server`.
- Web chạy `npm run lint` và `npm run build` trong `my-app-web`. Chạy Playwright với `E2E_BASE_URL` trỏ tới server test có kho tạm.
- Dùng `npm run dev` trong `my-app-web` để khởi động Axum và Astro tại `localhost:3000`. Kiểm cả route API và thao tác thật trên tab được yêu cầu.
