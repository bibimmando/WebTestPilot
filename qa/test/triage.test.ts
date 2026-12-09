import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type Anthropic from '@anthropic-ai/sdk';
import { runPlan, type RunResult } from '../src/run.ts';
import { reconcile, type Entry } from '../src/reconcile.ts';
import { actionsUpTo, checkQuotes, compactEvidence, judge, preclassify, systemVerdict, triage, type Verdict } from '../src/triage.ts';
import { Budget, type Send } from '../src/agent.ts';
import { whyNot } from '../src/browser.ts';
import type { Plan, Source, Step } from '../src/plan.ts';

let server: Server | undefined;
let origin = '';
let counter = 0;
const FLAKY = `<!doctype html><meta charset="utf-8"><title>번갈아</title><h1>결과 확인</h1><button>확인</button><p role="status"></p>
<script>document.querySelector('button').onclick = async () => {
  document.querySelector('p').textContent = await (await fetch('/counter')).text();
};</script>`;

before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (path === '/counter') return res.end(++counter % 2 ? '홀수' : '짝수');
    if (path === '/flaky.html') return res.end(FLAKY);
    // 쓰기를 허용한 실행에서만 닿는 저장 API(save.html)
    if (req.method !== 'GET' && path.startsWith('/api/')) return res.end('{"ok":true}');
    try { res.end(await readFile(new URL(`./fixtures${path}`, import.meta.url))); } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise<void>(r => server!.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => { server?.close(); });

