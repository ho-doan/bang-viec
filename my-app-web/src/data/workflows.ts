import type { CardWorkflowStep, WorkflowTemplate } from '@/types/kanban';

export const DEFAULT_WORKFLOWS: WorkflowTemplate[] = [
  {
    id: 'wf_feature',
    name: 'Triển khai tính năng mới',
    description:
      'Luồng chuẩn cho task code tính năng: phân tích phạm vi, thiết kế, code, kiểm tra chất lượng, test, tạo PR và chờ duyệt.',
    accentColor: '#2557D6',
    steps: [
      {
        id: 'st_feat_1',
        title: 'Phân tích yêu cầu & phạm vi ảnh hưởng',
        stage: 'prep',
        tool: 'claude / codex',
        doneGate: 'Liệt kê rõ file cần sửa, API/schema liên quan và edge case',
      },
      {
        id: 'st_feat_2',
        title: 'Thiết kế contract dữ liệu, API & giao diện',
        stage: 'prep',
        tool: 'TypeScript / spec',
        doneGate: 'Thống nhất kiểu dữ liệu, trạng thái lỗi và loading',
      },
      {
        id: 'st_feat_3',
        title: 'Triển khai code theo module gọn gàng',
        stage: 'code',
        tool: 'codex / cursor / antigravity',
        doneGate: 'Hoàn tất logic, không hardcode secret, tái sử dụng component chung',
      },
      {
        id: 'st_feat_4',
        title: 'Chạy lint, typecheck & build',
        stage: 'check',
        tool: 'tsc / eslint / npm run build',
        doneGate: 'Exit code 0, không phát sinh lỗi TypeScript hoặc build',
      },
      {
        id: 'st_feat_5',
        title: 'Viết & chạy unit / integration test',
        stage: 'check',
        tool: 'vitest / jest / playwright',
        doneGate: 'Test case luồng chính và lỗi biên đều pass',
      },
      {
        id: 'st_feat_6',
        title: 'Tự review diff & kiểm tra lại trên trình duyệt',
        stage: 'check',
        tool: 'git diff / dev server',
        doneGate: 'Không sót debug log, không sửa ngoài phạm vi task',
      },
      {
        id: 'st_feat_7',
        title: 'Tạo PR, tóm tắt kết quả & chuyển Chờ duyệt',
        stage: 'ship',
        tool: 'git / gh pr / BảngViệc',
        doneGate: 'Đính kèm link PR hoặc tóm tắt thay đổi và bằng chứng test',
      },
    ],
  },
  {
    id: 'wf_bugfix',
    name: 'Sửa lỗi (Fix Bug)',
    description:
      'Quy trình tìm đúng nguyên nhân gốc, sửa tối thiểu, thêm test chống tái phát và xác minh hồi quy trước khi đóng ticket.',
    accentColor: '#DC2626',
    steps: [
      {
        id: 'st_bug_1',
        title: 'Tái hiện lỗi theo đúng bước người dùng gặp',
        stage: 'prep',
        tool: 'log / dev server / curl',
        doneGate: 'Ghi nhận điều kiện tái hiện và lỗi thực tế',
      },
      {
        id: 'st_bug_2',
        title: 'Khoanh vùng & xác định root cause',
        stage: 'prep',
        tool: 'grep / git blame / debugger',
        doneGate: 'Chỉ ra chính xác dòng/logic gây lỗi',
      },
      {
        id: 'st_bug_3',
        title: 'Sửa code tối thiểu đúng nguyên nhân',
        stage: 'code',
        tool: 'codex / cursor / claude',
        doneGate: 'Patch gọn, không refactor lan man ngoài lỗi',
      },
      {
        id: 'st_bug_4',
        title: 'Bổ sung test chống tái phát lỗi',
        stage: 'check',
        tool: 'vitest / playwright',
        doneGate: 'Test fail trước khi fix và pass sau khi fix',
      },
      {
        id: 'st_bug_5',
        title: 'Chạy lint, typecheck, build & test hồi quy',
        stage: 'check',
        tool: 'tsc / npm run build / test',
        doneGate: 'Không làm hỏng chức năng lân cận',
      },
      {
        id: 'st_bug_6',
        title: 'Tạo PR kèm bằng chứng đã fix',
        stage: 'ship',
        tool: 'git / gh pr / BảngViệc',
        doneGate: 'Có nguyên nhân gốc, cách sửa và kết quả xác minh',
      },
    ],
  },
  {
    id: 'wf_refactor',
    name: 'Refactor & Tối ưu hiệu năng',
    description:
      'Đo đạc trước khi sửa, tách module giữ nguyên hành vi và xác minh hiệu năng sau khi thay đổi.',
    accentColor: '#4F46E5',
    steps: [
      {
        id: 'st_ref_1',
        title: 'Đo hiện trạng & khoá hành vi cũ bằng test',
        stage: 'prep',
        tool: 'profiler / baseline test',
        doneGate: 'Có số liệu hoặc test nền để đối chiếu trước/sau',
      },
      {
        id: 'st_ref_2',
        title: 'Tái cấu trúc & tối ưu mã nguồn',
        stage: 'code',
        tool: 'codex / claude / antigravity',
        doneGate: 'Code sạch, dễ bảo trì, giữ nguyên public contract',
      },
      {
        id: 'st_ref_3',
        title: 'Kiểm tra tương thích ngược & dọn code thừa',
        stage: 'check',
        tool: 'git diff / grep',
        doneGate: 'Không còn import/dead code dư thừa',
      },
      {
        id: 'st_ref_4',
        title: 'Chạy full lint, test & build',
        stage: 'check',
        tool: 'tsc / eslint / npm run build',
        doneGate: 'Toàn bộ kiểm tra tự động pass',
      },
      {
        id: 'st_ref_5',
        title: 'Đối chiếu số liệu sau tối ưu & mở PR',
        stage: 'ship',
        tool: 'git / gh pr',
        doneGate: 'Đính kèm bảng so sánh trước/sau và chờ duyệt',
      },
    ],
  },
  {
    id: 'wf_hotfix',
    name: 'Hotfix khẩn cấp',
    description:
      'Luồng rút gọn cho sự cố nghiêm trọng: vá nhanh, smoke test mục tiêu, tạo PR khẩn và theo dõi sau phát hành.',
    accentColor: '#B45309',
    steps: [
      {
        id: 'st_hot_1',
        title: 'Xác minh mức độ ảnh hưởng & tạo nhánh hotfix',
        stage: 'prep',
        tool: 'git / logs',
        doneGate: 'Rõ phạm vi ảnh hưởng và kế hoạch rollback',
      },
      {
        id: 'st_hot_2',
        title: 'Áp dụng bản vá khẩn cấp tối thiểu',
        stage: 'code',
        tool: 'codex / claude / cursor',
        doneGate: 'Giải quyết ngay sự cố với ít thay đổi nhất',
      },
      {
        id: 'st_hot_3',
        title: 'Chạy smoke test mục tiêu & build',
        stage: 'check',
        tool: 'npm run build / curl / test',
        doneGate: 'Đường dẫn sự cố đã ổn định, build sạch',
      },
      {
        id: 'st_hot_4',
        title: 'Review nhanh & merge / phát hành bản vá',
        stage: 'ship',
        tool: 'git / gh pr',
        doneGate: 'Ghi nhận commit hash và xác nhận theo dõi sau deploy',
      },
    ],
  },
];

