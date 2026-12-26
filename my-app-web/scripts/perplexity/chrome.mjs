import { randomUUID } from 'node:crypto';

export async function openBackgroundTab(browser) {
  const [context] = browser.contexts();
  if (!context) throw new Error('Chrome chưa chia sẻ ngữ cảnh trình duyệt để mở tab.');

  const session = await browser.newBrowserCDPSession();
  const tabUrl = `about:blank#bangviec-review-${randomUUID()}`;
  let targetId;
  try {
    const page = context.waitForEvent('page', {
      predicate: (candidate) => candidate.url() === tabUrl,
      timeout: 15_000,
    });
    const created = session.send('Target.createTarget', { url: tabUrl, background: true })
      .then((target) => { targetId = target.targetId; });
    const [tab] = await Promise.all([page, created]);
    return tab;
  } catch (error) {
    if (targetId) await session.send('Target.closeTarget', { targetId }).catch(() => {});
    throw error;
  } finally {
    await session.detach();
  }
}
