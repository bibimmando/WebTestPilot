import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type Anthropic from '@anthropic-ai/sdk';
import { Budget, type Tool } from '../src/agent.ts';
import { codexConversation, codexSend, confirmCodexSubscription } from '../src/codex-cli.ts';
import { groundNote } from '../src/report.ts';

const model = 'gpt-6.2-sol';
const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } } as const;
const apiVars = ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN', 'AZURE_OPENAI_API_KEY'];

function fixture(t: TestContext, script: object) {
  const dir = mkdtempSync(join(tmpdir(), 'qa-test-codex-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'log.json');
  const env = { QA_CODEX_BIN: fileURLToPath(new URL('./fixtures/fake-codex.mjs', import.meta.url)),
    FAKE_CODEX_SCRIPT: JSON.stringify(script), FAKE_CODEX_LOG: path, ...Object.fromEntries(apiVars.map(key => [key, 'fixture-only'])) };
  for (const [key, value] of Object.entries(env)) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
  }
  return () => JSON.parse(readFileSync(path, 'utf8'));
}

const toolDef = (name: string): Anthropic.Tool => ({ name, description: `${name} 제출`,
  input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false } });
const call = (name: string, input?: object) => ({ name, input });
const note = '화면에 "보기 설정" 제목이 표시됩니다.';
const snapshot = '- heading "보기 설정" [level=1] [ref=e1]';
function setup(maxTurns: number, extend?: () => { turns: number; why: string }) {
  const ran: string[] = [];
  const draft: unknown[] = [];
  const budget = new Budget(1, 'subscription');
  const tool = (name: string, run: Tool['run']): Tool => ({ def: toolDef(name), run(input, ctx) {
    ran.push(`${name}@${ctx?.turnsLeft}`);
    return run(input, ctx);
  } });
  const run = () => codexConversation({ model, system: '탐색 지침', user: '로컬 QA 과제', maxTurns, budget,
    send: async () => assert.fail('API 호출'), status: ctx => `[진행] ${ctx.turnsLeft}`, extend,
    tools: [tool('snapshot', async () => ({ text: snapshot, image: image.source.data })),
      tool('add_scenarios', async input => { draft.push(input); return { text: '받음' }; }),
      tool('submit_plan', async () => ({ text: '제출 완료', done: { scenarios: draft } }))] });
  return { run, ran, budget };
}

test('Codex 탐색은 HTTP MCP의 도구 결과, 계획, 늦게 도착한 대화 토큰을 남긴다', async t => {
  const log = fixture(t, { finalDelayMs: 450, calls: [call('snapshot'), call('add_scenarios', { text: note }), call('submit_plan'), call('snapshot')] });
  const { run, ran, budget } = setup(8);
  const result = await run();
  assert.equal(result.stop, 'done', result.detail ?? '');
  assert.deepEqual(result.result, { scenarios: [{ text: note }] });
  assert.deepEqual(ran, ['snapshot@7', 'add_scenarios@6', 'submit_plan@5']);
  assert.equal(budget.spent, 0);
  assert.deepEqual([result.usage?.tokens.input_tokens, result.usage?.tokens.cache_read_input_tokens, result.usage?.tokens.output_tokens], [10, 3, 5]);
  assert.equal(result.usage?.apiEquivalentUsd, (10 * 2 + 3 * 0.1 + 5 * 10) / 1e6);
  const seen = log();
  assert.deepEqual(seen.tools, ['snapshot', 'add_scenarios', 'submit_plan']);
  assert.equal(seen.unauthorized, 401);
  assert.deepEqual(seen.files, []);
  assert.ok(seen.argv.includes('--ignore-user-config'));
  assert.ok(seen.argv.includes('shell_tool'));
  assert.match(seen.prompt, /탐색 지침[\s\S]*로컬 QA 과제/);
  assert.equal(seen.results[0].content[1].data, image.source.data);
  assert.match(seen.results[0].content[0].text, /\[진행\] 7/);
  assert.ok(apiVars.every(key => !seen.env.includes(key)));
  assert.deepEqual(result.turns.slice(0, 3).map(turn => turn.response?.content.filter(block => block.type === 'tool_use').map(block => block.name)),
    [['snapshot'], ['add_scenarios'], ['submit_plan']]);
  assert.equal(result.turns[1].response?.id, 'item_1');
  assert.deepEqual(groundNote(note, result.turns)?.quotes, ['보기 설정']);
});

