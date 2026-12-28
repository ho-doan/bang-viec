import assert from 'node:assert/strict';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { prepareCodexToolchain } from './worker-toolchain.mjs';

test('Codex runs without a machine module and keeps cache writes local to the run', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'worker-tools-test-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(join(cwd, '.env'), 'BANGVIEC_CODEX_ENV_MODULE=/this/is/not/a/trusted/setting.mjs');
  const env = { PATH: cwd };
  const options = { cwd, env, deadline: Date.now() + 10_000, modulePath: '' };
  const runtime = await prepareCodexToolchain({ ...options, readOnly: false });
  t.after(runtime.dispose);
  assert.equal(runtime.env.PATH, cwd);
  assert.deepEqual(runtime.notes, []);
  assert(runtime.args.includes('--add-dir'));
  await writeFile(join(runtime.env.XDG_CACHE_HOME, 'worker-cache'), 'writable');
  await runtime.dispose();
  await assert.rejects(access(runtime.env.XDG_CACHE_HOME), { code: 'ENOENT' });

  const review = await prepareCodexToolchain({ ...options, readOnly: true });
  t.after(review.dispose);
  assert.deepEqual(review.env, env);
  assert.deepEqual(review.args, []);
});
