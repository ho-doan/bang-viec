# Kế hoạch cải thiện worker

Mục tiêu: worker chạy flow với đủ cấu hình của user và không mất automation giữa chừng.

Đối chiếu tại commit `f89c4ae`, ngày 29/12/2026, với `codex-cli 0.180.0` trên macOS. Số dòng có thể lệch sau các commit tiếp theo.

Cột **Căn cứ** dùng ba mức:

- **Đã thử**: đã tái hiện bằng lệnh hoặc server thật.
- **Đọc code**: suy ra từ code, cần viết ca tái hiện trước khi sửa.
- **Quyết định**: cần chốt hành vi mong muốn.

## Tổng quan

| Mã | Việc | Căn cứ | Đợt | Xong |
| --- | --- | --- | --- | --- |
| W1 | Sửa cú pháp trust của checkout | Đã thử | 1 | [ ] |
| W2 | Chỉ ghi đè MCP có trong `config.toml` | Đã thử | 1 | [ ] |
| W3 | Thêm test với `codex` thật | Đã thử | 1 | [ ] |
| W4 | Dừng lượt khi không đọc được danh sách MCP | Đọc code | 2 | [ ] |
| W5 | Báo khi một MCP bị tắt | Đã thử | 2 | [ ] |
| W6 | Cổng bằng chứng nhận lệnh kèm mã thoát | Đã thử | 2 | [ ] |
| W7 | Truyền đủ biến đăng nhập của MCP qua HTTP | Đọc code | 2 | [ ] |
| W8 | Cho chọn model theo cấu hình máy | Quyết định | 2 | [ ] |
| W9 | Chế độ native cho Claude và Kiro | Quyết định | 2 | [ ] |
| W10 | Giới hạn MCP ghi ra ngoài checkout | Đọc code | 2 | [ ] |
| W11 | Đóng lượt mồ côi khi server khởi động lại | Đọc code | 3 | [ ] |
| W12 | Lưu báo cáo ra đĩa để gửi lại | Đọc code | 3 | [ ] |
| W13 | Bộ điều phối quét định kỳ | Đọc code | 3 | [ ] |
| W14 | Nới ngưỡng mất liên lạc | Đọc code | 3 | [ ] |
| W15 | Tự thử lại khi gặp lỗi tạm thời | Đọc code | 3 | [ ] |
| W16 | Hiện lý do chờ trên thẻ | Đọc code | 3 | [ ] |
| W17 | Cập nhật README về nạp task vào Ready | Đã thử | 3 | [ ] |

**Cách tạm thời trước khi xong đợt 1:** trong tab Agent CLI, đổi **Hồ sơ CLI** của Codex và Codex Sol sang **Restricted**, hoặc đặt `BANGVIEC_CLI_MODE=restricted` trong môi trường worker. Chế độ này không thêm các tham số gây lỗi ở W1 và W2, nhưng bỏ qua cấu hình Codex của user. Chưa chạy thử một lượt Restricted hoàn chỉnh với `codex` thật.

## Đợt 1: cho lượt Codex native chạy lại

### W1. Sửa cú pháp trust của checkout

- **Vị trí:** `my-app-web/scripts/worker-native.mjs:46`
- **Hiện tại:** worker truyền `-c projects.<cwd>.trust_level="trusted"`. Codex tách khóa theo dấu chấm. Checkout mặc định nằm trong `~/.bangviec/runs`, nên lệnh thoát với mã 1:

  ```text
  Error: unknown configuration field `projects.*.bangviec/runs/run-x/repo` for -c/--config.
  ```

- **Đề xuất:** truyền bảng inline, đường dẫn đặt trong chuỗi có escape:

  ```text
  -c 'projects={"/duong-dan/.bangviec/runs/run-x/repo"={trust_level="trusted"}}'
  ```

  Dạng này đã nạp được `.codex/config.toml` của checkout nằm trong thư mục có dấu chấm.
- **Nghiệm thu:** `codex` thoát với mã 0 khi đường dẫn có dấu chấm hoặc dấu cách. MCP khai báo trong project xuất hiện trong `codex mcp list`.

### W2. Chỉ ghi đè MCP có trong `config.toml`

- **Vị trí:** `worker-native.mjs:40` và `:60-82`, `workflow-capabilities.mjs:126` và `:157`
- **Hiện tại:** đặt `mcp_servers.<tên>.enabled` hoặc `enabled_tools` cho server không có trong `config.toml` tạo ra một mục thiếu `command` và `url`. Codex báo `invalid transport` và thoát.
  - `cua_repl` đang bật trên máy này nhưng không có trong `config.toml`, có vẻ do plugin cung cấp. Bộ lọc áp dụng cho mọi lượt native nên lượt nào cũng lỗi.
  - Máy chưa khai báo `bangviec` cũng lỗi vì dòng 40 luôn tắt server này.
