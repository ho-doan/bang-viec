import { chromium } from 'playwright-core';
import { lstat, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

export async function openPerplexityProfile(directory, interactive) {
  if (!directory) throw new Error('Thiếu đường dẫn hồ sơ Perplexity.');
  const profile = resolve(directory);
  await mkdir(profile, { recursive: true, mode: 0o700 });
  if (!(await lstat(profile)).isDirectory()) throw new Error('Hồ sơ Perplexity phải là thư mục riêng.');
  return chromium.launchPersistentContext(profile, {
    channel: 'chrome',
    headless: !interactive,
    timeout: 20_000,
  });
}
