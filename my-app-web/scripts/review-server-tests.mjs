import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const reviewUrl = 'https://www.perplexity.ai/';
const planUrl = new URL('../../my-flow-server/SERVER-TEST-REVIEW.md', import.meta.url);
const profileDir = join(homedir(), '.bangviec-perplexity-profile');
const startMarker = 'BANGVIEC_AUDIT_START';
const endMarker = 'BANGVIEC_AUDIT_END';

async function review() {
  const login = process.argv.slice(2).includes('--login');
  const prompt = (await readFile(planUrl, 'utf8')).trim();
  if (prompt.length === 0) throw new Error('Kịch bản kiểm thử đang trống.');

  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  const context = await chromium.launchPersistentContext(
    login || existsSync(profileDir) ? profileDir : '',
    {
      headless: !login,
      locale: 'en-US',
      acceptDownloads: false,
      ...(executablePath ? { executablePath } : { channel: 'chrome' }),
    },
  );

  try {
    const page = context.pages()[0] ?? await context.newPage();
    const response = await page.goto(reviewUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    if (!response?.ok() || new URL(page.url()).origin !== new URL(reviewUrl).origin) {
      throw new Error(`Không truy cập được Perplexity (HTTP ${response?.status() ?? 'không xác định'}).`);
    }

    if (login) {
      console.log('Đăng nhập Perplexity rồi đóng cửa sổ này để lưu phiên cho lần chạy nền sau.');
      await page.waitForEvent('close', { timeout: 0 });
      return;
    }

    const composer = page.getByRole('textbox', { name: 'Ask anything…' });
    await composer.fill(prompt, { timeout: 20_000 });
    await page.getByRole('button', { name: 'Submit', exact: true }).click({ timeout: 10_000 });

    const result = await page.waitForFunction(({ startMarker, endMarker }) => {
      const lines = document.body.innerText.split('\n').map((line) => line.trim());
      const start = lines.indexOf(startMarker);
      if (start >= 0) {
        const end = lines.indexOf(endMarker, start + 1);
        if (end > start + 1) return { answer: lines.slice(start + 1, end).join('\n').trim() };
      }

      const dialog = [...document.querySelectorAll('[role="dialog"]')]
        .find((element) => element.getClientRects().length && /sign in|log in|create an account/i.test(element.innerText));
      if (dialog || lines.some((line) => /^(đăng ký và gửi lại yêu cầu|sign up and resubmit|sign in to continue)/i.test(line))) {
        return { loginRequired: true };
      }
      return false;
    }, { startMarker, endMarker }, { timeout: 90_000 });
    const output = await result.jsonValue();
    if (output.loginRequired) {
      throw new Error('Perplexity yêu cầu đăng nhập. Chạy npm run test:server:review -- --login để tạo phiên riêng.');
    }
    console.log(output.answer);
  } finally {
    await context.close();
  }
}

review().catch((error) => {
  console.error(`Rà soát kiểm thử qua Perplexity thất bại. ${error.message}`);
  process.exitCode = 1;
});
