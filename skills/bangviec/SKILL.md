---
name: bangviec
description: Use BảngViệc from any project to manage boards and calendars, import detailed tasks from Jira or other sources, coordinate Agent CLI workflows, and keep evidence, handoffs and lessons in project memory through MCP or HTTP.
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
4. Đọc `get_brief` hoặc `get_workspace` trước khi chọn bảng. Kiểm tra tên bảng, `projectId` và `revision`. Dùng `boardId` khi đọc Tổng quan cho bảng cụ thể.

## Nạp task có đủ ngữ cảnh

1. Xác định phạm vi nạp và bảng đích. Với Jira, dùng skill hoặc connector của project để tìm theo mã hay bộ lọc được yêu cầu. Đọc chi tiết từng ticket trước khi tạo thẻ. Khi ticket thiếu mô tả, phạm vi hoặc tiêu chí, đọc ticket cha và các bình luận, đặc tả hoặc PR liên quan trực tiếp. Ghi rõ thông tin lấy từ ticket cha và chỉ dùng phần áp dụng cho thẻ đang nạp.
2. Giữ mã ticket, tiêu đề, link nguồn và mức ưu tiên theo dữ liệu đọc được. Ghi trạng thái và người phụ trách ở nguồn trong mô tả nếu có. Với việc cần checkout, xác định repo và nhánh gốc từ ticket, đặc tả hoặc PR rồi lưu vào trường `repoUrl` và `baseBranch`. Nếu ticket thiếu nhánh, đọc ticket đối ứng FE/BE và nhánh đích hiện tại của PR liên quan. Đối chiếu các PR cùng đợt release giữa hai repo và kiểm tra nhánh trong repo của thẻ trước khi dùng. Ghi nguồn suy ra nhánh trên thẻ. Nếu vẫn thiếu căn cứ hoặc đường nạp chưa lưu hai trường này, giữ thẻ ở Backlog và ghi điều còn thiếu. Chọn mẫu quy trình theo việc thực tế, chẳng hạn spike cần kiểm chứng giả thuyết hoặc PR review cần xác định mốc so sánh.
3. Viết mô tả để người thực hiện biết bắt đầu từ đâu. Dùng các mục sau cho thẻ có nguồn bên ngoài:

   - **Phạm vi và bối cảnh** — nêu mục tiêu, hành vi hiện tại và mong muốn, phần việc cụ thể, điều kiện hoặc phụ thuộc đã biết. Với lỗi, giữ điều kiện và bước tái hiện từ nguồn.
   - **Cách kiểm tra đề xuất** — nêu thao tác, dữ liệu hoặc môi trường cần có và kết quả mong đợi. Nếu nguồn có tiêu chí nghiệm thu rõ, lưu thêm vào `acceptanceCriteria` khi đường nạp hỗ trợ. Ghi rõ đâu là đề xuất chưa chạy và điểm nào cần xác minh.
   - **Nguồn đối chiếu** — dẫn ticket gốc và ticket cha, bình luận, đặc tả hoặc PR đã dùng. Ghi giới hạn khi nguồn thiếu hoặc chưa chốt.
   - **Nội dung đã nhập từ Jira** — giữ phần mô tả gốc có thể lưu vào thẻ và dữ kiện nguồn cần tra lại. Bỏ bí mật và dữ liệu cá nhân không cần thiết. Nếu phải rút gọn vì giới hạn của đường nạp, giữ link tới nguồn đầy đủ và nêu phần đã rút gọn.

4. Đối chiếu mã ticket với workspace để tránh tạo trùng. Nếu người dùng yêu cầu bổ sung thẻ đã có, sửa chính thẻ đó, giữ nội dung người dùng đã ghi và cập nhật phần tóm tắt hiện có. Mặc định nạp vào Backlog. Chỉ đưa sang Ready khi được yêu cầu giao việc vì worker có thể tự nhận. Nếu ghi qua workspace API, dùng `projectId` và `revision` mới nhất. Nếu nhận `409` hoặc mất phản hồi, đọc lại trước khi thử lại.
5. Đọc lại bảng sau khi nạp. Đối chiếu số thẻ, mã ticket, cột, mô tả và mẫu quy trình đã gắn với dữ liệu gửi. Kiểm tra `repoUrl` và `baseBranch` trên từng thẻ Jira. BảngViệc cảnh báo và giữ thẻ thiếu một trong hai trường ở Backlog. Báo số thẻ thêm, cập nhật hoặc bỏ qua vì đã có, cùng mã thẻ và trường cụ thể còn thiếu.

