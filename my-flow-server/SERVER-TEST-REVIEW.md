# Rà soát kiểm thử server Rust/Axum

Bạn là người rà soát kế hoạch kiểm thử cho một server Rust/Axum quản lý hàng đợi công việc và lưu ghi chú JSON cục bộ. Hãy đọc các quy tắc và kịch bản dưới đây. Xác nhận bộ kịch bản đã bao phủ các hành vi rủi ro cao chưa. Nếu còn thiếu, liệt kê từng kịch bản bổ sung theo thứ tự ưu tiên và nêu đầu vào, kết quả kỳ vọng, cũng như nên kiểm ở tầng unit hay HTTP. Phân biệt điều tài liệu xác nhận với đề xuất áp dụng cho dự án. Dựa trên các kịch bản đã liệt kê khi xác định ca còn thiếu.

| Nhóm | Các kịch bản đã có |
| --- | --- |
| Nạp việc | Bỏ qua mục thiếu tiêu đề, chuẩn hoá nhãn và độ ưu tiên, chỉ chấp nhận link HTTP(S), giới hạn lô và phân biệt việc backlog với việc có thể claim ngay. |
| Chọn việc | Ưu tiên khớp độ phức tạp và nhãn, xử lý FIFO khi bằng điểm, trả lại lượt chạy hiện tại khi cùng agent gọi lại. Có ca hai agent tranh một task và 50 agent tranh 10 task. |
| Đồng bộ | Đồng bộ lặp không tạo trùng, task mới nạp sống qua sync cũ đến lần client xác nhận, chỉ task Ready không được bảo vệ mới bị loại; sync không ghi đè task đang chạy. Kiểm revision, cửa sổ event và sync cũ chạy đồng thời với complete. |
| Tiến độ và hoàn tất | Tiến độ của lượt hiện tại cập nhật log; tín hiệu của lượt cũ hoặc agent khác không được thay đổi lượt đang chạy; thành công sang review, lỗi sang failed; trả agent về cuối hàng. Khi ghi ghi chú thất bại, hoàn tất có thể thử lại. |
| Dừng và yêu cầu quyết định | Stop có thể được poll; hoàn tất muộn vẫn là stopped và không giải phóng một task mới. Trả lời quyết định có hoặc không đưa task về Ready, tạo run mới khi claim lại. |
| Bước công việc | Chọn bước theo ID trước, fallback sang index hợp lệ, kiểm index âm/phân số/vượt giới hạn và giữ nguyên các bước khác. |
| Ghi chú | Đọc file JSON từ phiên bản cũ, upsert theo task ID, ghi rồi tải lại, giữ metadata theo quy tắc, tìm theo độ khớp từ khoá rồi theo thời gian, lọc repo/nhãn và giới hạn kết quả. Có ca upsert đồng thời, giữ nguyên file JSON lỗi và thử lại sau khi sửa file. |
| HTTP | Gửi JSON lỗi hoặc thiếu trường; xử lý 400/404, kiểm Bearer token và header truy vết trên cả kết quả thành công lẫn lỗi; giữ kiểu dữ liệu và tên trường camelCase. |

## Nguồn khởi điểm

Tìm thêm nguồn sơ cấp nếu các tài liệu dưới đây chưa đủ. Mở từng trang bạn định trích dẫn, đọc đúng mục liên quan và giải thích tài liệu hỗ trợ đề xuất nào. Quy tắc FIFO, revision và quyền sửa task là quy tắc của ứng dụng. Khi đề xuất ca cho các quy tắc đó, hãy nêu giả định và dẫn nguồn cho phương pháp kiểm thử, nếu có.

- [Axum, ví dụ kiểm thử Router](https://github.com/tokio-rs/axum/blob/main/examples/testing/src/main.rs) và [Tokio Barrier](https://docs.rs/tokio/latest/tokio/sync/struct.Barrier.html) cho cách kiểm tranh chấp và kiểm HTTP in-process.
- [tempfile, NamedTempFile::persist](https://docs.rs/tempfile/latest/tempfile/struct.NamedTempFile.html#method.persist) cho các ca thay file và lỗi ghi. Phân biệt thay file nguyên tử với độ bền sau mất điện.
- [Serde, thuộc tính field](https://serde.rs/field-attrs.html) cho ca tương thích dữ liệu và tên trường JSON.
- [RFC 9110, xác thực HTTP](https://www.rfc-editor.org/rfc/rfc9110.html#name-http-authentication) và [RFC 6750, phản hồi lỗi Bearer](https://www.rfc-editor.org/rfc/rfc6750.html#section-3) cho ca phản hồi HTTP. Nêu phạm vi áp dụng của tài liệu khi server chỉ dùng token dùng chung.

Trả lời bằng tiếng Việt trong tối đa 450 từ. Coi từng ca trong bảng là đã có. Chỉ đề xuất ca chưa có hoặc biến thể rủi ro đáng kể, và giải thích biến thể khác ca hiện có ở điểm nào. Với mỗi ca, nêu ưu tiên, đầu vào, kết quả kỳ vọng, tầng kiểm thử và dẫn nguồn ngay cạnh nhận định.
