import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type Anthropic from '@anthropic-ai/sdk';
import { Budget } from '../src/agent.ts';
import { cliSend, confirmCliSubscription } from '../src/claude-cli.ts';
import { triage, type Verdict } from '../src/triage.ts';

const model = 'claude-sonnet-5-5';
const request: Anthropic.MessageCreateParamsNonStreaming = { model, max_tokens: 2000, messages: [{ role: 'user', content: '응답 요청' }] };
const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aW1hZ2U=' } } as const;
const tool: Anthropic.Tool = { name: 'submit', description: '제출', input_schema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' } } } };

function fake(t: TestContext, results: unknown[], concurrency = 1, delay = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'qa-fake-send-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, 'calls.jsonl');
  for (const [key, value] of Object.entries({ QA_CLAUDE_BIN: fileURLToPath(new URL('./fixtures/fake-claude-send.mjs', import.meta.url)),
    FAKE_CLAUDE_SEND_LOG: log, FAKE_CLAUDE_SEND_RESULTS: JSON.stringify(results), FAKE_CLAUDE_SEND_DELAY: String(delay),
    ANTHROPIC_API_KEY: 'fake-test-key', ANTHROPIC_BASE_URL: 'fake-test-url', CLAUDE_CODE_ENTRYPOINT: 'fake-parent' })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  return { dir, send: cliSend(concurrency), calls: () => readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) };
}

test('구독 단발 호출은 system과 텍스트를 보내고 CLI 사용량을 돌려준다', async t => {
  const { send, calls } = fake(t, [{ result: '한글 응답' }]);
  const res = await send({ ...request, system: [{ type: 'text', text: '시스템 지침', cache_control: { type: 'ephemeral' } }], output_config: { effort: 'low' } });
  assert.deepEqual(res.content, [{ type: 'text', text: '한글 응답', citations: null }]);
  assert.equal(res.model, model);
  assert.deepEqual([res.usage.input_tokens, res.usage.output_tokens, res.usage.cache_read_input_tokens], [21, 8, 4]);
  const [call] = calls();
  for (const [flag, value] of Object.entries({ '--system-prompt': '시스템 지침', '--model': model, '--effort': 'low',
    '--tools': '', '--setting-sources': 'project', '--input-format': 'stream-json', '--output-format': 'stream-json' })) {
    assert.ok(call.argv.includes(flag), flag);
    assert.equal(call.argv[call.argv.indexOf(flag) + 1], value);
  }
  assert.ok(call.argv.includes('--strict-mcp-config'));
  assert.deepEqual(call.pending.map((x: { message: unknown }) => x.message), request.messages);
  assert.deepEqual(call.leaked, []);
  assert.deepEqual(call.files, []);
  assert.equal(existsSync(call.cwd), false);
});

test('구독 단발 시각 판정은 원본 이미지 블록을 보내고 지정한 도구로 스키마 응답을 복원한다', async t => {
  const { send, calls } = fake(t, [{ structured_output: { ok: true } }]);
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: [{ type: 'text', text: '화면' }, image] }];
  const res = await send({ ...request, messages, tools: [{ ...tool, name: 'other' }, tool], tool_choice: { type: 'tool', name: 'submit' } });
  const [call] = calls();
  assert.deepEqual(call.pending[0].message, messages[0]);
  assert.match(call.argv[call.argv.indexOf('--append-system-prompt') + 1], /submit.*StructuredOutput/);
  const schema = JSON.parse(call.argv[call.argv.indexOf('--json-schema') + 1]);
  assert.deepEqual(schema.properties, tool.input_schema.properties);
  assert.equal(res.stop_reason, 'tool_use');
  assert.deepEqual(res.content[0], { type: 'tool_use', id: (res.content[0] as Anthropic.ToolUseBlock).id, name: 'submit', input: { ok: true }, caller: { type: 'direct' } });
});