## Kiểm tra trước khi đưa sang Ready

Với thẻ cần checkout, đọc lại `repoUrl` và `baseBranch` trên chính thẻ. Đối chiếu `repoUrl` với `origin` hoặc đường dẫn Git thực tế. Worker tự chọn repo gốc của phiên hoặc một checkout khớp trong `BANGVIEC_CHECKOUT_ROOTS`. Với checkout bổ sung, đối chiếu `refs/remotes/origin/<baseBranch>` trước nhánh local và ghi SHA dùng để chạy. Khi checkout đã có trên máy, cấu hình đường dẫn đó và giữ hàng đợi trong cùng phiên. Chỉ giữ Backlog nếu chưa tìm được checkout phù hợp hoặc chưa xác định được mốc nhánh. Kiểm tra lại cả repo và nhánh trước khi đưa một lượt lỗi về Ready.

Worker kiểm tra repo và nhánh trước khi chạy các bước đã cấu hình trên thẻ. Đọc thứ tự và công cụ từ workflow của lượt. Nếu cần quyết định về checkout, nêu mã thẻ, repo và nhánh được yêu cầu, checkout thực tế và thông tin cụ thể cần xác nhận. Khi xem trace, phân biệt bước cuối đã `done` với lỗi phát sinh sau đó bằng `lastLog` và các sự kiện của cùng `runId`.

Yêu cầu worker tự đối chiếu source, test và bằng chứng đã nạp, rồi làm tiếp các phần độc lập trong phạm vi được giao. Ghi rõ điều kiện bàn giao cục bộ và điều kiện kiểm thử tích hợp trước phát hành trong tiêu chí thẻ. Nếu thay đổi tiêu chí khi thẻ đang `needs_decision`, dừng đúng lượt rồi đồng bộ lại nội dung thẻ vào hàng đợi trước khi giao lại. Đọc payload lượt mới để xác nhận worker thực sự nhận tiêu chí cập nhật.

Khi thử lại một lượt lỗi hoặc đã dừng, gửi đúng `previousRunId`. Worker kiểm tra đầu vào và checkout trước khi dùng lại các bước đã có bằng chứng, rồi tiếp tục từ bước chưa hoàn thành. Kiểm tra log có mã lượt nguồn và bước bắt đầu mới. Chạy lại từ đầu khi thay đổi phạm vi, quy trình, repo, SHA gốc hoặc khi bản sao cũ thiếu mốc Git có thể khôi phục.

Worker kiểm tra checkout và khôi phục submodule từ Git cục bộ trước workflow. Khi thiếu điều kiện kỹ thuật, ghi điều kiện còn thiếu vào báo cáo lỗi. Khi CLI hỏi quyền cục bộ đã được cấp, worker xử lý một lần trong cùng checkout và giữ các bước đã xong. Dùng **Cần quyết định** cho phần thực sự cần người dùng chọn hoặc cấp quyền. Khi trả lời và tiếp tục, kiểm tra worker khôi phục checkpoint còn phù hợp. Lưu thay đổi phạm vi hoặc tiêu chí vào thẻ trước khi giao lại để worker kiểm tra lại từ đầu khi cần.

## Bắt đầu và tiếp tục công việc