export function instantiateWorkflowSteps(
  template: WorkflowTemplate,
  initialStatus: CardWorkflowStep['status'] = 'pending'
): CardWorkflowStep[] {
  return template.steps.map((s) => ({
    id: s.id,
    title: s.title,
    stage: s.stage,
    tool: s.tool,
    doneGate: s.doneGate,
    status: initialStatus,
    note: '',
    updatedBy: null,
    updatedAt: null,
  }));
}

export function getWorkflowById(
  workflows: WorkflowTemplate[],
  workflowId?: string | null
): WorkflowTemplate | undefined {
  if (!workflowId) return undefined;
  return workflows.find((w) => w.id === workflowId);
}

export function inferWorkflowIdFromCard(labelNames: string[], title: string): string {
  const hay = `${labelNames.join(' ')} ${title}`.toLowerCase();
  if (hay.includes('hotfix') || hay.includes('khẩn cấp') || hay.includes('production')) {
    return 'wf_hotfix';
  }
  if (
    hay.includes('bug') ||
    hay.includes('lỗi') ||
    hay.includes('fix') ||
    hay.includes('sửa')
  ) {
    return 'wf_bugfix';
  }
  if (hay.includes('refactor') || hay.includes('tối ưu') || hay.includes('hiệu năng')) {
    return 'wf_refactor';
  }
  return 'wf_feature';
}
