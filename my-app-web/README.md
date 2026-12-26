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
  - **Bộ nhớ (`6`)** xem và tìm lại kết quả cùng bằng chứng của các công việc đã lưu.
- **Điều phối Agent CLI theo độ phức tạp & nhãn**:
  - 4 cấp độ phức tạp trên thẻ: `trivial` (**Nhẹ**), `simple` (**Đơn giản**), `medium` (**Trung bình**), `complex` (**Phức tạp**).
  - Thuật toán chọn Agent ưu tiên: **khớp độ phức tạp + nhãn** (`+3`) → **khớp độ phức tạp** (`+2`) → **khớp nhãn** (`+1`) → thứ tự **FIFO**.
  - Hiển thị gợi ý Agent phù hợp ngay trên thẻ và đánh dấu `(phù hợp)` trong danh sách giao việc thủ công.
- **Nạp task từ bên ngoài (Inbound)**:
  - Các AI Agent đẩy task trực tiếp vào `POST /api/queue/ingest` (hoặc dùng `scripts/agent-worker.mjs --push`), kèm hỗ trợ dán JSON/CSV/danh sách dòng qua nút **Nạp task**.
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

`bangviec-mcp` là chương trình Rust giao tiếp MCP qua stdio. Chương trình cung cấp 21 tool cho Tổng quan, workspace, quy trình, cấu hình Agent CLI, queue, memory và rà soát Perplexity. Tool đọc và ghi qua Axum đang chạy nên dùng cùng project với web ở `http://localhost:3000`.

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

### Kiểm tra type, build và chạy production
```bash
npm run lint     # tsc --noEmit
npm run build    # Build web tĩnh và binary Rust release
npm start        # Axum phục vụ web và API tại cổng 3000
```

Có thể chạy trực tiếp binary `../my-flow-server/target/release/bangviec-app-server` từ thư mục `my-app-web` sau khi build. Hàng đợi nằm trong RAM. API `/api/memory` đọc và ghi tại `~/.bangviec/projects/<tên-project>-<id>/memories.json`. Mỗi workspace có ID theo đường dẫn tuyệt đối đã chuẩn hoá. Nếu project chưa có file memory, server tự sao chép file `.bangviec-data/memories.json` của workspace cũ vào kho mới, khi file cũ tồn tại.

### API Tổng quan

`GET /api/overview` trả `projectId`, `revision` và `overview` của bảng đang chọn trong workspace. Dùng `GET /api/overview?boardId=<id>` để xem bảng cụ thể. Phần `overview` có tổng số thẻ, số đã hoàn thành và các nhóm ID thẻ Ready, Đang chạy, Cần quyết định, Chờ duyệt và Lỗi/Đã dừng. Project chưa có workspace đã lưu trả `overview: null`.

Tab dùng kết quả tổng hợp của cùng phiên bản workspace để hiển thị các thẻ trong Redux. Cập nhật từ CLI tiếp tục vào bảng qua luồng `/api/queue/sync` hiện có. Trả lời quyết định, dừng, thử lại, trả lại sửa và duyệt thẻ dùng các API queue, workspace và memory hiện có.

### API cho Bảng, Danh sách và Lịch

Ba màn hình dùng chung workspace qua `GET /api/workspace`. Phản hồi có `projectId`, `revision` và `workspace`. Workspace chứa bảng, thứ tự cột và thẻ, nhãn, thành viên và hạn dạng `YYYY-MM-DD`. Project mới trả `revision: 0` và `workspace: null` cho đến lần lưu đầu tiên.

`PUT /api/workspace` nhận cùng cấu trúc với `workspace` đầy đủ và lưu vào `~/.bangviec/projects/<tên-project>-<id>/workspace.json` theo cấu hình mặc định. Dùng `projectId` và `revision` từ lần đọc hoặc ghi gần nhất. Server trả `409` khi phiên bản không còn đúng hoặc project đã đổi. Client có thể gửi `writeId` riêng cho mỗi lần lưu và `previousWriteIds` chứa ID của các lần lưu còn chờ phản hồi khi tải lại trang.

Ở lần mở đầu tiên, web nhập bản lưu cũ trong trình duyệt nếu project chưa có workspace trên server. Trình duyệt mới hiển thị dữ liệu mẫu và chỉ lưu khi người dùng chỉnh sửa. Redux tiếp tục xử lý thao tác trên giao diện, đồng bộ qua API và lưu bản nháp trong trình duyệt khi mất kết nối. Khi gặp xung đột, bạn có thể xuất bản nháp qua nút sao lưu trước khi tải bản từ server.

