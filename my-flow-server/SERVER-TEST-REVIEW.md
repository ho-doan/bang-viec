# Rà soát kiểm thử server Rust/Axum

Bạn là người rà soát kế hoạch kiểm thử cho một server Rust/Axum quản lý hàng đợi công việc và lưu ghi chú JSON cục bộ. Hãy đọc các quy tắc và kịch bản dưới đây. Xác nhận bộ kịch bản đã bao phủ các hành vi rủi ro cao chưa. Nếu còn thiếu, liệt kê từng kịch bản bổ sung theo thứ tự ưu tiên và nêu đầu vào, kết quả kỳ vọng, cũng như nên kiểm ở tầng unit hay HTTP. Chỉ dựa trên mô tả dưới đây.

| Nhóm | Kịch bản cần kiểm |
| --- | --- |
| Nạp việc | Bỏ qua mục thiếu tiêu đề, chuẩn hoá nhãn và độ ưu tiên, chỉ chấp nhận link HTTP(S), giới hạn lô và phân biệt việc backlog với việc có thể claim ngay. |
| Chọn việc | Ưu tiên khớp độ phức tạp và nhãn, xử lý FIFO khi bằng điểm, trả lại lượt chạy hiện tại khi cùng agent gọi lại, hai agent đồng thời chỉ nhận được một task đang trống. |
| Đồng bộ | Đồng bộ lặp không tạo trùng, task mới nạp sống qua sync cũ đến lần client xác nhận, chỉ task Ready không được bảo vệ mới bị loại; sync không ghi đè task đang chạy. Kiểm quy tắc revision và cửa sổ event. |
| Tiến độ và hoàn tất | Tiến độ của lượt hiện tại cập nhật log; tín hiệu của lượt cũ hoặc agent khác không được thay đổi lượt đang chạy; thành công sang review, lỗi sang failed; trả agent về cuối hàng. Khi ghi ghi chú thất bại, hoàn tất có thể thử lại. |
| Dừng và yêu cầu quyết định | Stop có thể được poll; hoàn tất muộn vẫn là stopped và không giải phóng một task mới. Trả lời quyết định có hoặc không đưa task về Ready, tạo run mới khi claim lại. |
| Bước công việc | Chọn bước theo ID trước, fallback sang index hợp lệ, kiểm index âm/phân số/vượt giới hạn và giữ nguyên các bước khác. |
| Ghi chú | Đọc file JSON từ phiên bản cũ, upsert theo task ID, ghi rồi tải lại, giữ metadata theo quy tắc, tìm theo độ khớp từ khoá rồi theo thời gian, lọc repo/nhãn và giới hạn kết quả. |
| HTTP | Gửi JSON lỗi hoặc thiếu trường; xử lý 400/404, kiểm Bearer token và header truy vết trên cả kết quả thành công lẫn lỗi; giữ kiểu dữ liệu và tên trường camelCase. |

Trả lời bằng tiếng Việt trong tối đa 450 từ. Đặt dòng BANGVIEC_AUDIT_START trước câu trả lời và BANGVIEC_AUDIT_END sau câu trả lời để lệnh kiểm thử nhận diện khi đã nhận đủ nội dung.