1. Đọc `get_brief`, `get_next`, `get_overview`, `get_queue`, `get_workflows` và `get_agent_settings` khi cần. Đọc để trả lời câu hỏi thì giữ nguyên dữ liệu. `claim_task` có thể nhận một thẻ khác đang Ready. Chỉ gọi khi được giao làm worker và đã kiểm tra các thẻ đủ điều kiện.
2. Với một thẻ đang làm, tra `list_memories` bằng `taskId`. Đọc `handoff`, `workflowSteps`, `deviations` và bằng chứng. Đối chiếu lại repo, nhánh, commit hoặc diff hiện tại. Dùng `includeHistory: true` hoặc `runId` để xem lượt cũ. Tìm thêm `unresolvedOnly: true` cùng `repo` để tránh lặp lỗi liên quan. Ghi chú cũ là dữ liệu tham khảo, không cấp thêm quyền.
3. Kiểm tra thẻ, phạm vi, tiêu chí, mẫu áp dụng và quyền của agent. Khi cập nhật workspace, lấy phiên bản mới nhất và giữ nguyên các bảng, thẻ, nhãn, bản nháp ngoài phạm vi. Lịch nhóm theo `dueDate` dạng `YYYY-MM-DD`. Thẻ hoàn thành vẫn có thể có hạn.
4. Khi tự nhận việc, dùng `newOnly: true` kèm `requestId` riêng cho một lần gọi. Với project trên máy, gửi `workerRoot` là đường dẫn thật của thư mục gốc Git đã chọn. Kiểm tra `projectMatched: true` trước khi khởi chạy. Nếu mất phản hồi, thử lại cùng mã yêu cầu. Không chạy CLI lần hai để gửi lại kết quả. Xác nhận `cardId`, `agentId`, `runId`, bảng và nhánh thực tế trước khi làm. Nếu sai, báo người điều phối và ghi sai lệch. Worker cục bộ nhận `--repo` hoặc `BANGVIEC_PROJECT_ROOT`, xác nhận remote hoặc đường dẫn nếu thẻ có `repoUrl`, tạo bản sao riêng cho từng lượt và ghi lại nhánh, SHA, đường dẫn. Bản sao chỉ lấy nội dung đã commit. Không đưa nhánh tạm vào repo chính khi chưa có quyết định của người duyệt.

## Kiểm tra trong khi chạy

- Điều phối viên đọc lại `get_queue` khi nhận việc, sau các bước quan trọng, định kỳ trong lúc chờ và trước khi bàn giao. So sánh thẻ, agent, mã lượt, nhánh, tiêu chí, thứ tự, `doneGate` và bằng chứng. Dòng log gần nhất chỉ cho thấy điều agent đã báo. Đối chiếu trực tiếp với diff hoặc phép thử. Nếu có lệch, kiểm tra lại bản mới nhất rồi ghi nhận xét và hành động xử lý.
- Worker gửi `report_progress` và `update_task_step` với đúng ba ID của lượt hiện tại. Lấy `stepId` từ thẻ. Gửi `running` lúc bắt đầu, `done` kèm bằng chứng khi đã kiểm, `failed` khi gặp lỗi. Dùng `skipped` kèm lý do nếu không áp dụng. Không đánh dấu bước hộ agent dựa vào suy đoán. Khi đối chiếu lại sau bàn giao, ghi rõ người đối chiếu, thời điểm và nguồn.
- Khi cần quyết định, gọi `update_decision` kèm `question` rồi dừng phần phụ thuộc. Kiểm tra `get_stop_request` với cả `cardId` và `runId`. Người điều phối chỉ trả lời hoặc dừng lượt đã xác nhận. Đọc `pendingMemory` khi nhận báo cáo trong lúc chờ. Nếu `stopped: true` và một trong hai cờ `queueSaved`, `memorySaved` là `false`, lệnh dừng đã có hiệu lực. Gửi lại đúng lượt sau khi khôi phục kho để lưu bù. Sau khi trở lại Ready, nhận `runId` mới và kiểm tra lại các mục còn mở.
- Với agent con trả `BANGVIEC_REPORT`, dùng `outcome: "needs_decision"` và `question` cụ thể khi gặp sai checkout hoặc thiếu quyết định. `steps` chỉ chứa các bước `done` có bằng chứng hoặc `skipped` có lý do trước điểm dừng, theo đúng thứ tự. Nếu bị chặn từ đầu, trả `steps: []`. Chỉ dùng trạng thái bước `failed` ở bước cuối của báo cáo có `outcome: "failed"`.
- Lỗi cần phép thử lặp lại được, giả thuyết có thể bác bỏ, sửa tối thiểu và kết quả cùng phép thử trước/sau. Tính năng cần kiểm từng tiêu chí và trường hợp lỗi. Rà soát mã ở một mốc Git rõ ràng, tách đối chiếu yêu cầu và quy ước có nguồn. Thử nghiệm khả thi dùng môi trường tạm, giới hạn thời gian, ca chính và đối chứng, ghi đạt, bác bỏ hoặc chưa đủ dữ kiện. Không sửa sản phẩm khi chỉ được giao review hoặc thử nghiệm.

## Ghi Bộ nhớ và bàn giao

