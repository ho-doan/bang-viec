import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ExternalLink, Search } from 'lucide-react';
import { subscribeRealtime } from '@/lib/realtime';

interface ReviewSource {
  id: string;
  title: string;
  url: string;
}

type ReviewJob = { id: string } & (
  | { status: 'running' | 'signing_in' | 'authenticated' }
  | { status: 'failed'; error: { message: string } }
  | { status: 'succeeded'; result: { answer: string; sources: ReviewSource[]; sessionUrl: string } }
);

const endpoint = '/api/research/review';
const responseError = 'Không kết nối được tính năng rà soát.';

async function readReviewResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(typeof data?.error === 'string' ? data.error : responseError);
  }
  return data as T;
}

function sourceUrl(link: string): string | undefined {
  try {
    const parsed = new URL(link);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

export function ResearchReviewPanel() {
  const [question, setQuestion] = useState('');
  const [job, setJob] = useState<ReviewJob | null>(null);
  const [submitting, setSubmitting] = useState<'review' | 'login' | null>(null);
  const [checked, setChecked] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => subscribeRealtime((resource) => {
    if (resource === 'research' || resource === 'all') {
      setRefreshVersion((version) => version + 1);
    }
  }), []);

  useEffect(() => {
    if (submitting) return;

    const controller = new AbortController();
    let timer: number | undefined;
    let polling = false;

    const refresh = async () => {
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        const { job: latest } = await readReviewResponse<{ job: ReviewJob | null }>(response);
        if (controller.signal.aborted) return;
        setJob(latest);
        setChecked(true);
        setStatusError('');
        polling = latest?.status === 'running' || latest?.status === 'signing_in';
      } catch (error) {
        if (controller.signal.aborted) return;
        setStatusError(error instanceof Error ? error.message : responseError);
        setChecked(true);
      }
      if (polling) timer = window.setTimeout(refresh, 1500);
    };

    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [submitting, refreshVersion]);

  const start = async (mode: 'review' | 'login') => {
    setSubmitError('');
    setSubmitting(mode);
    try {
      const input = question.trim();
      const response = await fetch(mode === 'login' ? '/api/research/login' : endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'review' && input ? { question: input } : {}),
      });
      setJob(await readReviewResponse<ReviewJob>(response));
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : responseError);
    } finally {
      setSubmitting(null);
    }
  };

  const reviewing = submitting === 'review' || job?.status === 'running';
  const connecting = submitting === 'login' || job?.status === 'signing_in';
  const busy = reviewing || connecting;
  const result = job?.status === 'succeeded' ? job.result : null;
  const sessionLink = result && sourceUrl(result.sessionUrl);

  return (
    <section
      aria-labelledby="research-review-heading"
      className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4"
    >
      <h3 id="research-review-heading" className="text-[15px] font-semibold text-slate-900 dark:text-white flex items-center gap-2">
        <Search className="size-4 text-[#2557D6]" aria-hidden />
        Rà soát với Perplexity
      </h3>

      <form onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        void start('review');
      }} className="space-y-2.5">
        <label htmlFor="research-review-question" className="block text-[13px] font-medium text-slate-700 dark:text-slate-200">
          Câu hỏi rà soát
        </label>
        <textarea
          id="research-review-question"
          aria-describedby="research-review-hint"
          rows={2}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ví dụ: Còn thiếu ca nào để kiểm tra ghi memory đồng thời?"
          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#192234] px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100"
        />
        <p id="research-review-hint" className="text-[12px] text-slate-500 dark:text-slate-400">
          Câu hỏi được gửi tới Perplexity. Để trống để dùng kịch bản kiểm thử server.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={!checked || busy}
            className="rounded-lg bg-[#2557D6] hover:bg-[#1E46B0] disabled:opacity-50 px-3.5 py-2 text-[13px] font-medium text-white"
          >
            {reviewing ? 'Đang rà soát…' : 'Gửi rà soát'}
          </button>
          <button
            type="button"
            disabled={!checked || busy}
            onClick={() => void start('login')}
            className="rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-50 px-3.5 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200"
          >
            {connecting ? 'Đang chờ đăng nhập…' : 'Đăng nhập Perplexity'}
          </button>
        </div>
      </form>

      {connecting && <p role="status" className="text-[13px] text-slate-600 dark:text-slate-300">Đăng nhập trong cửa sổ Chrome vừa mở. Cửa sổ sẽ đóng khi xác nhận xong. Bạn có thể đóng cửa sổ để hủy.</p>}
      {!busy && job?.status === 'authenticated' && <p role="status" className="text-[13px] text-emerald-700 dark:text-emerald-300">Đã lưu phiên Perplexity. Bạn có thể gửi câu hỏi rà soát.</p>}
      {(submitError || statusError) && (
        <p role="alert" className="text-[13px] text-red-700 dark:text-red-300">{submitError || statusError}</p>
      )}
      {!busy && job?.status === 'failed' && (
        <p role="alert" className="text-[13px] text-red-700 dark:text-red-300">{job.error.message}</p>
      )}
      {!busy && result && (
        <div className="border-t border-slate-200 dark:border-slate-700 pt-4 space-y-3" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[14px] font-semibold text-slate-900 dark:text-slate-100">Kết quả rà soát</h4>
            {sessionLink && (
              <a href={sessionLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[12px] text-blue-700 dark:text-blue-300 hover:underline">
                Mở phiên Perplexity <ExternalLink className="size-3" aria-hidden />
              </a>
            )}
          </div>
          <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-slate-700 dark:text-slate-200">{result.answer}</p>
          <ul aria-label="Nguồn tham khảo" className="flex flex-wrap gap-2">
            {result.sources.map((source) => {
              const href = sourceUrl(source.url);
              return href && (
                <li key={source.id}>
                  <a href={href} target="_blank" rel="noreferrer" className="inline-block rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-[12px] text-blue-700 dark:text-blue-300 hover:underline">
                    [{source.id}] {source.title}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
