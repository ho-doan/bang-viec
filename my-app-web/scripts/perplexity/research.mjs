const answerMarker = 'BANGVIEC_AUDIT_START';
const sourcesMarker = 'BANGVIEC_AUDIT_SOURCES';
const endMarker = 'BANGVIEC_AUDIT_END';
export class PerplexityLoginError extends Error {}

function researchPrompt(question) {
  const markers = [answerMarker, sourcesMarker, endMarker];
  if (question.split('\n').some((line) => markers.includes(line.trim()))) {
    throw new Error('Input chứa dòng phân cách dành riêng cho kết quả rà soát.');
  }
  return `${question}

Hãy tìm trên web và mở các nguồn gốc phù hợp. Dùng tài liệu chính thức, đặc tả hoặc ví dụ mã nguồn có thể kiểm tra. Mỗi kết luận dựa trên tài liệu cần dẫn [S1], [S2]... ngay sau ý được hỗ trợ. Nêu rõ phần áp dụng suy ra cho dự án. Nếu không có nguồn hỗ trợ, ghi "chưa xác minh" thay vì gán một link không liên quan.

Định dạng đầu ra: đặt ${answerMarker} trên một dòng riêng, tiếp theo là câu trả lời. Đặt ${sourcesMarker} trên một dòng riêng, tiếp theo là danh mục với mỗi nguồn đã dùng trên một dòng theo mẫu S1 | tên tài liệu và mục liên quan | URL HTTPS trực tiếp. Không dùng bảng Markdown hoặc khối mã cho danh mục. Kết thúc bằng dòng ${endMarker}.`;
}

export function parseResult(answer, sourceLines) {
  const sources = sourceLines.trim().split(/\s+(?=(?:[-*]\s+)?S[1-9]\d*\s*\|)/).map((line) => {
    const match = line.trim().match(/^(?:[-*]\s+)?(S[1-9]\d*)\s*\|\s*([^|]+?)\s*\|\s*(https:\/\/\S+)$/);
    if (!match) throw new Error('Danh mục nguồn của Perplexity sai định dạng.');
    const [, id, title, link] = match;
    const url = new URL(link);
    if (url.username || url.password) throw new Error('URL nguồn chứa thông tin đăng nhập.');
    return { id, title: title.trim().replace(/\s+/g, ' '), url: url.href };
  });
  const ids = new Set(sources.map((source) => source.id));
  const cited = Array.from(answer.matchAll(/\[\s*(S[1-9]\d*)\s*\]/g), (match) => match[1]);
  if (ids.size !== sources.length || cited.length === 0 || cited.some((id) => !ids.has(id))) {
    throw new Error('Kết quả thiếu trích dẫn khớp với danh mục nguồn.');
  }
  return { answer: answer.trim(), sources };
}

export async function askPerplexity(page, question) {
  const prompt = researchPrompt(question);
  const composer = page.getByRole('textbox', { name: 'Ask anything…' });
  await composer.waitFor({ timeout: 20_000 });
  if (await perplexitySession(page) === 'login_required') {
    throw new PerplexityLoginError();
  }

  const search = page.getByRole('button', { name: 'Search', exact: true });
  await search.waitFor({ timeout: 10_000 });
  if (await search.getAttribute('aria-pressed') !== 'true') await search.click();
  await search.and(page.locator('[aria-pressed="true"]')).waitFor({ timeout: 10_000 });
  await composer.fill(prompt);
  await page.getByRole('button', { name: 'Submit', exact: true }).click({ timeout: 10_000 });

  const result = await page.waitForFunction(({ answerMarker, sourcesMarker, endMarker }) => {
    const text = document.body.innerText;
    const start = text.match(new RegExp(`^\\s*${answerMarker}\\b`, 'm'));
    if (start) {
      const answerStart = start.index + start[0].length;
      const sources = text.indexOf(sourcesMarker, answerStart);
      const end = text.indexOf(endMarker, sources + sourcesMarker.length);
      if (sources > answerStart && end > sources) {
        return {
          answer: text.slice(answerStart, sources),
          sources: text.slice(sources + sourcesMarker.length, end),
        };
      }
    }

    const dialog = [...document.querySelectorAll('[role="dialog"]')].some(
      (element) => element.getClientRects().length && /sign in|log in|create an account/i.test(element.innerText),
    );
    if (dialog || /^\s*(đăng ký và gửi lại yêu cầu|sign up and resubmit|sign in to continue)/im.test(text)) {
      return { loginRequired: true };
    }
    return false;
  }, { answerMarker, sourcesMarker, endMarker }, { timeout: 120_000 });
  const output = await result.jsonValue();
  if (output.loginRequired) throw new PerplexityLoginError();
  return parseResult(output.answer, output.sources);
}

export async function perplexitySession(page) {
  const name = /^(sign in|log in|đăng nhập)$/i;
  const signIn = page.getByRole('button', { name }).or(page.getByRole('link', { name }));
  if (await signIn.count() > 0) return 'login_required';
  if (await page.getByRole('textbox', { name: 'Ask anything…' }).isVisible() &&
      await page.getByRole('button', { name: 'Search', exact: true }).isVisible()) {
    return 'ready';
  }
  return 'loading';
}