- **Đề xuất:** lấy danh sách server khai báo trong `config.toml` và chỉ ghi đè những server đó. Với MCP do plugin cung cấp, tắt cả plugin khi cần chặn. Đọc danh sách MCP sau khi áp dụng các tham số tắt plugin, để khớp với lúc chạy.
- **Nghiệm thu:** chạy được trên máy có MCP từ plugin và trên `CODEX_HOME` trống.

### W3. Thêm test với `codex` thật

- **Vị trí:** `worker-native.test.mjs`, `integration-worker.mjs:108`
- **Hiện tại:** 40/40 test Node đạt dù W1 và W2 làm hỏng mọi lượt native. `codex` giả luôn trả `[]` cho `mcp list` và không kiểm tra tham số `-c`.
- **Đề xuất:** ghép tham số bằng `prepareNativeLaunch` và `prepareWorkflowCapabilities`, rồi chạy `codex <tham số> mcp list --json` với `CODEX_HOME` tạm. Lệnh này không gọi model. Bỏ qua test khi máy không có `codex`.
- **Các ca cần có:** đường dẫn có dấu chấm, thiếu `bangviec`, MCP từ plugin, quy trình chỉ gắn skill, lượt chỉ đọc.
- **Nghiệm thu:** test thất bại trên `f89c4ae` và đạt sau khi sửa W1, W2.

## Đợt 2: giữ đúng cấu hình và quyền

### W4. Dừng lượt khi không đọc được danh sách MCP

- **Vị trí:** `workflow-capabilities.mjs:158-163`
- **Hiện tại:** nếu `codex mcp list` lỗi hoặc quá 8 giây, hàm trả `args: []` và lượt vẫn chạy với MCP của máy mà không lọc. Trong `config.toml` của máy này, `approve_pr`, `post_comment`, `jira_transition_issue`, `gitlab_build_apply` và một số tool ghi khác có `approval_mode = "approve"`.
- **Đề xuất:** phân biệt "không có MCP" với "không đọc được". Trường hợp sau thử lại một lần rồi báo lỗi lượt.
- **Nghiệm thu:** khi `mcp list` lỗi, CLI không được khởi chạy và thẻ ghi rõ nguyên nhân.

### W5. Báo khi một MCP bị tắt

- **Vị trí:** `workflow-capabilities.mjs:133` và `:170`, `worker-native.mjs:79`
- **Hiện tại:** server không trả danh mục được coi là không có tool và bị tắt. Khi thử, `my-working` bị tắt mà không có thông báo.
- **Đề xuất:** ghi tên server và lý do vào tiến độ của thẻ và phần bàn giao. Giữ `enabled_tools` và `disabled_tools` user đã đặt bằng cách lấy phần giao với bộ lọc.
- **Nghiệm thu:** thẻ hiển thị MCP bị tắt. Tool user đã tắt không được bật lại.

### W6. Cổng bằng chứng nhận lệnh kèm mã thoát

- **Vị trí:** `my-flow-server/app-server/src/queue.rs:883`, `agent-worker.mjs:249`, `worker-report.mjs`, `my-app-web/README.md:369`
- **Hiện tại:** server trả 422 cho `npm run lint && npm run build · exit 0`, là ví dụ trong README. `src/a.rs` được nhận. Prompt đã nêu định dạng mới, nhưng `parseReport` chỉ kiểm tra bằng chứng khác rỗng nên lỗi chỉ lộ ra ở lúc nộp, sau khi công việc đã xong.
- **Đề xuất:** nhận thêm dạng lệnh kèm mã thoát. Kiểm tra cùng quy tắc trong `parseReport` và cho CLI bổ sung bằng chứng một lần trong cùng checkout. Nếu muốn giữ quy tắc chặt, sửa ví dụ trong README.
- **Nghiệm thu:** README, prompt, worker và server dùng cùng một quy tắc và có test chung các mẫu.

### W7. Truyền đủ biến đăng nhập của MCP qua HTTP

