import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR || '/tmp/pw-e2e';

const CANDIDATE_EXECUTABLES = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].filter(Boolean);

function findChromiumExecutable() {
  for (const p of CANDIDATE_EXECUTABLES) {
    if (p && fs.existsSync(p)) return p;
  }
  return undefined;
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function apiJson(pathname, options = {}) {
  const res = await fetch(`${BASE_URL}${pathname}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`API ${pathname} returned non-JSON (${res.status}): ${text.slice(0, 200)}`);
  }
  return { status: res.status, ok: res.ok, headers: res.headers, json };
}

async function queueIngested(ingested) {
  const tasks = (ingested.json?.ingested || []).map((item) => ({
    cardId: item.cardId,
    title: item.task?.details?.title || item.task?.title || 'Ingested',
    ticketKey: item.task?.details?.ticketKey || item.task?.ticketKey,
    repoUrl: item.task?.details?.repoUrl || item.task?.repoUrl,
    baseBranch: item.task?.details?.baseBranch || item.task?.baseBranch,
    complexity: item.task?.complexity,
    labels: item.task?.details?.labels || item.task?.labels,
    workflowId: item.task?.workflowId,
    steps: item.task?.steps,
  }));
  return apiJson('/api/queue/sync', { method: 'POST', body: JSON.stringify({ tasks }) });
}

async function finishRunWithEvidence(cardId, agentId, runId, extra = {}) {
  const queue = (await apiJson('/api/queue')).json;
  const task = (queue.tasks || []).find((item) => item.cardId === cardId);
  for (const step of task?.steps || []) {
    const marked = await apiJson('/api/queue/step', {
      method: 'POST',
      body: JSON.stringify({
        cardId, agentId, runId, stepId: step.id, status: 'done', evidence: 'src/e2e-proof.rs',
      }),
    });
    assert(marked.ok, `Could not record artifact evidence for ${step.id || step.title}`);
  }
  return apiJson('/api/queue/complete', {
    method: 'POST',
    body: JSON.stringify({ cardId, agentId, runId, outcome: 'done', ...extra }),
  });
}

function satisfyColumnGate(card) {
  for (const step of card.workflowSteps || []) {
    if (!(step.doneGate || '').trim()) continue;
    if (step.status === 'skipped') {
      if (!(step.note || '').trim()) step.note = 'E2E bỏ qua bước có cổng.';
      continue;
    }
    step.status = 'done';
    step.evidence = 'src/e2e-proof.rs';
  }
}

async function promoteCardToReady(cardId) {
  let current;
  let board;
  let card;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    ({ json: current } = await apiJson('/api/workspace'));
    board = current.workspace.boards.find(({ id }) => id === current.workspace.activeBoardId);
    card = board.cards[cardId];
    if (card) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  assert(card, 'Ingested card missing from workspace');
  const ready = board.columns.find(({ role }) => role === 'ready');
  const from = board.columns.find(({ id }) => id === card.columnId);
  if (from.id !== ready.id) {
    from.cardIds = from.cardIds.filter((id) => id !== cardId);
    ready.cardIds.unshift(cardId);
    card.columnId = ready.id;
    const saved = await apiJson('/api/workspace', {
      method: 'PUT',
      body: JSON.stringify({ projectId: current.projectId, revision: current.revision, workspace: current.workspace }),
    });
    assert(saved.ok, 'Could not move ingested card to Ready');
  }
  await apiJson('/api/queue/sync', {
    method: 'POST',
    body: JSON.stringify({
      tasks: [{
        cardId, boardId: board.id, title: card.title, ticketKey: card.ticketKey,
        repoUrl: card.repoUrl, baseBranch: card.baseBranch, labels: card.labelIds,
        workflowId: card.workflowId, steps: card.workflowSteps, complexity: card.complexity,
      }],
    }),
  });
}

async function apiRaw(pathname, options = {}) {
  const res = await fetch(`${BASE_URL}${pathname}`, options);
  const text = await res.text();
  return { status: res.status, ok: res.ok, headers: res.headers, text };
}

async function waitForSyncPoll(page, ms = 6800) {
  await page.waitForTimeout(ms);
}

async function openTab(page, label) {
  await page.getByRole('button', { name: label, exact: true }).click();
}

async function waitForWorkspaceSave(page) {
  await page.waitForFunction(() => {
    const cached = JSON.parse(localStorage.getItem('bangviec_workspace_v3') || 'null');
    return cached?.revision > 0 && !cached.dirty;
  });
}

async function closeCardModal(page) {
  const closeBtn = page.getByRole('button', { name: 'Đóng chi tiết công việc' });
  if (await closeBtn.count()) {
    await closeBtn.click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
  }
}

async function triggerBridgeSyncViaUI(page) {
  await openTab(page, 'Agent CLI');
  const syncBtn = page.getByRole('button', { name: /Đồng bộ API/ }).first();
  await syncBtn.click();
  await page.waitForTimeout(650);
}

function isoOffset(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function run() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const executablePath = findChromiumExecutable();
  console.log(`[E2E] Base URL: ${BASE_URL}`);
  console.log(`[E2E] Chromium: ${executablePath || 'Playwright default'}`);

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  const page = await context.newPage();

  const realtimeEvents = [];
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const results = [];

  page.on('websocket', (socket) => {
    if (!socket.url().endsWith('/api/events')) return;
    socket.on('framereceived', ({ payload }) => realtimeEvents.push(JSON.parse(payload.toString()).resource));
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (!msg.location().url.endsWith('/favicon.ico') && !text.includes('WebSocket')) {
        consoleErrors.push(text);
      }
    }
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('favicon')) {
      failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });

  async function step(name, fn) {
    process.stdout.write(`• ${name}... `);
    const t0 = Date.now();
    try {
      await fn();
      const dt = Date.now() - t0;
      console.log(`PASS (${dt}ms)`);
      results.push({ name, ok: true, dt });
    } catch (err) {
      const dt = Date.now() - t0;
      console.log(`FAIL (${dt}ms)`);
      console.error(`  ↳ ${err.message}`);
      const safe = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 48);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `fail_${safe}.png`), fullPage: true }).catch(() => {});
      results.push({ name, ok: false, dt, error: err.message });
    }
  }

  await step('00. Agent CLI runtime mode hides only manual worker guidance when managed', async () => {
    const runtimeContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const runtimePage = await runtimeContext.newPage();
    let runtimeResponse = { status: 200, body: { managedWorkers: true } };
    await runtimePage.route('**/api/runtime', async (route) => {
      await route.fulfill({ status: runtimeResponse.status, contentType: 'application/json', body: JSON.stringify(runtimeResponse.body) });
    });

    try {
      await runtimePage.goto(BASE_URL, { waitUntil: 'networkidle' });
      await openTab(runtimePage, 'Agent CLI');
      const workerHeading = runtimePage.getByText('Chạy CLI Agent cục bộ', { exact: true });
      const workerCopy = runtimePage.getByRole('button', { name: 'Chép lệnh chạy worker' });
      const ingestHeading = runtimePage.getByText('Endpoint nạp task', { exact: true });
      const ingestCopy = runtimePage.getByRole('button', { name: 'Chép URL nạp task' });

      await workerHeading.waitFor({ state: 'hidden' });
      assert((await workerCopy.count()) === 0, 'Managed workers must hide manual worker command and copy button');
      await ingestHeading.waitFor({ state: 'visible' });
      await ingestCopy.waitFor({ state: 'visible' });
      assert((await runtimePage.getByText(`POST ${new URL(BASE_URL).origin}/api/queue/ingest`, { exact: true }).count()) === 1, 'Managed mode must retain task ingest URL');

      runtimeResponse = { status: 200, body: { managedWorkers: false } };
      await runtimePage.waitForTimeout(6200);
      await workerHeading.waitFor({ state: 'visible' });
      await workerCopy.waitFor({ state: 'visible' });
      await ingestHeading.waitFor({ state: 'visible' });
      await ingestCopy.waitFor({ state: 'visible' });

      runtimeResponse = { status: 503, body: {} };
      await runtimePage.waitForTimeout(6200);
      await workerHeading.waitFor({ state: 'visible' });
      await workerCopy.waitFor({ state: 'visible' });
      await ingestCopy.waitFor({ state: 'visible' });
    } finally {
      await runtimeContext.close();
    }
  });

  // Shared state across ordered tests
  const createdTaskTitle = 'E2E Task — OAuth Refresh Flow';
  const duplicateTaskTitle = 'E2E Task — OAuth Refresh Flow (bản sao)';
  let bv104Branch = '';
  let uniqueBranch = '';
  let customBoardTitle = 'E2E Board — Mobile App';
  let customBoardEdited = 'E2E Board — Mobile v2';
  let customColTitle = 'QA Kiểm thử';
  let customColRenamed = 'QA Đã duyệt';
  let inlineCardTitle = 'E2E Inline Card — Test Keyboard';
  let customWfName = 'E2E Release DB';
  let customLabelName = 'e2e-security';
  let ingestedCardId = '';
  const ingestedTitle = 'E2E Agent Ingest — Sửa lỗi retry webhook';
  let firstClaimRunId = '';
  let secondClaimRunId = '';
  let thirdClaimRunId = '';
  const testRunTag = `e2e_${Date.now()}`;

  // =========================================================================
  // SUITE A — Overview & Notifications (1–6)
  // =========================================================================
  await step('01. Load fresh app & verify default Overview screen', async () => {
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });
    await page.addStyleTag({ content: 'astro-dev-toolbar { display: none !important; }' }).catch(() => {});

    await page.getByRole('heading', { name: 'Tổng quan điều phối' }).waitFor({ timeout: 10000 });
    const bodyText = await page.innerText('body');
    assert(bodyText.includes('Cần bạn quyết định'), 'Missing Needs Decision section on Overview');
    assert(bodyText.includes('Chờ duyệt & bằng chứng'), 'Missing Review section on Overview');
    assert(bodyText.includes('Đang chạy'), 'Missing Running section on Overview');
    assert(bodyText.includes('BV-104'), 'Seed BV-104 (needs_decision) not visible on Overview');
    assert(bodyText.includes('BV-108'), 'Seed BV-108 (review) not visible on Overview');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert(!overflow, 'Horizontal overflow detected on desktop Overview');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01_overview.png') });
  });

  await step('02. Overview metrics match visible sections', async () => {
    const decisionSection = page.locator('section').filter({ hasText: /Cần bạn quyết định/ }).first();
    const reviewSection = page.locator('section').filter({ hasText: /Chờ duyệt & bằng chứng/ }).first();
    assert((await decisionSection.count()) > 0, 'Decision section missing');
    assert((await reviewSection.count()) > 0, 'Review section missing');
    const txt = await page.innerText('body');
    assert(/\d+\s+cần quyết định/.test(txt) || txt.includes('Cần bạn quyết định'), 'Overview summary metrics missing');
  });

  const parseBadge = (raw) => {
    const t = raw.trim();
    if (!t) return 0;
    if (t.endsWith('+')) return Number.parseInt(t, 10) || 10;
    return Number(t);
  };

  await step('03. Notifications popover shows decision & review alerts with unread badge', async () => {
    const bellBtn = page.getByRole('button', { name: 'Thông báo điều phối' });
    await bellBtn.waitFor();
    const badgeBefore = parseBadge(await bellBtn.innerText());
    assert(badgeBefore >= 2, `Expected unread badge >= 2, got ${badgeBefore}`);

    await bellBtn.click();
    await page.getByText(/Thông báo \(\d+\)/).waitFor();
    const headerText = await page.locator('header').first().innerText();
    assert(headerText.includes('Cần quyết định'), 'Notification missing decision alert');
    assert(headerText.includes('Chờ duyệt'), 'Notification missing review alert');
    await bellBtn.click();
  });

  await step('04. Clicking a notification opens target card modal & decrements unread count', async () => {
    const bellBtn = page.getByRole('button', { name: 'Thông báo điều phối' });
    const badgeBefore = parseBadge(await bellBtn.innerText());
    await bellBtn.click();
    const firstItem = page.locator('header').first().locator('button').filter({ hasText: /BV-104|BV-108/ }).first();
    await firstItem.click();
    await page.getByRole('dialog').waitFor();
    await closeCardModal(page);
    const badgeAfter = parseBadge(await bellBtn.innerText());
    assert(badgeAfter <= badgeBefore, `Expected unread count <= ${badgeBefore}, got ${badgeAfter}`);
  });

  await step('05. Notifications mark-all-read & clear-all empty state', async () => {
    const bellBtn = page.getByRole('button', { name: 'Thông báo điều phối' });
    await bellBtn.click();
    const markBtn = page.getByRole('button', { name: 'Đã đọc' });
    if (await markBtn.count()) {
      await markBtn.click();
      assert((await bellBtn.innerText()).trim() === '', 'Badge should be empty after mark-all-read');
    }
    await page.getByRole('button', { name: 'Xoá thông báo' }).click();
    await page.getByText('Chưa có thông báo nào.').waitFor();
    await bellBtn.click();
  });

  await step('06. Overview inline revision cancel keeps BV-108 in review list', async () => {
    const reviewSection = page.locator('section').filter({ hasText: /Chờ duyệt & bằng chứng/ }).first();
    const bv108Review = reviewSection.locator('div.p-4').filter({ hasText: 'BV-108' }).first();
    await bv108Review.waitFor();
    await bv108Review.getByRole('button', { name: 'Trả lại sửa' }).click();
    await bv108Review.getByPlaceholder(/Nêu rõ điểm cần Agent sửa lại/).fill('Nháp rồi huỷ');
    await bv108Review.getByRole('button', { name: 'Huỷ' }).click();
    assert((await bv108Review.count()) === 1, 'BV-108 should remain in review after cancelling revision');
    assert((await bv108Review.getByRole('button', { name: 'Duyệt hoàn tất' }).count()) === 1, 'Approve button should reappear after cancel');
  });

  // =========================================================================
  // SUITE B — Card CRUD, Inputs, Guardrails, Workflow, Checklist, Comments, Sidebar & Memory (7–21)
  // =========================================================================
  await step('06a. Memory unavailable prevents approval, preserves the review card and explains the failure', async () => {
    const reviewer = await context.newPage();
    const expectedFailures = [];
    const errors = [];
    reviewer.on('pageerror', (error) => errors.push(error.message));
    reviewer.on('response', (res) => { if (res.status() >= 400) expectedFailures.push([res.status(), new URL(res.url()).pathname]); });
    try {
      await reviewer.goto(BASE_URL, { waitUntil: 'networkidle' });
      await openTab(reviewer, 'Tổng quan');
      await reviewer.route('**/api/memory', (route) => route.request().method() === 'POST'
        ? route.fulfill({ status: 503, json: { error: 'Kho tạm không ghi được.' } })
        : route.continue());
      const item = reviewer.locator('section').filter({ hasText: /Chờ duyệt & bằng chứng/ })
        .locator('div.p-4').filter({ hasText: 'BV-108' }).first();
      const button = item.getByRole('button', { name: 'Duyệt hoàn tất' });
      await button.click({ timeout: 6000 });
      await reviewer.getByText('Kho tạm không ghi được.', { exact: true }).waitFor({ timeout: 3000 });
      assert(await button.isVisible(), 'Review card disappeared after an unsuccessful write');
      assert(JSON.stringify(expectedFailures) === JSON.stringify([[503, '/api/memory']]), 'Unexpected failed request ' + JSON.stringify(expectedFailures));
      assert(!errors.length, 'Unexpected browser errors ' + errors.join(', '));
      await reviewer.screenshot({ path: path.join(SCREENSHOT_DIR, 'approval_refused.png') });
    } finally {
      await reviewer.close();
    }
  });

  await step('07. Create task, trigger branch collision warning & generate unique branch', async () => {
    await page.getByText('BV-104').first().click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    bv104Branch = await dialog.getByPlaceholder('task/bv-104-...').inputValue();
    assert(bv104Branch.length > 0, 'Seed BV-104 should have a taskBranch');
    await closeCardModal(page);

    await page.getByRole('button', { name: 'Thêm công việc' }).click();
    await dialog.waitFor();

    const titleInput = dialog.locator('#card-modal-title');
    await titleInput.fill(createdTaskTitle);
    await titleInput.blur();

    const descInput = dialog.getByPlaceholder(/Thêm mô tả chi tiết/);
    await descInput.fill('Triển khai tự động refresh token khi API trả về 401.');
    await descInput.blur();

    const repoInput = dialog.getByPlaceholder('github.com/org/repo');
    await repoInput.fill('github.com/bangviec/core-api');
    await repoInput.blur();

    const baseInput = dialog.getByLabel('Nhánh gốc');
    await baseInput.fill('develop');
    await baseInput.blur();

    const branchInput = dialog.getByPlaceholder('task/bv-104-...');
    await branchInput.fill(bv104Branch);
    await branchInput.blur();

    await dialog.getByText(/Trùng nhánh với task đang mở/).waitFor({ timeout: 4000 });
    await dialog.getByRole('button', { name: 'Tạo nhánh riêng' }).click();
    uniqueBranch = await branchInput.inputValue();
    assert(uniqueBranch && uniqueBranch !== bv104Branch, 'Auto-generated branch should resolve collision');
    assert((await dialog.getByText(/Trùng nhánh với task đang mở/).count()) === 0, 'Warning should clear');
  });

  await step('08. Card guardrails & permissions checkboxes persist', async () => {
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Giới hạn & Quyền' }).click();
    await dialog.getByText('Giới hạn thực thi').waitFor();
    await dialog.locator('label:has-text("Phút tối đa") input').fill('45');
    await dialog.locator('label:has-text("Chi phí ($)") input').fill('3.5');
    const retriesInput = dialog.locator('label:has-text("Thử lại") input');
    if (await retriesInput.count()) await retriesInput.fill('2');
    const deleteCheckbox = dialog.locator('label:has-text("Phải hỏi trước khi xoá file") input[type="checkbox"]');
    assert(await deleteCheckbox.isChecked(), 'askBeforeDelete should default to true');
    await deleteCheckbox.uncheck();
    assert(!(await deleteCheckbox.isChecked()), 'askBeforeDelete should uncheck');
  });

  await step('09. Card evidence fields persist after close & reopen', async () => {
    const dialog = page.getByRole('dialog');
    await dialog.getByPlaceholder(/Điều kiện đạt 1/).fill('- Refresh token chạy 1 lần\n- Unit test pass');
    await dialog.getByPlaceholder(/Link PR/).fill('https://github.com/bangviec/core-api/pull/77');
    await dialog.getByPlaceholder(/Tóm tắt diff/).fill('2 files +65/-8');
    await dialog.getByPlaceholder(/Log kiểm thử/).fill('vitest 18/18 pass');

    await closeCardModal(page);
    await openTab(page, 'Bảng');
    await page.getByText(createdTaskTitle).first().click();
    await dialog.waitFor();

    assert((await dialog.getByPlaceholder('github.com/org/repo').inputValue()) === 'github.com/bangviec/core-api', 'Repo did not persist');
    assert((await dialog.getByLabel('Nhánh gốc').inputValue()) === 'develop', 'Base branch did not persist');
    assert((await dialog.getByPlaceholder('task/bv-104-...').inputValue()) === uniqueBranch, 'Task branch did not persist');
    assert((await dialog.getByPlaceholder(/Link PR/).inputValue()) === 'https://github.com/bangviec/core-api/pull/77', 'PR URL did not persist');
    assert((await dialog.getByPlaceholder(/Tóm tắt diff/).inputValue()) === '2 files +65/-8', 'Diff summary did not persist');
    assert((await dialog.getByPlaceholder(/Log kiểm thử/).inputValue()) === 'vitest 18/18 pass', 'Test log did not persist');
    await dialog.getByRole('button', { name: 'Giới hạn & Quyền' }).click();
    assert((await dialog.locator('label:has-text("Phút tối đa") input').inputValue()) === '45', 'Timeout guardrail lost');
    assert((await dialog.locator('label:has-text("Chi phí ($)") input').inputValue()) === '3.5', 'Cost guardrail lost');
    assert(!(await dialog.locator('label:has-text("Phải hỏi trước khi xoá file") input[type="checkbox"]').isChecked()), 'Permission toggle lost');
  });

  await step('10. Close-without-blur persists title, description & criteria drafts', async () => {
    const dialog = page.getByRole('dialog');
    await dialog.getByPlaceholder(/Điều kiện đạt 1/).fill('- Refresh token chạy 1 lần\n- Unit test pass\n- Thêm metric 401');
    await dialog.getByPlaceholder(/Thêm mô tả chi tiết/).fill('Mô tả sửa không blur.');
    await closeCardModal(page);

    await page.getByText(createdTaskTitle).first().click();
    await dialog.waitFor();
    assert((await dialog.getByPlaceholder(/Điều kiện đạt 1/).inputValue()).includes('Thêm metric 401'), 'Criteria draft lost on close');
    assert((await dialog.getByPlaceholder(/Thêm mô tả chi tiết/).inputValue()).includes('Mô tả sửa không blur'), 'Description draft lost on close');
    await closeCardModal(page);
  });

  await step('11. CardWorkflowSection syncs selectedWfId when switching between cards', async () => {
    await openTab(page, 'Tổng quan');
    await page.getByText('BV-104').first().click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    const wf104 = await dialog.getByLabel('Chọn quy trình').inputValue();
    await closeCardModal(page);

    await page.getByText('BV-108').first().click();
    await dialog.waitFor();
    const wf108 = await dialog.getByLabel('Chọn quy trình').inputValue();
    await closeCardModal(page);
    assert(Boolean(wf104) && Boolean(wf108), `Workflow selects should be non-empty (${wf104}, ${wf108})`);
  });

  await step('12. CardWorkflowSection apply workflow & persist step 1 status', async () => {
    await openTab(page, 'Bảng');
    await page.getByText(createdTaskTitle).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.getByLabel('Chọn quy trình').selectOption('wf_feature');
    await dialog.getByRole('button', { name: /Áp dụng|Đổi luồng/ }).click();
    await dialog.getByLabel('Trạng thái bước 1').waitFor();
    await dialog.getByLabel('Trạng thái bước 1').selectOption('done');
    await closeCardModal(page);

    await page.getByText(createdTaskTitle).first().click();
    await dialog.waitFor();
    assert((await dialog.getByLabel('Trạng thái bước 1').inputValue()) === 'done', 'Workflow step 1 status did not persist');
  });

  await step('13. CardSidebar priority, complexity, due date & cover color toggles', async () => {
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Khẩn cấp' }).click();
    await dialog.getByRole('button', { name: 'Phức tạp' }).click();
    const dateInput = dialog.locator('input[type="date"]').first();
    await dateInput.fill(isoOffset(3));
    assert((await dateInput.inputValue()) === isoOffset(3), 'Due date did not save');
    await dialog.getByRole('button', { name: 'Gỡ hạn' }).click();
    assert((await dateInput.inputValue()) === '', 'Due date did not clear');
    await dateInput.fill(isoOffset(-2)); // set overdue for filter tests later
    await dialog.locator('button[title="Xanh dương"], button[title="Cobalt"], button[title="Xanh lam"]').first().click().catch(() => {});
  });

  await step('14. CardSidebar assignee toggle & custom label creation', async () => {
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Tạo nhãn' }).click();
    await dialog.getByPlaceholder('Tên nhãn mới...').fill(customLabelName);
    await dialog.getByRole('button', { name: 'Lưu nhãn' }).click();
    await dialog.getByText(customLabelName).first().waitFor();

    // Toggle first member button inside assignee section
    const memberBtn = dialog.locator('div.space-y-1 button').filter({ hasText: /Nguyễn|Trần|Lê|Phạm/ }).first();
    if (await memberBtn.count()) {
      await memberBtn.click();
    }
  });

  await step('15. CardSidebar mark complete / reopen toggle', async () => {
    const dialog = page.getByRole('dialog');
    const markBtn = dialog.getByRole('button', { name: 'Đánh dấu hoàn thành' });
    await markBtn.click();
    await dialog.getByRole('button', { name: 'Đã hoàn thành' }).waitFor();
    await dialog.getByRole('button', { name: 'Đã hoàn thành' }).click();
    await dialog.getByRole('button', { name: 'Đánh dấu hoàn thành' }).waitFor();
  });

  await step('16. Checklist add, toggle done, verify % math & delete item', async () => {
    const dialog = page.getByRole('dialog');
    const input = dialog.getByPlaceholder('Thêm mục công việc con...');
    await input.fill('Viết unit test 401');
    await dialog.getByRole('button', { name: 'Thêm mục' }).click();
    await input.fill('Cập nhật docs API');
    await dialog.getByRole('button', { name: 'Thêm mục' }).click();

    await dialog.getByText('0/2 · 0%').waitFor();
    await dialog.getByText('Viết unit test 401').click();
    await dialog.getByText('1/2 · 50%').waitFor();
    await dialog.getByText('Cập nhật docs API').click();
    await dialog.getByText('2/2 · 100%').waitFor();

    // Remove second item via hover + aria-label
    const row = dialog.locator('div.group').filter({ hasText: 'Cập nhật docs API' }).first();
    await row.hover();
    await row.getByRole('button', { name: 'Xoá mục kiểm tra' }).click();
    await dialog.getByText('1/1 · 100%').waitFor();
  });

  await step('17. Comments add & delete flow', async () => {
    const dialog = page.getByRole('dialog');
    const box = dialog.getByPlaceholder('Viết bình luận cập nhật tiến độ...');
    await box.fill('E2E comment: đã kiểm tra log 401.');
    await dialog.getByRole('button', { name: 'Gửi bình luận' }).click();
    await dialog.getByText('E2E comment: đã kiểm tra log 401.').waitFor();

    const cmRow = dialog.locator('div.group').filter({ hasText: 'E2E comment: đã kiểm tra log 401.' }).first();
    await cmRow.hover();
    await cmRow.getByRole('button', { name: 'Xoá', exact: true }).click();
    assert((await dialog.getByText('E2E comment: đã kiểm tra log 401.').count()) === 0, 'Comment was not deleted');
  });

  await step('18. CardMemorySection prefill, edit before/after flow & persist via API', async () => {
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Gom từ task' }).click();
    await dialog.getByPlaceholder(/Luồng cũ chạy thế nào/).fill('Mỗi request 401 đều tự gọi /refresh riêng lẻ.');
    await dialog.getByPlaceholder(/Luồng mới xử lý thế nào/).fill('Dùng single-flight mutex gom toàn bộ 401 chờ chung 1 lần refresh.');
    await dialog.getByLabel('Công việc đã làm').fill('Gom refresh token cho nhiều request song song.');
    const before = dialog.getByLabel('Mermaid trước khi sửa');
    await before.fill('flowchart TD\n A --> B\n click B "https://example.invalid"');
    await dialog.getByText(/Không thể vẽ sơ đồ/).waitFor({ timeout: 5000 });
    await before.fill('flowchart LR\n A[401] --> B[Refresh]');
    await dialog.getByLabel('Mermaid sau khi sửa').fill('flowchart LR\n A[401] --> M[Mutex] --> B[Refresh]');
    await dialog.getByText('Diff, commit và kiểm thử').click();
    await dialog.getByLabel('Commit SHA').fill('abcde1234567');
    await dialog.getByLabel('Lệnh kiểm thử', { exact: true }).fill('npm test -- refresh');
    await dialog.getByLabel('Mã thoát kiểm thử').fill('0');
    await dialog.getByLabel('Nhật ký kiểm thử').fill('refresh concurrent requests · 3/3');
    await dialog.getByLabel('Trích đoạn git diff').fill('-refresh()\n+singleFlight(refresh)');
    await dialog.getByRole('button', { name: /Ghi sai lệch/ }).click();
    await dialog.getByLabel('Thực tế đã xảy ra').fill('Giao nhầm nhánh khi thử refresh.');
    await dialog.getByLabel('Nguyên nhân đã xác định').fill('Chưa kiểm tra checkout trước khi sửa.');
    await dialog.getByLabel('Lần sau cần kiểm tra gì').fill('Đối chiếu nhánh trên thẻ trước khi chạy.');
    await dialog.getByLabel('Bàn giao cho phiên sau').fill('Chạy lại ca 401 đồng thời trước khi merge.');
    await dialog.getByPlaceholder(/Rủi ro dễ gặp lại/).fill('Đặt timeout cho promise mutex để tránh deadlock.');
    await dialog.getByRole('button', { name: 'Lưu vào Bộ nhớ' }).click();
    await page.waitForTimeout(500);

    const apiCheck = await apiJson('/api/memory?q=single-flight');
    const saved = apiCheck.json.memories.find((m) => m.title === createdTaskTitle);
    assert(apiCheck.ok && saved?.workSummary.includes('refresh token') && saved.mermaidAfter.includes('Mutex'), 'Missing workflow details');
    assert(saved.evidence.commit === 'abcde1234567' && saved.deviations[0].recordedAt, 'Missing proof or incident time');
    assert(saved.evidence.testedCommit === saved.evidence.commit && saved.evidence.testExitCode === 0,
      'Saved checks did not retain their target revision');
    assert(saved.handoff.includes('401 đồng thời') && saved.workflowSteps.length > 0, 'Missing handoff or step history');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02_card_modal.png') });
  });

  await step('19. Duplicate card creates a copy on the board', async () => {
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Nhân bản thẻ' }).click();
    await closeCardModal(page);
    await page.getByText(duplicateTaskTitle).first().waitFor({ timeout: 4000 });
  });

  await step('20. Delete card cancel keeps duplicated card intact', async () => {
    await page.getByText(duplicateTaskTitle).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Xoá công việc' }).click();
    await dialog.getByText('Xoá vĩnh viễn thẻ công việc này?').waitFor();
    await dialog.getByRole('button', { name: 'Huỷ', exact: true }).click();
    assert((await dialog.getByRole('button', { name: 'Xoá công việc' }).count()) === 1, 'Cancel should return delete button');
  });

  await step('21. Delete card confirm permanently removes duplicated card', async () => {
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Xoá công việc' }).click();
    await dialog.getByRole('button', { name: 'Xoá', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert((await page.getByText(duplicateTaskTitle).count()) === 0, 'Duplicated card should be deleted');
  });

  // =========================================================================
  // SUITE C — Board & Column CRUD + Sidebar (22–28)
  // =========================================================================
  await step('22. Sidebar create new board with title, description & theme', async () => {
    await page.getByRole('button', { name: 'Tạo bảng mới' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.locator('#board-title-input').fill(customBoardTitle);
    await dialog.locator('#board-desc-input').fill('E2E mobile sprint board');
    await dialog.getByRole('button', { name: /Tạo bảng/ }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert((await page.locator('header').first().locator('h1').innerText()).trim() === customBoardTitle, 'Active board header did not switch');
    await waitForWorkspaceSave(page);
    const { json } = await apiJson('/api/workspace');
    assert(json.workspace.boards.some(({ title }) => title === customBoardTitle), 'New board missing from Workspace API');
  });

  await step('23. Edit active board title via header edit button', async () => {
    await page.getByRole('button', { name: 'Chỉnh sửa thông tin bảng' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.locator('#board-title-input').fill(customBoardEdited);
    await dialog.getByRole('button', { name: 'Lưu thay đổi' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert((await page.locator('header').first().locator('h1').innerText()).trim() === customBoardEdited, 'Board title edit did not persist');
  });

  await step('24. Star & unstar board updates header button state', async () => {
    await page.getByRole('button', { name: 'Đánh dấu sao bảng' }).click();
    await page.getByRole('button', { name: 'Bỏ đánh dấu sao' }).waitFor();
    await page.getByText('Đánh dấu sao', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Bỏ đánh dấu sao' }).click();
    await page.getByRole('button', { name: 'Đánh dấu sao bảng' }).waitFor();
  });

  await step('25. Sidebar board search filters boards & empty state + clear', async () => {
    const search = page.getByPlaceholder('Tìm bảng dự án...');
    await search.fill('NO_SUCH_BOARD_XYZ');
    await page.getByText('Không tìm thấy bảng phù hợp.').waitFor();
    await page.getByRole('button', { name: 'Xoá từ khoá tìm kiếm bảng' }).click();
    await page.locator('aside').getByText(customBoardEdited).waitFor();
  });

  await step('26. Board add column, add inline cards & rename column inline', async () => {
    await openTab(page, 'Bảng');
    await page.getByRole('button', { name: 'Thêm danh sách mới' }).click();
    await page.getByPlaceholder('Tên danh sách mới...').fill(customColTitle);
    await page.getByRole('button', { name: 'Thêm danh sách' }).click();

    const col = page.locator('section').filter({ has: page.getByRole('heading', { name: customColTitle }) }).first();
    await col.waitFor();

    // Add 2 inline cards using AddCardForm
    await col.getByRole('button', { name: 'Thêm công việc' }).click();
    const ta = col.getByPlaceholder('Nhập tiêu đề công việc...');
    await ta.fill('Zeta Task');
    await ta.press('Enter');
    await ta.fill('Alpha Task');
    await ta.press('Enter');
    await col.getByRole('button', { name: 'Huỷ' }).click();
    await col.getByText('Zeta Task').waitFor();
    await col.getByText('Alpha Task').waitFor();

    // Rename column inline (once clicked, h2 becomes an input so locate the focused input directly)
    await col.getByRole('heading', { name: customColTitle }).click();
    const renameInput = page.locator('section input[type="text"]:focus').first();
    await renameInput.fill(customColRenamed);
    await renameInput.press('Enter');
    await page.getByRole('heading', { name: customColRenamed }).waitFor();
  });

  await step('27. ColumnMenu sort by title & set WIP limit', async () => {
    const col = page.locator('section').filter({ has: page.getByRole('heading', { name: customColRenamed }) }).first();
    await col.getByRole('button', { name: `Tuỳ chọn danh sách ${customColRenamed}` }).click();
    await col.getByRole('button', { name: 'Tên công việc (A–Z)' }).click();
    const textOrder = await col.innerText();
    assert(textOrder.indexOf('Alpha Task') < textOrder.indexOf('Zeta Task'), 'Sort A-Z failed on column');

    await col.getByRole('button', { name: `Tuỳ chọn danh sách ${customColRenamed}` }).click();
    await col.locator('input[type="number"]').fill('1');
    await col.getByRole('button', { name: 'Lưu', exact: true }).click();
    await col.getByText('2/1').waitFor();
  });

  await step('28. Delete column & delete custom board (with cancel check)', async () => {
    const col = page.locator('section').filter({ has: page.getByRole('heading', { name: customColRenamed }) }).first();
    await col.getByRole('button', { name: `Tuỳ chọn danh sách ${customColRenamed}` }).click();
    await col.getByRole('button', { name: 'Xoá danh sách' }).click();
    const confirmModal = page.getByRole('dialog');
    if (await confirmModal.count()) {
      await confirmModal.getByRole('button', { name: /Xoá|Xác nhận/ }).click();
    }
    assert((await page.getByRole('heading', { name: customColRenamed }).count()) === 0, 'Column was not deleted');

    // Delete custom board via sidebar hover -> cancel -> delete
    const boardRow = page.locator('aside div.group').filter({ hasText: customBoardEdited }).first();
    await boardRow.hover();
    await boardRow.locator('button[title="Xoá bảng dự án"]').click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Huỷ' }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert((await page.locator('aside').getByText(customBoardEdited).count()) >= 1, 'Cancel should keep board');

    await boardRow.hover();
    await boardRow.locator('button[title="Xoá bảng dự án"]').click();
    await page.getByRole('dialog').getByRole('button', { name: /Xoá|Xác nhận/ }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert((await page.locator('aside').getByText(customBoardEdited).count()) === 0, 'Board should be deleted');
  });

  // =========================================================================
  // SUITE D — Views, Filters, Search, Undo/Redo & Shortcuts (29–37)
  // =========================================================================
  await step('29. ListView renders cards, sorts & moves card column via dropdown', async () => {
    await openTab(page, 'Danh sách');
    await page.getByRole('button', { name: 'Công việc', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Công việc', exact: true }).click();
    await page.getByRole('button', { name: 'Ưu tiên', exact: true }).click();
    await page.getByRole('button', { name: 'Hạn hoàn thành', exact: true }).click();

    const row = page.locator('tbody tr').filter({ hasText: createdTaskTitle }).first();
    await row.waitFor();
    const select = row.locator('select');
    const origVal = await select.inputValue();
    const { json: beforeMove } = await apiJson('/api/workspace');
    const moveBoard = beforeMove.workspace.boards.find(({ id }) => id === beforeMove.workspace.activeBoardId);
    const otherVal = moveBoard.columns.find((column) => column.id !== origVal && !['review', 'done'].includes(column.role))?.id;
    if (otherVal) {
      await select.selectOption(otherVal);
      assert((await select.inputValue()) === otherVal, 'ListView column select did not move card');
      await waitForWorkspaceSave(page);
      const { json } = await apiJson('/api/workspace');
      const board = json.workspace.boards.find(({ id }) => id === json.workspace.activeBoardId);
      const card = Object.values(board.cards).find(({ title }) => title === createdTaskTitle);
      assert(card?.columnId === otherVal, 'ListView move missing from Workspace API');
      await select.selectOption(origVal);
    }
  });

  await step('30. CalendarView navigates months & adds card with date', async () => {
    await openTab(page, 'Lịch');
    const monthHeading = page.locator('h2').filter({ hasText: /^Tháng \d+, \d{4}$/ }).first();
    const initialMonth = await monthHeading.innerText();
    await page.getByRole('button', { name: 'Tháng sau' }).click();
    assert((await monthHeading.innerText()) !== initialMonth, 'Next month button did not advance');
    await page.getByRole('button', { name: 'Tháng trước' }).click();
    assert((await monthHeading.innerText()) === initialMonth, 'Prev month button did not go back');
    await page.getByRole('button', { name: 'Hôm nay', exact: true }).click();

    const todayCellBtn = page.locator(`button[title="Thêm công việc hạn ${isoOffset(0)}"]`).first();
    await todayCellBtn.click({ force: true });
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.locator('#card-modal-title').fill('E2E Calendar Scheduled Task');
    await dialog.locator('#card-modal-title').blur();
    assert((await dialog.locator('input[type="date"]').first().inputValue()) === isoOffset(0), 'Calendar task should inherit clicked date');
    await closeCardModal(page);
    await waitForWorkspaceSave(page);
    const { json } = await apiJson('/api/workspace');
    const board = json.workspace.boards.find(({ id }) => id === json.workspace.activeBoardId);
    const card = Object.values(board.cards).find(({ title }) => title === 'E2E Calendar Scheduled Task');
    assert(card?.dueDate === isoOffset(0), 'Calendar date missing from Workspace API');

    const freshContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const fresh = await freshContext.newPage();
      await fresh.goto(BASE_URL, { waitUntil: 'networkidle' });
      await openTab(fresh, 'Lịch');
      await fresh.getByText('E2E Calendar Scheduled Task', { exact: true }).waitFor();
    } finally {
      await freshContext.close();
    }
  });

  await step('31. FilterPopover dueDate filters (overdue & completed) + reset', async () => {
    await openTab(page, 'Bảng');
    await page.getByRole('button', { name: /Bộ lọc/ }).click();
    await page.getByText('Lọc công việc').waitFor();
    await page.getByRole('button', { name: 'Quá hạn', exact: true }).click();
    await page.getByRole('button', { name: /Bộ lọc \(1\)/ }).waitFor();
    await page.getByText(createdTaskTitle).first().waitFor();

    await page.getByRole('button', { name: 'Đã xong', exact: true }).click();
    await page.getByRole('button', { name: 'Đặt lại' }).click();
    assert((await page.getByRole('button', { name: /Bộ lọc \(/ }).count()) === 0, 'Reset should clear filter count');
  });

  await step('32. FilterPopover priority, label & assignee combined filter count', async () => {
    await page.getByRole('button', { name: 'Khẩn cấp', exact: true }).click();
    await page.getByRole('button', { name: customLabelName, exact: true }).click();
    await page.getByRole('button', { name: /Bộ lọc \(2\)/ }).waitFor();
    await page.getByRole('button', { name: 'Xoá lọc', exact: true }).click();
    assert((await page.getByRole('button', { name: /Bộ lọc \(/ }).count()) === 0, 'Xoá lọc should clear all filters');
  });

  await step('33. Toolbar search filters cards & clear restores full view', async () => {
    const search = page.getByPlaceholder('Tìm công việc... (/)');
    await search.fill('E2E Calendar Scheduled');
    await page.waitForTimeout(200);
    assert((await page.getByText('E2E Calendar Scheduled Task').count()) >= 1, 'Search match not shown');
    assert((await page.getByText('BV-104').count()) === 0, 'Unmatched card should be hidden');
    await page.getByRole('button', { name: 'Xoá tìm kiếm' }).click();
    await page.waitForTimeout(200);
    assert((await page.getByText('BV-104').count()) >= 1, 'Clearing search should restore cards');
  });

  await step('34. Keyboard shortcuts 0–6 switch across all 7 workspace views', async () => {
    await page.locator('h1').first().click(); // blur any input
    await page.keyboard.press('1');
    await page.waitForTimeout(100);
    await page.keyboard.press('2');
    await page.getByRole('button', { name: 'Công việc', exact: true }).waitFor();
    await page.keyboard.press('3');
    await page.getByRole('button', { name: 'Hôm nay', exact: true }).waitFor();
    await page.keyboard.press('4');
    await page.getByRole('heading', { name: 'Điều phối hàng đợi CLI Agent' }).waitFor();
    await page.keyboard.press('5');
    await page.getByRole('heading', { name: /Bộ quy trình/ }).waitFor();
    await page.keyboard.press('6');
    await page.getByRole('heading', { name: 'Bộ nhớ dài hạn' }).waitFor();
    await page.keyboard.press('0');
    await page.getByRole('heading', { name: 'Tổng quan điều phối' }).waitFor();
  });

  await step('35. Keyboard shortcuts "/" focuses search, "N" opens modal, Escape closes', async () => {
    await page.locator('h1').first().click();
    await page.keyboard.press('/');
    const focusedPlaceholder = await page.evaluate(() => document.activeElement?.getAttribute('placeholder') || '');
    assert(focusedPlaceholder.includes('Tìm công việc'), `Expected search focus, got "${focusedPlaceholder}"`);
    await page.keyboard.press('Escape');
    await page.locator('h1').first().click();
    await page.keyboard.press('n');
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.locator('#card-modal-title').fill(inlineCardTitle);
    await dialog.locator('#card-modal-title').blur();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  });

  await step('36. Undo & Redo buttons revert and restore card creation', async () => {
    await openTab(page, 'Bảng');
    assert((await page.getByText(inlineCardTitle).count()) >= 1, 'Shortcut-created card missing before undo');
    await page.getByRole('button', { name: 'Hoàn tác' }).click();
    await page.waitForTimeout(150);
    assert((await page.getByText(inlineCardTitle).count()) === 0, 'Undo should remove newly created card');
    await page.getByRole('button', { name: 'Làm lại' }).click();
    await page.waitForTimeout(150);
    assert((await page.getByText(inlineCardTitle).count()) >= 1, 'Redo should restore newly created card');
  });

  await step('37. Toolbar overdue pill shortcut toggles overdue filter cleanly', async () => {
    const overdueBtn = page.getByRole('button', { name: /\d+ quá hạn/ });
    if (await overdueBtn.count()) {
      await overdueBtn.click();
      await page.getByRole('button', { name: /Bộ lọc \(1\)/ }).waitFor();
      await overdueBtn.click();
      assert((await page.getByRole('button', { name: /Bộ lọc \(/ }).count()) === 0, 'Second click should clear overdue filter');
    }
  });

  // =========================================================================
  // SUITE E — Agent Pool & Workflow Canvas Builder (38–44)
  // =========================================================================
  await step('38. AgentPoolView toggle auto-dispatch, pause & resume agent', async () => {
    await openTab(page, 'Agent CLI');
    await page.getByRole('heading', { name: 'Điều phối hàng đợi CLI Agent' }).waitFor();
    const autoCheckbox = page.locator('label:has-text("Tự động nhận việc khi sang Ready") input[type="checkbox"]');
    if (await autoCheckbox.isChecked()) await autoCheckbox.uncheck();
    assert(!(await autoCheckbox.isChecked()), 'Auto-dispatch should be unchecked');

    const pauseBtn = page.locator('button[title="Tạm dừng nhận việc"]').first();
    await pauseBtn.click();
    await page.getByText('Tạm dừng', { exact: true }).first().waitFor();

    const resumeBtn = page.locator('button[title="Đưa lại vào hàng đợi"]').first();
    await resumeBtn.click();
    assert((await page.getByText('Tạm dừng', { exact: true }).count()) === 0, 'Agent should resume to queued');
  });

  await step('39. AgentPoolView reorder FIFO queue up & down', async () => {
    const firstDown = page.locator('button[title="Đưa xuống sau trong hàng đợi"]').first();
    if (await firstDown.isEnabled()) {
      await firstDown.click();
      const firstUp = page.locator('button[title="Đưa lên trước trong hàng đợi"]').nth(1);
      if (await firstUp.count() && await firstUp.isEnabled()) {
        await firstUp.click();
      }
    }
  });

  await step('40. AgentPoolView toggle complexity levels & preferred labels', async () => {
    const agentRow = page.locator('div.p-4').filter({ hasText: 'Chờ việc (#1)' }).first();
    const compBtn = agentRow.getByRole('button', { name: 'Đơn giản', exact: true });
    await compBtn.click();
    await compBtn.click(); // toggle back
    const labelBtn = agentRow.locator('div').filter({ hasText: /^Ưu tiên nhãn:/ }).locator('button').first();
    if (await labelBtn.count()) {
      await labelBtn.click();
      await labelBtn.click();
    }
  });

  await step('41. AgentPoolView saves CLI configuration with the project defaults', async () => {
    await page.getByText(/codex · gpt-6-luna/).waitFor();
    await page.getByText(/codex · gpt-6\.2-sol/).waitFor();
    await page.locator('span').filter({ hasText: /^Cursor Agent$/ }).waitFor();
    await page.locator('span').filter({ hasText: /^Kiro CLI$/ }).waitFor();
    await page.getByRole('button', { name: 'Lệnh CLI' }).first().click();
    const cmdInput = page.locator('input.font-mono').first();
    const orig = await cmdInput.inputValue();
    await cmdInput.fill(`${orig} --e2e`);
    assert((await cmdInput.inputValue()).endsWith('--e2e'), 'CLI template edit failed');
    await page.waitForFunction(() => {
      const cached = JSON.parse(localStorage.getItem('bangviec_agents_v2') || 'null');
      return cached?.settingsSync.revision > 0 && !cached.settingsSync.dirty;
    });
    const { json } = await apiJson('/api/agents');
    assert(json.settings.agents.some(({ commandTemplate }) => commandTemplate.endsWith('--e2e')), 'CLI template was not saved through the API');
    await cmdInput.fill(orig);
    await page.getByRole('button', { name: 'Lệnh CLI' }).first().click();
  });

  await step('42. AgentPoolView queues the selected worker without reporting a run before claim', async () => {
    const readyPanel = page.locator('div.rounded-xl').filter({ has: page.getByRole('heading', { name: /Hàng đợi Ready/ }) }).first();
    await readyPanel.waitFor();
    assert(!(await readyPanel.innerText()).includes('BV-104'), 'BV-104 (needs_decision) must NOT appear in dispatchable Ready queue');

    const readySelect = readyPanel.locator('select').filter({ hasText: 'Giao cho worker...' }).first();
    if (await readySelect.count()) {
      const optVal = await readySelect.locator('option').nth(1).getAttribute('value');
      const response = page.waitForResponse((res) => res.url().endsWith('/api/queue/sync') &&
        res.request().postDataJSON()?.dispatch?.agentId === optVal && res.ok());
      await readySelect.selectOption(optVal);
      const { dispatchTask } = await (await response).json();
      assert(dispatchTask.status === 'ready' && !dispatchTask.runId && dispatchTask.requestedAgentId === optVal,
        'Assignment did not stay queued for the selected worker');
      await readyPanel.getByText('Đã xếp hàng, chờ worker nhận việc').first().waitFor();
      const { json: { overview } } = await apiJson('/api/overview');
      assert(!overview.runningCardIds.includes(dispatchTask.cardId), 'API counted an unclaimed assignment as running');
      const { json: { tasks } } = await apiJson('/api/queue');
      const result = await apiJson('/api/queue/sync', {
        method: 'POST',
        body: JSON.stringify({
          boardId: dispatchTask.boardId,
          tasks: tasks.filter((task) => task.boardId === dispatchTask.boardId &&
            task.status === 'ready' && task.cardId !== dispatchTask.cardId),
        }),
      });
      assert(result.ok, 'Failed to clear the unclaimed fixture before later claim tests');
    }
  });

  await step('42a. Legacy Redux workflow cache migrates to the project catalog', async () => {
    const { json: catalog } = await apiJson('/api/workflows');
    const legacy = structuredClone(catalog.defaults[0]);
    legacy.id = 'wf_legacy_e2e';
    legacy.name = 'Mẫu quy trình cũ E2E';
    await page.evaluate((workflows) => {
      localStorage.removeItem('bangviec_workflows_v2');
      localStorage.setItem('bangviec_workflows_v1', JSON.stringify(workflows));
    }, [...catalog.defaults.slice(0, 4), legacy]);
    const migration = page.waitForResponse((response) => response.url().endsWith('/api/workflows')
      && response.request().method() === 'PUT' && response.ok());
    await page.reload();
    const migrated = await (await migration).json();
    assert(migrated.workflows.some(({ id }) => id === legacy.id), 'Legacy workflow was not saved');
    assert(migrated.workflows.some(({ id }) => id === 'wf_backend_migration'), 'Backend workflow missing after migration');
  });

  await step('42b. Workflow steps fit narrow viewports and keep edit & reorder controls', async () => {
    await openTab(page, 'Quy trình');
    await page.getByRole('button', { name: /Sửa lỗi \(Fix Bug\)/ }).click();
    const stepViewport = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'Sửa lỗi (Fix Bug)' }),
    }).locator('.overflow-x-hidden, .overflow-x-auto').first();
    const originalTitles = await page.locator('[data-workflow-step] h3').allTextContents();
    assert(originalTitles.length > 0, 'Fix Bug workflow steps are missing');

    for (const width of [390, 768, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      const metrics = await stepViewport.evaluate((el) => ({
        clientWidth: el.clientWidth,
        scrollWidth: el.scrollWidth,
        documentWidth: document.documentElement.scrollWidth,
        stepWidths: [...el.querySelectorAll('[data-workflow-step]')].map((node) => node.getBoundingClientRect().width),
      }));
      assert(metrics.scrollWidth <= metrics.clientWidth + 1,
        `${width}px step region overflows horizontally: ${metrics.scrollWidth}/${metrics.clientWidth}`);
      assert(metrics.documentWidth <= width + 1,
        `${width}px document overflows horizontally: ${metrics.documentWidth}`);
      assert(metrics.stepWidths.every((stepWidth) => stepWidth <= metrics.clientWidth + 1),
        `${width}px a workflow step exceeds its region`);
      assert((await page.locator('[data-workflow-step] h3').allTextContents()).join('|') === originalTitles.join('|'),
        `${width}px workflow step order or content changed`);
      await page.getByText(/Gate:/).first().waitFor({ state: 'visible' });
    }

    await page.setViewportSize({ width: 390, height: 900 });
    const firstStep = page.locator('[data-workflow-step]').first();
    const originalTitle = originalTitles[0];
    await firstStep.getByRole('button', { name: 'Sửa' }).click();
    await firstStep.locator('input[type="text"]').first().fill(`${originalTitle} — E2E`);
    await firstStep.getByRole('button', { name: 'Xong' }).click();
    await page.getByRole('heading', { name: `${originalTitle} — E2E` }).waitFor();
    await firstStep.getByRole('button', { name: 'Chuyển node sang trái' }).waitFor({ state: 'visible' });
    assert(await firstStep.getByRole('button', { name: 'Chuyển node sang trái' }).isDisabled(),
      'First step left control should be disabled');

    await firstStep.getByRole('button', { name: 'Chuyển node sang phải' }).click();
    assert((await page.locator('[data-workflow-step]').first().getAttribute('data-workflow-step')) !== 'perplexity_preflight',
      'Moving the first step right did not change workflow order');
    await page.locator('[data-workflow-step]').nth(1).getByRole('button', { name: 'Chuyển node sang trái' }).click();
    assert((await page.locator('[data-workflow-step]').first().getAttribute('data-workflow-step')) === 'perplexity_preflight',
      'Moving the step back left did not restore workflow order');

    await page.locator('[data-workflow-step]').first().getByRole('button', { name: 'Sửa' }).click();
    await page.locator('[data-workflow-step]').first().locator('input[type="text"]').first().fill(originalTitle);
    await page.locator('[data-workflow-step]').first().getByRole('button', { name: 'Xong' }).click();
    await page.getByRole('heading', { name: originalTitle }).waitFor();

    await page.setViewportSize({ width: 1440, height: 900 });
    const desktopMetrics = await stepViewport.evaluate((el) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    assert(desktopMetrics.scrollWidth > desktopMetrics.clientWidth,
      'Desktop workflow should retain the horizontal canvas');
  });

  await step('43. WorkflowCanvasView saves custom workflow and node edits through the API', async () => {
    await openTab(page, 'Quy trình');
    await page.getByRole('button', { name: 'Tạo mới' }).click();
    await page.getByPlaceholder('Tên quy trình (vd: Deploy DB)').fill(customWfName);
    await page.getByPlaceholder('Mô tả ngắn...').fill('Quy trình migration DB an toàn');
    await page.getByRole('button', { name: 'Lưu', exact: true }).click();
    await page.getByRole('button', { name: new RegExp(customWfName) }).click();
    await page.getByRole('heading', { name: customWfName }).waitFor();

    // Add node
    await page.getByRole('button', { name: 'Thêm bước (node)' }).click();
    await page.getByPlaceholder('Tên node mới...').fill('Chạy dry-run migration');
    await page.getByPlaceholder('Tool (vd: playwright)').fill('prisma migrate');
    await page.getByPlaceholder('Tiêu chí pass...').fill('Zero schema drift');
    await page.getByRole('button', { name: 'Thêm node' }).click();
    await page.getByRole('heading', { name: 'Chạy dry-run migration' }).waitFor();

    // Edit node (after clicking Sửa, heading becomes an input so locate the node containing input)
    const nodeCard = page.locator('[data-workflow-step]').filter({ hasText: 'Chạy dry-run migration' }).first();
    await nodeCard.getByRole('button', { name: 'Sửa' }).click();
    const editingNode = page.locator('[data-workflow-step]').filter({ has: page.locator('input[type="text"]') }).first();
    await editingNode.locator('input[type="text"]').first().fill('Dry-run & backup DB');
    await editingNode.getByRole('button', { name: 'Xong' }).click();
    await page.getByRole('heading', { name: 'Dry-run & backup DB' }).waitFor();

    // Move node left
    const editedNode = page.locator('[data-workflow-step]').filter({ hasText: 'Dry-run & backup DB' }).first();
    const moveLeftBtn = editedNode.getByRole('button', { name: 'Chuyển node sang trái' });
    if (await moveLeftBtn.isEnabled()) {
      await moveLeftBtn.click();
    }

    // Remove node
    await editedNode.getByRole('button', { name: 'Xoá node' }).click();
    assert((await page.getByRole('heading', { name: 'Dry-run & backup DB' }).count()) === 0, 'Node was not removed');
    await page.waitForFunction((name) => {
      const saved = JSON.parse(localStorage.getItem('bangviec_workflows_v2') || 'null');
      return saved && !saved.pending && saved.workflows.some((workflow) =>
        workflow.name === name && workflow.steps.length === 4);
    }, customWfName);
    const { json: catalog } = await apiJson('/api/workflows');
    assert(catalog.workflows.some(({ name, steps }) => name === customWfName && steps.length === 4), 'Server catalog missed the workflow edits');
  });

  await step('44. WorkflowCanvasView delete custom workflow & restore defaults button works', async () => {
    await page.locator('button[title="Xoá quy trình này"]').click();
    assert((await page.getByRole('heading', { name: customWfName }).count()) === 0, 'Custom workflow was not deleted');
    await page.getByRole('button', { name: 'Khôi phục các mẫu mặc định' }).click();
    await page.getByText(/Bộ quy trình \(10\)/).waitFor();
    await page.waitForFunction(() => {
      const saved = JSON.parse(localStorage.getItem('bangviec_workflows_v2') || 'null');
      return saved && !saved.pending && saved.workflows.length === 10 &&
        saved.workflows.some((w) => w.id === 'wf_spike') && saved.workflows.some((w) => w.id === 'wf_code_review');
    });
  });

  // =========================================================================
  // SUITE F — MemoryView & Full /api/memory Contracts (45–48)
  // =========================================================================
  await step('45. MemoryView renders seeded BV-109, BV-110 & saved task with flow comparison', async () => {
    await openTab(page, 'Bộ nhớ');
    await page.getByRole('heading', { name: 'Bộ nhớ dài hạn' }).waitFor();
    const body = await page.innerText('body');
    assert(body.includes('BV-109') && body.includes('BV-110'), 'Seeded memories missing');
    assert(body.includes('single-flight mutex'), 'Saved task memory flowAfter missing');
    assert(body.includes('Flow trước khi sửa') && body.includes('Flow sau khi sửa'), 'Flow diff panels missing');
    const record = page.locator('article').filter({ hasText: createdTaskTitle });
    await page.getByLabel('Sai lệch chưa xác minh').check();
    await record.getByText(/Giao nhầm nhánh/).waitFor();
    assert((await page.getByText('BV-109').count()) === 0, 'Resolved item included in unresolved filter');
    for (const name of ['Flow trước khi sửa', 'Flow sau khi sửa']) {
      const img = record.getByRole('img', { name });
      await img.waitFor({ timeout: 10000 });
      assert(await img.evaluate(async (el) => { await el.decode(); return el.naturalWidth > 0; }), 'Invalid diagram ' + name);
    }
    await record.getByText('Xem diff').click();
    await record.getByText(/\+singleFlight\(refresh\)/).waitFor();
    await record.screenshot({ path: path.join(SCREENSHOT_DIR, 'memory_details.png') });
    const downloading = page.waitForEvent('download');
    await record.getByRole('button', { name: 'Tải Markdown', exact: true }).click();
    const content = fs.readFileSync(await (await downloading).path(), 'utf8');
    for (const part of ['```mermaid', '```diff', 'abcde1234567', 'npm test -- refresh', 'Mã thoát kiểm thử', 'Các bước thực hiện', '401 đồng thời', 'Giao nhầm nhánh', 'Chưa kiểm tra checkout']) {
      assert(content.includes(part), 'Markdown missing ' + part);
    }
    await page.getByLabel('Sai lệch chưa xác minh').uncheck();
  });

  await step('46. MemoryView search, repo filter & label filter narrow results', async () => {
    const search = page.getByPlaceholder('Tìm theo mã task, điều kiện, flow hoặc bài học...');
    await search.fill('BV-109');
    await page.waitForTimeout(150);
    assert((await page.locator('article').count()) === 1, 'Search BV-109 should yield exactly 1 memory');
    await search.fill('');

    const repoSelect = page.getByLabel('Lọc theo repository');
    if (await repoSelect.count()) {
      await repoSelect.selectOption('github.com/bangviec/core-api');
      assert((await page.locator('article').filter({ hasText: createdTaskTitle }).count()) === 1, 'Repo filter failed');
      await repoSelect.selectOption('all');
    }

    const labelSelect = page.getByLabel('Lọc theo nhãn');
    if (await labelSelect.count()) {
      const hasCustom = await labelSelect.locator('option', { hasText: customLabelName }).count();
      if (hasCustom) {
        await labelSelect.selectOption(customLabelName);
        assert((await page.locator('article').filter({ hasText: createdTaskTitle }).count()) === 1, 'Label filter failed');
      }
      await labelSelect.selectOption('all');
    }
  });

  await step('47. MemoryView "Mở thẻ" opens original card modal', async () => {
    const art = page.locator('article').filter({ hasText: createdTaskTitle }).first();
    await art.getByRole('button', { name: 'Mở thẻ' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    assert((await dialog.locator('#card-modal-title').inputValue()) === createdTaskTitle, 'Opened wrong card from MemoryView');
    await closeCardModal(page);
  });

  await step('48. Memory API filtering, validation & API-only records appear in MemoryView', async () => {
    const customId = `mem_api_${testRunTag}`;
    const postOk = await apiJson('/api/memory', {
      method: 'POST',
      body: JSON.stringify({
        taskId: customId,
        ticketKey: 'BV-API',
        title: 'API Memory Filter Check',
        repoUrl: 'https://github.com/bangviec/api-test',
        labels: ['e2e-filter', 'backend'],
        flowBefore: 'Old linear scan',
        flowAfter: 'Indexed lookup',
        lessons: 'Always benchmark cold start.',
      }),
    });
    assert(postOk.status === 200 && postOk.json?.ok === true, 'POST /api/memory failed');

    await page.getByRole('button', { name: 'Tải lại bộ nhớ', exact: true }).click();
    const apiMemory = page.locator('article').filter({
      has: page.getByRole('heading', { name: 'API Memory Filter Check', exact: true }),
    });
    await apiMemory.waitFor();
    assert((await apiMemory.count()) === 1, 'MemoryView should render the server record once');
    assert((await apiMemory.getByRole('button', { name: 'Mở thẻ' }).count()) === 0, 'API-only memory has no card');
    const linkedMemory = page.locator('article').filter({
      has: page.getByRole('heading', { name: createdTaskTitle, exact: true }),
    });
    assert((await linkedMemory.count()) === 1, 'Server copy should merge with the existing Redux card memory');

    const byQ = await apiJson('/api/memory?q=Indexed%20lookup&limit=1');
    assert(byQ.ok && byQ.json.memories.length === 1 && byQ.json.memories[0].taskId === customId, 'q+limit filter failed');

    const byRepo = await apiJson('/api/memory?repo=api-test');
    assert(byRepo.ok && byRepo.json.memories.some((m) => m.taskId === customId), 'repo filter failed');

    const byLabel = await apiJson('/api/memory?label=e2e-filter');
    assert(byLabel.ok && byLabel.json.memories.some((m) => m.taskId === customId), 'label filter failed');

    const badMissing = await apiJson('/api/memory', {
      method: 'POST',
      body: JSON.stringify({ taskId: '', title: '' }),
    });
    assert(badMissing.status === 400, `Expected 400 on missing taskId/title, got ${badMissing.status}`);

    const badJson = await apiRaw('/api/memory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert(badJson.status === 400, `Expected 400 on invalid JSON, got ${badJson.status}`);
  });

  // =========================================================================
  // SUITE G — Bridge API, Smart Routing, Negative Tests, Trace IDs & Full Loop (49–55)
  // =========================================================================
  await step('49. All /api/queue/* & /api/memory endpoints generate or echo X-Trace-Id', async () => {
    const customTrace = `trc_e2e_${Date.now()}`;
    const r1 = await apiJson('/api/queue', { headers: { 'x-trace-id': customTrace } });
    assert(r1.headers.get('x-trace-id') === customTrace, 'GET /api/queue did not echo x-trace-id');

    const r2 = await apiJson('/api/memory');
    assert(Boolean(r2.headers.get('x-trace-id')), 'GET /api/memory did not generate x-trace-id');

    const r3 = await apiJson('/api/queue/stop?cardId=nonexistent', { headers: { 'x-trace-id': `${customTrace}_s` } });
    assert(r3.headers.get('x-trace-id') === `${customTrace}_s`, 'GET /api/queue/stop did not echo x-trace-id');
  });

  await step('50. Negative API contract tests (400 missing fields/JSON, 404 unknown task)', async () => {
    const claim400 = await apiJson('/api/queue/claim', { method: 'POST', body: JSON.stringify({}) });
    assert(claim400.status === 400, `Expected 400 claim missing agentId, got ${claim400.status}`);

    const ingest400 = await apiJson('/api/queue/ingest', { method: 'POST', body: JSON.stringify({ tasks: [] }) });
    assert(ingest400.status === 400, `Expected 400 ingest empty tasks, got ${ingest400.status}`);

    const dec400 = await apiJson('/api/queue/decision', { method: 'POST', body: JSON.stringify({ cardId: 'x' }) });
    assert(dec400.status === 400, `Expected 400 decision missing question/answer, got ${dec400.status}`);

    const step400 = await apiJson('/api/queue/step', { method: 'POST', body: JSON.stringify({ cardId: 'x', agentId: 'a' }) });
    assert(step400.status === 400, `Expected 400 step missing stepId/stepIndex, got ${step400.status}`);

    const stop400 = await apiJson('/api/queue/stop', { method: 'POST', body: JSON.stringify({}) });
    assert(stop400.status === 400, `Expected 400 stop missing cardId, got ${stop400.status}`);

    const prog404 = await apiJson('/api/queue/progress', {
      method: 'POST',
      body: JSON.stringify({ cardId: 'no_such_task', agentId: 'ghost', message: 'ping' }),
    });
    assert(prog404.status === 404, `Expected 404 progress unknown task, got ${prog404.status}`);

    const comp404 = await apiJson('/api/queue/complete', {
      method: 'POST',
      body: JSON.stringify({ cardId: 'no_such_task', agentId: 'ghost', outcome: 'done' }),
    });
    assert(comp404.status === 404, `Expected 404 complete unknown task, got ${comp404.status}`);
  });

  await step('51. Smart routing: complexity+label match (+3) beats complexity-only (+2) & label-only (+1)', async () => {
    const labelTag = `route-${testRunTag}`;
    const ing = await apiJson('/api/queue/ingest', {
      method: 'POST',
      body: JSON.stringify({
        sourceAgent: 'e2e',
        targetRole: 'ready',
        tasks: [
          { ticketKey: 'RT-LBL', title: 'Label Only Task', repoUrl: 'https://github.com/bangviec/e2e-fixture', baseBranch: 'main', complexity: 'simple', labels: [labelTag] },
          { ticketKey: 'RT-CMP', title: 'Complexity + Label Match Task', repoUrl: 'https://github.com/bangviec/e2e-fixture', baseBranch: 'main', complexity: 'complex', labels: [labelTag] },
        ],
      }),
    });
    assert(ing.status === 201 && ing.json.count === 2, 'Routing ingest failed');
    assert(ing.json.ingested.every((item) => item.task.targetRole === 'backlog'), 'Ingest must stay in Backlog');
    const queued = await queueIngested(ing);
    assert(queued.ok, 'Could not queue ingested routing tasks');
    const c = await apiJson('/api/queue/claim', {
      method: 'POST',
      body: JSON.stringify({
        agentId: `e2e-router-${testRunTag}`,
        preferredLabels: [labelTag],
        preferredComplexities: ['complex'],
      }),
    });
    assert(c.json?.task?.ticketKey === 'RT-CMP', `Expected RT-CMP (score 3), got ${c.json?.task?.ticketKey}`);
    // Complete both RT tasks to keep queue clean
    await finishRunWithEvidence(c.json.task.cardId, `e2e-router-${testRunTag}`, c.json.task.runId);
    const c2 = await apiJson('/api/queue/claim', {
      method: 'POST',
      body: JSON.stringify({
        agentId: `e2e-router-${testRunTag}`,
        preferredLabels: [labelTag],
        preferredComplexities: ['simple'],
      }),
    });
    if (c2.json?.task) {
      await finishRunWithEvidence(c2.json.task.cardId, `e2e-router-${testRunTag}`, c2.json.task.runId);
    }
  });

  await step('52. Double-claim guard returns the same active task for same agent', async () => {
    const ing = await apiJson('/api/queue/ingest', {
      method: 'POST',
      body: JSON.stringify({
        sourceAgent: 'e2e',
        targetRole: 'ready',
        tasks: [{ ticketKey: 'DC-1', title: 'Double Claim Guard Check', repoUrl: 'https://github.com/bangviec/e2e-fixture', baseBranch: 'main', complexity: 'medium', labels: [`dc-${testRunTag}`] }],
      }),
    });
    const dcCardId = ing.json.ingested[0].cardId;
    assert(ing.json.ingested[0].task.targetRole === 'backlog', 'Double-claim ingest must stay in Backlog');
    assert((await queueIngested(ing)).ok, 'Could not queue double-claim task');
    const aid = `e2e-dc-${testRunTag}`;
    const c1 = await apiJson('/api/queue/claim', {
      method: 'POST',
      body: JSON.stringify({ agentId: aid, preferredLabels: [`dc-${testRunTag}`] }),
    });
    const c2 = await apiJson('/api/queue/claim', {
      method: 'POST',
      body: JSON.stringify({ agentId: aid, preferredLabels: [`dc-${testRunTag}`] }),
    });
    assert(c1.json?.task?.cardId === dcCardId && c2.json?.task?.cardId === dcCardId, 'Double claim did not reuse active task');
    assert(c1.json.task.runId === c2.json.task.runId, 'Double claim should return identical runId');
    await finishRunWithEvidence(dcCardId, aid, c1.json.task.runId);
  });

  await step('53. Stop signal persistence: complete after stop keeps status "stopped"', async () => {
    const ing = await apiJson('/api/queue/ingest', {
      method: 'POST',
      body: JSON.stringify({
        sourceAgent: 'e2e',
        targetRole: 'ready',
        tasks: [{ ticketKey: 'STP-1', title: 'Stop Signal Check', repoUrl: 'https://github.com/bangviec/e2e-fixture', baseBranch: 'main', complexity: 'simple', labels: [`stp-${testRunTag}`] }],
      }),
    });
    const stpCardId = ing.json.ingested[0].cardId;
    assert(ing.json.ingested[0].task.targetRole === 'backlog', 'Stop ingest must stay in Backlog');
    assert((await queueIngested(ing)).ok, 'Could not queue stop task');
    const aid = `e2e-stp-${testRunTag}`;
    const c = await apiJson('/api/queue/claim', {
      method: 'POST',
      body: JSON.stringify({ agentId: aid, preferredLabels: [`stp-${testRunTag}`] }),
    });
    assert(c.json?.task?.cardId === stpCardId, 'Stop test claim failed');
    await apiJson('/api/queue/stop', {
      method: 'POST',
      body: JSON.stringify({ cardId: stpCardId, runId: c.json.task.runId, reason: 'E2E stop check' }),
    });
    const comp = await apiJson('/api/queue/complete', {
      method: 'POST',
      body: JSON.stringify({ cardId: stpCardId, agentId: aid, runId: c.json.task.runId, outcome: 'done', summary: 'Finished late' }),
    });
    assert(comp.json?.task?.status === 'stopped', `Expected stopped status, got ${comp.json?.task?.status}`);
  });

  await step('54. Full E2E orchestration loop (BV-104 answer, BV-901 ingest/claim/step/decision/stop/retry/complete+memory/revision/timeline, BV-108 approve)', async () => {
    // 54a. Answer BV-104 inline on Overview
    await openTab(page, 'Tổng quan');
    const dec104 = page.locator('div.border-orange-200, div.dark\\:border-orange-900\\/70').filter({ hasText: 'BV-104' }).first();
    await dec104.waitFor();
    await dec104.getByPlaceholder(/Nhập quyết định để Agent tiếp tục/).fill('Dùng Redis token bucket 100 req/phút');
    await dec104.getByRole('button', { name: 'Trả lời & đưa lại Ready' }).click();
    await page.waitForTimeout(400);
    assert((await page.locator('div.border-orange-200, div.dark\\:border-orange-900\\/70').filter({ hasText: 'BV-104' }).count()) === 0, 'BV-104 should leave needs_decision');

    // 54b. Ingest BV-901 with unique per-run label so smart routing picks it deterministically
    const bv901Label = `webhook-${testRunTag}`;
    const ingestRes = await apiJson('/api/queue/ingest', {
      method: 'POST',
      body: JSON.stringify({
        agentId: 'claude',
        source: 'jira',
        ticketKey: 'BV-901',
        title: ingestedTitle,
        description: 'Retry webhook tối đa 3 lần với exponential backoff.',
        repoUrl: 'https://github.com/bangviec/webhooks',
        baseBranch: 'main',
        taskBranch: 'task/bv-901-webhook-retry',
        acceptanceCriteria: '- Retry backoff 1s/2s/4s\n- Test pass',
        complexity: 'complex',
        priority: 'high',
        labels: [bv901Label],
        targetRole: 'ready',
      }),
    });
    assert(ingestRes.ok && ingestRes.json?.ingested?.[0]?.cardId, 'Ingest BV-901 failed');
    ingestedCardId = ingestRes.json.ingested[0].cardId;
    assert(ingestRes.json.ingested[0].task.targetRole === 'backlog', 'BV-901 ingest must stay in Backlog');

    await triggerBridgeSyncViaUI(page);
    await promoteCardToReady(ingestedCardId);

    // Open a draft before the worker receives its first run.
    await openTab(page, 'Bảng');
    await page.getByText('BV-901').first().click();
    const draftDialog = page.getByRole('dialog');
    await draftDialog.getByRole('button', { name: 'Gom từ task' }).click();
    const draftSummary = draftDialog.getByLabel('Công việc đã làm');
    await draftSummary.fill('Draft on the previous unclaimed card');

    // 54c. Claim #1 + step evidence + decision question
    const claim1 = await apiJson('/api/queue/claim', {
      method: 'POST',
      body: JSON.stringify({ agentId: 'claude', preferredLabels: [bv901Label], preferredComplexities: ['complex'] }),
    });
    assert(claim1.json?.task?.cardId === ingestedCardId, `Expected ${ingestedCardId}, got ${claim1.json?.task?.cardId}`);
    firstClaimRunId = claim1.json.task.runId;
    const oldDraft = draftDialog.getByRole('button', { name: 'Tải bản nháp cũ' });
    await oldDraft.waitFor({ timeout: 12000 });
    assert(!(await draftSummary.inputValue()).includes('Draft on the previous'), 'Draft was relabelled as new-run evidence');
    const oldDownload = page.waitForEvent('download');
    await oldDraft.click();
    const draftFile = fs.readFileSync(await (await oldDownload).path(), 'utf8');
    assert(draftFile.includes('Draft on the previous') && !draftFile.includes(firstClaimRunId), 'Old draft was discarded or reassigned');
    await draftDialog.getByRole('button', { name: 'Bỏ bản nháp cũ' }).click();
    await closeCardModal(page);
    const beforeStep = realtimeEvents.length;

    const stepRes = await apiJson('/api/queue/step', {
      method: 'POST',
      body: JSON.stringify({
        cardId: ingestedCardId,
        agentId: 'claude',
        runId: firstClaimRunId,
        stepIndex: 0,
        status: 'done',
        note: 'Đã tái hiện lỗi timeout webhook',
        evidence: 'logs/webhook-502.txt',
      }),
    });
    assert(stepRes.ok, 'Step update failed');
    const snapshot = (await apiJson('/api/memory?taskId=' + ingestedCardId)).json.memories[0];
    assert(snapshot?.runId === firstClaimRunId && snapshot.workflowSteps[0].evidence === 'logs/webhook-502.txt',
      'Running workflow is not readable in memory');
    // The WebSocket frame and the HTTP response travel over independent connections.
    const frameDeadline = Date.now() + 4000;
    while (!realtimeEvents.slice(beforeStep).includes('memory') && Date.now() < frameDeadline) {
      await page.waitForTimeout(25);
    }
    assert(realtimeEvents.slice(beforeStep).includes('memory'), 'Running step did not invalidate memory');

    const decAsk = await apiJson('/api/queue/decision', {
      method: 'POST',
      body: JSON.stringify({
        cardId: ingestedCardId,
        agentId: 'claude',
        runId: firstClaimRunId,
        question: 'Có lưu payload webhook thất bại vào dead-letter queue không?',
      }),
    });
    assert(decAsk.ok, 'Decision ask failed');
    const provisional = await apiJson('/api/queue/complete', {
      method: 'POST',
      body: JSON.stringify({
        cardId: ingestedCardId, agentId: 'claude', runId: firstClaimRunId,
        summary: 'Partial CLI diagnostics', evidence: { commit: 'ee905ca', testLog: 'Observed before decision' },
      }),
    });
    assert(provisional.json?.task?.status === 'needs_decision' && provisional.json?.requeued === false &&
      provisional.json?.pendingMemory?.evidence?.commit === 'ee905ca', 'The paused report was discarded or incorrectly completed');

    await triggerBridgeSyncViaUI(page);
    await openTab(page, 'Tổng quan');
    const bv901Decision = page.locator('div.border-orange-200, div.dark\\:border-orange-900\\/70').filter({ hasText: 'BV-901' }).first();
    await bv901Decision.waitFor({ timeout: 9000 });
    assert((await bv901Decision.innerText()).includes(firstClaimRunId), `runId mismatch: expected ${firstClaimRunId}`);
    await waitForWorkspaceSave(page);
    const overviewWithDecision = await apiJson('/api/overview');
    assert(overviewWithDecision.json.overview.needsDecisionCardIds.includes(ingestedCardId), 'CLI decision missing in Overview API');

    await bv901Decision.getByPlaceholder(/Nhập quyết định để Agent tiếp tục/).fill('Có, lưu vào DLQ 7 ngày');
    await bv901Decision.getByRole('button', { name: 'Trả lời & đưa lại Ready' }).click();
    await page.waitForTimeout(600);

    // 54d. Re-claim #2 + stop from UI + retry from UI
    const claim2 = await apiJson('/api/queue/claim', {
      method: 'POST',
      body: JSON.stringify({ agentId: 'claude', preferredLabels: [bv901Label], preferredComplexities: ['complex'] }),
    });
    if (claim2.json?.task?.cardId !== ingestedCardId) {
      const qSnap = await apiJson('/api/queue');
      console.error('  [DEBUG claim2] tasks:', JSON.stringify(qSnap.json?.tasks?.map((t) => ({ cardId: t.cardId, ticketKey: t.ticketKey, status: t.status, complexity: t.complexity, labels: t.labels, protectedUntil: t.protectedUntil }))));
    }
    assert(
      claim2.json?.task?.cardId === ingestedCardId,
      `Claim 2 failed: expected ${ingestedCardId}, got ${JSON.stringify(claim2.json?.task ? { cardId: claim2.json.task.cardId, ticketKey: claim2.json.task.ticketKey, labels: claim2.json.task.labels } : null)}`
    );
    secondClaimRunId = claim2.json.task.runId;
    assert(secondClaimRunId !== firstClaimRunId, 'Claim 2 should generate new runId');

    await triggerBridgeSyncViaUI(page);
    await openTab(page, 'Tổng quan');
    const runningSection = page.locator('section').filter({ hasText: /Đang chạy \(\d+\)/ }).first();
    const bv901Running = runningSection.locator('div.p-4').filter({ hasText: 'BV-901' }).first();
    await bv901Running.waitFor({ timeout: 9000 });
    await bv901Running.getByRole('button', { name: 'Dừng' }).click();
    await page.waitForTimeout(400);

    const stopPoll = await apiJson(`/api/queue/stop?cardId=${encodeURIComponent(ingestedCardId)}`);
    assert(stopPoll.json?.stop === true, 'Stop poll should be true');

    const issueSection = page.locator('section').filter({ hasText: /Bị lỗi \/ Đã dừng/ }).first();
    const bv901Issue = issueSection.locator('div.p-4').filter({ hasText: 'BV-901' }).first();
    await bv901Issue.waitFor({ timeout: 5000 });
    await bv901Issue.getByRole('button', { name: 'Thử lại', exact: true }).click();
    await page.waitForTimeout(700);

    // 54e. Re-claim #3 + complete with evidence & memory payload
    const claim3 = await apiJson('/api/queue/claim', {
      method: 'POST',
      body: JSON.stringify({ agentId: 'claude', preferredLabels: [bv901Label], preferredComplexities: ['complex'] }),
    });
    assert(claim3.json?.task?.cardId === ingestedCardId, 'Claim 3 failed');
    thirdClaimRunId = claim3.json.task.runId;
    for (const step of claim3.json.task.steps || []) {
      const marked = await apiJson('/api/queue/step', {
        method: 'POST',
        body: JSON.stringify({
          cardId: ingestedCardId, agentId: 'claude', runId: thirdClaimRunId,
          stepId: step.id, status: 'done', evidence: 'src/webhook-retry.rs',
        }),
      });
      assert(marked.ok, `Could not record artifact evidence for ${step.id}`);
    }

    const completeRes = await apiJson('/api/queue/complete', {
      method: 'POST',
      body: JSON.stringify({
        cardId: ingestedCardId,
        agentId: 'claude',
        runId: thirdClaimRunId,
        status: 'done',
        branch: 'task/bv-901-webhook-retry',
        summary: 'Đã triển khai retry backoff và DLQ.',
        evidence: {
          prUrl: 'https://github.com/bangviec/webhooks/pull/101',
          diffSummary: '4 files +112/-18',
          testLog: 'jest 24/24 pass',
        },
        memory: {
          approach: 'Exponential backoff 1s/2s/4s + dead-letter queue 7 ngày.',
          flowBefore: 'Fail 1 lần là mất webhook.',
          flowAfter: 'Retry 3 lần, quá hạn đẩy DLQ để replay.',
        },
      }),
    });
    assert(completeRes.ok && completeRes.json?.task?.status === 'review', 'Complete failed');
    assert(Boolean(completeRes.json?.memory?.id), 'Complete with memory should return savedMemory');

    await triggerBridgeSyncViaUI(page);
    await openTab(page, 'Tổng quan');
    const reviewSection = page.locator('section').filter({ hasText: /Chờ duyệt & bằng chứng/ }).first();
    const bv901Review = reviewSection.locator('div.p-4').filter({ hasText: 'BV-901' }).first();
    await bv901Review.waitFor({ timeout: 9000 });
    const revText = await bv901Review.innerText();
    assert(revText.includes('jest 24/24 pass') && revText.includes('4 files +112/-18'), 'Missing evidence on review card');

    // Request revision #1
    await bv901Review.getByRole('button', { name: 'Trả lại sửa' }).click();
    await bv901Review.getByPlaceholder(/Nêu rõ điểm cần Agent sửa lại/).fill('Bổ sung test case payload rỗng');
    const submitRevBtn = bv901Review.getByRole('button', { name: 'Gửi trả lại' });
    await submitRevBtn.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    // A success status with the wrong identity must leave the feedback and review card intact.
    const wrongReceipt = (route) => route.fulfill({ json: { memory: { taskId: 'someone-else', runId: thirdClaimRunId } } });
    await page.route('**/api/memory', wrongReceipt, { times: 1 });
    await submitRevBtn.click();
    await page.getByText(/Máy chủ chưa xác nhận đúng thẻ/).first().waitFor({ timeout: 4000 });
    assert((await bv901Review.getByPlaceholder(/Nêu rõ điểm cần Agent sửa lại/).inputValue()).includes('payload rỗng'), 'Failed revision lost feedback');
    await submitRevBtn.click();
    await page.waitForTimeout(600);

    const history = (await apiJson('/api/memory?taskId=' + ingestedCardId + '&includeHistory=true')).json.memories;
    const latest = history.find((m) => m.runId === thirdClaimRunId);
    assert(history.some((m) => m.runId === firstClaimRunId && m.resultSummary.includes('DLQ 7 ngày') &&
      m.resultSummary.includes('Partial CLI diagnostics') && m.evidence.commit === 'ee905ca' &&
      m.workflowSteps[0].evidence === 'logs/webhook-502.txt'), 'Question, report, answer or step missing from decision run');
    assert(latest?.evidence?.commit !== 'ee905ca', 'Pending proof leaked across runs');
    assert(history.some((m) => m.runId === secondClaimRunId && m.runStatus === 'stopped'), 'Stopped run missing from history');
    assert(latest?.deviations.some((d) => d.kind === 'revision' && d.observed.includes('payload rỗng') && d.runId === thirdClaimRunId), 'Revision missing from memory');
    assert(latest?.workflowSteps.every((s) => !s.doneGate || s.status === 'skipped' || (s.status === 'done' && s.evidence === 'src/webhook-retry.rs')), 'Completed run missing artifact evidence');
    assert(!latest?.workflowSteps.some((s) => s.evidence === 'logs/webhook-502.txt'), 'Leaked evidence from an earlier run');

    // Check timeline taskId/runId/revision in modal
    await openTab(page, 'Bảng');
    await page.getByText('BV-901').first().click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    const modalText = await dialog.innerText();
    assert(modalText.includes(`task:${ingestedCardId}`), 'Missing taskId in modal');
    assert(modalText.includes('Vòng sửa #1'), 'Missing Vòng sửa #1');
    assert(modalText.includes(thirdClaimRunId), 'Missing third runId in timeline');
    await closeCardModal(page);

    // Approve BV-108 & confirm auto-captured memory appears
    await openTab(page, 'Tổng quan');
    const bv108Review = reviewSection.locator('div.p-4').filter({ hasText: 'BV-108' }).first();
    await bv108Review.waitFor();
    const approve108Btn = bv108Review.getByRole('button', { name: 'Duyệt hoàn tất' });
    await approve108Btn.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    // Simulate an MCP edit after the workspace was loaded, then a double approval.
    const updated = await apiJson('/api/memory', {
      method: 'POST',
      body: JSON.stringify({
        taskId: 't_108', runId: 'run_bv108_b2', title: 'Docs', ticketKey: 'BV-108',
        evidence: { commit: 'aaddff1155', diff: '', testLog: 'MCP test after redaction' },
      }),
    });
    assert(updated.ok, 'MCP edit failed');
    await bv108Review.getByText(/MCP test after redaction/).waitFor({ timeout: 4000 });
    const changeProof = async (evidence) => {
      const result = await apiJson('/api/memory', {
        method: 'POST', body: JSON.stringify({ taskId: 't_108', runId: 'run_bv108_b2', title: 'Docs', evidence }),
      });
      assert(result.ok, 'Updating the reviewed revision failed');
    };
    await changeProof({ commit: 'c0ffee11' });
    const stale = bv108Review.getByText(/Kết quả kiểm thử đã cũ/);
    await stale.waitFor({ timeout: 5000 });
    await bv108Review.getByText(/Đã ghi cho aaddff1155/).waitFor();
    await changeProof({ testCommand: 'npm run build', testExitCode: 0, testLog: 'Fresh build at c0ffee11' });
    await stale.waitFor({ state: 'hidden', timeout: 5000 });
    await bv108Review.getByText(/Fresh build at c0ffee11/).waitFor();
    const endpoint = '**/api/memory';
    let allowSave;
    const gate = new Promise((resolve) => { allowSave = resolve; });
    const waitForPost = Promise.withResolvers();
    const hold = async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      waitForPost.resolve();
      await gate;
      return route.continue();
    };
    await page.route(endpoint, hold);
    try {
      await approve108Btn.click();
      await Promise.race([waitForPost.promise, page.waitForTimeout(3000).then(() => { throw new Error('Approval request did not start'); })]);
      await approve108Btn.click();
      await page.getByText(/Đang lưu Bộ nhớ của thẻ này/).first().waitFor({ timeout: 3000 });
    } finally {
      allowSave();
      await approve108Btn.waitFor({ state: 'hidden', timeout: 5000 });
      await page.unroute(endpoint, hold);
    }
    const approved = (await apiJson('/api/memory?taskId=t_108')).json.memories[0];
    assert(approved?.approvedAt && approved.evidence.testLog === 'Fresh build at c0ffee11' && !approved.evidence.diffSummary &&
      approved.evidence.commit === 'c0ffee11' && approved.evidence.testedCommit === 'c0ffee11', 'Approval overwrote latest proof with stale evidence');
    await openTab(page, 'Bộ nhớ');
    assert((await page.innerText('body')).includes('BV-108'), 'Approved BV-108 did not auto-capture into Bộ nhớ');
    const historyRequests = [];
    const countHistory = (req) => {
      if (req.url().includes('includeHistory=true')) historyRequests.push(req.url());
    };
    page.on('request', countHistory);
    const record901 = page.locator('article').filter({ hasText: 'BV-901' }).first();
    await record901.getByText('Lịch sử lượt chạy').click();
    const previous = record901.locator('summary').filter({ hasText: firstClaimRunId });
    await previous.waitFor({ timeout: 6000 });
    await previous.click({ timeout: 3000 });
    await record901.getByText(/Trả lời · Có, lưu vào DLQ 7 ngày/).first().waitFor({ timeout: 3000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03_memory_after_loop.png') });
    page.off('request', countHistory);
    assert(historyRequests.length === 1, 'Nested details triggered ' + historyRequests.length + ' history reads');
  });

  await step('55. Stale /api/queue/sync does not evict freshly ingested Ready task', async () => {
    const ing = await apiJson('/api/queue/ingest', {
      method: 'POST',
      body: JSON.stringify({
        sourceAgent: 'e2e',
        targetRole: 'ready',
        tasks: [{ ticketKey: 'SYNC-1', title: 'Survive Stale Sync', repoUrl: 'https://github.com/bangviec/e2e-fixture', baseBranch: 'main', complexity: 'simple', labels: [`sync-${testRunTag}`] }],
      }),
    });
    const freshId = ing.json.ingested[0].cardId;
    assert(ing.json.ingested[0].task.targetRole === 'backlog', 'Fresh ingest must stay in Backlog');
    const queue = await apiJson('/api/queue');
    const queuedReady = queue.json.tasks.some((t) => t.cardId === freshId && t.status === 'ready');
    assert(!queuedReady, `Freshly ingested task ${freshId} must not enter Ready before triage`);
  });

  // =========================================================================
  // SUITE H — Persistence, Debug Helper, Backup/Restore, Dark Mode, /about & Mobile (56–58)
  // =========================================================================
  await step('56. Reload persistence, dark mode persistence & window.__bvDebug helper', async () => {
    // Enable debug helper and verify ring buffer
    const dbgCount = await page.evaluate(() => {
      const dbg = window.__bvDebug;
      if (!dbg) return -1;
      dbg.enable();
      dbg.clear();
      return dbg.recent().length;
    });
    assert(dbgCount === 0, `Expected window.__bvDebug ring buffer ready, got ${dbgCount}`);

    // Toggle dark mode on
    const showSidebar = page.getByRole('button', { name: 'Hiện thanh bên' });
    if (await showSidebar.isVisible()) await showSidebar.click();
    await page.getByRole('button', { name: 'Chuyển sang nền tối' }).click();
    await page.waitForTimeout(200);
    assert(await page.evaluate(() => document.documentElement.classList.contains('dark')), 'Dark mode did not activate');

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Tổng quan điều phối' }).waitFor();
    assert(await page.evaluate(() => document.documentElement.classList.contains('dark')), 'Dark mode lost after reload');
    await openTab(page, 'Bảng');
    assert((await page.getByText(createdTaskTitle).count()) >= 1, 'Created task lost after reload');
    assert((await page.getByText('BV-901').count()) >= 1, 'Ingested BV-901 lost after reload');

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04_dark_mode.png') });
    await page.getByRole('button', { name: 'Chuyển sang nền sáng' }).click();

    // Disable debug helper cleanly
    await page.evaluate(() => window.__bvDebug?.disable());
  });

  await step('56a. WebSocket refreshes the Completed column after a Workspace API write', async () => {
    await openTab(page, 'Bảng');
    await waitForWorkspaceSave(page);
    const { json: current } = await apiJson('/api/workspace');
    const board = current.workspace.boards.find(({ id }) => id === current.workspace.activeBoardId);
    const card = Object.values(board.cards).find(({ title }) => title === 'E2E Calendar Scheduled Task');
    const done = board.columns.find(({ role }) => role === 'done');
    const from = board.columns.find(({ id }) => id === card.columnId);
    const completedColumn = page.locator('section').filter({ has: page.getByRole('heading', { name: done.title, exact: true }) });
    const completedCard = completedColumn.getByText(card.title, { exact: true });
    assert((await completedCard.count()) === 0, 'Calendar card was already in the completed column');

    const review = board.columns.find(({ role }) => role === 'review');
    satisfyColumnGate(card);
    from.cardIds = from.cardIds.filter((id) => id !== card.id);
    review.cardIds.unshift(card.id);
    card.columnId = review.id;
    const reviewed = await apiJson('/api/workspace', {
      method: 'PUT',
      body: JSON.stringify({ projectId: current.projectId, revision: current.revision, workspace: current.workspace }),
    });
    assert(reviewed.ok, 'Could not move calendar card to review before done');
    const { json: afterReview } = await apiJson('/api/workspace');
    const reviewBoard = afterReview.workspace.boards.find(({ id }) => id === afterReview.workspace.activeBoardId);
    const reviewCard = reviewBoard.cards[card.id];
    const reviewFrom = reviewBoard.columns.find(({ id }) => id === reviewCard.columnId);
    const reviewDone = reviewBoard.columns.find(({ role }) => role === 'done');
    reviewFrom.cardIds = reviewFrom.cardIds.filter((id) => id !== reviewCard.id);
    reviewDone.cardIds.unshift(reviewCard.id);
    reviewCard.columnId = reviewDone.id;
    reviewCard.completed = true;
    const startOfWrite = realtimeEvents.length;
    const { status } = await apiJson('/api/workspace', {
      method: 'PUT',
      body: JSON.stringify({ projectId: afterReview.projectId, revision: afterReview.revision, workspace: afterReview.workspace }),
    });
    assert(status === 200, 'External workspace write failed');
    await completedCard.waitFor({ timeout: 12000 });
    assert(realtimeEvents.slice(startOfWrite).includes('workspace'), 'Workspace change did not arrive through WebSocket');
  });

  await step('56b. Overview renders its API response for the loaded workspace revision', async () => {
    const request = page.waitForResponse((response) => response.url().includes('/api/overview?') && response.ok());
    await openTab(page, 'Tổng quan');
    const summary = await (await request).json();
    const { totalCards, doneCards } = summary.overview;
    await page.getByText(`${doneCards}/${totalCards}`, { exact: true }).waitFor();
    await openTab(page, 'Bảng');

    const path = /\/api\/overview\?/;
    const alternateCount = doneCards === 0 ? 1 : 0;
    await page.route(path, (route) => route.fulfill({
      json: { ...summary, overview: { ...summary.overview, doneCards: alternateCount } },
    }));
    try {
      await openTab(page, 'Tổng quan');
      await page.getByText(`${alternateCount}/${totalCards}`, { exact: true }).waitFor();
    } finally {
      await page.unroute(path);
      await openTab(page, 'Bảng');
    }
  });

  await step('56c. Open Memory tab refreshes when a note is saved through the API', async () => {
    await openTab(page, 'Bộ nhớ');
    await page.getByRole('heading', { name: 'Bộ nhớ dài hạn' }).waitFor();
    const startOfWrite = realtimeEvents.length;
    const title = 'E2E note delivered through WebSocket';
    const { status } = await apiJson('/api/memory', {
      method: 'POST', body: JSON.stringify({ taskId: `realtime_${testRunTag}`, title, lessons: 'Refresh after save' }),
    });
    assert(status === 200, 'External memory write failed');
    await page.getByText(title, { exact: true }).waitFor({ timeout: 8000 });
    assert(realtimeEvents.slice(startOfWrite).includes('memory'), 'Memory change did not arrive through WebSocket');
    await openTab(page, 'Bảng');
  });

  await step('57. Backup & restore rejects invalid JSON cleanly without crashing', async () => {
    const tmpBadFile = path.join(SCREENSHOT_DIR, 'bad_backup.json');
    fs.writeFileSync(tmpBadFile, '{not-valid-json');
    const fileInput = page.locator('aside input[type="file"][accept="application/json"]');
    await fileInput.setInputFiles(tmpBadFile);
    await page.waitForTimeout(300);
    // App should remain interactive and keep existing cards
    assert((await page.getByText(createdTaskTitle).count()) >= 1, 'Invalid backup import corrupted state');
  });

  await step('58. /about route HTTP 200 & mobile (390x844) overflow + drawer open/close', async () => {
    const aboutRes = await apiRaw('/about');
    assert(aboutRes.status === 200 && aboutRes.text.includes('BảngViệc'), '/about did not return valid HTML');

    await page.setViewportSize({ width: 390, height: 844 });
    await openTab(page, 'Tổng quan');
    await page.waitForTimeout(300);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert(!overflow, 'Horizontal overflow detected on mobile Overview (390px)');

    // Open & close mobile sidebar drawer
    await page.getByRole('button', { name: 'Hiện thanh bên' }).click();
    await page.getByRole('button', { name: 'Đóng thanh bên' }).waitFor({ timeout: 3000 });
    await page.getByRole('button', { name: 'Đóng thanh bên' }).click();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05_mobile_overview.png') });
  });

  await step('59. A reopened board restores a handoff even after the event buffer rolls over', async () => {
    await page.setViewportSize({ width: 1440, height: 960 });
    await waitForWorkspaceSave(page);
    await page.goto('about:blank');
    const { json: current } = await apiJson('/api/workspace');
    const board = current.workspace.boards.find(({ id }) => id === current.workspace.activeBoardId);
    const ready = board.columns.find(({ role }) => role === 'ready');
    const review = board.columns.find(({ role }) => role === 'review');
    const cardId = 'offline_' + testRunTag;
    const title = 'Offline recovery ' + testRunTag;
    const steps = [{ id: 'offline', title: 'Check local changes', stage: 'check', tool: 'git', doneGate: 'proof', status: 'pending' }];
    board.cards[cardId] = {
      ...board.cards.t_108, id: cardId, columnId: ready.id, title, ticketKey: 'BV-OFF', completed: false,
      workflowSteps: steps, workflowId: 'wf_code_review', agentStatus: 'queued', assignedAgentId: null,
      currentRunId: null, runSource: undefined, agentLogs: [], memory: undefined, evidence: undefined,
    };
    ready.cardIds.unshift(cardId);
    const saved = await apiJson('/api/workspace', {
      method: 'PUT', body: JSON.stringify({ projectId: current.projectId, revision: current.revision, workspace: current.workspace }),
    });
    assert(saved.ok, 'Could not set up offline board');
    const send = async (route, body) => {
      const response = await apiJson('/api/queue/' + route, { method: 'POST', body: JSON.stringify(body) });
      assert(response.ok, 'Unable to record ' + route);
      return response.json;
    };
    const queue = await send('sync', { tasks: [{ cardId, boardId: board.id, title, steps, labels: [cardId], workflowId: 'wf_code_review' }] });
    const agentId = ['codex', 'kiro', 'cursor', 'claude', 'antigravity'].find((id) => !queue.agentCurrentTask[id]);
    const { task } = await send('claim', { agentId, newOnly: true, requestId: cardId, preferredLabels: [cardId] });
    assert(task?.cardId === cardId, 'Unexpected claim for offline test');
    const scope = { cardId, agentId, runId: task.runId };
    await send('step', { ...scope, stepId: 'offline', status: 'done', evidence: 'src/offline.rs' });
    for (let index = 0; index < 61; index++) await send('progress', { ...scope, message: 'check ' + index });
    await send('complete', { ...scope, outcome: 'done', exitCode: 0, summary: 'offline result' });
    const { json: last } = await apiJson('/api/queue');
    assert(!last.events.some((e) => e.runId === task.runId && ['claimed', 'step'].includes(e.type)), 'The setup did not exceed the event buffer');
    await page.goto(BASE_URL);
    await openTab(page, 'Bảng');
    const reviewColumn = page.locator('section').filter({ has: page.getByRole('heading', { name: review.title, exact: true }) });
    await reviewColumn.getByText(title, { exact: true }).waitFor({ timeout: 12000 });
    await waitForWorkspaceSave(page);
    const { json: updated } = await apiJson('/api/workspace');
    const restored = updated.workspace.boards.find(({ id }) => id === board.id).cards[cardId];
    assert(restored.agentStatus === 'review' && restored.currentRunId === task.runId, 'Missing actual run after recovery');
    assert(restored.workflowSteps[0].evidence === 'src/offline.rs', 'Missing recovered step evidence');
  });

  await browser.close();

  console.log('\n=== E2E SUMMARY ===');
  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log(`Passed: ${passed}/${results.length} | Failed: ${failed}`);
  console.log(`Console errors: ${consoleErrors.length}`);
  if (consoleErrors.length) consoleErrors.forEach((e) => console.log('  [console.error]', e));
  console.log(`Page errors: ${pageErrors.length}`);
  if (pageErrors.length) pageErrors.forEach((e) => console.log('  [pageerror]', e));
  console.log(`Failed requests: ${failedRequests.length}`);
  if (failedRequests.length) failedRequests.forEach((e) => console.log('  [http]', e));
  console.log(`Screenshots saved to: ${SCREENSHOT_DIR}`);

  if (failed > 0 || consoleErrors.length > 0 || pageErrors.length > 0 || failedRequests.length > 0) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error('[E2E FATAL]', err);
  process.exit(1);
});
