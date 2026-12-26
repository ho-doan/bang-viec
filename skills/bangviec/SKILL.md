---
name: bangviec
description: Use the BảngViệc app from any project to read or update its board and calendar, work with its Agent CLI queue and workflows, or store results in project memory through MCP or the existing API.
---

# Dùng BảngViệc cho project hiện tại

BảngViệc phục vụ nhiều project. Repo chứa mã nguồn của ứng dụng cũng có bảng và bộ nhớ riêng như các project khác. Xác định project người dùng đang làm việc trước khi đọc hoặc ghi dữ liệu.

## Kết nối đúng project

1. Lấy thư mục gốc tuyệt đối của project hiện tại. Dùng endpoint BảngViệc hoặc server MCP đã được cấu hình cho project đó. Địa chỉ `localhost:3000` có thể đang phục vụ một project khác.
2. Nếu cần chạy một phiên mới, đặt `BANGVIEC_PROJECT_ROOT` thành thư mục project hiện tại và dùng một cổng đang trống. Chạy từ thư mục web của bản cài BảngViệc để server tìm được tài nguyên UI và worker. `FLOW_APP_DIR` trong ví dụ là thư mục chứa `my-app-web` và `my-flow-server`.

   ```bash
   cd "$FLOW_APP_DIR/my-app-web"
   BANGVIEC_PROJECT_ROOT="$FLOW_PROJECT_ROOT" HOST=127.0.0.1 PORT="$FLOW_PORT" npm start
   ```

3. Trỏ client MCP stdio vào binary Rust `bangviec-mcp` của bản cài BảngViệc và đặt `BANGVIEC_MCP_URL` theo cổng của project. Dùng `AGENT_BRIDGE_TOKEN` nếu phiên đó yêu cầu xác thực. Nếu MCP chưa cấu hình, dùng cùng các API HTTP của endpoint đã xác nhận.
4. Đọc `get_workspace` trước khi chọn bảng. Kiểm tra tên bảng, `projectId` và `revision`. Dùng `boardId` khi đọc Tổng quan cho bảng cụ thể.

## Dùng các luồng có sẵn

- **Bảng, Danh sách và Lịch.** Cập nhật workspace từ bản đọc mới nhất, giữ nguyên các bảng và thẻ ngoài phạm vi được yêu cầu. Lịch nhóm theo `dueDate` dạng `YYYY-MM-DD`. Việc hoàn thành và việc đến hạn là hai dữ liệu riêng.
- **Nhận việc và báo kết quả.** Khi được giao làm worker, dùng `claim_task` và giữ `cardId`, `agentId`, `runId` khi báo tiến độ, cập nhật bước hoặc hoàn tất. Chạy trên checkout của project đang làm việc. Dùng cấu hình CLI và mẫu quy trình của project thay vì suy ra từ BảngViệc đang hiển thị ở cổng mặc định.
- **Tổng quan và Bộ nhớ.** Dùng Tổng quan để xem nhóm trạng thái hiện có. Khi được yêu cầu ghi kết quả, tìm thẻ hoặc ghi chú tương ứng trước rồi cập nhật theo ID ổn định. Dùng cùng `taskId` để nối ghi chú với thẻ và lưu bằng chứng thực tế.
- **Xung đột và xác minh.** Khi gặp `409`, đọc bản mới rồi áp dụng lại thay đổi nếu còn phù hợp. Sau khi ghi, đọc lại dữ liệu từ cùng endpoint. Khi kiểm thử một thao tác ghi, dùng một phiên BảngViệc với kho tạm thay vì kho project người dùng đang làm việc.
