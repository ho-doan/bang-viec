# BảngViệc — Bảng điều phối dự án & CLI Agent

**BảngViệc** là ứng dụng quản lý công việc lấy cảm hứng từ Trello, được thiết kế cho người điều phối dự án làm việc cùng các AI CLI Agent (`codex`, `claude`, `antigravity`, `kiro`, `cursor`).

Ứng dụng cho phép các AI Agent bên ngoài tự nạp task vào bảng (ứng dụng không tự kéo dữ liệu hay giữ credential từ Jira), phân loại theo **độ phức tạp** để giao đúng Agent phù hợp, theo dõi **quy trình dạng flow (kiểu n8n)** kèm checkbox từng bước sau khi code, và tự động xếp Agent về cuối hàng đợi FIFO khi hoàn tất.

---

## Tính năng chính

- **7 chế độ xem** (phím tắt `0`–`6`):
  - **Tổng quan (`0`)** hiển thị các việc cần quyết định, chờ duyệt, đang chạy, lỗi hoặc đã dừng, số việc hoàn thành và lối vào hàng đợi Ready.
  - **Bảng Kanban (`1`)**: kéo thả thẻ/cột, giới hạn WIP, lọc theo nhãn/ưu tiên/hạn/người phụ trách, hoàn tác/làm lại (`Ctrl/Cmd+Z`).
  - **Danh sách (`2`)**: xem dạng bảng gọn, đổi cột nhanh.
  - **Lịch (`3`)**: theo dõi hạn hoàn thành và tạo thẻ nhanh theo ngày.
  - **Agent CLI (`4`)**: quản lý hàng đợi FIFO, bật/tắt tự động nhận việc khi sang `Ready`, cấu hình **độ phức tạp** & **nhãn ưu tiên** cho từng Agent, sao chép lệnh chạy worker.
  - **Quy trình (`5`)**: tạo và chỉnh sửa luồng thực thi theo 4 giai đoạn (*Chuẩn bị → Thực thi code → Kiểm tra sau code → Bàn giao & Duyệt*).
  - **Bộ nhớ (`6`)** tìm thẻ theo nội dung, mã lượt, commit, bước hoặc sai lệch. Mở lại thẻ, xem lịch sử và tải bản bàn giao Markdown có diff, Mermaid và bằng chứng kiểm tra.
- **Điều phối Agent CLI theo độ phức tạp & nhãn**:
  - 4 cấp độ phức tạp trên thẻ: `trivial` (**Nhẹ**), `simple` (**Đơn giản**), `medium` (**Trung bình**), `complex` (**Phức tạp**).
  - Độ phức tạp phù hợp được cộng 2 điểm, nhãn phù hợp được cộng 1 điểm. Khi bằng điểm, hàng đợi ưu tiên gợi ý của bảng rồi đến thẻ xếp hàng trước.
  - Hiển thị gợi ý Agent phù hợp ngay trên thẻ và đánh dấu `(phù hợp)` trong danh sách giao việc thủ công.
