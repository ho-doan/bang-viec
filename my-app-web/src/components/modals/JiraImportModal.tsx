import React, { useMemo, useRef, useState } from 'react';
import { Check, Copy, FileUp, RefreshCw, X } from 'lucide-react';
import type { Board } from '@/types/kanban';
import { parseJiraInput, type ParsedJiraTicket } from '@/lib/jiraParser';
import { checkoutReadinessIssue } from '@/lib/taskMeta';
import { Modal, PriorityIndicator } from '@/components/shared';

interface JiraImportModalProps {
  board: Board;
  onClose: () => void;
  onImport: (tickets: ParsedJiraTicket[], targetColumnId: string) => void;
  onSyncBridge: () => void;
  onCopyNotice: (msg: string) => void;
}

const SAMPLE_TEXT = `PROJ-211: Tối ưu câu truy vấn danh sách ticket theo bộ lọc | Giảm độ trễ khi dự án có hơn 500 ticket
PROJ-212: Sửa lỗi không giữ thứ tự kéo thả cột sau khi tải lại trang | Kiểm tra reducer moveColumn
PROJ-213: Viết tài liệu hướng dẫn chạy CLI worker cục bộ | Bổ sung ví dụ cho Codex và Claude Code`;

export function JiraImportModal({
  board,
  onClose,
  onImport,
  onSyncBridge,
  onCopyNotice,
}: JiraImportModalProps) {
  const defaultCol =
    board.columns.find((c) => c.role === 'backlog')?.id || board.columns[0]?.id || '';

  const [tab, setTab] = useState<'api' | 'paste'>('api');
  const [rawInput, setRawInput] = useState('');
  const [targetColumnId, setTargetColumnId] = useState(defaultCol);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const ingestUrl = `${origin}/api/queue/ingest`;

  const curlExample = `curl -X POST ${ingestUrl} \\
  -H "Content-Type: application/json" \\
  -d '{
    "sourceAgent": "claude",
    "targetRole": "backlog",
    "tasks": [
      {
        "ticketKey": "PROJ-301",
        "title": "Xây API lọc ticket theo trạng thái",
        "description": "Chi tiết từ Jira/Linear do agent tổng hợp",
        "priority": "high",
        "labels": ["Backend"]
      }
    ]
  }'`;

  const parsedPaste = useMemo(() => parseJiraInput(rawInput), [rawInput]);
  const missingCheckoutCount = parsedPaste.filter((ticket) => checkoutReadinessIssue({
    ...ticket, source: ticket.ticketKey ? 'jira' : 'agent',
  })).length;

  const copyText = async (id: string, text: string, notice: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onCopyNotice(notice);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      onCopyNotice('Không thể sao chép tự động.');
    }
  };

  const handleFileLoad = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRawInput(text);
    e.target.value = '';
  };

  const handleConfirm = () => {
    if (parsedPaste.length === 0 || !targetColumnId) return;
    onImport(parsedPaste, targetColumnId);
    onClose();
  };

  return (
    <Modal onClose={onClose} maxWidthClass="max-w-[660px]" className="max-h-[90dvh] flex flex-col">
      <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
        <h2 className="text-[16px] font-display font-semibold text-slate-900 dark:text-white">
          Nạp task
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng"
          className="p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-5 pt-4 shrink-0 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/60 dark:border-slate-700/60 text-[12.5px]">
          <button
            type="button"
            onClick={() => setTab('api')}
            className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
              tab === 'api'
                ? 'bg-white dark:bg-[#192234] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Endpoint nạp từ Agent
          </button>
          <button
            type="button"
            onClick={() => setTab('paste')}
            className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
              tab === 'paste'
                ? 'bg-white dark:bg-[#192234] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Dán / Tải tệp JSON · CSV
          </button>
        </div>

        {tab === 'paste' && (
          <div className="flex items-center gap-2 text-[12.5px]">
            <label className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
              Đưa vào cột:
            </label>
            <select
              value={targetColumnId}
              onChange={(e) => setTargetColumnId(e.target.value)}
              className="h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#2557D6]"
            >
              {board.columns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto board-scroll p-5 space-y-4">
        {tab === 'api' ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  API nhận task (POST)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    copyText('ingest_url', ingestUrl, 'Đã chép địa chỉ API nhận task.')
                  }
                  className="inline-flex items-center gap-1 text-[#2557D6] dark:text-blue-400 hover:underline"
                >
                  {copiedId === 'ingest_url' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Chép URL</span>
                </button>
              </div>
              <div className="px-3 py-2 rounded-lg bg-slate-900 text-slate-100 font-mono text-[12px] break-all">
                POST {ingestUrl}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Ví dụ agent đẩy danh sách ticket vào bảng
                </span>
                <button
                  type="button"
                  onClick={() =>
                    copyText('curl_cmd', curlExample, 'Đã chép lệnh curl mẫu.')
                  }
                  className="inline-flex items-center gap-1 text-[#2557D6] dark:text-blue-400 hover:underline"
                >
                  {copiedId === 'curl_cmd' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Chép curl</span>
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11.5px] leading-relaxed overflow-x-auto">
                {curlExample}
              </pre>
            </div>

            <div className="text-[12px] text-slate-500 dark:text-slate-400 leading-relaxed space-y-1.5">
              <p>
                Đặt <code className="font-mono text-slate-700 dark:text-slate-300">"targetRole": "ready"</code> nếu
                muốn thẻ vào thẳng hàng đợi <strong>Ready</strong>; mặc định task mới sẽ nằm ở{' '}
                <strong>Backlog</strong> để bạn duyệt trước khi điều phối.
              </p>
              <p>Thẻ Jira cần có <code>repoUrl</code> và <code>baseBranch</code> để vào Ready.</p>
              <p>
                Từ CLI cục bộ cũng có thể đẩy tệp JSON nhanh bằng:{' '}
                <code className="font-mono text-slate-700 dark:text-slate-300">
                  node scripts/agent-worker.mjs --url {origin} --push tasks.json --source-agent codex
                </code>
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-slate-500 dark:text-slate-400">
                Dán output từ AI agent (JSON, CSV hoặc dòng <code className="font-mono">KEY: Tiêu đề | Mô tả</code>)
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setRawInput(SAMPLE_TEXT)}
                  className="text-[#2557D6] dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  Dùng mẫu
                </button>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  <span>Chọn tệp</span>
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json,.csv,.txt,application/json,text/csv,text/plain"
                  className="hidden"
                  onChange={handleFileLoad}
                />
              </div>
            </div>
            <textarea
              rows={6}
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              placeholder={SAMPLE_TEXT}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2.5 text-[12.5px] font-mono text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-[#2557D6]"
            />

            {parsedPaste.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="text-[12px] font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                  Xem trước · {parsedPaste.length} task sẽ được nạp
                </div>
                {missingCheckoutCount > 0 && (
                  <p role="status" className="text-[12px] text-amber-800 dark:text-amber-300">
                    {missingCheckoutCount} thẻ thiếu repository hoặc nhánh gốc. Điền trong chi tiết thẻ trước khi giao Agent CLI.
                  </p>
                )}
                <div className="max-h-44 overflow-y-auto board-scroll divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {parsedPaste.map((t, idx) => (
                    <div
                      key={`${t.ticketKey || 'row'}_${idx}`}
                      className="px-3 py-2 bg-white dark:bg-[#192234] flex items-center justify-between gap-3 text-[12.5px]"
                    >
                      <div className="min-w-0 flex-1 flex items-center gap-2">
                        {t.ticketKey && (
                          <span className="font-mono text-[11.5px] text-slate-500 dark:text-slate-400 shrink-0">
                            {t.ticketKey}
                          </span>
                        )}
                        <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {t.title}
                        </span>
                      </div>
                      <PriorityIndicator priority={t.priority} compact />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        {tab === 'api' ? (
          <button
            type="button"
            onClick={onSyncBridge}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12.5px] font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Kiểm tra task mới</span>
          </button>
        ) : (
          <span />
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-[13px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Đóng
          </button>
          {tab === 'paste' && (
            <button
              type="button"
              disabled={parsedPaste.length === 0}
              onClick={handleConfirm}
              className="px-4 py-2 rounded-lg text-[13px] font-medium bg-[#2557D6] text-white hover:bg-[#1E46B0] disabled:opacity-50"
            >
              Nạp {parsedPaste.length > 0 ? `${parsedPaste.length} task` : 'danh sách'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
