const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { runQaAgent, QA_DIR } = require('../electron/qa-agent.cjs');

function fakeChild(lines, code = 0) {
  const child = new EventEmitter();
  child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.exitCode = null; child.pid = 0;
  setImmediate(() => {
    child.stdout.write('일반 로그 줄\n');
    for (const l of lines) child.stdout.write('@qa ' + JSON.stringify(l) + '\n');
    child.stdout.end(); child.stderr.end(); child.exitCode = code; child.emit('close', code);
  });
  return child;
}

test('qa 진행 이벤트를 GUI 이벤트로 바꾸고, qa/runs 안의 보고서만 첨부한다', async () => {
  const pdf = path.join(QA_DIR, 'runs', 'gui-x', 'report.pdf');
  const lines = [
    { type: 'phase', phase: 'sitemap' },
    { type: 'frame', id: 'sitemap', data: 'MAP' },
    { type: 'phase', phase: 'explore', conversations: 2 },
    { type: 'conversation', id: 'home', url: 'http://site/', state: 'start' },
    { type: 'frame', id: 'home', data: 'AAA' }, { type: 'frame', id: 'home', data: 'BBB' },
    { type: 'tool', id: 'home', name: 'snapshot' },
    { type: 'tool', id: 'home', name: 'click', ref: 'e3', box: { x: 1, y: 2, w: 3, h: 4 } },
    { type: 'tool', id: 'home', name: 'add_scenarios', scenarios: ['S1 가입 검사'] },
    { type: 'conversation', id: 'home', url: 'http://site/', state: 'end' },
    { type: 'phase', phase: 'plan', scenarios: ['S1 가입 검사'] },
    { type: 'phase', phase: 'run', scenarios: 1 },
    { type: 'scenario', id: 'S1', title: 'S1 가입 검사', state: 'start' }, { type: 'scenario', id: 'S1', state: 'end', ok: true },
    { type: 'phase', phase: 'judge' },
    { type: 'phase', phase: 'verdicts', levels: { bug_high: 1 } },
    { type: 'report', pdf, html: '' },
    { type: 'done', out: 'x', spentUsd: 1.234, seconds: 120 },
  ];
  const events = [], attached = [];
  let args;
  await runQaAgent({ messages: [], targetUrl: 'http://site/', signal: new AbortController().signal, onEvent: e => events.push(e),
    reportProvider: async ({ source }) => { attached.push(source); return { status: 'ready', id: 'r', name: 'report.pdf', size: 1, updatedAt: '' }; },
    spawnImpl: (_cmd, a) => { args = a; return fakeChild(lines); } });
  assert.deepEqual(args.slice(0, 3), ['src/cli.ts', '--url', 'http://site/']);
  assert.deepEqual(events.filter(e => e.type === 'frame').map(e => `${e.id}:${e.data}`), ['sitemap:MAP', 'sitemap:', 'home:AAA', 'home:BBB', 'home:', 'S1:'], '단계·대화·시나리오가 끝나면 그 화면을 닫는다');
  assert.deepEqual(events.find(e => e.type === 'cursor'), { type: 'cursor', id: 'home', action: 'click', label: '클릭', box: { x: 1, y: 2, w: 3, h: 4 } });
  const stages = events.filter(e => e.type === 'activity').map(e => `${e.stage}${e.progress ? ' ' + e.progress : ''}`);
  for (const s of ['sitemap', 'explore 대화 1/2', 'run 시나리오 1/1', 'judge', 'report']) assert.ok(stages.includes(s), s);
  const last = events.filter(e => e.type === 'activity').at(-1);
  assert.equal(last.phase, 'complete'); assert.equal(last.visitedCount, 1); assert.equal(last.actionCount, 1, '읽기는 동작으로 세지 않는다');
  assert.ok(events.some(e => e.type === 'status' && e.label === '계획: S1 가입 검사'));
  assert.ok(events.some(e => e.type === 'status' && e.label === '판정 완료: 버그 확신 높음 1'));
  assert.deepEqual(attached, [pdf]);
  assert.match(events.find(e => e.type === 'delta').text, /\$1\.23 · 2분/);
});

test('qa/runs 밖 보고서 경로는 첨부하지 않고, 실패 종료는 오류로 알린다', async () => {
  const attached = [];
  await assert.rejects(runQaAgent({ messages: [], targetUrl: 'http://site/', signal: new AbortController().signal, onEvent: () => {},
    reportProvider: async ({ source }) => { attached.push(source); return {}; },
    spawnImpl: () => fakeChild([{ type: 'report', pdf: 'C:\\Windows\\x.pdf' }], 1) }), /종료 코드 1/);
  assert.deepEqual(attached, []);
});