- **Nạp task từ bên ngoài (Inbound)**:
  - Các AI Agent đẩy task trực tiếp vào `POST /api/queue/ingest` (hoặc dùng `scripts/agent-worker.mjs --push`), kèm hỗ trợ dán JSON/CSV/danh sách dòng qua nút **Nạp task**. Việc nạp luôn vào Backlog, kể cả khi gửi `targetRole=ready`.
  - Khi nạp từ Jira, chuẩn bị mô tả theo [quy trình nạp task trong skill BảngViệc](../skills/bangviec/SKILL.md#nạp-task-có-đủ-ngữ-cảnh). Mỗi thẻ cần có phạm vi, cách kiểm tra đề xuất và link để tra lại ticket gốc. Dùng Backlog khi mới nạp việc.
- **Quy trình chuẩn sau khi code**:
  - Mỗi thẻ gắn một bộ bước dạng checkbox (có `stage`, `tool`, `doneGate`, `note`). Agent có thể cập nhật trực tiếp trạng thái từng bước qua `POST /api/queue/step`.
  - Cảnh báo nếu hoàn tất task khi vẫn còn bước ở giai đoạn **Kiểm tra sau code** chưa được đánh dấu xong.

---

## Công nghệ sử dụng

- **Frontend**: Astro 7 xuất HTML tĩnh
- **Backend**: Rust và Axum trong `../my-flow-server`
- **UI**: React 19, Tailwind CSS v4, Lucide React
- **Quản lý state**: Redux Toolkit (`react-redux`)

---

## Cấu trúc thư mục

```text
├── scripts/
│   └── agent-worker.mjs          # Worker chạy cục bộ để nối CLI Agent & đẩy task vào API
├── src/
│   ├── components/
│   │   ├── KanbanWorkspace.tsx   # Container chính kết nối Redux & API /api/queue/*
│   │   ├── agents/               # Màn hình điều phối hàng đợi Agent CLI
│   │   ├── board/                # Bảng Kanban, cột, thẻ
│   │   ├── card/                 # Modal chi tiết thẻ, sidebar độ phức tạp, Agent & Quy trình
│   │   ├── layout/               # Header, Sidebar, Toolbar
│   │   ├── modals/               # Modal tạo/sửa bảng & Nạp task
│   │   ├── shared/               # Component dùng chung (Avatar, LabelTag, Toast, ConfirmDialog...)
│   │   ├── views/                # ListView, CalendarView
│   │   └── workflows/            # Canvas quản lý quy trình mẫu (kiểu n8n)
│   ├── data/                     # Dữ liệu mẫu ban đầu và quy trình dùng khi khởi tạo thẻ
│   ├── lib/                      # Phân tích độ phức tạp, parser JSON/CSV, storage, date
│   ├── pages/
│   │   ├── index.astro           # Trang ứng dụng chính
│   │   └── about.astro           # Trang giới thiệu
│   ├── store/                    # Redux slices (workspace, agents, workflows, ui) & selectors
│   └── types/                    # Kiểu dữ liệu TypeScript và metadata hiển thị
├── .env.example
├── astro.config.mjs
└── package.json
```

---

## Cài đặt & chạy dự án

Workspace Rust nằm trong `../my-flow-server`. Crate `app-server` chứa phần khởi động, HTTP transport và các bộ xử lý workspace, queue, memory và quy trình. Crate `app-server-protocol` định nghĩa dữ liệu JSON trả về cho web và worker.

### Yêu cầu

- Node.js >= 22.23.4 và npm
- Rust và Cargo (đã kiểm tra với Cargo 1.97.1)

### Cài đặt và chạy phát triển
```bash
npm install
npm run dev
```
Ứng dụng chạy tại `http://localhost:3000`. Astro chuyển tiếp các yêu cầu `/api/...` sang Axum trên một cổng loopback trống trong chế độ phát triển.

### Cập nhật realtime

Web mở WebSocket tại `/api/events`. Axum báo khi workspace, queue, memory, quy trình, cấu hình agent hoặc lượt rà soát thay đổi. Web nhận thông báo rồi đọc dữ liệu mới qua API tương ứng. Luồng polling hiện có tiếp tục hoạt động khi mất kết nối socket. Khi kết nối lại, web kiểm tra lại dữ liệu đang hiển thị và giữ các chỉnh sửa chưa lưu.

### MCP cho các API hiện có

`bangviec-mcp` là chương trình Rust giao tiếp MCP qua stdio. Chương trình cung cấp tool cho brief, Tổng quan, workspace, quy trình, cấu hình Agent CLI, queue, memory và rà soát Perplexity. `get_brief` và `get_next` đọc `GET /api/brief`. Tool đọc và ghi qua Axum đang chạy nên dùng cùng project với web ở `http://localhost:3000`.

Từ thư mục gốc, build chương trình:

```bash
cargo build --locked --manifest-path my-flow-server/Cargo.toml -p bangviec-mcp
```

Đặt cấu hình MCP trong `.codex/config.toml` của project sử dụng BảngViệc. Thay đường dẫn binary và URL trong ví dụ bằng đường dẫn cài đặt và phiên Axum dành cho project đó.

```toml
[mcp_servers.bangviec]
command = "/duong-dan/my-flow/my-flow-server/target/debug/bangviec-mcp"

[mcp_servers.bangviec.env]
BANGVIEC_MCP_URL = "http://127.0.0.1:3010"
```

Với client MCP khác, chọn stdio và đặt command là đường dẫn tuyệt đối tới `bangviec-mcp`. Chương trình lấy `AGENT_BRIDGE_TOKEN` từ môi trường hoặc `my-app-web/.env` nếu đã cấu hình. Tool Perplexity cần server cục bộ có phiên Chrome đã đăng nhập.

### Dùng BảngViệc từ project khác

Skill [bangviec](../skills/bangviec/SKILL.md) hướng dẫn chọn đúng workspace, dùng MCP và ghi kết quả vào Bộ nhớ. `my-flow` là một project sử dụng BảngViệc. Với project khác, chạy server từ bản cài ứng dụng và đặt `BANGVIEC_PROJECT_ROOT` thành đường dẫn tuyệt đối của project đó. Có thể dùng cổng riêng cho từng phiên đang chạy và đặt `BANGVIEC_MCP_URL` theo cổng tương ứng.

### Kiểm tra cài đặt

```bash
node scripts/doctor.mjs
```

Lệnh chỉ đọc: Node, Git, Codex, server, `GET /api/brief`, cấu hình MCP và checkout đã khai báo. Mỗi FAIL in lệnh sửa. Doctor không tự sửa kho hay cấu hình.

### Kiểm tra type, build và chạy production
```bash
npm run lint     # tsc --noEmit
npm run build    # Build web tĩnh và binary Rust release
npm start        # Axum phục vụ web và API, tự mở worker khi có việc Ready
```

Production mặc định dùng cổng 3000. Khi **Tự động nhận việc khi sang Ready** bật, Axum khởi chạy worker Codex, Cursor hoặc Kiro theo cấu hình project. Mỗi tiến trình nhận tối đa một lượt rồi thoát. Việc mới trong hàng đợi đánh thức bộ điều phối ngay cả khi trình duyệt đã đóng. Các CLI tương ứng cần được cài và đăng nhập trên máy chạy production. Worker do Axum khởi chạy kết nối qua loopback, nên dùng `HOST=127.0.0.1` hoặc bind mọi địa chỉ với token đã cấu hình.

Thẻ Sẵn sàng chưa có approach đã duyệt bắt đầu bằng một lượt soạn chỉ đọc, kể cả thẻ sửa lỗi. Mở chi tiết thẻ để xem phạm vi, thiết kế và cách kiểm chứng. **Duyệt approach và chạy** đưa thẻ lại hàng đợi với đúng bản đã chốt. Có thể chọn **Bỏ qua soạn approach khi đưa vào Sẵn sàng** trên từng thẻ, hoặc chọn **Bỏ qua approach và vào việc** khi bản đề xuất đang chờ duyệt.

Để dùng một phiên BảngViệc với nhiều repo, khai báo các checkout đã có trên máy trong `BANGVIEC_CHECKOUT_ROOTS` bằng đường dẫn tuyệt đối, phân cách theo `PATH` của hệ điều hành. Worker khớp `repoUrl` trên thẻ với `origin` hoặc đường dẫn đã khai báo. Với repo bổ sung, worker ưu tiên mốc nhánh theo dõi `origin` đã có cục bộ và tạo bản sao riêng từ mốc đó. Trước khi chạy các bước của workflow, worker khôi phục commit submodule đã ghim từ checkout nguồn hoặc kho Git cục bộ, rồi ghi đường dẫn submodule còn thiếu. Bộ nhớ và hàng đợi vẫn thuộc phiên BảngViệc, còn nhánh `pick/` được tạo trong repo đã thực hiện lượt.

Worker ghi lỗi checkout hoặc thiếu điều kiện thực thi trong báo cáo lỗi. Nếu CLI hỏi về một quyền cục bộ đã được cấp, chẳng hạn chạy test hay sửa bản sao submodule trong phạm vi, worker tự tiếp tục một lần trong cùng bản sao và cùng lượt. Các bước đã xong được giữ nguyên. Bảng mở **Cần quyết định** khi báo cáo xác định được quyết định cần người dùng, chẳng hạn chọn phạm vi hoặc cấp quyền đang bị khóa.

Prompt giao việc trình bày quyền thực thi và cách bàn giao riêng khỏi các dòng trích dữ liệu từ thẻ Jira, Bộ nhớ, phản hồi duyệt hoặc Perplexity. Lượt tiếp tục nhận bước còn lại, bằng chứng của checkpoint và lý do lượt trước kết thúc. CLI chạy với stdin đóng; worker xử lý kết quả và câu hỏi qua báo cáo có cấu trúc.

Có thể chạy trực tiếp binary `../my-flow-server/target/release/bangviec-app-server` từ thư mục `my-app-web` sau khi build. Truyền `--manage-workers` để chạy giống `npm start`. Axum lưu hàng đợi theo project vào `queue.json` cạnh dữ liệu Bộ nhớ. Mỗi kho chỉ có một tiến trình server giữ khóa. API `/api/memory` đọc và ghi tại `~/.bangviec/projects/<tên-project>-<id>/memories.json`. Mỗi workspace có ID theo đường dẫn tuyệt đối đã chuẩn hoá. Nếu project chưa có file memory, server tự sao chép file `.bangviec-data/memories.json` của workspace cũ vào kho mới, khi file cũ tồn tại.

### API Tổng quan

`GET /api/brief` trả bản tóm tắt ngắn của bảng: Ready, đang chạy, chờ duyệt, bị chặn và thẻ tiếp theo. `GET /api/overview` trả `projectId`, `revision` và `overview` của bảng đang chọn trong workspace. Dùng `GET /api/overview?boardId=<id>` để xem bảng cụ thể. Phần `overview` có tổng số thẻ, số đã hoàn thành và các nhóm ID thẻ Ready, Đang chạy, Cần quyết định, Chờ duyệt và Lỗi/Đã dừng. Project chưa có workspace đã lưu trả `overview: null`.

Tab dùng kết quả tổng hợp của cùng phiên bản workspace để hiển thị các thẻ trong Redux. Cập nhật từ CLI tiếp tục vào bảng qua luồng `/api/queue/sync` hiện có. Trả lời quyết định, dừng, thử lại, trả lại sửa và duyệt thẻ dùng các API queue, workspace và memory hiện có.

### Đối chiếu công việc đang chạy

Web đồng bộ khi có sự kiện WebSocket, khi trở lại tab và khoảng mỗi 6 giây trong lúc mở ứng dụng. Chọn **Giao cho worker** trên thẻ Ready để xếp thẻ cho đúng agent, kể cả khi đã tắt tự động nhận các thẻ Ready khác. Thẻ ở Ready cho đến khi worker nhận và cấp mã lượt. BảngViệc chỉ tính việc đang chạy khi mã lượt và agent trên thẻ khớp với hàng đợi. Các phân công lưu từ phiên bản cũ có thể xuất hiện trong mục **Chưa xác nhận thực thi**. Tab Tổng quan và chi tiết thẻ chỉ ra bước kế tiếp, lượt không khớp, bước bỏ qua thiếu lý do, bước thiếu bằng chứng và các sai lệch cần kiểm tra lại.

Với cùng bảng, thẻ và lượt đã xác nhận, web so sánh tên việc, agent, nhánh, tiêu chí và danh sách bước. Cùng một thay đổi ở hai lần đồng bộ liên tiếp sẽ tạo một mục điều phối trong Bộ nhớ. Trước khi lưu hoặc duyệt, web cũng đối chiếu lần cuối. Nếu mất kết nối hoặc mã lượt khác nhau, web cảnh báo để người vận hành đối chiếu. Server ghi nhận việc làm bước sau quá sớm, bước lỗi, nhánh báo cáo khác nhánh giao, lượt thất bại và thiếu bằng chứng khi bàn giao ngay cả khi web đóng. Không tự suy ra nguyên nhân lỗi từ cảnh báo.

### Bộ nhớ và bàn giao qua MCP

`GET /api/memory` và `list_memories` trả ghi chú mới nhất của từng thẻ theo mặc định. `taskId` khớp chính xác, `runId` truy cập được lượt cũ. `includeHistory=true` bao gồm các lượt trước, `unresolvedOnly=true` lọc ghi chú còn sai lệch chưa kiểm lại. Kết hợp với `q`, `repo` và `label`. Giới hạn từ 1 đến 100 ghi chú mỗi lần đọc.

`POST /api/memory` và `save_memory` nhận `taskId`, `title` và các trường cần cập nhật. Gửi `runId` đúng thẻ đang chạy. Để tránh ghi đè, gửi `expectedUpdatedAt` bằng giá trị vừa đọc, hoặc chuỗi rỗng nếu chưa có bản ghi. Khi nhận `409`, đọc lại rồi ghép phần còn phù hợp. Dùng `ifMissing: true` cho việc khôi phục ghi chú còn thiếu từ cache. Khi chuyển lượt, giữ ghi chú cũ trong lịch sử và chuyển các mục phòng ngừa sang lượt mới với nguồn gốc ban đầu.

| Thông tin | Cách ghi và kiểm tra |
| --- | --- |
| Công việc | `workSummary`, `approach`, `decisionCriteria`, `lessons`. `runStatus` và `resultSummary` do server ghi từ hàng đợi. Chỉ đặt `approvedAt` sau khi người duyệt quyết định. Có thể xóa mốc tự động của bản cũ bằng chuỗi rỗng cùng `expectedUpdatedAt` đã đối chiếu. |
| Các bước | `workflowId` và `workflowSteps` lưu thứ tự, điều kiện, trạng thái, người cập nhật, thời điểm, lượt và bằng chứng. Server ghi lại sau mỗi cập nhật bước, khi hỏi và trả lời, dừng hoặc bàn giao. |
| Thay đổi luồng | `mermaidBefore` và `mermaidAfter` nhận mã Mermaid. Giải thích nguyên nhân và cách vận hành trong `flowBefore`, `flowAfter`. Mỗi sơ đồ tối đa 12.000 ký tự, mỗi mục văn bản dài tối đa 16.000. Nếu không thể vẽ, web hiển thị mã nguồn. |
| Bằng chứng | `evidence.commit` chứa SHA thật dài 7–64 chữ số thập lục phân. `diffSummary` mô tả phạm vi. `diff` chứa trích đoạn đã bỏ thông tin nhạy cảm, tối đa 65.536 ký tự. `prUrl` chỉ trỏ tới PR của chính việc này. |
| Kiểm thử | `evidence.testCommand`, `testExitCode`, `testLog` là lệnh, mã thoát và kết quả thực tế. `testedCommit` và `testRecordedAt` ghi mốc lúc nhận log. `testStale` báo khi thay đổi commit hoặc diff đã nộp mà vẫn dùng log cũ. Nếu chỉ có tóm tắt thay đổi, hệ thống so sánh tóm tắt. Việc duyệt không xóa cảnh báo. Chạy lại và ghi log mới có thời điểm. Worker kiểm tra nhánh, SHA và trạng thái Git tại chỗ. Log kiểm thử do một bên tự khai vẫn cần đối chiếu. |
| Sai lệch | Mỗi mục `deviations` có `id` ổn định, `kind` là `coordination`, `execution`, `workflow` hoặc `revision`, `expected`, `observed`, `evidence`, `cause` nếu đã biết nguyên nhân, `correction` và `prevention`. Khi đã kiểm lại, cập nhật `id` đó với `verification`. Server giữ nguồn gốc, thêm `verifiedAt` và `verifiedRunId`. Gửi `reopen: true` và bỏ `verification` để mở lại mục đã xác minh nhầm. Tái phạm ở lượt sau cần một mục mới. |
| Bàn giao | `handoff` ghi phần còn mở, giới hạn, mốc cần kiểm lại và lệnh để tiếp tục. Bản Markdown gồm các bước, hai luồng, sai lệch, diff và log nếu có. |

Worker đọc ghi chú của chính thẻ và một số ghi chú liên quan trước khi chạy. Nó đưa vào prompt các mục cần kiểm, cách phòng ngừa và việc còn lại. Người duyệt đọc lại bản đầy đủ và đối chiếu với mã thực tế. Khi lỗi ghi hoặc phản hồi sai thẻ, thao tác duyệt và trả sửa trên web giữ nguyên trạng thái để thử lại. Khi lượt đổi trong lúc soạn, có thể tải bản nháp cũ trước khi đóng thẻ.

### API cho Bảng, Danh sách và Lịch

Ba màn hình dùng chung workspace qua `GET /api/workspace`. Phản hồi có `projectId`, `revision` và `workspace`. Workspace chứa bảng, thứ tự cột và thẻ, nhãn, thành viên và hạn dạng `YYYY-MM-DD`. Project mới trả `revision: 0` và `workspace: null` cho đến lần lưu đầu tiên.

`PUT /api/workspace` nhận cùng cấu trúc với `workspace` đầy đủ và lưu vào `~/.bangviec/projects/<tên-project>-<id>/workspace.json` theo cấu hình mặc định. Dùng `projectId` và `revision` từ lần đọc hoặc ghi gần nhất. Server trả `409` khi phiên bản không còn đúng hoặc project đã đổi. Client có thể gửi `writeId` riêng cho mỗi lần lưu và `previousWriteIds` chứa ID của các lần lưu còn chờ phản hồi khi tải lại trang.

Ở lần mở đầu tiên, web nhập bản lưu cũ trong trình duyệt nếu project chưa có workspace trên server. Trình duyệt mới hiển thị dữ liệu mẫu và chỉ lưu khi người dùng chỉnh sửa. Redux tiếp tục xử lý thao tác trên giao diện, đồng bộ qua API và lưu bản nháp trong trình duyệt khi mất kết nối. Khi gặp xung đột, bạn có thể xuất bản nháp qua nút sao lưu trước khi tải bản từ server.

### Rà soát kiểm thử với Perplexity

Mở web qua `http://localhost:3000` và vào **Agent CLI**. Lần đầu, chọn **Đăng nhập Perplexity** và hoàn tất đăng nhập trong cửa sổ Chrome riêng. BảngViệc xác nhận phiên rồi đóng cửa sổ. Sau đó nhập câu hỏi và chọn **Gửi rà soát**, hoặc để trống để dùng [kịch bản kiểm thử server](../my-flow-server/SERVER-TEST-REVIEW.md). Axum chạy Playwright ở nền và trả kết quả kèm nguồn ngay trong giao diện.

Tính năng cần Google Chrome trên máy chạy Axum. Chrome lưu phiên trong `perplexity-chrome`, nằm cạnh file Bộ nhớ của project. Các lượt sau dùng lại hồ sơ này ở chế độ nền, kể cả sau khi khởi động lại BảngViệc. Khi phiên hết hạn, nút **Đăng nhập Perplexity** mở lại hồ sơ. Đóng cửa sổ đăng nhập để hủy, hoặc mở lại nếu hết thời gian chờ.

Các mẫu Tính năng, Sửa lỗi, Điều tra Web ↔ API, Refactor, Spike và Rà soát kiểm thử có bước đầu **Rà soát yêu cầu, mục tiêu và hướng tiếp cận**. Khi nhận thẻ có bước này, BảngViệc gửi tiêu đề, mô tả và tiêu chí của thẻ tới Perplexity để rà câu hỏi còn thiếu, giả định, hướng xử lý và cách kiểm chứng. Worker nhận kết quả trước khi sửa mã. Bước và Bộ nhớ của đúng lượt lưu kết luận cùng nguồn. Khi Perplexity hết phiên hoặc quá thời gian chờ, thẻ ghi lỗi trên bước này để điều phối xử lý và thử lại. Áp dụng lại mẫu quy trình đã cập nhật cho thẻ đang lưu bộ bước cũ nếu cần chạy bước mới.

Các mẫu Tính năng, Sửa lỗi và Chuyển kho Bộ nhớ có bước cuối **Đọc lại Bộ nhớ bàn giao**. Gemini trên web ở chế độ khách đọc phần bàn giao và nêu mục tiêu, lý do chọn cách làm, bằng chứng và điểm còn thiếu. Giao diện lưu nhận xét vào bước và Bộ nhớ của lượt. Khi Gemini khách không khả dụng hoặc hết thời gian, bước lưu lý do bỏ qua để người duyệt kiểm tra.

Log JSON của Axum có `workflow.cli.started`, `workflow.cli.exited`, `workflow.step.accepted` và `workflow.run.completed` cùng `run_id`. `source` trên mục bước phân biệt báo trực tiếp khi CLI chạy, báo cáo cuối, Perplexity, Gemini và cập nhật API. Kết quả lượt đếm số bước theo quy trình, đã báo và đã xử lý. Thông tin này cho biết server đã nhận sự kiện nào khi nào; người duyệt vẫn đối chiếu nội dung bằng chứng với Git và kết quả kiểm thử.

**Thử lại** và **Trả lời & tiếp tục** tạo lượt mới và tiếp tục sau các bước liên tiếp đã có bằng chứng của lượt trước, nếu thẻ, quy trình, repo, SHA gốc và bản sao Git vẫn khớp. Worker dùng lại commit cục bộ của lượt trước khi commit đó đã được ghi nhận. Mỗi bước khôi phục ghi mã lượt nguồn. Khi đầu vào đã thay đổi, bản sao đã mất hoặc có thay đổi chưa commit, worker chạy lại để lấy bằng chứng mới và giữ bản sao cũ để đối chiếu.

Khi nhận báo cáo thành công của lượt worker có quy trình khai báo `doneGate`, Axum chỉ chuyển sang **Chờ duyệt** sau khi tất cả bước thuộc đúng lượt đã hoàn thành hoặc bỏ qua có lý do. Bước có `doneGate` cần bằng chứng. API trả `422 workflow_evidence_required` kèm các bước còn thiếu và điều kiện của từng bước. Nếu CLI đã báo bằng chứng hợp lệ, worker gửi lại đúng các bước bị thiếu và thử nộp lại trong cùng lượt.

Kiểm thử server từ thư mục `my-app-web`:

```bash
cargo test --locked --workspace --manifest-path ../my-flow-server/Cargo.toml
```

### Biến môi trường

Sao chép `.env.example` sang `.env` nếu cần cấu hình:

| Biến | Bắt buộc | Mô tả |
| --- | --- | --- |
| `APP_URL` | Không | URL gốc của ứng dụng (mặc định `http://localhost:3000` khi chạy worker). |
| `AGENT_BRIDGE_TOKEN` | Không | Bearer token dùng chung để bảo vệ API Agent CLI, tổng quan, workspace, queue, memory và quy trình. Nếu để trống, API cho phép truy cập nội bộ không cần token. Nếu thiết lập, gửi header `Authorization: Bearer <token>` khi gọi API hoặc export biến này trước khi chạy `agent-worker.mjs`. |
| `HOST`, `PORT` | Không | Địa chỉ Axum lắng nghe tại production, mặc định `127.0.0.1:3000`. Bind ngoài loopback cần token. API và WebSocket kiểm tra nguồn trình duyệt. |
| `BANGVIEC_DEV_API_PORT` | Không | Cổng Axum cho `npm run dev`. Mặc định hệ điều hành chọn một cổng trống. |
| `BANGVIEC_DIST_DIR` | Không | Thư mục web đã build. |
| `BANGVIEC_HOME` | Không | Thư mục dữ liệu BảngViệc, mặc định `~/.bangviec`. |
| `BANGVIEC_PROJECT_ROOT` | Không | Thư mục project để chọn kho workspace, memory, quy trình và cấu hình Agent CLI. Mặc định server suy ra từ workspace hiện tại. |
| `BANGVIEC_RUNS_DIR` | Không | Đặt trong môi trường worker. Mặc định giữ bản sao Git của mỗi lượt trong `~/.bangviec/runs/`, bên ngoài repo gốc. |
| `BANGVIEC_MEMORY_FILE` | Không | Đường dẫn file memory cụ thể, ưu tiên hơn kho theo project. File workspace, quy trình và cấu hình Agent CLI nằm cùng thư mục. |
| `LOG_LEVEL` | Không | Mức cấu hình log JSON của Axum, mặc định `info`. |
| `GEMINI_API_KEY` | Không | Biến môi trường tuỳ chọn từ mẫu dự án. |

---

## Phân cấp độ phức tạp & Agent mặc định

| Mức độ | Mã | Mô tả | Agent mặc định phù hợp |
| --- | --- | --- | --- |
| **Nhẹ** | `trivial` | 1–2 file, tài liệu, đổi chữ hoặc chỉnh CSS nhỏ | Kiro CLI, Cursor Agent |
| **Đơn giản** | `simple` | Bug rõ nguyên nhân, component nhỏ, test đơn lẻ | Claude Code, Antigravity, Kiro CLI, Cursor Agent |
| **Trung bình** | `medium` | Tính năng nhiều file, nối API + UI, refactor vừa | Codex CLI, Claude Code, Antigravity, Cursor Agent |
| **Phức tạp** | `complex` | Kiến trúc lớn, race-condition, hiệu năng, bảo mật | Codex CLI, Claude Code |

Bạn có thể bật/tắt mức độ phức tạp và nhãn ưu tiên của từng Agent trực tiếp trong tab **Agent CLI**. Hệ thống giữ tối thiểu 1 mức độ cho mỗi Agent.

---

## Quy trình mặc định (Workflow Templates)

Web và API nạp việc chọn mẫu theo nhãn và tiêu đề. Nếu chỉ định `workflowId` khi nạp qua API, mẫu phải tồn tại trong danh mục project. Khi suy ra tác vụ rà soát mã hoặc thử nghiệm khả thi mà danh mục cũ thiếu mẫu đó, thẻ mới dùng các bước mặc định tương ứng. Danh mục đã lưu giữ nguyên. Thẻ giữ bản sao các bước đã giao. Chọn và áp dụng mẫu trong chi tiết thẻ để thay đổi quy trình của chính thẻ đó.

1. **Triển khai tính năng mới (`wf_feature`)** gắn từng tiêu chí với phép thử, triển khai từng thay đổi nhỏ, kiểm tra diff và bàn giao.
2. **Sửa lỗi (`wf_bugfix`)** tái hiện lỗi, kiểm tra giả thuyết, sửa tối thiểu và chạy lại cùng phép thử trước khi kiểm tra hồi quy.
3. **Refactor & Tối ưu (`wf_refactor`)** đo hiện trạng, kiểm tương thích và đối chiếu số liệu.
4. **Hotfix khẩn cấp (`wf_hotfix`)** xác minh phạm vi, vá, kiểm nhanh và chuẩn bị phát hành.
5. **Chuyển backend & tương thích API** đi từ đối chiếu cấu trúc Codex và kiểm kê contract đến chuyển đổi, kiểm tra tương thích và bàn giao.
6. **Rà soát kiểm thử có dẫn nguồn** kiểm kê ca hiện có, dùng Perplexity đối chiếu tài liệu gốc rồi bổ sung test theo rủi ro nghiệp vụ.
7. **Chuyển kho memory theo project** xác định kho hiện tại, chuyển dữ liệu và đối chiếu kết quả sau khi khởi động lại, qua cả API và Redux.
8. **Điều tra lỗi Web ↔ API qua Redux** tái hiện ở đúng cổng, lần theo request và selector, rồi kiểm thử hồi quy trên trình duyệt.
9. **Thử nghiệm khả thi (`wf_spike`)** dùng giả thuyết, kho tạm, tiêu chí và ca đối chứng. Ghi kết luận đạt, bác bỏ hoặc chưa đủ dữ kiện.
10. **Rà soát thay đổi (`wf_code_review`)** chốt SHA gốc và phạm vi, kiểm riêng yêu cầu và quy ước của repo, bàn giao phát hiện kèm nguồn. Worker nhận hướng dẫn chỉ đọc mã.

Các mẫu vận dụng cách làm trong `diagnosing-bugs`, `implement`, `code-review`, `gsd-spike` và `handoff`. Ứng dụng lưu các bước và tiêu chí trong project, không cần cài các skill đó để dùng mẫu. Việc phân quyền ghi trong prompt là chỉ dẫn cho agent. Cấu hình quyền thực thi và checkout riêng ở công cụ CLI khi cần cách ly.

Axum cung cấp danh mục qua `GET /api/workflows`. `PUT /api/workflows` nhận `projectId`, `revision` và `workflows` từ danh mục hiện tại. Server trả `409` nếu project hoặc phiên bản đã đổi. Các thay đổi được lưu vào `~/.bangviec/projects/<tên-project>-<id>/workflows.json` theo cấu hình mặc định. Khi client có bản chỉnh sửa cũ trong trình duyệt, Redux nhập bản đó và bổ sung các mẫu mới nếu project chưa lưu danh mục. Nếu project đã lưu danh mục, Redux nhập thêm các mẫu tự tạo chưa có trên server.

---

## API cấu hình Agent CLI

`GET /api/agents` trả về cấu hình của project. `PUT /api/agents` nhận `projectId`, `revision` và `settings`. Hồ sơ lưu chế độ tự động nhận việc, thứ tự chờ, trạng thái tạm dừng, nhãn, độ phức tạp, lệnh sao chép, model Codex và `cliMode` (`native` hoặc `restricted`). Thay đổi lưu vào `~/.bangviec/projects/<tên-project>-<id>/agents.json` theo cấu hình mặc định. `409` báo phiên bản hoặc project đã đổi.

Thứ tự mặc định ưu tiên Codex, Cursor và Kiro. Claude Code và Antigravity vẫn dùng được qua cùng worker. Worker lấy nhãn, độ phức tạp, model Codex và trạng thái tạm dừng từ hồ sơ trước khi nhận việc. Lệnh tùy chỉnh trong giao diện dùng khi sao chép để chạy thủ công. Worker gọi chương trình CLI tương ứng với từng agent và tiếp tục gửi tiến độ qua `/api/queue/*`.

## Kết nối CLI Agent cục bộ (`scripts/agent-worker.mjs`)

### 1. Chạy worker riêng trong môi trường phát triển hoặc từ máy khác
Dùng các lệnh này với `npm run dev` hoặc khi Axum chạy riêng với worker. Với `npm start` trên cùng máy, Axum tự mở worker khi hàng đợi có việc phù hợp.

```bash
node scripts/agent-worker.mjs --url http://localhost:3000 --agent codex --model gpt-6-luna
node scripts/agent-worker.mjs --url http://localhost:3000 --agent cursor
node scripts/agent-worker.mjs --url http://localhost:3000 --agent kiro
```

Các tham số hỗ trợ:
- `--url`: URL của **BảngViệc** (mặc định `APP_URL` hoặc `http://localhost:3000`).
- `--agent`: `codex`, `claude`, `antigravity`, `kiro`, hoặc `cursor`.
- `--repo` chọn thư mục gốc của Git trên máy, ưu tiên trước `BANGVIEC_PROJECT_ROOT`. Nếu bỏ cả hai, worker lấy repo chứa thư mục chạy lệnh. Dùng cùng project với server.
- `--model` chọn model cho Codex. Hồ sơ mặc định dùng `gpt-6-luna`.
- `--complexity`: danh sách mức ưu tiên nhận việc, cách nhau dấu phẩy (`trivial,simple,medium,complex`).
- `--labels`: danh sách nhãn ưu tiên, cách nhau dấu phẩy (ví dụ `Backend,API`).
- `--interval`: chu kỳ hỏi hàng đợi tính bằng mili-giây (mặc định `4000`).

#### Giới hạn quyền và xác minh trước khi chạy

- Dùng URL loopback hoặc HTTPS của máy chủ đã biết. Worker từ chối chuyển hướng HTTP và đối chiếu thư mục gốc trước khi nhận thẻ. Cập nhật cả server lẫn worker. Bản cũ không xác nhận được thư mục.
- Worker kiểm tra `repoUrl` nếu có, nhánh gốc cục bộ và nhánh thẻ. URL chỉ dùng để đối chiếu. Worker không tải mã từ URL thẻ. Khi nhánh thẻ tồn tại, bản sao bắt đầu tại commit của nhánh đó. Nếu chưa có, worker dùng commit của nhánh gốc. Thẻ không có nhánh riêng dùng `bangviec/<runId>`.
- Mỗi lượt tạo bản sao Git riêng không có remote, bỏ qua thay đổi chưa commit của repo gốc. Tệp `run.json` cạnh bản sao và nội dung `handoff` ghi đường dẫn, nhánh và các SHA. Giữ bản sao để người duyệt kiểm tra và lấy thay đổi. Xóa thủ công sau khi bảo toàn kết quả cần giữ. Worker không tự đẩy nhánh, nhập mã hoặc triển khai.
- Khi duyệt một lượt worker có commit đầy đủ, BảngViệc đối chiếu lượt và đưa commit từ checkout vào nhánh gốc của thẻ trên repo chính. Thẻ hoàn tất sau khi máy chủ trả SHA merge. Nếu repo đang mở nhánh khác, có thay đổi chưa commit hoặc bị xung đột Git, thẻ vẫn ở Chờ duyệt và hiển thị nguyên nhân. Sau khi xử lý, dùng lại nút duyệt để tiếp tục.
- Khi lượt có commit đã xác minh vào Chờ duyệt, máy chủ tự tạo `pick/<mã-ticket>` trong repo gốc. Nếu không có mã ticket, dùng ID thẻ. Nếu nhánh đã trỏ tới commit khác, dùng `pick/<mã-ticket>-<runId>`. Có thể xem diff hoặc cherry-pick từ nhánh đó. Việc tạo nhánh giữ nguyên nhánh hiện tại, tệp làm việc và bước duyệt.
- Worker giữ `AGENT_BRIDGE_TOKEN`, lọc biến môi trường truyền cho CLI và không gửi nguyên stdout hay stderr vào Bộ nhớ. Tài khoản, quyền đọc tệp, mạng và khả năng khởi chạy lệnh còn phụ thuộc nhà cung cấp CLI và hệ điều hành. Bản sao Git không cách ly toàn bộ máy. Chỉ dùng cho repo và CLI tin cậy. Không tự động chạy thay đổi chưa tin cậy trên máy có dữ liệu nhạy cảm.
- Chế độ rà soát hoặc tắt sửa mã hay tắt chạy kiểm thử làm worker chọn chế độ chỉ đọc. Codex native nạp `~/.codex/config.toml`, MCP và approval_mode của máy, vẫn ép `--sandbox read-only` hoặc `workspace-write` theo thẻ. Hồ sơ `cliMode=restricted` giữ `--ignore-user-config` và `--no-subagents`. Worker native tắt MCP bangviec, GitHub apps và plugin điều khiển trình duyệt hoặc máy, kế thừa trust từ checkout gốc bằng `-c` và không gọi `--trust` trên bản sao. Cursor bật sandbox và thêm `--mode plan` cho chỉ đọc. Claude giới hạn các công cụ. Kiro dùng `--workspace-trust=untrusted --trust-tools=`, không cấp thêm quyền tự động. Antigravity bị từ chối ở lượt chỉ đọc. Nếu CLI sửa bản sao trong lượt chỉ đọc, worker báo lỗi.
- Codex dùng các skill đã cài ở `~/.agents/skills`, `$CODEX_HOME/skills` và thư mục skill của project mà CLI nhận diện. Máy chạy có thể khai báo `BANGVIEC_CODEX_ENV_MODULE` trong môi trường worker hoặc `my-app-web/.env` để chuẩn bị thêm runtime hoặc đăng ký MCP trước khi CLI khởi chạy. Giá trị là đường dẫn tuyệt đối tới mô-đun do máy quản lý, có hàm `prepare({ cwd, directory, env, readOnly, deadline, setting })` trả về `env`, `args` và `notes` khi cần. Worker đọc đường dẫn từ cấu hình máy.
- Khi mô-đun đăng ký MCP mà chưa đặt chính sách phê duyệt, worker dùng chế độ `writes` của Codex. Công cụ được MCP khai báo chỉ đọc chạy tự động. Nếu Codex exec hủy một yêu cầu phê duyệt MCP và việc chưa xong, worker giữ các bước đã có bằng chứng và gửi câu hỏi vào **Cần quyết định**. Câu trả lời mở lượt tiếp tục theo cơ chế của bảng. Quyền của công cụ được áp dụng từ cấu hình CLI lúc khởi chạy.
- Trong **Quy trình → MCP và skill**, gắn các skill và công cụ từ Codex đã cài trên máy chạy. Worker native lọc MCP bằng `-c`, không dựng proxy `bangviec_workflow`. Tool đọc và tool ghi cục bộ đã gắn chạy trong lượt. Tool đổi ticket, tạo PR hoặc ghi bảng vẫn ở chế độ **Chờ duyệt**. Hồ sơ restricted vẫn dùng proxy chỉ đọc. Agent đề xuất thao tác bằng `actions` trong `BANGVIEC_REPORT`, mỗi bản nháp gồm `server`, `tool`, `title` và `arguments`. Người duyệt mở thẻ, đọc đích và nội dung ở **Thao tác từ xa**, rồi chọn **Duyệt và chạy** hoặc **Từ chối**. Máy chạy BảngViệc thực thi đúng tham số đã lưu qua MCP. Trạng thái chưa xác nhận cần được đối chiếu tại dịch vụ đích trước khi thực hiện lại.
- Lượt Codex được phép sửa mã dùng `PATH` từ máy chạy cùng cache XDG theo project trong `~/.bangviec/cache` hoặc `BANGVIEC_CACHE_DIR`. Worker không chép `.env` vào bản sao. Mạng sandbox được mở khi thẻ cho phép chạy lệnh, để cài phụ thuộc và kiểm thử. Không push, không merge trong lượt worker.
- Thiếu quy trình, không lấy được Bộ nhớ, mẫu bước không hợp lệ hoặc chưa xác nhận được trạng thái dừng thì worker không mở CLI. Khi đang chạy, hai lần liên tiếp không xác minh được trạng thái sẽ ngắt CLI. Trên macOS và Linux, worker gửi tín hiệu đến nhóm tiến trình và ngắt cưỡng bức sau thời gian chờ. Không bảo đảm ngắt được tiến trình đã tách sang nhóm khác.

#### Theo dõi và bàn giao

Worker gửi tiến độ khi xác nhận checkout và khoảng mỗi 15 giây khi CLI còn hoạt động. Nếu CLI có thể phát từng dòng, gửi `BANGVIEC_STEP` kèm JSON của bước hiện tại. Nếu CLI chỉ trả kết quả cuối, các bước chỉ được ghi khi có báo cáo. Không suy ra bước đã xong từ thời gian chạy.

CLI kết thúc bằng `BANGVIEC_REPORT` kèm JSON đúng mẫu prompt. Gửi đúng `taskId`, `agentId`, `runId`, `outcome`, `summary`, `steps` và `memory`. Kết quả `needs_decision` cần có `question`. Với `done`, ghi đủ các bước đúng thứ tự, kèm `evidence` dạng SHA, đường dẫn hoặc URL cho từng điều kiện và `note` cho bước bỏ qua. Worker từ chối báo cáo sai lượt, thiếu bước, trái bằng chứng đã gửi hoặc chỉ có mã thoát 0. `PUT /api/workspace` cũng chặn kéo thẻ sang Chờ duyệt hoặc Xong khi cổng bằng chứng chưa đạt. CLI không tự gọi API bằng token của worker. Người làm việc trực tiếp qua MCP vẫn dùng các tool cập nhật bước và Bộ nhớ.

Tắt **Tự động nhận việc khi sang Ready** hoặc tạm dừng agent để worker ngừng nhận thẻ mới sau lần đọc cấu hình kế tiếp. Dùng **Dừng** trên lượt đang chạy nếu cần ngắt việc đó. Người điều phối vẫn có thể nhận việc rõ ràng qua MCP. Khi chạy cho project khác, gọi script bằng đường dẫn tuyệt đối từ checkout của project đó.

Worker tìm lệnh trong PATH của tiến trình và các thư mục cài CLI thông dụng của người dùng. Cursor Agent CLI dùng phiên đăng nhập CLI của Cursor.

### 2. Đẩy danh sách task từ file JSON vào bảng
```bash
node scripts/agent-worker.mjs --url http://localhost:3000 --push ./tasks.json --source-agent jira-agent --target backlog
```
(`--target` nhận `backlog` hoặc `ready`.)

Nếu server có đặt `AGENT_BRIDGE_TOKEN`, export biến này trước khi chạy:
```bash
export AGENT_BRIDGE_TOKEN="your-secret-token"
```

---

## API Hàng đợi (`/api/queue/*`)

| Method | Endpoint | Chức năng |
| --- | --- | --- |
| `GET` | `/api/queue` | Lấy snapshot trạng thái hàng đợi, task và sự kiện gần nhất. |
| `POST` | `/api/queue/sync` | Đồng bộ danh sách thẻ `Ready` và nhận sự kiện mới. Gửi `previousRunId` của thẻ (hoặc `null` nếu chưa thấy lượt chạy) để chỉ đưa lượt đã biết trở lại hàng đợi. |
| `POST` | `/api/queue/ingest` | Cho phép AI Agent bên ngoài nạp task mới vào cột `backlog` hoặc `ready`. |
| `POST` | `/api/queue/merge` | Sau quyết định duyệt, nhập commit Git của đúng `cardId` và `runId` vào nhánh gốc của thẻ. Phản hồi mang `destination`, `commit` và `mergeCommit`. |
| `POST` | `/api/queue/claim` | Worker gửi `workerRoot`, `newOnly: true` và `requestId` riêng. Kiểm tra `projectMatched`. Khi mất phản hồi, thử lại cùng mã. Server nhớ 1.024 lần nhận có mã gần nhất. Client cũ chỉ có thể lấy lại lượt cũ của chính loại client đó trước restart. |
| `POST` | `/api/queue/progress` | Agent gửi `cardId`, `agentId`, `runId` và `message`. |
| `POST` | `/api/queue/step` | Agent gửi đúng ba ID, `stepId` hoặc `stepIndex` tính từ 0. `skipped` cần lý do trong `note`. |
| `POST` | `/api/queue/decision` | Hỏi với `agentId`, `cardId`, `runId` và `question`. Trả lời đúng lượt chờ bằng `answer` và `resumeToReady`. |
| `POST` | `/api/queue/stop` | Dừng lượt theo `cardId`, `runId` và `reason`. Khi nhận `stopped: true` nhưng `memorySaved` hoặc `queueSaved` là `false`, lệnh dừng đã có hiệu lực. Sau khi khôi phục kho, gửi lại cùng lượt để lưu bù. |
| `GET` | `/api/queue/stop?cardId=…&runId=…` | Worker kiểm tra yêu cầu dừng của lượt đã nhận. Lượt đã bị thay thế cũng nhận `stop: true`. |
| `POST` | `/api/queue/complete` | Agent gửi kết quả cùng `runId`. Lượt thành công sang Chờ duyệt, lượt lỗi chờ thử lại. Lượt có checkout và commit hợp lệ nhận `pickBranch` nếu tạo được nhánh hoặc `pickBranchError` nếu thao tác Git thất bại. Lỗi tạo nhánh vẫn giữ kết quả đã bàn giao và có thể thử lại bằng cùng lượt. Nếu đang Cần quyết định, server lưu báo cáo tạm trong `pendingMemory` và thẻ tiếp tục chờ câu trả lời. |

### Ví dụ nạp task từ Agent bên ngoài
```bash
curl -X POST http://localhost:3000/api/queue/ingest \
  -H "Content-Type: application/json" \
  -d '{
    "sourceAgent": "jira-sync-agent",
    "targetRole": "backlog",
    "tasks": [
      {
        "ticketKey": "PROJ-42",
        "title": "Bổ sung phân trang cho API danh sách đơn hàng",
        "description": "Hỗ trợ cursor pagination và giới hạn tối đa 100 bản ghi.",
        "labels": ["Backend", "API"],
        "priority": "high",
        "complexity": "medium"
      }
    ]
  }'
```

### Ví dụ Agent cập nhật checkbox bước trong quy trình
```bash
curl -X POST http://localhost:3000/api/queue/step \
  -H "Content-Type: application/json" \
  -d '{
    "cardId": "<cardId>",
    "agentId": "codex",
    "runId": "<runId từ claim>",
    "stepId": "st_feat_4",
    "status": "done",
    "note": "Đã chạy kiểm tra kiểu và build",
    "evidence": "npm run lint && npm run build · exit 0"
  }'
```

---

## Phím tắt

| Phím | Chức năng |
| --- | --- |
| `/` | Tập trung ô tìm kiếm |
| `N` | Tạo thẻ công việc mới |
| `1` – `5` | Chuyển nhanh giữa Bảng / Danh sách / Lịch / Agent CLI / Quy trình |
| `Ctrl/Cmd + Z` | Hoàn tác |
| `Ctrl/Cmd + Shift + Z` | Làm lại |

---

## Lưu ý về dữ liệu

- Workspace, quy trình, cấu hình và Bộ nhớ nằm trong kho project. Trình duyệt giữ cache và bản nháp. Khi kiểm thử ghi, luôn trỏ `BANGVIEC_MEMORY_FILE` vào một thư mục tạm riêng.
- Khi Axum khởi động lại, lượt đang chạy có `recoveryPending` cho đến khi worker cũ báo tiến độ. Không tự cấp lại lượt đó. Đối chiếu tiến trình, nhánh và Bộ nhớ, sau đó dừng đúng lượt nếu cần giao lại. Web đồng bộ thẻ Ready theo bảng và `previousRunId`. Khi có lỗi đọc `queue.json`, server trả `503` thay vì tạo hàng đợi trống. Giữ bản gốc và kiểm tra định dạng, project và quyền đọc ghi trước khi khởi động lại. Worker thử gửi lại cùng kết quả khi gặp lỗi tạm thời trong lúc tiến trình còn chạy. Cơ chế này không khôi phục tiến trình sau khi tắt máy.
- Kiểm thử web bằng `npm run lint`, `npm test`, `npm run test:worker` và `npm run build`. Chạy `E2E_BASE_URL=http://127.0.0.1:<cổng-test> npm run test:e2e` với server dùng kho tạm. Trong `my-flow-server`, chạy `cargo test --locked --workspace` và `cargo clippy --locked --workspace --all-targets -- -D warnings`.