### Rà soát kiểm thử với Perplexity

Mở web qua `http://localhost:3000`, vào **Agent CLI**, nhập câu hỏi rồi chọn **Gửi rà soát**. Có thể để trống để dùng [kịch bản kiểm thử server](../my-flow-server/SERVER-TEST-REVIEW.md). Axum chạy worker Playwright ở nền và trả kết quả kèm nguồn ngay trong giao diện. Lượt rà soát tiếp tục khi bạn chuyển sang màn hình khác.

Tính năng dùng phiên Perplexity trong Chrome 144+ trên cùng máy. Bật Remote Debugging tại `chrome://inspect/#remote-debugging`, và chọn **Allow** nếu Chrome hỏi quyền kết nối. Worker mở rồi đóng tab riêng cho từng lượt. [Hướng dẫn của Chrome](https://developer.chrome.com/docs/devtools/agents/get-started/configuration/#connect-to-an-existing-browser-session).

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
| `HOST`, `PORT` | Không | Địa chỉ Axum lắng nghe tại production, mặc định `0.0.0.0:3000`. |
| `BANGVIEC_DEV_API_PORT` | Không | Cổng Axum cho `npm run dev`. Mặc định hệ điều hành chọn một cổng trống. |
| `BANGVIEC_DIST_DIR` | Không | Thư mục web đã build. |
| `BANGVIEC_HOME` | Không | Thư mục dữ liệu BảngViệc, mặc định `~/.bangviec`. |
| `BANGVIEC_PROJECT_ROOT` | Không | Thư mục project để chọn kho workspace, memory, quy trình và cấu hình Agent CLI. Mặc định server suy ra từ workspace hiện tại. |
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

Khi tạo thẻ, ứng dụng chọn một trong bốn quy trình theo nhãn và tiêu đề. Trong chi tiết thẻ, bạn có thể chọn bất kỳ mẫu nào thuộc danh mục project.

1. **Triển khai tính năng mới (`wf_feature`)**: Phân tích → Thiết kế contract → Code → Lint/Typecheck/Build → Unit/Integration Test → Tự review diff → Tạo PR & Chờ duyệt.
2. **Sửa lỗi (`wf_bugfix`)**: Tái hiện lỗi → Xác định root cause → Patch tối thiểu → Test chống tái phát → Kiểm tra hồi quy → Tạo PR.
3. **Refactor & Tối ưu (`wf_refactor`)**: Đo hiện trạng → Tái cấu trúc → Kiểm tra tương thích ngược & dọn code thừa → Full lint/test/build → Đối chiếu số liệu & mở PR.
4. **Hotfix khẩn cấp (`wf_hotfix`)**: Xác minh phạm vi & tạo nhánh → Vá khẩn cấp → Smoke test & build → Review nhanh & phát hành.
5. **Chuyển backend & tương thích API** đi từ đối chiếu cấu trúc Codex và kiểm kê contract đến chuyển đổi, kiểm tra tương thích và bàn giao.
6. **Rà soát kiểm thử có dẫn nguồn** kiểm kê ca hiện có, dùng Perplexity đối chiếu tài liệu gốc rồi bổ sung test theo rủi ro nghiệp vụ.
7. **Chuyển kho memory theo project** xác định kho hiện tại, chuyển dữ liệu và đối chiếu kết quả sau khi khởi động lại, qua cả API và Redux.
8. **Điều tra lỗi Web ↔ API qua Redux** tái hiện ở đúng cổng, lần theo request và selector, rồi kiểm thử hồi quy trên trình duyệt.

Axum cung cấp danh mục qua `GET /api/workflows`. `PUT /api/workflows` nhận `projectId`, `revision` và `workflows` từ danh mục hiện tại. Server trả `409` nếu project hoặc phiên bản đã đổi. Các thay đổi được lưu vào `~/.bangviec/projects/<tên-project>-<id>/workflows.json` theo cấu hình mặc định. Khi client có bản chỉnh sửa cũ trong trình duyệt, Redux nhập bản đó và bổ sung các mẫu mới nếu project chưa lưu danh mục. Nếu project đã lưu danh mục, Redux nhập thêm các mẫu tự tạo chưa có trên server.

---

## API cấu hình Agent CLI

`GET /api/agents` trả về cấu hình của project. `PUT /api/agents` nhận `projectId`, `revision` và `settings`. Hồ sơ lưu chế độ tự động nhận việc, thứ tự chờ, trạng thái tạm dừng, nhãn, độ phức tạp, lệnh sao chép và model Codex. Thay đổi lưu vào `~/.bangviec/projects/<tên-project>-<id>/agents.json` theo cấu hình mặc định. `409` báo phiên bản hoặc project đã đổi.

Thứ tự mặc định ưu tiên Codex, Cursor và Kiro. Claude Code và Antigravity vẫn dùng được qua cùng worker. Worker lấy nhãn, độ phức tạp, model Codex và trạng thái tạm dừng từ hồ sơ trước khi nhận việc. Lệnh tùy chỉnh trong giao diện dùng khi sao chép để chạy thủ công. Worker gọi chương trình CLI tương ứng với từng agent và tiếp tục gửi tiến độ qua `/api/queue/*`.

## Kết nối CLI Agent cục bộ (`scripts/agent-worker.mjs`)

### 1. Chạy worker chờ nhận việc
Mở terminal tại thư mục dự án trên máy cá nhân:

```bash
node scripts/agent-worker.mjs --url http://localhost:3000 --agent codex --model gpt-6-luna
node scripts/agent-worker.mjs --url http://localhost:3000 --agent cursor
node scripts/agent-worker.mjs --url http://localhost:3000 --agent kiro
```

Các tham số hỗ trợ:
- `--url`: URL của **BảngViệc** (mặc định `APP_URL` hoặc `http://localhost:3000`).
- `--agent`: `codex`, `claude`, `antigravity`, `kiro`, hoặc `cursor`.
- `--model` chọn model cho Codex. Hồ sơ mặc định dùng `gpt-6-luna`.
- `--complexity`: danh sách mức ưu tiên nhận việc, cách nhau dấu phẩy (`trivial,simple,medium,complex`).
- `--labels`: danh sách nhãn ưu tiên, cách nhau dấu phẩy (ví dụ `Backend,API`).
- `--interval`: chu kỳ hỏi hàng đợi tính bằng mili-giây (mặc định `4000`).

Lệnh CLI thực thi tương ứng của worker:
- `codex` → `codex exec --model gpt-6-luna "<prompt>"` theo cấu hình mặc định
- `claude` → `claude -p "<prompt>"`
- `antigravity` → `antigravity run "<prompt>"`
- `kiro` → `kiro-cli chat --no-interactive "<prompt>"`
- `cursor` → `cursor-agent -p "<prompt>"`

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
| `POST` | `/api/queue/claim` | Agent nhận task tiếp theo phù hợp nhất (theo `preferredComplexities`, `preferredLabels`, sau đó FIFO). |
| `POST` | `/api/queue/progress` | Agent gửi log tiến độ thực thi. |
| `POST` | `/api/queue/step` | Agent cập nhật trạng thái checkbox của một bước trong quy trình. |
| `GET` | `/api/queue/stop?cardId=…&runId=…` | Worker kiểm tra yêu cầu dừng của lượt đã nhận. Lượt đã bị thay thế cũng nhận `stop: true`. |
| `POST` | `/api/queue/complete` | Agent gửi kết quả cùng `runId`. Lượt thành công sang Chờ duyệt, lượt lỗi chờ thử lại. Nếu đang Cần quyết định, thẻ tiếp tục chờ câu trả lời. Gửi lại kết quả của cùng lượt giữ nguyên kết quả đã nhận. |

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
    "stepId": "st_feat_4",
    "status": "done",
    "note": "tsc và npm run build đều pass (exit 0)"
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

- Dữ liệu bảng, thẻ, quy trình mẫu và cấu hình Agent ở phía giao diện hiện được lưu cục bộ trong `localStorage` của trình duyệt (có hỗ trợ xuất/nhập JSON sao lưu trong Sidebar).
- Hàng đợi và sự kiện điều phối tại `/api/queue/*` được giữ trong bộ nhớ server (`in-memory`); khi khởi động lại server, danh sách task ở trạng thái `Ready` sẽ được giao diện tự động đồng bộ lại sau chu kỳ poll.
