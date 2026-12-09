import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Budget, type Tool } from '../src/agent.ts';
import { childEnv, cliConversation } from '../src/claude-cli.ts';

// 가짜 CLI(fixtures/fake-claude.mjs)로 MCP 연결·턴 세기·안내 붙이기·끝내기를 확인한다. 실제 claude CLI·구독은 쓰지 않는다.
process.env.QA_CLAUDE_BIN = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'qa-fake-cli-'));

function setup(script: unknown[], maxTurns = 5, terminal: object = {}) {
  const ran: string[] = [];
  const tool = (name: string, done?: (n: number) => unknown): Tool => ({
    def: { name, description: name, input_schema: { type: 'object', properties: {} } },
    run: async (_input, ctx) => { ran.push(`${name}@${ctx?.turnsLeft}`); return { text: `${name} 결과`, ...(done ? { done: done(ran.length) } : {}) }; },
  });
  const logFile = join(dir, `log-${Math.random().toString(36).slice(2)}.json`);
  process.env.FAKE_CLAUDE_SCRIPT = JSON.stringify(script);
  process.env.FAKE_CLAUDE_LOG = logFile;
  process.env.FAKE_CLAUDE_RESULT = JSON.stringify(terminal);
  const budget = new Budget(1, 'subscription');
  const run = () => cliConversation({ send: async () => { throw new Error('API를 부르면 안 됨'); }, model: 'claude-opus-5-5', system: '시스템', user: '과제', budget,
    maxTurns, tools: [tool('pin'), tool('submit', () => ({ plan: 1 }))], status: ({ turnsLeft }) => `[진행] 남은 ${turnsLeft}` });
  return { run, ran, budget, log: () => JSON.parse(readFileSync(logFile, 'utf8')) };
}

test('구독 CLI 대화: MCP로 도구를 부르고, 응답의 마지막 도구 결과에만 진행 안내를 붙이며, 제출이 통과하면 done으로 끝낸다', async () => {
  const { run, ran, log } = setup([[{ name: 'pin' }, { name: 'pin' }], [{ name: 'submit' }]]);
  const r = await run();
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.deepEqual(r.result, { plan: 1 });
  assert.deepEqual(ran, ['pin@4', 'pin@4', 'submit@3']);
  const l = log();
  assert.deepEqual(l.tools.sort(), ['pin', 'submit']);
  assert.equal(l.prompt, '과제');
  assert.equal(l.argv[l.argv.indexOf('--system-prompt') + 1], '시스템');
  assert.deepEqual(l.results.slice(0, 2).map((x: { text: string }) => x.text), ['pin 결과', 'pin 결과\n\n[진행] 남은 4']);
  assert.match(l.results[2].text, /^submit 결과[^]*대화가 끝났습니다/);
  // 분석 스크립트가 쓰는 턴 기록 모양: 첫 요청은 과제 하나, 다음 요청은 앞 응답과 그 도구 결과.
  assert.equal(r.turns.length, 2);
  assert.equal(r.turns[0].request.messages.length, 1);
  // 기록의 도구 이름은 API 실행과 같다(mcp__qa__ 접두어 없음).
  assert.deepEqual(r.turns[0].response!.content.map(b => b.type === 'tool_use' ? b.name : b.type), ['pin', 'pin']);
  assert.deepEqual((r.turns[1].request.messages[1].content as { tool_use_id: string }[]).map(b => b.tool_use_id), ['tu_0_0', 'tu_0_1']);
});

test('P6: Claude 탐색은 늦게 온 result의 토큰을 단가표로 환산하고 누락·잘못된 형식이면 응답별 합계로 대신한다', async () => {
  const usage = { input_tokens: 20, output_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 30,
    cache_creation: { ephemeral_1h_input_tokens: 10, ephemeral_5m_input_tokens: 20 } };
  const { run, budget } = setup([[{ name: 'submit' }]], 1, { delayMs: 450, usage });
  const r = await run();
  assert.equal(r.stop, 'done');
  assert.deepEqual([r.usage?.tokens.input_tokens, r.usage?.tokens.cache_read_input_tokens,
    r.usage?.tokens.cache_creation_input_tokens, r.usage?.tokens.output_tokens], [20, 100, 30, 10]);
  assert.equal(r.usage?.apiEquivalentUsd, (20 * 4 + 10 * 20 + 100 * 0.2 + 20 * 5 + 10 * 8) / 1e6);
  assert.equal(budget.spent, 0);
  for (const terminal of [{}, { usage: { input_tokens: 2, output_tokens: 3, cache_read_input_tokens: 'unknown' } }]) {
    const other = await setup([[{ name: 'submit' }]], 1, terminal).run();
    assert.equal(other.stop, 'done');
    // result 합계가 없거나 형식이 틀리면 응답별 사용량 합계로 대신 쓴다(가짜 CLI의 응답 사용량: 입력 10·출력 5).
    assert.deepEqual([other.usage?.tokens.input_tokens, other.usage?.tokens.output_tokens], [10, 5]);
  }
});

test('구독 CLI 대화: 턴 상한에 다다르면 끝내고(max_turns), 글로만 답하면 no_submit이다', async () => {
  const capped = setup([[{ name: 'pin' }], [{ name: 'pin' }], [{ name: 'pin' }]], 2);
  const r = await capped.run();
  assert.equal(r.stop, 'max_turns');
  assert.deepEqual(capped.ran, ['pin@1', 'pin@0']);
  const quiet = setup([[{ name: 'pin' }], { text: '확정' }]);
  assert.equal((await quiet.run()).stop, 'no_submit');
});

test('구독 CLI 환경: API 키와 다른 Claude Code 세션 변수를 넘기지 않는다(API 과금·부모 세션 설정이 섞이지 않게)', () => {
  const env = childEnv({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'u', CLAUDE_CODE_ENTRYPOINT: 'x', CLAUDECODE: '1', CLAUDE_AGENT_SDK_VERSION: '1', PATH: 'p', APPDATA: 'a' });
  assert.deepEqual(Object.keys(env).sort(), ['APPDATA', 'PATH']);
});
