import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';

import { openBackgroundTab } from './perplexity/chrome.mjs';
import { askPerplexity } from './perplexity/research.mjs';

const reviewUrl = 'https://www.perplexity.ai/';
const planUrl = new URL('../../my-flow-server/SERVER-TEST-REVIEW.md', import.meta.url);

async function readQuestion(source) {
  if (source !== '-') return readFile(source ?? planUrl, 'utf8');
  process.stdin.setEncoding('utf8');
  let question = '';
  for await (const chunk of process.stdin) question += chunk;
  return question;
}

async function connectChrome() {
  try {
    return await chromium.connectOverCDP('remote-debugging://chrome', {
      isLocal: true,
      noDefaults: true,
      timeout: 60_000,
    });
  } catch (error) {
    throw new Error(
      'Không kết nối được Chrome đang chạy. Bật Remote debugging tại chrome://inspect/#remote-debugging rồi chạy lại và chọn Allow khi Chrome hỏi.',
      { cause: error },
    );
  }
}

async function review() {
  const { values: { input, help } } = parseArgs({
    options: { input: { type: 'string' }, help: { type: 'boolean' } },
  });
  if (help) {
    console.log('npm run --silent test:server:review -- [--input <file|->]');
    return;
  }

  const question = (await readQuestion(input)).trim();
  if (!question) throw new Error('Nội dung cần rà soát đang trống.');

  const browser = await connectChrome();
  try {
    const page = await openBackgroundTab(browser);
    try {
      const response = await page.goto(reviewUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      if (!response?.ok() || new URL(page.url()).origin !== new URL(reviewUrl).origin) {
        throw new Error(`Không truy cập được Perplexity (HTTP ${response?.status() ?? 'không xác định'}).`);
      }
      const result = await askPerplexity(page, question);
      console.log(JSON.stringify({ ...result, sessionUrl: page.url() }, null, 2));
    } finally {
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

review().catch((error) => {
  console.error(`Rà soát qua Perplexity thất bại. ${error.message}`);
  process.exitCode = 1;
});