const dir = (name: string) => fileURLToPath(new URL(`../runs/test-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, import.meta.url));
const src = (id: string, quote: string) => ({ kind: 'requirement' as const, id, quote });

function plan(): Plan {
  return {
    version: 1, observations: [], features: [], questions: [],
    requirements: [
      { id: 'R1', text: '담기를 누르면 장바구니에 5개가 담긴다' },
      { id: 'R2', text: '쿠폰 적용 창에서 확인을 누를 수 있다' },
      { id: 'R3', text: '확인을 누르면 결과가 짝수로 표시된다' },
    ],
    targets: {
      T1: { target: { role: 'listitem' }, group: true, url: `${origin}/list.html` },
      T2: { target: { role: 'button', name: '^담기$', within: { role: 'listitem', text: '상품 걡 .*?원' } }, group: false, url: `${origin}/list.html` },
      T3: { target: { text: '장바구니 \\(.*?\\)' }, group: false, url: `${origin}/list.html` },
      T4: { target: { role: 'button', name: '^없어진 버튼$' }, group: false, url: `${origin}/modal.html` },
      T5: { target: { role: 'button', name: '^확인$' }, group: false, url: `${origin}/flaky.html` },
      T6: { target: { role: 'status' }, group: false, url: `${origin}/flaky.html` },
    },
    scenarios: [
      { id: 'S1', title: '담기', covers: ['R1'], start: { url: `${origin}/list.html` },
        steps: [{ id: 'S1.A1', op: 'click', target: 'T2' }],
        checks: [
          { id: 'S1.C1', after: 'start', target: 'T1', read: 'count', op: 'equals', expected: '30', source: { kind: 'inferred', rule: 'no-error-page', quote: '이 검사에 이 일반 규칙이 적용되는 이유를 적는다' } },
          { id: 'S1.C2', after: 'S1.A1', target: 'T3', read: 'text', op: 'equals', expected: '장바구니 (5)', source: src('R1', '5개가 담긴다') },
        ] },
      { id: 'S2', title: '사라진 버튼', covers: ['R2'], start: { url: `${origin}/modal.html` },
        steps: [{ id: 'S2.A1', op: 'click', target: 'T4' }],
        checks: [{ id: 'S2.C1', after: 'S2.A1', target: 'T4', read: 'visible', op: 'equals', expected: 'true', source: src('R2', '확인을 누를 수 있다') }] },
      { id: 'S3', title: '번갈아 바뀌는 결과', covers: ['R3'], start: { url: `${origin}/flaky.html` },
        steps: [{ id: 'S3.A1', op: 'click', target: 'T5' }],
        checks: [{ id: 'S3.C1', after: 'S3.A1', target: 'T6', read: 'text', op: 'equals', expected: '짝수', source: src('R3', '짝수로 표시된다') }] },
    ],
    unplanned: [],
  };
}

// 가짜 분류 모델. 항목마다 다르게 답한다.
// - S2.A1(사라진 버튼): 첫 답은 시작 snapshot만 인용해 거부되고, 다시 실패 시점 snapshot을 인용한다.
// - S3.C1(불일치): 자동화 실패로 분류한다. 원래 불일치는 남아야 한다.
// - 그 밖(S1.C2 불일치): 분류하지 않고 끝낸다. 분류 못 한 불일치는 mismatch로 남아야 한다.
function fakeTriage(): Send & { calls: number; firstMessages: string[] } {
  const send = async (req: Anthropic.MessageCreateParamsNonStreaming) => {
    send.calls++;
    const c0 = req.messages[0].content;
    // 실패 시점 화면이 붙으면 내용이 [글, 이미지] 블록이다.
    const first = typeof c0 === 'string' ? c0 : c0.map(b => b.type === 'text' ? b.text : `[${b.type}]`).join('\n');
    if (req.messages.length === 1) send.firstMessages.push(first);
    const last = req.messages.at(-1)!;
    const rejected = Array.isArray(last.content) && last.content.some(b => b.type === 'tool_result' && b.is_error);
    const classify = (input: Record<string, unknown>) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `t${send.calls}`, name: 'classify', input }] });
    const answer = first.includes('실패한 항목 S2.A1')
      ? classify({ class: 'app_defect_candidate', reason: '시작 화면에 계획한 버튼이 없다',
        quotes: [{ file: rejected ? 'evidence/S2.A1.aria.txt' : 'evidence/S2.start.aria.txt', text: 'button "쿠폰 적용"' }] })
      : first.includes('실패한 항목 S3.C1')
        ? classify({ class: 'automation_failure', reason: '값이 응답 타이밍에 따라 바뀐다', quotes: [{ file: 'evidence/S3.C1.aria.txt', text: 'heading "결과 확인"' }] })
        : { stop_reason: 'end_turn', content: [{ type: 'text', text: '판단하지 않음' }] };
    return {
      id: 'm', type: 'message', role: 'assistant', model: req.model, stop_sequence: null, ...answer,
      usage: { input_tokens: 500, output_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    } as unknown as Anthropic.Message;
  };
  send.calls = 0;
  send.firstMessages = [] as string[];
  return send;
}

test('분류·재현: 재현되는 불일치, AI가 인용으로 분류한 사라진 대상, 재실행에서 바뀌는 결과를 구분한다', async () => {
  counter = 0;
  const p = plan();
  const policy = { origins: [origin] };
  const run = await runPlan({ plan: p, policy, runDir: dir('judge'), timeoutMs: 1500 });
  const budget = new Budget(1);
  const send = fakeTriage();
  const j = await judge({ plan: p, run, send, model: 'claude-sonnet-5-5', budget, reproduceDir: dir('judge-repro'), timeoutMs: 1500 });
  const v = Object.fromEntries(j.verdicts.map(x => [x.id, x]));

  // 분류 입력에 행동 전후 증거·누른 요소·재시도 기록이 들어간다.
  const msg = send.firstMessages.find(m => m.includes('실패한 항목 S1.C2'))!;
  assert.ok(msg.includes('--- evidence/S1.A1.before.aria.txt') && msg.includes('--- evidence/S1.A1.after.aria.txt'), msg.slice(0, 2000));
  const actions = JSON.parse(msg.match(/행동 기록: (.*)/)![1]);
  assert.match(actions[0].pressed.aria, /담기/);
  assert.ok(actions[0].pressed.box && actions[0].urlBefore, JSON.stringify(actions));
  const comparison = JSON.parse(msg.match(/비교 기록: (.*)/)![1]);
  assert.ok(comparison.reads > 1 && comparison.waitedMs > 0, JSON.stringify(comparison));

  assert.equal(v['S1.C1'].class, 'passed_inferred');
  // 불일치도 AI 분류에 보낸다. 분류하지 못하면 mismatch로 남고 재현은 그대로 한다.
  assert.deepEqual([v['S1.C2'].observed, v['S1.C2'].class, v['S1.C2'].reproduction], ['mismatch', 'mismatch', 'reproduced']);
  assert.match(JSON.stringify(v['S1.C2'].triage), /분류 미완료: no_submit/);

  assert.equal(v['S2.A1'].observed, 'not_executed:target_changed:0');
  assert.equal(v['S2.A1'].class, 'app_defect_candidate');
  assert.deepEqual(v['S2.A1'].triage, { reason: '시작 화면에 계획한 버튼이 없다', quotes: [{ file: 'evidence/S2.A1.aria.txt', text: 'button "쿠폰 적용"' }] });
  assert.equal(send.calls, 5, 'S1.C2 2번(글로만 답해 한 번 다시 요청) + S2.A1 2번(첫 답 거부) + S3.C1 1번');
  assert.ok(existsSync(`${run.runDir}/triage/S2.A1.json`), 'AI 분류 대화 기록을 남긴다');
  assert.equal(v['S2.A1'].reproduction, 'reproduced');
  assert.deepEqual([v['S2.C1'].class, v['S2.C1'].cause], ['not_run', 'S2.A1']);

  // 자동화 실패로 분류돼도 원래 불일치는 남고 재현도 한다.
  assert.deepEqual([v['S3.C1'].observed, v['S3.C1'].class, v['S3.C1'].reproduction], ['mismatch', 'automation_failure', 'flaky']);
  const s3Message = send.firstMessages.find(m => m.includes('실패한 항목 S3.C1'))!;
  assert.match(s3Message, /비교 기록: \{"read":"text","op":"equals","expected":"짝수","actual":"홀수"/, '기대·실제·읽기 방식을 필드로 전달');

  assert.ok(existsSync(`${run.runDir}/verdicts.json`));
  assert.ok(existsSync(`${run.runDir}/evidence/S2.A1.aria.txt`) && existsSync(`${run.runDir}/evidence/S2.A1.png`));
  assert.ok(budget.spent > 0);
  assert.deepEqual(j.requirements.map(r => [r.id, r.classes]), [
    ['R1', { mismatch: 1 }], ['R2', { app_defect_candidate: 1, not_run: 1 }], ['R3', { automation_failure: 1 }],
  ]);
});

test('AI 분류가 끝나지 않으면 판단 불가와 구분해 분류 미완료로 남기고 이유를 기록한다', async () => {
  const p = plan();
  p.scenarios = [p.scenarios[1]];
  p.requirements = [p.requirements[1]];
  const policy = { origins: [origin] };
  const run = await runPlan({ plan: p, policy, runDir: dir('triage-fail'), timeoutMs: 1000 });
  const j = await judge({ plan: p, run, send: fakeTriage(), model: 'claude-sonnet-5-5', budget: new Budget(0.0001),
    reproduceDir: dir('triage-fail-repro'), timeoutMs: 1000 });
  const a1 = j.verdicts.find(x => x.id === 'S2.A1')!;
  assert.equal(a1.class, 'needs_triage', 'AI가 고른 판단 불가(uncertain)가 아니다');
  assert.match(JSON.stringify(a1.triage), /budget/);
  assert.equal(a1.system?.reason, '분류 미완료');
  assert.equal(a1.reproduction, undefined, '분류를 못 한 행동 실패는 재실행하지 않는다');
  const again = await judge({ plan: p, run, send: fakeTriage(), model: 'claude-sonnet-5-5', budget: new Budget(0.0001),
    reproduceDir: dir('triage-fail-repro2'), timeoutMs: 1000 });
  assert.ok(j.file.endsWith('verdicts.json') && again.file.endsWith('verdicts-2.json'), '이전 판정 파일을 덮어쓰지 않는다');
  assert.deepEqual([j.verdicts.find(x => x.id === 'S2.A1')!.triageLog, again.verdicts.find(x => x.id === 'S2.A1')!.triageLog],
    ['triage/S2.A1.json', 'triage-2/S2.A1.json'], '분류 대화도 판정 회차별로 남는다');
  assert.ok(existsSync(`${run.runDir}/triage/S2.A1.json`) && existsSync(`${run.runDir}/triage-2/S2.A1.json`));
});

test('1차 분류: 무효 시나리오와 실행 불명확 행동은 AI에 보내지 않는다', () => {
  const p = plan();
  const scenario = (id: string, extra: Partial<RunResult['scenarios'][number]>) => ({
    id, valid: true, invalid: [], start: 'ok' as const, precondition: 'none' as const, steps: [], checks: [], blocked: [], violations: [], ...extra });
  const run = {
    runDir: '', exitCode: 1, problems: [], requirements: [],
    scenarios: [
      scenario('S1', { valid: false, invalid: ['정책 위반: redirect'] }),
      scenario('S2', { steps: [{ id: 'S2.A1', status: 'uncertain_execution', error: 'timeout' }],
        checks: [{ id: 'S2.C1', status: 'not_run', source: 'requirement', expected: 'true' }] }),
      scenario('S3', { steps: [{ id: 'S3.A1', status: 'ok' }], checks: [{ id: 'S3.C1', status: 'unresolved', count: 2, source: 'requirement', expected: '짝수' }] }),
    ],
  } satisfies RunResult;
  const v = Object.fromEntries(preclassify(p, run).map(x => [x.id, x]));
  assert.deepEqual([v['S1.C1'].class, v['S1.C2'].class], ['invalid', 'invalid']);
  assert.equal(v['S2.A1'].class, 'uncertain_execution');
  assert.deepEqual(v['S2.A1'].requirements, ['R2'], '행동 실패는 시나리오가 다루는 요구사항에 집계된다');
  assert.deepEqual([v['S2.C1'].class, v['S2.C1'].cause], ['not_run', 'S2.A1']);
  assert.deepEqual([v['S3.C1'].class, v['S3.C1'].observed], ['needs_triage', 'unresolved:2']);

  const errored = { ...run, scenarios: [scenario('S1', { steps: [{ id: 'S1.A1', status: 'not_run' }], checks: [
    { id: 'S1.C1', status: 'error', error: 'locator.count: Target closed', source: 'inferred', expected: '30' },
    { id: 'S1.C2', status: 'not_run', source: 'requirement', expected: '장바구니 (5)' }] }), run.scenarios[1], run.scenarios[2]] } satisfies RunResult;
  const w = Object.fromEntries(preclassify(p, errored).map(x => [x.id, x]));
  assert.deepEqual([w['S1.C1'].class, w['S1.C1'].error], ['needs_triage', 'locator.count: Target closed']);
  assert.equal(w['S1.C2'].cause, 'S1.C1', '검사 예외로 멈춘 경우도 원인으로 연결한다');
});

test('인용 검증: 실패 시점 증거 인용 필수, 짧은 인용과 없는 문장은 거부', () => {
  const files = new Map([['evidence/S2.start.aria.txt', '- button "쿠폰 적용"'], ['evidence/S2.A1.aria.txt', '- heading "주문 요약"']]);
  const own = new Set(['evidence/S2.A1.aria.txt']);
  const q = (file: string, text: string) => ({ class: 'app_defect_candidate', quotes: [{ file, text }] });
  assert.deepEqual(checkQuotes(q('evidence/S2.A1.aria.txt', 'heading "주문 요약"'), files, own), []);
  assert.ok(checkQuotes(q('evidence/S2.start.aria.txt', 'button "쿠폰 적용"'), files, own).some(e => e.includes('실패 시점 증거')));
  assert.ok(checkQuotes(q('evidence/S2.A1.aria.txt', 'head'), files, own).some(e => e.includes('6자 이상')));
  assert.ok(checkQuotes(q('evidence/S2.A1.aria.txt', 'heading "결제"'), files, own).some(e => e.includes('그대로 있는')));
  assert.deepEqual(checkQuotes({ class: 'uncertain', quotes: [] }, files, own), []);
});

test('시스템 판정: 끝난 항목은 반드시 판정하고, 끝나지 않은 항목은 사유와 함께 미완료로 둔다', () => {
  const p = plan();
  const v = (extra: Partial<Verdict>): Verdict => ({ id: 'S1.C1', scenario: 'S1', kind: 'check', requirements: [], observed: 'mismatch', class: 'mismatch', ...extra });
  const level = (extra: Partial<Verdict>) => systemVerdict(p, v(extra)).level;
  assert.equal(level({ class: 'passed_inferred' }), 'passed');
  assert.equal(level({ class: 'automation_failure' }), 'check_incomplete');
  assert.equal(level({ class: 'app_defect_candidate', source: 'requirement', reproduction: 'reproduced' }), 'confirmed_bug');
  assert.equal(level({ class: 'app_defect_candidate', source: 'constraint', reproduction: 'reproduced' }), 'confirmed_bug', '화면 제약 근거는 확신 중간까지');
  assert.equal(level({ class: 'app_defect_candidate', source: 'inferred', reproduction: 'reproduced' }), 'confirmed_bug', '일반 규칙은 최대 확신 중간');
  assert.equal(level({ class: 'app_defect_candidate', source: 'requirement', reproduction: 'flaky' }), 'needs_retest');
  // 값 불일치를 읽고 AI가 결함 후보로 봤는데 재현만 못 끝냈으면 사람이 볼 보류다(미완료에 묻지 않는다). 관찰값 근거는 그대로 미완료.
  assert.equal(level({ class: 'app_defect_candidate', source: 'requirement', reproduction: 'reproduction_inconclusive' }), 'needs_retest');
  assert.equal(level({ class: 'app_defect_candidate', source: 'observed', reproduction: 'reproduction_inconclusive' }), 'check_incomplete');
  assert.equal(level({ class: 'app_defect_candidate', source: 'observed', reproduction: 'reproduced' }), 'check_incomplete');
  // 실패 시점 snapshot을 못 남긴 항목의 AI 결함 분류는 증거로 확인할 수 없다. 스크린샷만 빠진 것은 판정을 막지 않는다.
  const triaged = { class: 'app_defect_candidate' as const, source: 'requirement', reproduction: 'reproduced' as const, triage: { reason: '안 늘어남', quotes: [] } };
  assert.equal(level({ ...triaged, captureErrors: ['aria: 페이지 닫힘'] }), 'check_incomplete');
  assert.match(systemVerdict(p, v({ ...triaged, captureErrors: ['aria: 페이지 닫힘'] })).reason, /증거 부족/);
  assert.equal(level({ ...triaged, captureErrors: ['screenshot: 시간 초과'] }), 'confirmed_bug');
  // 기술적 미완료는 억지로 판정하지 않는다.
  for (const c of ['mismatch', 'uncertain', 'uncertain_execution', 'precondition_failed', 'not_run', 'invalid', 'policy_blocked'] as const) assert.equal(level({ class: c }), 'check_incomplete', c);
  // AI가 가르지 못한 값 불일치도 재현됐으면 부록에 묻지 않고 사람이 볼 보류로 올린다. 재현 안 됐거나 값을 못 읽었으면 그대로 미완료.
  assert.equal(level({ class: 'uncertain', reproduction: 'reproduced' }), 'needs_evidence_review');
  assert.equal(level({ class: 'uncertain', reproduction: 'flaky' }), 'needs_retest');
  assert.equal(level({ class: 'uncertain', reproduction: 'reproduction_inconclusive', reproductionReason: 'result_differs' }), 'needs_retest');
  assert.equal(level({ class: 'uncertain', reproduction: 'reproduction_inconclusive' }), 'check_incomplete');
  assert.equal(level({ class: 'uncertain', observed: 'unresolved', reproduction: 'reproduced' }), 'check_incomplete');
});

test('행동 기록: 입력 원문은 넘기지 않고, 그 항목 직전까지의 행동만 최근 10개로 준다', () => {
  const steps = Array.from({ length: 12 }, (_, i) => ({ id: `S9.A${i + 1}`, op: 'click' as const, target: 'T1' }));
  steps[0] = { id: 'S9.A1', op: 'fill', target: 'T1', value: 'secret-password' } as any;
  steps[11] = { ...steps[11], op: 'press', value: 'Enter' } as any;
  const s = { id: 'S9', title: 't', covers: [], start: { url: 'http://x/' }, steps,
    checks: [{ id: 'S9.C1', after: 'S9.A3', target: 'T1', read: 'text' as const, op: 'equals' as const, expected: 'x', source: { kind: 'observed' as const } }] };
  const r = { id: 'S9', valid: true, invalid: [], start: 'ok' as const, precondition: 'none' as const, blocked: [], violations: [], checks: [],
    steps: steps.map(st => ({ id: st.id, status: 'ok' as const })) };
  const v = (id: string, kind: 'check' | 'act'): Verdict => ({ id, scenario: 'S9', kind, requirements: [], observed: 'mismatch', class: 'mismatch' });
  const forCheck = actionsUpTo(s, v('S9.C1', 'check'), r, { T1: { target: { role: 'button', anchor: '^Quantity$', nth: 1, of: 2 }, group: false, url: 'http://x/' } });
  assert.deepEqual((forCheck[1] as any).target, { role: 'button', anchor: '^Quantity$', nth: 1, of: 2 }, '계획된 대상 설명을 함께 준다');
  assert.deepEqual(forCheck.map(a => a.id), ['S9.A1', 'S9.A2', 'S9.A3'], '검사 뒤의 행동은 주지 않는다');
  assert.ok(!JSON.stringify(forCheck).includes('secret-password') && (forCheck[0] as any).valueLength === 15);
  const forLast = actionsUpTo(s, v('S9.A12', 'act'), r);
  assert.equal(forLast.length, 10);
  assert.equal((forLast.at(-1) as any).value, 'Enter', '누른 키는 그대로 준다');
});

test('Q22 제한: 결정적 관계 규칙 위반만 확신 높음, 다른 일반 규칙은 확신 중간', () => {
  const p = plan();
  const s = p.scenarios[0];
  s.checks.push(
    { id: 'S1.C8', after: 'S1.A1', target: 'T1', read: 'count', op: 'same_number', expected_from: 'S1.C2', source: { kind: 'inferred', rule: 'count-matches-list', quote: '개수 문구가 목록 수를 나타낸다' } },
    { id: 'S1.C10', after: 'start', target: 'T1', read: 'count', op: 'same_number', expected_from: 'S1.C1', source: { kind: 'inferred', rule: 'count-matches-list', quote: '같은 대상 같은 시점 재비교(별칭)' } },
    { id: 'S1.C9', after: 'start', target: 'T1', read: 'count', op: 'greater', expected: '0', source: { kind: 'inferred', rule: 'quantity-bounds', quote: '수량은 0보다 커야 한다는 규칙' } });
  const v = (id: string): Verdict => ({ id, scenario: 'S1', kind: 'check', requirements: [], source: 'inferred', observed: 'mismatch', class: 'app_defect_candidate', reproduction: 'reproduced' });
  assert.equal(systemVerdict(p, v('S1.C8')).confidence, 'high');
  assert.equal(systemVerdict(p, v('S1.C9')).confidence, 'medium');
  assert.equal(systemVerdict(p, v('S1.C10')).confidence, 'medium', '같은 대상·같은 시점 재비교는 관계 비교가 아니다');
  assert.equal(systemVerdict(p, { ...v('S1.C8'), class: 'not_applicable' }).level, 'needs_rule_clarification');
  // 품질·사용성 묶음의 계산 규칙(철자)은 기능 버그가 아니라 UI 결함이다.
  s.checks.push({ id: 'S1.C11', after: 'start', target: 'T1', read: 'text', op: 'contains', expected: 'Contact', source: { kind: 'inferred', rule: 'spelling', quote: '메뉴 낱말 Contact의 철자' } });
  assert.equal(systemVerdict(p, v('S1.C11')).level, 'confirmed_bug');
});

test('시스템 판정: 형제 페이지 대상 0건으로 실행하지 못한 모든 행동은 판정 못 함', () => {
  const p = plan();
  const steps: Step[] = [
    { id: 'S9.A1', op: 'click', target: 'T4' },
    { id: 'S9.A2', op: 'fill', target: 'T7', value: '새 제목' },
    { id: 'S9.A3', op: 'select', target: 'T8', value: '최신순' },
    { id: 'S9.A4', op: 'press', target: 'T7', value: 'Enter' },
  ];
  p.targets.T7 = { ...p.targets.T4, target: { role: 'textbox', name: '^제목$' } };
  p.targets.T8 = { ...p.targets.T4, target: { role: 'combobox', name: '^정렬$' } };
  const sibling: Plan['scenarios'][number] = { ...p.scenarios[1], id: 'S9', variantOf: 'S2', steps, checks: [] };
  p.scenarios.push(sibling);
  const v: Verdict = { id: 'S9.A1', scenario: sibling.id, kind: 'act', requirements: sibling.covers, observed: 'not_executed:target_changed:0', class: 'not_applicable' };
  const incomplete = { level: 'check_incomplete', reason: '형제 페이지에 같은 대상이 없어 실행하지 않음: 페이지마다 다른 내용일 수 있음' };

  assert.deepEqual(steps.map(({ id, op }) => [op, systemVerdict(p, { ...v, id })]), steps.map(({ op }) => [op, incomplete]));
  assert.equal(systemVerdict(p, { ...v, id: 'S2.A1', scenario: 'S2' }).level, 'needs_rule_clarification');
  assert.equal(systemVerdict(p, { ...v, observed: 'not_executed:target_changed:2' }).level, 'needs_rule_clarification');
  const unclear = { ...v, observed: 'uncertain_execution:target_changed:0' };
  assert.equal(systemVerdict(p, unclear).level, 'needs_rule_clarification', '저장된 분류가 not_applicable인 경우');
  assert.deepEqual(systemVerdict(p, { ...unclear, class: 'uncertain_execution' }), { level: 'check_incomplete', reason: '실행 여부 불명확' });
});

test('시스템 판정: 형제 페이지 대상 0건인 검사는 판정 못 함, 원본은 보류 유지', () => {
  const p = plan();
  const original = p.scenarios[1];
  const visible = { ...original.checks[0], id: 'S9.C1', after: 'start', source: { kind: 'inferred' as const } };
  const label = { ...visible, id: 'S9.C2', read: 'text' as const, expected: '확인' };
  p.scenarios.push({ ...original, id: 'S9', variantOf: original.id, steps: [], checks: [visible, label] });

  for (const [check, observed] of [[visible, 'mismatch'], [label, 'unresolved:0']] as const) {
    const v: Verdict = { id: check.id, scenario: 'S9', kind: 'check', requirements: [], source: check.source.kind, observed, class: 'not_applicable' };
    assert.deepEqual(systemVerdict(p, v), { level: 'check_incomplete', reason: '형제 페이지에 같은 대상이 없어 실행하지 않음: 페이지마다 다른 내용일 수 있음' }, observed);
    assert.equal(systemVerdict(p, { ...v, id: 'S2.C1', scenario: 'S2' }).level, 'needs_rule_clarification');
  }
});

test('시스템 판정: 같은 대상의 존재를 요구하는 명시 근거가 있으면 행동과 검사 모두 보류', () => {
  const p = plan();
  const original = p.scenarios[1];
  const step: Step = { id: 'S9.A1', op: 'press', target: 'T4', value: 'Enter' };
  const presence = { ...original.checks[0], id: 'S9.C1', after: 'start' };
  const label = { ...presence, id: 'S9.C2', read: 'text' as const, expected: '확인', source: { kind: 'inferred' as const } };
  const sibling: Plan['scenarios'][number] = { ...original, id: 'S9', variantOf: original.id, steps: [step], checks: [] };
  p.scenarios.push(sibling);
  const act: Verdict = { id: step.id, scenario: sibling.id, kind: 'act', requirements: [], observed: 'not_executed:target_changed:0', class: 'not_applicable' };
  const check: Verdict = { ...act, id: label.id, kind: 'check', source: label.source.kind, observed: 'unresolved:0' };
  const levels = () => [act, check].map(v => systemVerdict(p, v).level);

  for (const source of [presence.source, { kind: 'constraint', quote: '확인 버튼을 사용할 수 있습니다' }] satisfies Source[]) {
    assert.equal(systemVerdict(p, { ...act, source: source.kind }).level, 'needs_rule_clarification', source.kind);
    sibling.checks = [label, { ...presence, source }];
    assert.deepEqual(levels(), ['needs_rule_clarification', 'needs_rule_clarification'], source.kind);
    sibling.checks = [{ ...label, source }];
    assert.equal(systemVerdict(p, { ...check, source: source.kind }).level, 'needs_rule_clarification', '검사 자체의 명시 근거');
    sibling.checks = [label, { ...presence, source, expected: 'false' }];
    assert.deepEqual(levels(), ['check_incomplete', 'check_incomplete'], '안 보일 것을 기대하는 검사는 존재 근거가 아니다');
    sibling.checks = [label, { ...presence, source, read: 'count', op: 'less', expected: '1' }];
    assert.deepEqual(levels(), ['check_incomplete', 'check_incomplete'], '0건이 허용되는 검사는 존재 근거가 아니다');
    sibling.checks = [label, { ...presence, source, read: 'count', op: 'greater', expected: '0' }];
    assert.deepEqual(levels(), ['needs_rule_clarification', 'needs_rule_clarification'], '1건 이상을 요구하는 개수 검사는 존재 근거다');
    sibling.checks = [label, { ...presence, source, target: 'T5' }];
    assert.deepEqual(levels(), ['check_incomplete', 'check_incomplete'], '다른 대상의 기대는 존재 근거가 아니다');
  }
});

test('분류: 같은 검사의 복제본은 원본 분류를 공유하고, 불일치를 먼저·원본을 복제본보다 먼저 분류한다', async () => {
  const p = plan();
  const orig = p.scenarios[0];
  p.scenarios.push({ ...structuredClone(orig), id: 'S9', variantOf: 'S1', start: { url: orig.start.url },
    steps: orig.steps.map(st => ({ ...st, id: st.id.replace('S1.', 'S9.') })),
    checks: orig.checks.map(c => ({ ...c, id: c.id.replace('S1.', 'S9.'), after: c.after.replace('S1.', 'S9.') })) });
  const order: string[] = [];
  const send: Send = async req => {
    order.push(String(req.messages[0].content).match(/실패한 항목 (\S+):/)![1]);
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, stop_reason: 'tool_use', stop_sequence: null,
      content: [{ type: 'tool_use', id: 't', name: 'classify', input: { class: 'uncertain', reason: '증거 부족', quotes: [] } }],
      usage: { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } as unknown as Anthropic.Message;
  };
  const sr = (id: string) => ({ id, valid: true, invalid: [], start: 'ok' as const, precondition: 'none' as const, steps: [], checks: [], blocked: [], violations: [] });
  const run = { runDir: dir('share'), exitCode: 1, problems: [], requirements: [], scenarios: [sr('S1'), sr('S9')] } satisfies RunResult;
  const v = (id: string, scenario: string, kind: 'check' | 'act', observed: string): Verdict =>
    ({ id, scenario, kind, requirements: [], observed, class: observed === 'mismatch' ? 'mismatch' : 'needs_triage' });
  const verdicts = [v('S9.C2', 'S9', 'check', 'mismatch'), v('S1.A1', 'S1', 'act', 'not_executed:not_actionable'), v('S1.C2', 'S1', 'check', 'mismatch')];
  await triage({ plan: p, run, verdicts, send, model: 'claude-sonnet-5-5', budget: new Budget(1) });
  assert.deepEqual(order, ['S1.C2', 'S1.A1'], '원본 불일치 → 행동 실패 순, 복제본은 따로 분류하지 않는다');
  assert.deepEqual([verdicts[0].class, verdicts[0].triageSharedFrom], ['uncertain', 'S1.C2']);

  // 실제 값이 다르면(페이지마다 원인이 다를 수 있다) 공유하지 않고 따로 분류한다.
  order.length = 0;
  const withValues = { ...run, scenarios: [{ ...sr('S1'), checks: [{ id: 'S1.C2', status: 'mismatch' as const, source: 'inferred', actual: '1', expected: '2' }] },
    { ...sr('S9'), checks: [{ id: 'S9.C2', status: 'mismatch' as const, source: 'inferred', actual: '배송비는 얼마인가요?', expected: '$25' }] }] } satisfies RunResult;
  const again = [v('S9.C2', 'S9', 'check', 'mismatch'), v('S1.C2', 'S1', 'check', 'mismatch')];
  await triage({ plan: p, run: withValues, verdicts: again, send, model: 'claude-sonnet-5-5', budget: new Budget(1) });
  assert.deepEqual([order, again[0].triageSharedFrom], [['S1.C2', 'S9.C2'], undefined]);

  // 동시에 분류해도 같은 검사 묶음은 한 번만 분류하고, 복제본은 원본 분류를 공유한다.
  order.length = 0;
  let open = 0, peak = 0;
  const slow: Send = async req => { open++; peak = Math.max(peak, open); await new Promise(res => setTimeout(res, 30)); open--; return send(req); };
  const par = [v('S9.C2', 'S9', 'check', 'mismatch'), v('S1.A1', 'S1', 'act', 'not_executed:not_actionable'), v('S1.C2', 'S1', 'check', 'mismatch')];
  await triage({ plan: p, run, verdicts: par, send: slow, model: 'claude-sonnet-5-5', budget: new Budget(1), concurrency: 3 });
  assert.deepEqual([[...order].sort(), peak, par[0].class, par[0].triageSharedFrom], [['S1.A1', 'S1.C2'], 2, 'uncertain', 'S1.C2']);
});

test('행동 불가 사유: 색 코드를 지우고, 긴 요소 HTML 뒤의 사유를 남긴다', () => {
  const header = `<header class="${'x'.repeat(400)}">…</header>`;
  const msg = `locator.click: Timeout 5000ms exceeded.\nCall log:\n  \x1b[2m  - waiting for getByRole('link')\x1b[22m\n  \x1b[2m    - <div>…</div> from ${header} subtree intercepts pointer events\x1b[22m\n  \x1b[2m    - <div>…</div> from ${header} subtree intercepts pointer events\x1b[22m`;
  const out = whyNot(new Error(msg)).split('\n');
  assert.equal(out.length, 2, '같은 사유는 한 번만');
  assert.equal(out[0], 'locator.click: Timeout 5000ms exceeded.');
  assert.match(out[1], /^<div>…<\/div> from <header .* subtree intercepts pointer events$/);
  assert.ok(!out[1].includes('\x1b') && out[1].length < 300, out[1]);
});

test('행동 불가 사유: 아는 문구가 없으면 호출 기록의 마지막 줄을 남긴다', () => {
  const out = whyNot(new Error('locator.click: Timeout 5000ms exceeded.\nCall log:\n  - waiting for getByRole(link)\n  - element does not receive pointer events')).split('\n');
  assert.deepEqual(out, ['locator.click: Timeout 5000ms exceeded.', 'element does not receive pointer events']);
  assert.deepEqual(whyNot(new Error('not editable')).split('\n'), ['not editable']);
});

test('누르지 못한 행동은 Playwright가 남긴 사유(가로챈 요소)와 실패 시점 화면을 분류에 넘긴다', async () => {
  const page = `${origin}/covered-layer.html`;
  const rule = src('R1', '링크를 누르면 해당 위치로 이동한다');
  const p: Plan = {
    version: 1, textRead: 'name+content', requirements: [{ id: 'R1', text: '링크를 누르면 해당 위치로 이동한다' }], observations: [], questions: [], unplanned: [],
    features: [],
    targets: { T1: { target: { role: 'link', name: '^처음$' }, group: false, url: page }, T2: { target: { role: 'link', name: '^도움말$' }, group: false, url: page } },
    scenarios: [
      { id: 'S1', title: '가려진 경로 링크', covers: ['R1'], start: { url: page }, steps: [{ id: 'S1.A1', op: 'click', target: 'T1' }],
        checks: [{ id: 'S1.C1', after: 'S1.A1', read: 'url', op: 'contains', expected: '#home', source: rule }] },
      { id: 'S2', title: '가려지지 않은 링크', covers: ['R1'], start: { url: page }, steps: [{ id: 'S2.A1', op: 'click', target: 'T2' }],
        checks: [{ id: 'S2.C1', after: 'S2.A1', read: 'url', op: 'contains', expected: '#help', source: rule }] },
    ],
  };
  const run = await runPlan({ plan: p, policy: { origins: [origin] }, runDir: dir('covered'), timeoutMs: 1500 });
  const a1 = run.scenarios.find(x => x.id === 'S1')!.steps.find(x => x.id === 'S1.A1')!;
  assert.equal(a1.reason, 'not_actionable');
  assert.match(a1.error ?? '', /intercepts pointer events/, '시간 초과 첫 줄만 남기지 않는다');
  assert.equal(run.scenarios.find(x => x.id === 'S2')!.checks[0].status, 'passed', '가려지지 않은 링크는 그대로 누른다');

  const verdicts = preclassify(p, run);
  const send = fakeTriage();
  const images: string[] = [];
  const recording: Send = async req => {
    const c0 = req.messages[0].content;
    if (Array.isArray(c0)) for (const b of c0) if (b.type === 'image') images.push(b.source.type);
    return send(req);
  };
  await triage({ plan: p, run, verdicts, send: recording, model: 'claude-sonnet-5-5', budget: new Budget(1) });
  const msg = send.firstMessages.find(m => m.includes('실패한 항목 S1.A1'))!;
  assert.match(msg, /오류 원문: [\s\S]*intercepts pointer events/);
  assert.match(msg, /첨부 이미지: evidence\/S1\.A1\.png/);
  // 가짜 모델이 글로만 답해 한 번 다시 요청한다. 두 요청 모두 같은 첫 메시지(이미지 한 장)를 보낸다.
  assert.deepEqual(images, ['base64', 'base64']);
});

test('쓰기를 막은 실행: 같은 화면의 저장 요청을 막은 뒤의 실패는 "쓰기 차단", 쓰기 없는 결함·이동 결함은 그대로', async () => {
  const page = `${origin}/save.html`;
  const text = '항목을 입력하고 저장하면 저장됨이 표시된다. 보기 전환을 누르면 자세히 보기가 표시된다. 다음을 누르면 next.html로 간다';
  const rule = (quote: string) => src('R1', quote);
  const p: Plan = {
    version: 1, textRead: 'name+content', requirements: [{ id: 'R1', text }], observations: [], questions: [], unplanned: [], features: [],
    targets: {
      T1: { target: { role: 'textbox', name: '^항목$' }, group: false, url: page },
      T2: { target: { role: 'button', name: '^저장$' }, group: false, url: page },
      T3: { target: { role: 'status' }, group: false, url: page },
      T4: { target: { role: 'button', name: '^보기 전환$' }, group: false, url: page },
      T5: { target: { role: 'link', name: '^다음$' }, group: false, url: page },
    },
    scenarios: [
      { id: 'S1', title: '저장', covers: ['R1'], start: { url: page }, steps: [{ id: 'S1.A1', op: 'fill', target: 'T1', value: '우유' }, { id: 'S1.A2', op: 'click', target: 'T2' }, { id: 'S1.A3', op: 'click', target: 'T4' }],
        checks: [{ id: 'S1.C1', after: 'S1.A2', read: 'text', target: 'T3', op: 'equals', expected: '저장됨', source: rule('저장하면 저장됨이 표시된다') },
          // 막힌 저장 뒤 같은 시나리오의 다음 행동(고장 난 보기 전환)의 결함은 숨기지 않는다
          { id: 'S1.C2', after: 'S1.A3', read: 'text', target: 'T3', op: 'equals', expected: '자세히 보기', source: rule('자세히 보기가 표시된다') }] },
      { id: 'S2', title: '보기 전환', covers: ['R1'], start: { url: page }, steps: [{ id: 'S2.A1', op: 'click', target: 'T4' }],
        checks: [{ id: 'S2.C1', after: 'S2.A1', read: 'text', target: 'T3', op: 'equals', expected: '자세히 보기', source: rule('자세히 보기가 표시된다') }] },
      { id: 'S3', title: '다음 페이지', covers: ['R1'], start: { url: page }, steps: [{ id: 'S3.A1', op: 'click', target: 'T5' }],
        checks: [{ id: 'S3.C1', after: 'S3.A1', read: 'url', op: 'contains', expected: 'next.html', source: rule('next.html로 간다') }] },
    ],
  };
  const blocked = await runPlan({ plan: p, policy: { origins: [origin] }, runDir: dir('save-blocked'), timeoutMs: 1500 });
  const s1 = blocked.scenarios.find(x => x.id === 'S1')!;
  assert.deepEqual(s1.writeBlocked?.map(w => [w.after, w.request.split(' ')[0]]), [['S1.A2', 'POST']]);
  assert.ok(blocked.scenarios.find(x => x.id === 'S3')!.writeBlocked?.some(w => w.request.endsWith('/api/read')), '이동한 화면의 쓰기도 기록은 한다');
  const v = Object.fromEntries(preclassify(p, blocked).map(x => [x.id, x]));
  assert.equal(v['S1.C1'].class, 'write_blocked');
  assert.match(v['S1.C1'].cause ?? '', /S1\.A2.*POST .*\/api\/items/);
  assert.equal(v['S1.C1'].observed, 'mismatch', '원래 결과는 보존한다');
  assert.equal(systemVerdict(p, v['S1.C1']).reason, '쓰기 차단으로 확인 불가');
  assert.equal(v['S1.C2'].class, 'mismatch', '막힌 저장 뒤 다른 행동의 결함은 그대로');
  assert.ok(!s1.writeBlocked![0].request.includes('?') && !s1.writeBlocked![0].request.includes('secret'), '요청 기록에 쿼리(토큰)를 남기지 않는다');
  assert.equal(v['S2.C1'].class, 'mismatch', '쓰기 없는 결함은 숨기지 않는다');
  assert.equal(v['S3.C1'].class, 'mismatch', '이동한 행동 뒤 새 화면의 쓰기는 판정을 바꾸지 않는다(이동이 틀린 결함)');

  const allowed = await runPlan({ plan: p, policy: { origins: [origin], allowWrites: true }, runDir: dir('save-allowed'), timeoutMs: 1500 });
  const w = Object.fromEntries(preclassify(p, allowed).map(x => [x.id, x]));
  assert.equal(allowed.scenarios.find(x => x.id === 'S1')!.writeBlocked, undefined);
  // 쓰기 허용 실행은 실제로 서버에 간 쓰기 요청과 응답 상태를 남긴다(쿼리 없이). 분류 입력에 쓰기 정책과 함께 들어간다.
  assert.deepEqual(allowed.scenarios.find(x => x.id === 'S1')!.writes?.map(x => [x.after, x.request, x.status]), [['S1.A2', 'POST /api/items', 200]]);
  assert.equal(w['S1.C1'].class, 'passed', '쓰기를 허용하면 저장이 반영된다');
  assert.equal(w['S2.C1'].class, 'mismatch');
});

test('머리말이 덮어 누르지 못한 행동은 AI 분류 없이 결함 후보가 되고, 재현되면 화면 결함이다', async () => {
  const page = `${origin}/covered.html`;
  const rule = src('R1', '링크를 누르면 해당 위치로 이동한다');
  const p: Plan = {
    version: 1, textRead: 'name+content', requirements: [{ id: 'R1', text: '링크를 누르면 해당 위치로 이동한다' }], observations: [], questions: [], unplanned: [],
    features: [], targets: { T1: { target: { role: 'link', name: '^처음$' }, group: false, url: page } },
    scenarios: [{ id: 'S1', title: '가려진 경로 링크', covers: ['R1'], start: { url: page }, steps: [{ id: 'S1.A1', op: 'click', target: 'T1' }],
      checks: [{ id: 'S1.C1', after: 'S1.A1', read: 'url', op: 'contains', expected: '#home', source: rule }] }],
  };
  const run = await runPlan({ plan: p, policy: { origins: [origin] }, runDir: dir('covered-header'), timeoutMs: 1500 });
  const v = preclassify(p, run).find(x => x.id === 'S1.A1')!;
  assert.equal(v.class, 'app_defect_candidate');
  assert.equal(systemVerdict(p, { ...v, reproduction: 'reproduced' }).level, 'confirmed_bug');
  assert.equal(systemVerdict(p, { ...v, error: 'locator.click: Timeout\n<div class=x>…</div> from <div role=dialog>…</div> subtree intercepts pointer events', reproduction: 'reproduced' }).level, 'needs_rule_clarification', '팝업이 가로챈 것은 그대로 보류');
});

test('증거 줄이기: 첫 파일은 그대로, 뒤 파일은 앞에 없던 줄과 상위 줄만 보이고, 인용 검사는 원래 파일로 한다', () => {
  const page = (total: string) => [
    '- banner:', '  - link "홈"', '  - link "장바구니"',
    '- main:', '  - heading "상품"', '  - list:', ...Array.from({ length: 10 }, (_, i) => `    - listitem: 상품 ${i}`),
    '  - region "요약":', `    - text: ${total}`, '- contentinfo:', '  - text: 회사 정보'].join('\n');
  const files = new Map([['evidence/S1.C2.aria.txt', page('합계 3개')], ['evidence/S1.start.aria.txt', page('합계 0개')], ['evidence/other.txt', 'console: 오류 하나\n요청 실패 둘']]);
  const shown = compactEvidence(files);
  assert.equal(shown.get('evidence/S1.C2.aria.txt'), files.get('evidence/S1.C2.aria.txt'), '실패 시점 증거(첫 파일)는 그대로');
  const start = shown.get('evidence/S1.start.aria.txt')!;
  assert.match(start, /^\(앞 파일과 같은 줄 \d+개는 …로 줄임/);
  assert.deepEqual(start.split('\n').slice(1), ['…', '- main:', '…', '  - region "요약":', '    - text: 합계 0개', '…'], '바뀐 줄과 그 상위 줄만');
  assert.equal(shown.get('evidence/other.txt'), files.get('evidence/other.txt'), '겹치는 줄이 적으면 그대로');
  // 줄인 파일에서 보이는 줄을 인용해도, 생략된 줄을 앞 파일에서 인용해도 원래 파일 기준으로 통과한다.
  const own = new Set(['evidence/S1.C2.aria.txt']);
  assert.deepEqual(checkQuotes({ class: 'app_defect_candidate', quotes: [{ file: 'evidence/S1.C2.aria.txt', text: 'text: 합계 3개' }, { file: 'evidence/S1.start.aria.txt', text: 'text: 합계 0개' }] }, files, own), []);
});

test('입력 유효성 보류는 같은 대상의 성공한 입력, 체크포인트, 값 읽기, 기대 근거를 함께 본다', () => {
  const p = plan();
  const s = p.scenarios[0];
  const [c] = s.checks;
  p.scenarios = [s];
  s.checks = [c];
  s.steps = [{ id: 'S1.A1', op: 'fill', target: 'T1', value: '12' }, { id: 'S1.A2', op: 'click', target: 'T2' }];
  Object.assign(c, { after: 'S1.A2', read: 'value', target: 'T1', expected: '8', source: { kind: 'inferred', rule: 'invalid-input-feedback' } });
  const entries: Entry[] = [
    { kind: 'start', scenario: 'S1', at: '', status: 'ok' },
    ...s.steps.map(st => ({ kind: 'act' as const, id: st.id, at: '', status: 'ok' })),
    { kind: 'check', id: c.id, at: '', status: 'mismatch', actual: '12' },
    { kind: 'policy', scenario: 'S1', at: '' },
  ];
  const old = reconcile(p, entries);
  const base = (results: typeof old): Verdict => ({ ...preclassify(p, { ...results, runDir: '', exitCode: 1 })[0], class: 'app_defect_candidate', reproduction: 'reproduced' });
  assert.equal(old.scenarios[0].checks[0].fieldInvalid, undefined);
  assert.equal(base(old).fieldInvalid, undefined);
  assert.equal(systemVerdict(p, base(old), old.scenarios[0]).level, 'confirmed_bug', '유효성 미수집 기록');
  entries[3].fieldInvalid = 'aria-invalid';
  const current = reconcile(p, entries);
  const result = current.scenarios[0];
  const v = base(current);
  assert.match(systemVerdict(p, v, result).reason, /잘못된 값으로 표시됨\(aria-invalid\)/);
  assert.equal(systemVerdict(p, v, result).level, 'needs_rule_clarification');
  assert.equal(systemVerdict(p, v).level, 'confirmed_bug', '성공 여부 기록 없음');
  for (const status of ['not_run', 'not_executed', 'uncertain_execution'] as const) {
    assert.equal(systemVerdict(p, v, { ...result, steps: [{ id: 'S1.A1', status }, result.steps[1]] }).level, 'confirmed_bug', status);
  }
  assert.equal(systemVerdict(p, v, { ...result, id: 'S2' }).level, 'confirmed_bug');
  s.steps[0].op = 'click';
  assert.equal(systemVerdict(p, v, result).level, 'confirmed_bug', '클릭만 성공');
  s.steps[0].op = 'select';
  assert.equal(systemVerdict(p, v, result).level, 'needs_rule_clarification', '같은 대상의 선택 성공');
  c.target = 'T2';
  assert.equal(systemVerdict(p, v, result).level, 'confirmed_bug', '다른 대상');
  c.target = 'T1';
  c.read = 'text';
  assert.equal(systemVerdict(p, v, result).level, 'confirmed_bug', '값 이외의 읽기');
  c.read = 'value';
  c.after = 'start';
  assert.equal(systemVerdict(p, v, result).level, 'confirmed_bug', '입력 이전 체크포인트');
  c.after = 'S1.A1';
  for (const [kind, level] of [['observed', 'needs_rule_clarification'], ['requirement', 'confirmed_bug'], ['constraint', 'confirmed_bug']] as const) {
    c.source = { kind };
    assert.equal(systemVerdict(p, { ...v, source: kind }, result).level, level, kind);
  }
  const explicit = { ...v, source: 'constraint' };
  const unrun = systemVerdict(p, { ...explicit, reproduction: undefined }, result);
  assert.equal(unrun.level, 'needs_retest');
  assert.match(unrun.reason, /재현 미실행.*aria-invalid/);
  const interrupted = systemVerdict(p, { ...explicit, reproduction: 'reproduction_inconclusive', reproductionReason: 'execution_incomplete', reproductionDetail: '다시 읽지 못함' }, result);
  assert.equal(interrupted.level, 'needs_retest');
  assert.match(interrupted.reason, /재현 판단 불가.*실행 미완료.*다시 읽지 못함.*aria-invalid/);
});

test('로컬 폼에서 제출 차단, 잘못된 결과 출력, 즉시 보정 요구 위반을 구분한다', async () => {
  const booking = `${origin}/booking-limit.html`, shipping = `${origin}/shipping-quote.html`, catalog = `${origin}/catalog-code.html`;
  const correction = '분류 코드는 입력 즉시 대문자로 보정됩니다.';
  const invalidInput = (quote: string): Source => ({ kind: 'inferred', rule: 'invalid-input-feedback', quote });
  const p: Plan = {
    version: 1, observations: [], questions: [], unplanned: [], requirements: [{ id: 'R1', text: correction }],
    features: [{ id: 'F1', name: '좌석 예약', page: booking }, { id: 'F2', name: '배송 견적', page: shipping }],
    targets: {
      T1: { target: { role: 'spinbutton', name: '^인원$' }, group: false, url: booking },
      T2: { target: { role: 'button', name: '^예약$' }, group: false, url: booking },
      T3: { target: { role: 'status' }, group: false, url: booking },
      T4: { target: { role: 'textbox', name: '^배송 구역$' }, group: false, url: shipping },
      T5: { target: { role: 'button', name: '^계산$' }, group: false, url: shipping },
      T6: { target: { role: 'textbox', name: '^예상 운임$' }, group: false, url: shipping },
      T7: { target: { role: 'textbox', name: '^분류 코드$' }, group: false, url: catalog },
    },
    scenarios: [
      { id: 'S1', title: '좌석 예약', covers: ['F1'], start: { url: booking },
        steps: [{ id: 'S1.A1', op: 'fill', target: 'T1', value: '12' }, { id: 'S1.A2', op: 'click', target: 'T2' }],
        checks: [
          { id: 'S1.C1', after: 'S1.A2', read: 'value', target: 'T1', op: 'not_equals', expected: '12', source: invalidInput('정원보다 많은 인원 입력을 거부한다') },
          { id: 'S1.C2', after: 'S1.A2', read: 'text', target: 'T3', op: 'equals', expected: '인원 제한으로 제출 차단', source: invalidInput('정원 초과 입력이면 제출을 차단하고 안내를 표시한다') },
        ] },
      { id: 'S2', title: '배송 견적', covers: ['F2'], start: { url: shipping },
        steps: [{ id: 'S2.A1', op: 'fill', target: 'T4', value: 'X' }, { id: 'S2.A2', op: 'click', target: 'T5' }],
        checks: [{ id: 'S2.C1', after: 'S2.A2', read: 'value', target: 'T6', op: 'equals', expected: '계산 대기', source: invalidInput('잘못된 배송 구역으로 운임 결과가 바뀌지 않는다') }] },
      { id: 'S3', title: '카탈로그 분류', covers: ['R1'], start: { url: catalog },
        steps: [{ id: 'S3.A1', op: 'fill', target: 'T7', value: 'ab-3' }],
        checks: [{ id: 'S3.C1', after: 'S3.A1', read: 'value', target: 'T7', op: 'equals', expected: 'AB-3', source: src('R1', correction) }] },
    ],
  };
  const run = await runPlan({ plan: p, policy: { origins: [origin] }, runDir: dir('field-invalid'), timeoutMs: 1500 });
  assert.deepEqual(run.problems, []);
  const [reserved, quoted, coded] = run.scenarios.map(s => s.checks);
  assert.deepEqual([reserved[0].status, reserved[0].actual, reserved[1].status], ['mismatch', '12', 'passed']);
  assert.ok(reserved[0].fieldInvalid, '브라우저가 제출을 막은 값도 그대로 읽는다');
  assert.deepEqual([quoted[0].status, quoted[0].actual, quoted[0].fieldInvalid], ['mismatch', 'NaN원', 'aria-invalid']);
  assert.deepEqual([coded[0].status, coded[0].actual, coded[0].fieldInvalid], ['mismatch', 'ab-3', 'aria-invalid']);

  const send: Send = async req => {
    const first = req.messages[0].content;
    const text = typeof first === 'string' ? first : first.find(b => b.type === 'text')?.text ?? '';
    const id = text.match(/실패한 항목 (S\d+)\.C1/)?.[1];
    const scenario = p.scenarios.find(s => s.id === id)!;
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, stop_reason: 'tool_use', stop_sequence: null,
      content: [{ type: 'tool_use', id: 't', name: 'classify', input: { class: 'app_defect_candidate', reason: '값 불일치',
        quotes: [{ file: `evidence/${id}.C1.aria.txt`, text: `heading "${scenario.title}"` }] } }],
      usage: { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    } as Anthropic.Message;
  };
  const judgment = await judge({ plan: p, run, send, model: 'claude-sonnet-5-5', budget: new Budget(1), reproduceDir: dir('field-invalid-repro'), timeoutMs: 1500 });
  assert.deepEqual(judgment.verdicts.filter(v => v.observed === 'mismatch').map(v => [v.id, v.reproduction, v.system?.level]), [
    ['S1.C1', 'reproduced', 'needs_rule_clarification'], ['S2.C1', 'reproduced', 'confirmed_bug'], ['S3.C1', 'reproduced', 'confirmed_bug'],
  ]);
});