- **Vị trí:** `worker-native.mjs:101`
- **Hiện tại:** worker chỉ tìm `env_vars`. MCP dùng `bearer_token_env_var` hoặc `env_http_headers` sẽ thiếu thông tin đăng nhập. `config.toml` hiện tại của máy này chưa dùng hai khóa đó.
- **Đề xuất:** đọc cả ba khóa bằng trình phân tích TOML thay cho regex. Chỉ truyền những biến được khai báo và luôn loại `AGENT_BRIDGE_TOKEN`. Không thêm token Jira vào môi trường ở chế độ Restricted; hiện `cliEnvironment` thêm ở cả hai chế độ.
- **Nghiệm thu:** test xác nhận biến được truyền ở Native, không được truyền ở Restricted.

### W8. Cho chọn model theo cấu hình máy

- **Vị trí:** `worker-runner.mjs:27`, `agent-worker.mjs:736`
- **Hiện tại:** worker luôn truyền `--model`, nên `model` trong `config.toml` không có tác dụng.
- **Đề xuất:** thêm lựa chọn "Theo cấu hình máy" và bỏ `--model` khi chọn. Giữ mặc định hiện tại.
- **Cần chốt:** `model: null` đang có nghĩa là dùng model mặc định của BảngViệc, nên cần một giá trị riêng cho lựa chọn mới.

### W9. Chế độ native cho Claude và Kiro

- **Vị trí:** `worker-runner.mjs:32` và `:41`
- **Hiện tại:** Claude dùng `--strict-mcp-config` mà không truyền cấu hình MCP, và chỉ đọc cài đặt cấp user. Kiro dùng `--trust-tools=` với danh sách trống. `cliMode` chỉ có tác dụng với Codex.
- **Cần chốt:** có mở native cho hai CLI này không. Nếu có, cần bộ lọc tool ghi từ xa tương đương Codex trước khi bật.

### W10. Giới hạn MCP ghi ra ngoài checkout

- **Vị trí:** `worker-native.mjs:6` và `:60-82`
- **Hiện tại:** bộ lọc nhận diện tool ghi từ xa theo tiền tố tên. Các tool ghi tệp vẫn mở, gồm `write_file`, `delete_directory` của `filesystem` và `git_reset`, `git_merge` của `git`. MCP `filesystem` trên máy này trỏ tới repo `astrotalk`, không phải checkout của lượt. Khả năng ghi thật còn phụ thuộc chính sách duyệt của Codex và chưa được thử.
- **Đề xuất:** mặc định chỉ mở tool khai báo chỉ đọc, cùng các tool ghi được gắn trong quy trình hoặc danh sách cho phép.
- **Nghiệm thu:** tool ghi lạ không có tiền tố quen thuộc vẫn bị chặn.

## Đợt 3: tránh mất automation

### W11. Đóng lượt mồ côi khi server khởi động lại

- **Vị trí:** `queue/checkpoint.rs:247`, `dispatch.rs:153` và `:316`
- **Hiện tại:** lượt đang chạy được khôi phục với `recoveryPending` và không có hạn. Agent bị coi là bận cho đến khi có tiến độ hoặc người dùng bấm Dừng. `close_orphaned_claim` chỉ xử lý worker thoát khi server còn chạy.
- **Đề xuất:** lưu PID cùng thời điểm khởi động của worker và CLI. Khi server mở lại, nếu tiến trình không còn thì đóng lượt là Failed, giữ checkpoint để thử lại. Nếu CLI còn sống, dừng nhóm tiến trình trước khi giao lượt mới. Không tự đóng lượt của worker chạy từ máy khác.
- **Nghiệm thu:** restart giữa lượt không làm agent kẹt. Không có hai CLI cùng chạy một thẻ.

### W12. Lưu báo cáo ra đĩa để gửi lại

- **Vị trí:** `agent-worker.mjs:776-828`
- **Hiện tại:** báo cáo chỉ nằm trong bộ nhớ của worker. Khi worker đang đóng mà server không nhận, vòng gửi lại kết thúc và kết quả mất.
- **Đề xuất:** ghi báo cáo cạnh `run.json` với quyền `0600` trước khi gửi, xóa sau khi server xác nhận. Khi khởi động, gửi lại theo đúng `runId` trước khi W11 đóng lượt.
- **Nghiệm thu:** tắt server ngay sau khi CLI xong, mở lại, thẻ vẫn nhận kết quả mà CLI không chạy lần hai.

### W13. Bộ điều phối quét định kỳ