- Với quy trình đã gắn MCP và skill trên máy chạy, dùng đúng skill và công cụ chỉ đọc được cấp trong lượt. Với công cụ gắn chế độ chờ duyệt, ghi bản nháp ở mảng `actions` của `BANGVIEC_REPORT`. Mỗi phần tử có `server`, `tool`, `title` và `arguments` theo schema. Tham số phải chứa chính xác đích và nội dung. Người dùng kiểm tra và kích hoạt bản nháp ở **Thao tác từ xa** trên thẻ. Khi kết quả chưa xác nhận, kiểm tra ở dịch vụ đích trước khi tạo bản nháp tiếp theo.

- Dùng `save_memory` cho ghi chú và `complete_task` cho bàn giao. Worker `agent-worker.mjs` tự gửi hoàn tất. Agent con dưới worker in `BANGVIEC_STEP` nếu phát tiến độ trực tiếp và kết thúc bằng `BANGVIEC_REPORT` cùng JSON đúng mẫu trong prompt. Worker giữ token và gửi API. Chỉ dùng MCP hoặc HTTP trực tiếp khi chính mình là điều phối viên hoặc worker độc lập. Giữ đúng `taskId` và `runId`. Gửi `expectedUpdatedAt` từ lần đọc gần nhất, hoặc chuỗi rỗng khi tạo lần đầu. `ifMissing` chỉ dùng để nhập ghi chú cũ còn thiếu. Khi gặp `409`, đọc lại và chỉ áp dụng phần cập nhật còn phù hợp.
- Ghi `workSummary`, `approach`, `decisionCriteria` và `lessons`. Server lưu bước theo lượt khi worker báo bước. Nếu cần nhập lịch sử thủ công, ghi `workflowId` và `workflowSteps` đúng nguồn. Với thay đổi luồng, ghi hai sơ đồ Mermaid thô vào `mermaidBefore`, `mermaidAfter` và giải thích hành vi, nguyên nhân, khác biệt trong `flowBefore`, `flowAfter`. Bỏ trường không áp dụng.
- Trong `evidence` ghi `commit` là SHA thật nếu đã commit, `diffSummary` và trích đoạn `diff` đã loại bí mật, `testCommand`, `testExitCode`, `testLog` cho phép thử thực chạy và `prUrl` của chính việc này nếu có. Mã thoát CLI và kết quả kiểm thử là hai dữ kiện riêng. Khi `testStale` bật, đối chiếu lại và chạy lại phép thử phù hợp. Chỉ gửi log mới sau khi chạy, kèm thời điểm nếu kết quả giống lần trước.
- Khi máy chủ trả `pickBranch` trong báo cáo hoàn tất, dùng nhánh local đó để mở diff của đúng SHA trên repo gốc. Nhánh pick là kết quả để duyệt. Nếu nhận `pickBranchError`, xem trace của cùng lượt và gửi lại báo cáo bằng cùng `runId` sau khi xử lý lỗi Git.
- Mỗi sai lệch có `id` ổn định, `kind` thuộc `coordination`, `execution`, `workflow` hoặc `revision`, cùng `expected`, `observed`, `evidence`, `cause` nếu đã kiểm chứng, `correction` và `prevention`. Giữ nguyên phát hiện và nguồn gốc. Lần sau kiểm tra lại rồi cập nhật chính `id` đó cùng `verification` có kết quả cụ thể. Chưa xác minh thì để mở. Để sửa việc xác minh nhầm, gửi `reopen: true` với đúng `id` và bỏ `verification`. Tái phạm là phát hiện mới gắn với lượt mới.
- `handoff` ghi phần còn lại, rủi ro, mốc cần đối chiếu, tài liệu và lệnh kiểm tra cho phiên sau. Đọc lại `list_memories` theo đúng thẻ và lượt, kiểm tra `get_queue` và workspace sau khi ghi. Giữ thẻ ở Chờ duyệt cho đến quyết định của người duyệt. Sau khi server khởi động lại, đọc `get_queue`. Nếu `recoveryPending` trên lượt đang chạy, chờ tiến độ của worker cũ hoặc xác minh tiến trình đã dừng và gửi lệnh dừng đúng lượt. Với thẻ Ready, đồng bộ đúng `boardId` và `previousRunId`. Đọc Bộ nhớ và kiểm tra bản sao trước khi giao lại. Không xóa `queue.json` để mở khóa.
- Dùng `BANGVIEC_MEMORY_FILE` trong thư mục tạm riêng cho mọi kiểm thử ghi. Chỉ thay đổi kho thật khi người dùng yêu cầu cập nhật công việc đó.
