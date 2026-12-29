import type { CardWorkflowStep, WorkspaceState } from '@/types/kanban';
import { DEFAULT_WORKFLOWS, instantiateWorkflowSteps } from '@/data/workflows';

const SEED_BASE_MS = Date.parse('2026-12-26T14:00:00.000Z');

function offsetDateISO(offsetDays: number): string {
  const d = new Date(SEED_BASE_MS + offsetDays * 86400000);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function buildSteps(
  wfId: string,
  overrides: Record<number, { status: CardWorkflowStep['status']; note?: string; updatedBy?: string; evidence?: string }> = {}
): CardWorkflowStep[] {
  const wf = DEFAULT_WORKFLOWS.find((w) => w.id === wfId);
  if (!wf) return [];
  return instantiateWorkflowSteps(wf).map((s, idx) => {
    const ov = overrides[idx];
    return ov
      ? {
          ...s,
          status: ov.status,
          note: ov.note ?? '',
          evidence: ov.evidence ?? (ov.status === 'done' ? `docs/${wfId}-step-${idx + 1}.md` : ''),
          updatedBy: ov.updatedBy ?? null,
          updatedAt: nowMinusHours(2),
        }
      : s;
  });
}

function nowMinusHours(hours: number): string {
  return new Date(SEED_BASE_MS - hours * 3600000).toISOString();
}

export function createSeedWorkspace(): WorkspaceState {
  const members = [
    {
      id: 'm_ha',
      name: 'Nguyễn Thu Hà',
      role: 'Điều phối dự án',
      avatarUrl: '/images/avatar_thu_ha.jpg',
      initials: 'TH',
      tone: '#334155',
    },
    {
      id: 'm_anh',
      name: 'Trần Minh Anh',
      role: 'Thiết kế sản phẩm',
      avatarUrl: '/images/avatar_minh_anh.jpg',
      initials: 'MA',
      tone: '#1D4ED8',
    },
    {
      id: 'm_bao',
      name: 'Lê Quốc Bảo',
      role: 'Kỹ sư Backend',
      avatarUrl: '/images/avatar_quoc_bao.jpg',
      initials: 'QB',
      tone: '#0F766E',
    },
    {
      id: 'm_huy',
      name: 'Phạm Gia Huy',
      role: 'Kỹ sư Frontend',
      avatarUrl: '/images/avatar_gia_huy.jpg',
      initials: 'GH',
      tone: '#4338CA',
    },
  ];

  const board1Id = 'b_product_v2';
  const board2Id = 'b_marketing_q1';

  return {
    version: 2,
    activeBoardId: board1Id,
    members,
    boards: [
      {
        id: board1Id,
        title: 'Nền tảng BảngViệc v2',
        description:
          'Nhận yêu cầu & ticket Jira, chuyển sang Ready để hàng đợi CLI Agent (Codex, Claude, Antigravity, Kiro, Cursor) tự động nhận việc.',
        theme: 'neutral',
        starred: true,
        createdAt: nowMinusHours(240),
        updatedAt: nowMinusHours(1),
        labels: [
          { id: 'l_ui', name: 'Giao diện', color: '#2557D6' },
          { id: 'l_be', name: 'Backend', color: '#0D9488' },
          { id: 'l_qa', name: 'Kiểm thử', color: '#D97706' },
          { id: 'l_bug', name: 'Lỗi cần sửa', color: '#DC2626' },
          { id: 'l_doc', name: 'Tài liệu', color: '#475569' },
          { id: 'l_perf', name: 'Hiệu năng', color: '#4F46E5' },
        ],
        columns: [
          {
            id: 'c_backlog',
            title: 'Backlog / Jira',
            role: 'backlog',
            wipLimit: null,
            cardIds: ['t_101', 't_102', 't_103'],
          },
          {
            id: 'c_todo',
            title: 'Sẵn sàng (Ready)',
            role: 'ready',
            wipLimit: null,
            cardIds: ['t_104', 't_105'],
          },
          {
            id: 'c_doing',
            title: 'Đang xử lý',
            role: 'running',
            wipLimit: 3,
            cardIds: [],
          },
          {
            id: 'c_review',
            title: 'Chờ duyệt',
            role: 'review',
            wipLimit: null,
            cardIds: ['t_108'],
          },
          {
            id: 'c_done',
            title: 'Hoàn thành',
            role: 'done',
            wipLimit: null,
            cardIds: ['t_109', 't_110'],
          },
        ],
        cards: {
          t_101: {
            id: 't_101',
            columnId: 'c_backlog',
            ticketKey: 'BV-101',
            source: 'jira',
            title: 'Tổng hợp phản hồi từ đợt thử nghiệm nội bộ',
            description:
              'Gom nhóm toàn bộ góp ý của 18 thành viên sau 2 tuần dùng thử bản beta, sắp xếp theo mức độ ảnh hưởng đến trải nghiệm người dùng.',
            priority: 'low',
            complexity: 'trivial',
            labelIds: ['l_doc'],
            assigneeIds: ['m_ha'],
            dueDate: offsetDateISO(9),
            completed: false,
            coverColor: null,
            checklist: [
              { id: 'ck_1', text: 'Xuất bảng ghi nhận từ biểu mẫu khảo sát', done: true },
              { id: 'ck_2', text: 'Phân loại theo lỗi giao diện / logic / hiệu năng', done: false },
            ],
            comments: [],
            activities: [
              {
                id: 'ac_1',
                authorId: 'm_ha',
                text: 'đã nhập ticket BV-101 từ Jira',
                createdAt: nowMinusHours(72),
              },
            ],
            agentStatus: 'idle',
            assignedAgentId: null,
            agentLogs: [],
            createdAt: nowMinusHours(72),
            updatedAt: nowMinusHours(36),
          },
          t_102: {
            id: 't_102',
            columnId: 'c_backlog',
            ticketKey: 'BV-102',
            source: 'jira',
            title: 'Hỗ trợ xuất báo cáo tuần dưới dạng CSV',
            description:
              'Cho phép quản lý dự án tải danh sách công việc theo bộ lọc hiện tại kèm mã ticket, trạng thái và hạn hoàn thành.',
            priority: 'medium',
            complexity: 'medium',
            labelIds: ['l_be', 'l_ui'],
            assigneeIds: ['m_bao'],
            dueDate: offsetDateISO(12),
            completed: false,
            coverColor: null,
            checklist: [],
            comments: [],
            activities: [
              {
                id: 'ac_2',
                authorId: 'm_bao',
                text: 'đã tạo thẻ này',
                createdAt: nowMinusHours(64),
              },
            ],
            agentStatus: 'idle',
            assignedAgentId: null,
            agentLogs: [],
            workflowId: 'wf_feature',
            workflowSteps: buildSteps('wf_feature'),
            createdAt: nowMinusHours(64),
            updatedAt: nowMinusHours(64),
          },
          t_103: {
            id: 't_103',
            columnId: 'c_backlog',
            ticketKey: 'BV-103',
            source: 'manual',
            title: 'Thêm phím tắt di chuyển nhanh thẻ sang Ready',
            description:
              'Cho phép nhấn phím R khi mở thẻ để chuyển ngay vào hàng đợi Ready cho CLI Agent nhận việc.',
            priority: 'low',
            complexity: 'simple',
            labelIds: ['l_ui'],
            assigneeIds: ['m_huy'],
            dueDate: null,
            completed: false,
            coverColor: null,
            checklist: [],
            comments: [],
            activities: [
              {
                id: 'ac_3',
                authorId: 'm_huy',
                text: 'đã tạo thẻ này',
                createdAt: nowMinusHours(48),
              },
            ],
            agentStatus: 'idle',
            assignedAgentId: null,
            agentLogs: [],
            createdAt: nowMinusHours(48),
            updatedAt: nowMinusHours(48),
          },
          t_104: {
            id: 't_104',
            columnId: 'c_todo',
            ticketKey: 'BV-104',
            source: 'jira',
            title: 'Sửa lỗi lệch bố cục modal trên Safari di động',
            description:
              'Khi bàn phím ảo bật lên trong hộp thoại chi tiết thẻ, nút lưu ở chân trang bị che mất trên iOS 18. Chuyển sang max-h-[90dvh] và kiểm tra cuộn.',
            repoUrl: 'github.com/team/bangviec',
            baseBranch: 'main',
            taskBranch: 'task/bv-104-modal-safari-ios',
            acceptanceCriteria:
              '- Modal không bị cắt nút lưu khi bàn phím ảo bật trên iOS Safari.\n- Cuộn nội dung mượt trên màn hình 375px.\n- npm run build & tsc pass.',
            priority: 'urgent',
            complexity: 'medium',
            labelIds: ['l_bug', 'l_ui'],
            assigneeIds: ['m_huy'],
            dueDate: offsetDateISO(-1),
            completed: false,
            coverColor: '#B91C1C',
            checklist: [
              { id: 'ck_4', text: 'Tái hiện lỗi trên iPhone Safari', done: true },
              { id: 'ck_5', text: 'Cập nhật chiều cao modal theo dvh', done: false },
            ],
            comments: [
              {
                id: 'cm_1',
                authorId: 'm_ha',
                text: 'Đã chuyển sang Ready để Cursor Agent hoặc Antigravity nhận xử lý.',
                createdAt: nowMinusHours(2),
              },
            ],
            activities: [
              {
                id: 'ac_4',
                authorId: 'm_ha',
                text: 'đã đưa vào hàng đợi Sẵn sàng (Ready)',
                createdAt: nowMinusHours(2),
              },
            ],
            agentStatus: 'needs_decision',
            assignedAgentId: 'cursor',
            currentRunId: 'run_bv104_a1',
            decisionQuestion:
              'Trên iOS 18 Safari, bạn muốn giữ header modal cố định (sticky) hay cho cuộn cả header để thêm không gian nhập liệu?',
            revisionCount: 0,
            agentLogs: [
              {
                id: 'lg_1',
                taskId: 't_104',
                runId: 'run_bv104_a1',
                text: 'Đã tái hiện trên iOS 18 Safari; tạm dừng chờ người điều phối chọn bố cục header.',
                createdAt: nowMinusHours(1),
              },
            ],
            workflowId: 'wf_bugfix',
            workflowSteps: buildSteps('wf_bugfix', {
              0: {
                status: 'done',
                note: 'Đã tái hiện trên iOS 18 Safari khi bàn phím bật lên.',
                updatedBy: 'claude',
              },
              1: {
                status: 'done',
                note: 'Do CardModal dùng max-h-[90vh] thay vì 90dvh.',
                updatedBy: 'claude',
              },
            }),
            createdAt: nowMinusHours(30),
            updatedAt: nowMinusHours(1),
          },
          t_105: {
            id: 't_105',
            columnId: 'c_todo',
            ticketKey: 'BV-105',
            source: 'jira',
            title: 'Bổ sung unit test cho API claim & complete hàng đợi',
            description:
              'Kiểm tra kịch bản hai agent cùng claim một thời điểm không bị trùng ticket, và agent tự quay lại cuối hàng đợi khi complete.',
            priority: 'high',
            complexity: 'complex',
            labelIds: ['l_be', 'l_qa'],
            assigneeIds: ['m_bao'],
            dueDate: offsetDateISO(2),
            completed: false,
            coverColor: '#0F766E',
            checklist: [
              { id: 'ck_7', text: 'Viết test chống claim trùng ticket', done: false },
              { id: 'ck_8', text: 'Viết test tự động re-queue FIFO', done: false },
            ],
            comments: [],
            activities: [
              {
                id: 'ac_5',
                authorId: 'm_bao',
                text: 'đã đưa vào hàng đợi Sẵn sàng (Ready)',
                createdAt: nowMinusHours(1),
              },
            ],
            agentStatus: 'queued',
            assignedAgentId: null,
            agentLogs: [
              {
                id: 'lg_2',
                text: 'Đang chờ Agent CLI ưu tiên nhãn Backend / Kiểm thử.',
                createdAt: nowMinusHours(1),
              },
            ],
            workflowId: 'wf_feature',
            workflowSteps: buildSteps('wf_feature', {
              0: { status: 'done', note: 'Đã liệt kê 2 kịch bản race-condition.', updatedBy: 'codex' },
            }),
            createdAt: nowMinusHours(28),
            updatedAt: nowMinusHours(1),
          },
          t_108: {
            id: 't_108',
            columnId: 'c_review',
            ticketKey: 'BV-108',
            source: 'manual',
            title: 'Biên soạn tài liệu hướng dẫn quy trình Sprint & Agent',
            description:
              'Hướng dẫn cách nhập ticket Jira, chuyển sang Ready và chạy worker scripts/agent-worker.mjs cho các CLI cục bộ.',
            priority: 'medium',
            complexity: 'simple',
            labelIds: ['l_doc', 'l_qa'],
            assigneeIds: ['m_ha'],
            dueDate: offsetDateISO(1),
            completed: false,
            coverColor: '#B45309',
            checklist: [
              { id: 'ck_14', text: 'Viết hướng dẫn chia cột chuẩn', done: true },
              { id: 'ck_15', text: 'Bổ sung ví dụ lệnh chạy agent-worker.mjs', done: true },
            ],
            comments: [],
            activities: [
              {
                id: 'ac_8',
                authorId: 'm_ha',
                text: 'đã chuyển thẻ sang Chờ duyệt',
                createdAt: nowMinusHours(4),
              },
            ],
            agentStatus: 'review',
            assignedAgentId: 'claude',
            repoUrl: 'github.com/team/bangviec',
            baseBranch: 'main',
            taskBranch: 'task/bv-108-agent-docs',
            acceptanceCriteria:
              '- Có hướng dẫn từng cột Kanban và vai trò Ready -> Running -> Review.\n- Có lệnh chạy scripts/agent-worker.mjs đầy đủ flag.\n- Build tài liệu không lỗi.',
            currentRunId: 'run_bv108_b2',
            agentSummary: 'Đã hoàn tất bản nháp hướng dẫn quy trình Ready -> Running -> Review.',
            evidence: {
              prUrl: 'https://github.com/team/bangviec/pull/48',
              diffSummary: '2 files changed (+164 / -12): README.md, src/pages/about.astro',
              testLog: 'tsc --noEmit: 0 errors · astro build: succeeded in 2.1s',
            },
            revisionCount: 0,
            agentLogs: [
              {
                id: 'lg_3',
                taskId: 't_108',
                runId: 'run_bv108_b2',
                text: 'Claude Code hoàn tất công việc, nộp bằng chứng và quay lại cuối hàng đợi.',
                createdAt: nowMinusHours(4),
              },
            ],
            workflowId: 'wf_feature',
            workflowSteps: buildSteps('wf_feature', {
              0: { status: 'done', updatedBy: 'claude' },
              1: { status: 'done', updatedBy: 'claude' },
              2: { status: 'done', updatedBy: 'claude' },
              3: { status: 'done', note: 'tsc & build pass (0 lỗi).', updatedBy: 'claude' },
              4: { status: 'skipped', note: 'Task tài liệu không cần unit test.', updatedBy: 'claude' },
              5: { status: 'done', updatedBy: 'claude' },
              6: { status: 'done', note: 'Đã chuyển Chờ duyệt.', updatedBy: 'claude' },
              7: { status: 'done', note: 'Đã bàn giao hướng dẫn.', updatedBy: 'claude' },
              8: { status: 'done', note: 'Đã đọc lại bản bàn giao.', updatedBy: 'claude' },
            }),
            createdAt: nowMinusHours(52),
            updatedAt: nowMinusHours(4),
          },
          t_109: {
            id: 't_109',
            columnId: 'c_done',
            ticketKey: 'BV-109',
            source: 'manual',
            title: 'Thiết kế lại bộ font tiếng Việt & chế độ sáng / tối',
            description:
              'Áp dụng cặp font Plus Jakarta Sans & Be Vietnam Pro giúp hiển thị dấu tiếng Việt sắc nét và độ tương phản đạt WCAG AA.',
            priority: 'medium',
            labelIds: ['l_ui'],
            assigneeIds: ['m_anh'],
            dueDate: offsetDateISO(-2),
            completed: true,
            coverColor: null,
            checklist: [],
            comments: [],
            activities: [
              {
                id: 'ac_9',
                authorId: 'm_anh',
                text: 'đã đánh dấu hoàn thành công việc',
                createdAt: nowMinusHours(22),
              },
            ],
            agentStatus: 'review',
            assignedAgentId: 'antigravity',
            evidence: {
              prUrl: 'https://github.com/team/bangviec/pull/41',
              diffSummary: '6 files +124/-48',
              testLog: 'contrast WCAG AA pass · build OK',
            },
            memory: {
              id: 'mem_t_109',
              taskId: 't_109',
              runId: 'run_bv109_m1',
              ticketKey: 'BV-109',
              title: 'Thiết kế lại bộ font tiếng Việt & chế độ sáng / tối',
              repoUrl: 'github.com/team/bangviec',
              taskBranch: 'task/bv-109-font-theme-vi',
              labels: ['Giao diện'],
              agentId: 'antigravity',
              approach:
                'Chuyển font tiêu đề sang Plus Jakarta Sans, nội dung sang Be Vietnam Pro và chuẩn hoá cặp màu light/dark theo token Tailwind.',
              decisionCriteria:
                'Font cũ bị lệch dấu tiếng Việt khi hiển thị đậm; chữ phụ ở dark mode chưa đạt tương phản WCAG AA (>= 4.5:1).',
              flowBefore:
                'Dùng font mặc định hệ thống, màu dark mode viết rải rác nên nhiều thẻ và nút mờ khi bật nền tối.',
              flowAfter:
                'Load cặp font tối ưu tiếng Việt tại layout gốc; mọi text/border đều có cặp dark: đồng bộ và đạt tương phản AA.',
              lessons:
                'Khi thêm component mới cần kiểm tra cả hai chế độ sáng/tối và dùng tabular-nums cho số liệu đếm.',
              evidence: {
                prUrl: 'https://github.com/team/bangviec/pull/41',
                diffSummary: '6 files +124/-48',
                testLog: 'contrast WCAG AA pass · build OK',
              },
              revisionCount: 0,
              approvedAt: nowMinusHours(22),
              updatedAt: nowMinusHours(22),
            },
            agentLogs: [],
            createdAt: nowMinusHours(96),
            updatedAt: nowMinusHours(22),
          },
          t_110: {
            id: 't_110',
            columnId: 'c_done',
            ticketKey: 'BV-110',
            source: 'manual',
            title: 'Hoàn tất cấu trúc dự án Astro 7 + Redux Toolkit',
            description:
              'Tách toàn bộ component theo module shared/layout/board/card/views/modals và tích hợp quản lý state bằng Redux Toolkit.',
            priority: 'high',
            labelIds: ['l_perf', 'l_ui'],
            assigneeIds: ['m_huy'],
            dueDate: offsetDateISO(-3),
            completed: true,
            coverColor: '#15803D',
            checklist: [],
            comments: [],
            activities: [
              {
                id: 'ac_10',
                authorId: 'm_huy',
                text: 'đã hoàn thành và chuyển sang Hoàn thành',
                createdAt: nowMinusHours(26),
              },
            ],
            agentStatus: 'review',
            assignedAgentId: 'codex',
            evidence: {
              prUrl: 'https://github.com/team/bangviec/pull/39',
              diffSummary: '18 files +610/-290',
              testLog: 'tsc 0 lỗi · astro build OK',
            },
            memory: {
              id: 'mem_t_110',
              taskId: 't_110',
              runId: 'run_bv110_k2',
              ticketKey: 'BV-110',
              title: 'Hoàn tất cấu trúc dự án Astro 7 + Redux Toolkit',
              repoUrl: 'github.com/team/bangviec',
              taskBranch: 'task/bv-110-astro-redux-modules',
              labels: ['Hiệu năng', 'Giao diện'],
              agentId: 'codex',
              approach:
                'Tách monolith component thành shared/layout/board/card/views/modals và đưa state vào workspaceSlice, agentSlice, workflowSlice, uiSlice.',
              decisionCriteria:
                'File cũ quá dài khó điều phối nhiều CLI agent song song; cần selector tách biệt để tránh re-render toàn bảng khi kéo thẻ.',
              flowBefore:
                'Toàn bộ state Kanban, bộ lọc và modal dồn trong một component React duy nhất, khó viết test và dễ xung đột nhánh.',
              flowAfter:
                'State phân slice rõ ràng, Astro phục vụ SSR API /api/queue/* và React chỉ hydrate phần tương tác chính.',
              lessons:
                'Luôn giữ các task song song trên nhánh riêng và đồng bộ payload Ready bằng guard protectedUntil để tránh mất task khi poll.',
              evidence: {
                prUrl: 'https://github.com/team/bangviec/pull/39',
                diffSummary: '18 files +610/-290',
                testLog: 'tsc 0 lỗi · astro build OK',
              },
              revisionCount: 1,
              approvedAt: nowMinusHours(26),
              updatedAt: nowMinusHours(26),
            },
            agentLogs: [],
            createdAt: nowMinusHours(110),
            updatedAt: nowMinusHours(26),
          },
        },
      },
      {
        id: board2Id,
        title: 'Chiến dịch Marketing Q1',
        description:
          'Kế hoạch nội dung, ấn phẩm truyền thông và sự kiện giới thiệu sản phẩm quý 1.',
        theme: 'cobalt',
        starred: false,
        createdAt: nowMinusHours(180),
        updatedAt: nowMinusHours(12),
        labels: [
          { id: 'lm_content', name: 'Nội dung', color: '#2557D6' },
          { id: 'lm_design', name: 'Ấn phẩm', color: '#BE185D' },
          { id: 'lm_social', name: 'Mạng xã hội', color: '#0D9488' },
          { id: 'lm_event', name: 'Sự kiện', color: '#D97706' },
        ],
        columns: [
          { id: 'cm_plan', title: 'Lên kế hoạch', role: 'backlog', wipLimit: null, cardIds: ['m_201'] },
          { id: 'cm_ready', title: 'Sẵn sàng (Ready)', role: 'ready', wipLimit: null, cardIds: ['m_202'] },
          { id: 'cm_prod', title: 'Đang thực hiện', role: 'running', wipLimit: 3, cardIds: [] },
          { id: 'cm_pub', title: 'Hoàn thành', role: 'done', wipLimit: null, cardIds: ['m_204'] },
        ],
        cards: {
          m_201: {
            id: 'm_201',
            columnId: 'cm_plan',
            ticketKey: 'MKT-201',
            source: 'manual',
            title: 'Lịch đăng bài blog kỹ thuật tháng 1',
            description: 'Lên đề cương 4 bài viết về cách điều phối nhiều CLI Agent với Kanban.',
            priority: 'medium',
            labelIds: ['lm_content'],
            assigneeIds: ['m_ha'],
            dueDate: offsetDateISO(5),
            completed: false,
            coverColor: null,
            checklist: [],
            comments: [],
            activities: [],
            agentStatus: 'idle',
            assignedAgentId: null,
            agentLogs: [],
            createdAt: nowMinusHours(40),
            updatedAt: nowMinusHours(40),
          },
          m_202: {
            id: 'm_202',
            columnId: 'cm_ready',
            ticketKey: 'MKT-202',
            source: 'manual',
            title: 'Soạn kịch bản hội thảo demo điều phối Agent',
            description: 'Tóm tắt kịch bản import Jira, đổi sang Ready và quan sát agent hoàn tất.',
            priority: 'high',
            labelIds: ['lm_event'],
            assigneeIds: ['m_anh'],
            dueDate: offsetDateISO(7),
            completed: false,
            coverColor: '#2557D6',
            checklist: [],
            comments: [],
            activities: [],
            agentStatus: 'queued',
            assignedAgentId: null,
            agentLogs: [],
            createdAt: nowMinusHours(32),
            updatedAt: nowMinusHours(32),
          },
          m_204: {
            id: 'm_204',
            columnId: 'cm_pub',
            ticketKey: 'MKT-204',
            source: 'manual',
            title: 'Email thông báo bản cập nhật đến khách hàng thân thiết',
            description: 'Đã gửi thư giới thiệu tới nhóm dùng thử sớm.',
            priority: 'low',
            labelIds: ['lm_content'],
            assigneeIds: ['m_ha'],
            dueDate: offsetDateISO(-1),
            completed: true,
            coverColor: '#15803D',
            checklist: [],
            comments: [],
            activities: [],
            agentStatus: 'review',
            assignedAgentId: null,
            agentLogs: [],
            createdAt: nowMinusHours(50),
            updatedAt: nowMinusHours(16),
          },
        },
      },
    ],
  };
}