- **Vị trí:** `dispatch.rs:97-116`
- **Hiện tại:** khi đọc cấu hình, hàng đợi lỗi hoặc đóng lượt mồ côi lỗi, bộ điều phối ghi log rồi chờ sự kiện kế tiếp. Lần đóng lỗi không được thử lại.
- **Đề xuất:** thêm nhịp quét khoảng 30 giây và giữ danh sách lượt mồ côi chưa đóng để thử lại.
- **Nghiệm thu:** một lỗi đọc tạm thời tự hết mà không cần thao tác trên web.

### W14. Nới ngưỡng mất liên lạc

- **Vị trí:** `worker-runner.mjs:119` và `:159`
- **Hiện tại:** CLI bị dừng sau hai lần kiểm tra lỗi liên tiếp, chỉ cách nhau vài giây.
- **Đề xuất:** dừng sau 60–90 giây mất liên lạc liên tục. Lệnh dừng rõ ràng vẫn có hiệu lực ngay.
- **Nghiệm thu:** server gián đoạn 30 giây không làm mất lượt của worker chạy riêng.

### W15. Tự thử lại khi gặp lỗi tạm thời

- **Vị trí:** `worker-runner.mjs` (`exitSummary`), `agent-worker.mjs:355`
- **Hiện tại:** hết hạn mức, lỗi mạng và Perplexity hết phiên đều đưa thẻ về Failed và chờ người xử lý.
- **Đề xuất:** gắn mã lỗi có cấu trúc. Lỗi mạng và hạn mức được thử lại tối đa hai lần với thời gian chờ tăng dần, dùng checkpoint sẵn có. Lỗi xác thực vẫn chờ người dùng.
- **Cần chốt:** có cho bỏ qua bước Perplexity kèm lý do khi phiên hết hạn không.

### W16. Hiện lý do chờ trên thẻ

- **Vị trí:** `dispatch.rs:260`
- **Hiện tại:** lý do như `retry_wait`, `busy`, `auto_dispatch_disabled` chỉ có trong log và lệnh `trace`.
- **Đề xuất:** trả lý do và thời điểm thử lại qua API, rồi hiển thị trên thẻ Ready. Khi chạy `npm run dev`, ghi rõ server không tự mở worker.
- **Nghiệm thu:** mỗi thẻ Ready chưa chạy có một lý do đọc được.

### W17. Cập nhật README về nạp task vào Ready

- **Vị trí:** `my-app-web/README.md:313` và `:328`, `agent-worker.mjs` (`--target`)
- **Hiện tại:** mọi task nạp qua API đều vào Backlog. Test và mô tả tool MCP đã đổi theo, nên đây có vẻ là chủ ý. README và `--target ready` vẫn ghi cách cũ.
- **Đề xuất:** sửa README, bỏ hoặc cảnh báo `--target ready`, và báo trong phản hồi khi yêu cầu `ready` bị chuyển thành Backlog.

## Đã xong ở `f89c4ae`

- Lỗi `EEXIST` khi chuẩn bị công cụ cho lượt được sửa mã.
- Lượt native không gắn MCP cũng qua bộ lọc. Các tool ghi từ xa đã kiểm tra bị loại khi đọc được danh sách MCP: `approve_pr`, `post_comment`, `jira_transition_issue`, `gitlab_build_apply`.
- Quy trình chỉ gắn skill đọc danh mục của mọi MCP thay vì tắt hết.
- Prompt nêu định dạng bằng chứng mới.

## Kiểm tra

Kết quả ngày 29/12/2026:

| Phép kiểm | Kết quả |
| --- | --- |
| `cargo test --locked --workspace` | 85 đạt |
| `cargo clippy ... -D warnings` | Đạt |
| `npm run lint` | Đạt |
| `npm test` | 40/40 đạt |
| Integration worker | 24/35 đạt. 11 ca lỗi nhiều khả năng do chạy sai thư mục, chưa xác nhận lại |
| Restart server giữa lượt | Chưa thử được |
| Playwright | Chưa chạy |

Trước khi bắt đầu, chạy `npm run test:worker` trong `my-app-web` để có mốc integration đúng.

Sau mỗi đợt, chạy các lệnh trong mục **Kiểm tra thay đổi** của `AGENTS.md`, `npm test` và `npm run test:worker`. Dùng kho tạm qua `BANGVIEC_MEMORY_FILE`. Sau đợt 1, chạy thêm một thẻ thật ở chế độ Native và xác nhận thẻ tới Chờ duyệt.

## Thứ tự phụ thuộc

- W3 viết trước để thấy lỗi, rồi sửa W1 và W2.
- W12 làm trước hoặc cùng W11, để lượt đã có báo cáo không bị đóng thành Failed.
- W4 và W10 hoàn tất trước khi mở W9.
