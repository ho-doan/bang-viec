import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

import { openBackgroundTab } from './chrome.mjs';
import { askPerplexity, PerplexityLoginError } from './research.mjs';

const reviewUrl = 'https://www.perplexity.ai/';
const planUrl = new URL('../../../my-flow-server/SERVER-TEST-REVIEW.md', import.meta.url);

class ChromeUnavailable extends Error {}

async function readRequest() {
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) input += chunk;
  return JSON.parse(input);
}

async function runReview() {
  const { question } = await readRequest();
  const prompt = question ?? await readFile(planUrl, 'utf8');
  let browser;
  try {
    browser = await chromium.connectOverCDP('remote-debugging://chrome', {
      isLocal: true,
      noDefaults: true,
      timeout: 60_000,
    });
  } catch (error) {
    throw new ChromeUnavailable('Could not connect to Chrome', { cause: error });
  }

  try {
    const page = await openBackgroundTab(browser);
    try {
      const response = await page.goto(reviewUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      if (!response?.ok() || new URL(page.url()).origin !== new URL(reviewUrl).origin) {
        throw new Error('Could not load Perplexity');
      }
      const result = await askPerplexity(page, prompt);
      return { ...result, sessionUrl: page.url() };
    } finally {
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

try {
  const result = await runReview();
  console.log(JSON.stringify({ status: 'succeeded', result }));
} catch (error) {
  let code = 'review_failed';
  if (error instanceof ChromeUnavailable) code = 'chrome_unavailable';
  else if (error instanceof PerplexityLoginError) code = 'login_required';
  else if (error.name === 'TimeoutError') code = 'timed_out';
  console.log(JSON.stringify({ status: 'failed', code }));
}
