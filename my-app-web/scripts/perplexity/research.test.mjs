import assert from 'node:assert/strict';
import test from 'node:test';

import { parseResult } from './research.mjs';

test('returns answer text and a structured list of cited links', () => {
  assert.deepEqual(
    parseResult(
      'Dùng Router in-process [S1]. Đặt ranh giới ghi file rõ ràng [S2].',
      'S1 | Axum integration tests | https://example.test/axum\nS2 | File replacement | https://example.test/persist#atomic',
    ),
    {
      answer: 'Dùng Router in-process [S1]. Đặt ranh giới ghi file rõ ràng [S2].',
      sources: [
        { id: 'S1', title: 'Axum integration tests', url: 'https://example.test/axum' },
        { id: 'S2', title: 'File replacement', url: 'https://example.test/persist#atomic' },
      ],
    },
  );
});

test('rejects an uncited answer or a reference with no matching source', () => {
  const sources = 'S1 | Docs | https://example.test/docs';
  assert.throws(() => parseResult('Một kết luận.', sources), /thiếu trích dẫn/);
  assert.throws(() => parseResult('Một kết luận [S2].', sources), /thiếu trích dẫn/);
});

test('rejects invalid source rows and overlapping source IDs', () => {
  assert.throws(() => parseResult('Kết luận [S1].', 'S1 | Docs | http://example.test/docs'), /sai định dạng/);
  assert.throws(() => parseResult(
    'Kết luận [S1].',
    'S1 | First | https://example.test/one\nS1 | Second | https://example.test/two',
  ), /thiếu trích dẫn/);
});

test('accepts collapsed source rows and whitespace in citation labels', () => {
  const result = parseResult(
    'Kết luận có nguồn [ S1 ][S2].',
    'S1 | Docs one | https://example.test/one S2 | Docs two | https://example.test/two',
  );
  assert.deepEqual(result.sources.map((source) => source.id), ['S1', 'S2']);
});
