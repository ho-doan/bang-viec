import React, { useState } from 'react';
import { MessageSquare } from 'lucide-react';
import type { Comment, Member } from '@/types/kanban';
import { formatRelativeTime } from '@/lib/date';
import { Avatar } from '@/components/shared';

interface CommentsSectionProps {
  comments: Comment[];
  memberMap: Map<string, Member>;
  currentMember: Member | undefined;
  onAdd: (text: string) => void;
  onDelete: (commentId: string) => void;
}

export function CommentsSection({
  comments,
  memberMap,
  currentMember,
  onAdd,
  onDelete,
}: CommentsSectionProps) {
  const [draft, setDraft] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onAdd(trimmed);
    setDraft('');
  };

  return (
    <section className="space-y-3">
      <h3 className="text-[13px] font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-2">
        <MessageSquare className="w-4 h-4 text-slate-500" />
        <span>Trao đổi · {comments.length}</span>
      </h3>

      <form onSubmit={handleSubmit} className="flex items-start gap-2.5">
        {currentMember && (
          <div className="mt-1">
            <Avatar member={currentMember} size="md" />
          </div>
        )}
        <div className="flex-1 space-y-2">
          <textarea
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Viết bình luận cập nhật tiến độ..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2557D6]"
          />
          {draft.trim() && (
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-md text-[12.5px] font-medium bg-[#2557D6] text-white hover:bg-[#1E46B0]"
            >
              Gửi bình luận
            </button>
          )}
        </div>
      </form>

      <div className="space-y-3 pt-1">
        {comments.map((cm) => {
          const author = memberMap.get(cm.authorId);
          return (
            <div key={cm.id} className="flex items-start gap-2.5 group">
              {author && <Avatar member={author} size="md" />}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {author?.name || 'Thành viên'}
                  </span>
                  <span className="text-slate-400 tabular-nums">
                    {formatRelativeTime(cm.createdAt)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDelete(cm.id)}
                    className="opacity-0 group-hover:opacity-100 ml-auto text-slate-400 hover:text-red-600 dark:hover:text-red-400 text-[11px]"
                  >
                    Xoá
                  </button>
                </div>
                <p className="mt-1 text-[13px] leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                  {cm.text}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
