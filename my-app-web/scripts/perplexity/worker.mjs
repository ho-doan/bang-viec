import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';

import { openPerplexityProfile } from './chrome.mjs';
import { askPerplexity, PerplexityLoginError, perplexitySession } from './research.mjs';

const reviewUrl = 'https://www.perplexity.ai/';
const reviewOrigin = new URL(reviewUrl).origin;
const planUrl = new URL('../../../my-flow-server/SERVER-TEST-REVIEW.md', import.meta.url);

class ChromeUnavailable extends Error {}
class LoginClosed extends Error {}
class LoginTimeout extends Error {}

async function readRequest() {
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) input += chunk;
  return JSON.parse(input);
}

async function openSession(context, interactive) {
  const deadline = Date.now() + (interactive ? 180_000 : 15_000);
  let readyPage;
  while (Date.now() < deadline) {
    const pages = context.pages();
    if (!pages.length && interactive) throw new LoginClosed();
    let candidate;
    for (const page of pages) {
      if (page.isClosed() || new URL(page.url()).origin !== reviewOrigin) continue;
      let state;
      try {
        state = await perplexitySession(page);
      } catch (error) {
        if (page.isClosed()) continue;
        throw error;
      }
      if (!interactive && state === 'login_required') throw new PerplexityLoginError();
      if (state !== 'ready') continue;
      if (page === readyPage) return page;
      candidate = page;
    }
    readyPage = candidate;
    await wait(500);
  }
  if (interactive) throw new LoginTimeout();
  throw new Error('Không xác nhận được phiên Perplexity.');
}

async function runReview(interactive) {
  const { question } = await readRequest();
  let context;
  try {
    context = await openPerplexityProfile(process.env.BANGVIEC_PERPLEXITY_PROFILE, interactive);
  } catch (error) {
    throw new ChromeUnavailable('Không mở được Chrome riêng của Perplexity.', { cause: error });
  }
  let closed = false;
  context.once('close', () => { closed = true; });

  try {
    const page = context.pages()[0] || await context.newPage();
    try {
      const response = await page.goto(reviewUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      const origin = new URL(page.url()).origin;
      if (!response?.ok() || (!interactive && origin !== reviewOrigin)) {
        throw new Error('Không tải được Perplexity.');
      }
    } catch (error) {
      if (interactive && page.isClosed()) throw new LoginClosed();
      throw error;
    }
    const ready = await openSession(context, interactive);
    if (interactive) return { status: 'authenticated' };
    const prompt = question ?? await readFile(planUrl, 'utf8');
    const result = await askPerplexity(ready, prompt);
    return { status: 'succeeded', result: { ...result, sessionUrl: ready.url() } };
  } finally {
    if (!closed) await context.close();
  }
}

try {
  console.log(JSON.stringify(await runReview(process.argv.includes('--login'))));
} catch (error) {
  let code = 'review_failed';
  if (error instanceof ChromeUnavailable) code = 'chrome_unavailable';
  else if (error instanceof PerplexityLoginError) code = 'login_required';
  else if (error instanceof LoginClosed) code = 'login_closed';
  else if (error instanceof LoginTimeout) code = 'login_timed_out';
  else if (error.name === 'TimeoutError') code = 'timed_out';
  console.log(JSON.stringify({ status: 'failed', code }));
}
