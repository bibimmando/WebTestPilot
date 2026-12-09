import { test } from 'node:test';
import assert from 'node:assert/strict';
import { turnUsageSum } from '../src/agent.ts';

test('응답별 사용량 합계: result가 빠진 CLI 대화의 대체 토큰', () => {
  const u = turnUsageSum([{ input_tokens: 2, output_tokens: 46, cache_read_input_tokens: 100, cache_creation_input_tokens: 7 }, undefined,
    { input_tokens: 3, output_tokens: 10, cache_read_input_tokens: 50 }]);
  assert.deepEqual([u?.input_tokens, u?.output_tokens, u?.cache_read_input_tokens, u?.cache_creation_input_tokens], [5, 56, 150, 7]);
  assert.equal(turnUsageSum([undefined]), undefined);
});