test('구독 실패와 손상된 출력은 오류로 전파하고 작업 폴더를 정리한다', async t => {
  for (const [reply, expected] of [[{ is_error: true, subtype: 'error_during_execution', errors: ['구독 한도 소진'], exitCode: 1 }, /구독 한도 소진/],
    [{ malformed: true }, /JSON/], [{ result: '누락' }, /구조화 출력/],
    [{ terminal_reason: 'turn_setup_failed', result: '턴 초기화 실패' }, /턴 초기화 실패/]] as const) {
    await t.test(expected.source, async sub => {
      const { send, calls } = fake(sub, [reply]);
      await assert.rejects(send({ ...request, tools: [tool] }), expected);
      assert.equal(existsSync(calls()[0].cwd), false);
    });
  }
});

test('구독 인증 확인은 로그인된 Claude 구독을 통과시키고 저장된 Console 키를 거부한다', async t => {
  fake(t, []);
  const before = process.env.FAKE_CLAUDE_AUTH;
  t.after(() => { if (before === undefined) delete process.env.FAKE_CLAUDE_AUTH; else process.env.FAKE_CLAUDE_AUTH = before; });
  process.env.FAKE_CLAUDE_AUTH = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' });
  await confirmCliSubscription();
  process.env.FAKE_CLAUDE_AUTH = JSON.stringify({ loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: '/login managed key' });
  await assert.rejects(confirmCliSubscription(), /구독 로그인/);
});

test('단발 CLI 동시 호출 상한은 실패한 호출 뒤에도 다음 호출을 진행한다', async t => {
  const { send, calls } = fake(t, [{ is_error: true, errors: ['실패'] }], 1, 40);
  const results = await Promise.allSettled([send(request), send(request), send(request)]);
  assert.deepEqual(results.map(r => r.status), ['rejected', 'rejected', 'rejected']);
  assert.equal(calls().length, 3);
  for (const [i, call] of calls().slice(1).entries()) assert.ok(calls()[i].ended <= call.started);
});

test('기존 분류 파서가 CLI 제출을 검사하고 도구 오류를 받은 뒤 분류를 마친다', async t => {
  const { send, calls, dir } = fake(t, [{ structured_output: { class: 'app_defect_candidate', reason: '근거 없음', quotes: [] } },
    { structured_output: { class: 'uncertain', reason: '확인할 증거 부족', quotes: [] } }]);
  const url = 'http://127.0.0.1/';
  const verdict: Verdict = { id: 'S1.C1', scenario: 'S1', kind: 'check', requirements: [], observed: 'mismatch', class: 'mismatch' };
  const budget = new Budget(0.001, 'subscription');
  await triage({ send, model, budget, verdicts: [verdict], plan: { version: 1, targets: {}, requirements: [], features: [], observations: [], questions: [], unplanned: [],
    scenarios: [{ id: 'S1', title: '표시 값 비교', covers: [], start: { url }, steps: [], checks: [] }] },
    run: { runDir: dir, exitCode: 1, problems: [], requirements: [], scenarios: [{ id: 'S1', valid: true, invalid: [], start: 'ok', precondition: 'none', steps: [], checks: [], blocked: [], violations: [] }] } });
  assert.deepEqual(verdict.triage, { reason: '확인할 증거 부족', quotes: [] });
  assert.equal(verdict.class, 'uncertain');
  assert.equal(budget.spent, 0);
  assert.equal(budget.held, 0);
  const [first, second] = calls();
  const [original, reply, feedback] = second.history.map((x: { message: Anthropic.MessageParam }) => x.message);
  assert.deepEqual(original, first.pending[0].message);
  assert.equal(reply.role, 'assistant');
  assert.equal(reply.content[0].type, 'tool_use');
  assert.equal(feedback.content[0].tool_use_id, reply.content[0].id);
  assert.equal(feedback.content[0].is_error, true);
  assert.match(feedback.content[0].content, /근거 인용이 하나 이상 필요/);
  const log = JSON.parse(readFileSync(join(dir, verdict.triageLog!), 'utf8'));
  assert.deepEqual(log.turns.map((turn: { cost: number }) => turn.cost), [0, 0]);
});