test('P6: Codex 탐색의 누락되거나 형식이 바뀐 사용량은 null로 남긴다', async t => {
  for (const usage of [null, { input_tokens: '13', output_tokens: 5 }]) {
    await t.test(JSON.stringify(usage), async sub => {
      fixture(sub, { calls: [call('submit_plan')], usage });
      const { run, budget } = setup(1);
      const r = await run();
      assert.equal(r.stop, 'done');
      assert.equal(r.usage, null);
      assert.equal(budget.spent, 0);
    });
  }
});

test('Codex 탐색 턴 상한은 한 번 연장되고 다음 도구는 실행하지 않는다', async t => {
  const log = fixture(t, { calls: Array.from({ length: 4 }, () => call('snapshot')) });
  const { run, ran } = setup(1, () => ({ turns: 1, why: '남은 화면' }));
  assert.equal((await run()).stop, 'max_turns');
  assert.deepEqual(ran, ['snapshot@0', 'snapshot@0']);
  assert.match(log().results[0].content[0].text, /행동 1번을 더 씁니다.*남은 화면/);
  assert.match(log().results[1].content[0].text, /남은 턴: 0번/);
});

const plain: Parameters<ReturnType<typeof codexSend>>[0] = { model, max_tokens: 80, messages: [{ role: 'user', content: '확인' }] };

test('Codex 단발은 이력·base64 이미지와 스키마를 전달하고 tool_use와 사용량을 돌려준다', async t => {
  const log = fixture(t, { text: '{"text":"통과"}' });
  const tool = toolDef('answer');
  const response = await codexSend(2)({ ...plain, model: 'override-model', tools: [toolDef('other'), tool],
    tool_choice: { type: 'tool', name: tool.name }, system: [{ type: 'text', text: '판정 지침' }], messages: [
      { role: 'user', content: '판정 요청' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'old', name: tool.name, input: { text: '이전 판정' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'old', is_error: true, content: [{ type: 'text', text: '다시 검사' }, image] }] },
    ] });
  assert.equal(response.model, 'override-model');
  assert.equal(response.stop_reason, 'tool_use');
  assert.deepEqual(response.content[0], { type: 'tool_use', id: (response.content[0] as Anthropic.ToolUseBlock).id,
    caller: { type: 'direct' }, name: tool.name, input: { text: '통과' } });
  assert.equal(response.usage.input_tokens, 10);
  assert.equal(response.usage.cache_read_input_tokens, 3);
  const seen = log();
  assert.deepEqual(seen.schema, tool.input_schema);
  assert.deepEqual(seen.images, [{ name: 'image-1.png', data: image.source.data }]);
  assert.match(seen.prompt, /판정 지침[\s\S]*이전 판정[\s\S]*tool_result[\s\S]*다시 검사[\s\S]*image-1\.png/);
  assert.ok(apiVars.every(key => !seen.env.includes(key)));
  assert.ok(seen.argv.includes('mcp_servers={}'));
});

test('Codex 단발은 선택 속성과 enum이 있는 구조 검토 도구의 스키마를 변환한다', async t => {
  const log = fixture(t, { text: '{"items":[{"kind":"same","reason":null},{"kind":"different","reason":"근거"}]}' });
  const item = { type: 'object', properties: { kind: { enum: ['same', 'different'] }, reason: { type: 'string' } }, required: ['kind'] };
  const tool: Anthropic.Tool = { name: 'review', input_schema: { type: 'object', properties: { items: { type: 'array', items: item } }, required: ['items'] } };
  const result = await codexSend()({ ...plain, tools: [tool] });
  const schema = log().schema;
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.properties.items.items, { type: 'object', additionalProperties: false, required: ['kind', 'reason'],
    properties: { kind: { type: 'string', enum: ['same', 'different'] }, reason: { anyOf: [{ type: 'string' }, { type: 'null' }] } } });
  assert.deepEqual((result.content[0] as Anthropic.ToolUseBlock).input,
    { items: [{ kind: 'same' }, { kind: 'different', reason: '근거' }] });
});

test('Codex 단발은 CLI 실패와 지원하지 않는 요청을 오류로 반환한다', async t => {
  fixture(t, { failure: true });
  const send = codexSend();
  await assert.rejects(send(plain), /fixture CLI failure/);
  await assert.rejects(send({ ...plain, tools: ['one', 'two'].map(toolDef) }), /제출 도구/);
  await assert.rejects(send({ ...plain, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'url', url: 'https://invalid.test/image' } }] }] }), /base64/);
  assert.equal((await setup(2).run()).stop, 'error');
});

test('Codex 인증 확인은 저장된 API 키 로그인을 거부한다', async t => {
  const log = fixture(t, { login: 'Logged in using an API key\n' });
  await assert.rejects(confirmCodexSubscription(), /ChatGPT 구독 로그인/);
  assert.ok(apiVars.every(key => !log().env.includes(key)));
});
