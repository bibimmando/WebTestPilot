import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import type Anthropic from '@anthropic-ai/sdk';
import { collapseSeen, confirmationTurns, depthOf, explore, exploreTools, GUIDES, otherPages, screenDiff, taskMessage, templateOrder, turnTier, type Held } from '../src/explore.ts';
import { Budget, type Send, type runAgent } from '../src/agent.ts';
import { validate, validatePlan, type Draft, type Plan } from '../src/plan.ts';
import { crawl } from '../src/sitemap.ts';
import { siteStructure } from '../src/structure.ts';
import { openContext } from '../src/browser.ts';
import { runPlan } from '../src/run.ts';
import { judge, reproduce } from '../src/triage.ts';
import { buildReport } from '../src/report.ts';

let browser: Browser | undefined;
let server: Server | undefined;
let origin = '';
const posts: string[] = [];

before(async () => {
  browser = await chromium.launch();
  server = createServer(async (req, res) => {
    if (req.method !== 'GET') { posts.push(`${req.method} ${req.url}`); return res.end('ok'); }
    // 허용 origin 밖으로 보내는 리다이렉트(정책 위반 기록용)
    if (req.url === '/away') { res.writeHead(302, { location: 'http://localhost:9/' }); return res.end(); }
    const path = new URL(req.url!, 'http://local').pathname;
    if (path === '/quote-dispatch' || path === '/quote-inbound') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end(path === '/quote-dispatch'
        ? `<main><h1>출고 견적</h1><button onclick="document.querySelector('output').textContent='출고 결과 5'">출고 비용 계산</button>
          <section aria-label="출고 견적 [합계]"><output>대기 중</output></section><p>배송 수단 미정</p>
          <a href="/quote-inbound">입고 견적 받기</a></main>`
        : `<main><h1>입고 견적</h1><button onclick="document.querySelector('dd').textContent='입고 결과 4'">입고 비용 적용</button>
          <div role="region" aria-label="입고 비용"><dl><dt>계산</dt><dd>계산 전</dd></dl></div></main>`);
    }
    if (path === '/check-stock' || path === '/check-outgoing' || path === '/check-one') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      const actual = path === '/check-outgoing' ? '5' : '4';
      return res.end(`<title>정산</title><main><h1>정산</h1>
        <section aria-label="정산 결과"><p>계산 완료</p><p>${actual}</p></section>
        ${path === '/check-stock' ? '<a href="/check-outgoing">다른 정산</a>' : ''}</main>`);
    }
    if (req.url === '/review-preferences') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end('<main><h1>설정 검토</h1><output>검토 결과: 저장 누락</output></main>');
    }
    if (req.url === '/test-preferences') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end(`<!doctype html><html lang="ko"><title>보기 설정</title><main>
        <h1>보기 설정</h1>
        <label>접근 코드 <input type="password" role="searchbox"></label>
        <input type="text" placeholder="비밀번호 확인">
        <label>표시 이름 <input type="text"></label>
        <label>모드 <select><option>읽기 전용</option><option>편집</option></select></label>
        <p>저장 결과에 선택한 모드를 표시합니다.</p>
        <p id="prompt">저장하기 전 안내</p>
        <button onclick="document.getElementById('prompt').remove(); document.querySelector('output').textContent='저장 결과: 읽기 전용'; fetch('/api/preferences', { method: 'POST' }).catch(() => {})">설정 저장</button>
        <section aria-label="저장 결과 영역"><output aria-live="polite">이전 모드: 편집</output></section>
      </main></html>`);
    }
    try {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(await readFile(new URL(`./fixtures${new URL(req.url!, "http://x").pathname}`, import.meta.url)));
    } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise<void>(r => server!.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => { await browser?.close(); server?.close(); });

// 가짜 모델: 각 단계 함수가 직전 도구 결과를 보고 다음 도구 호출을 정한다. null이면 말없이 끝낸다.
type Call = { name: string; input: Record<string, unknown> };
type Step = (last: string, all: string[]) => Call[] | null;

function scripted(steps: Step[]): Send & { seen: Anthropic.MessageCreateParamsNonStreaming[] } {
  const seen: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const outputs: string[] = [];
  let i = 0;
  const send = async (req: Anthropic.MessageCreateParamsNonStreaming) => {
    seen.push(req);
    const last = req.messages.at(-1)!;
    const text = Array.isArray(last.content)
      ? last.content.map(b => (b.type === 'tool_result' ? String(b.content) : '')).join('\n') : String(last.content);
    outputs.push(text);
    const calls = steps[i++]?.(text, outputs) ?? null;
    const content = calls
      ? calls.map((c, k) => ({ type: 'tool_use', id: `tu_${i}_${k}`, name: c.name, input: c.input }))
      : [{ type: 'text', text: '끝' }];
    return {
      id: `msg_${i}`, type: 'message', role: 'assistant', model: req.model, content,
      stop_reason: calls ? 'tool_use' : 'end_turn', stop_sequence: null,
      usage: { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    } as unknown as Anthropic.Message;
  };
  return Object.assign(send, { seen });
}

/** 텍스트에서 needle이 든 줄의 ref (n번째). */
function ref(text: string, needle: string, n = 0): string {
  const hits = text.split('\n').filter(l => l.includes(needle) && l.includes('[ref='));
  assert.ok(hits[n], `"${needle}" 줄이 없음:\n${text.slice(0, 3000)}`);
  const m = hits[n].match(/\[ref=([a-z0-9]+)\]/);
  assert.ok(m, hits[n]);
  return m[1];
}

// 행동 결과에 바뀐 화면이 붙고, 그 뒤 snapshot은 이미 본 영역을 접는다. ref는 가장 최근 출력부터 찾는다(실제 모델도 앞서 받은 ref를 쓴다).
const recent = (all: string[]) => [...all].reverse().join('\n');

const run = (path: string, requirements: { id: string; text: string }[], steps: Step[], budget = 1) => {
  const send = scripted(steps);
  return explore({
    browser: browser!, policy: { origins: [origin] }, startUrl: origin + path, requirements,
    send, model: 'claude-opus-5-5', budget: new Budget(budget), maxTurns: 20,
  }).then(r => ({ ...r, send }));
};

test('요구사항 유무와 관계없이 시스템 프롬프트와 첫 메시지에 같은 탐색 순서를 안내한다', async () => {
  const contrast = '정상 입력으로 출력을 읽고, 한 조건만 바꿔 같은 출력을 다시 읽으세요.';
  for (const requirements of [[], [{ id: 'R1', text: '완료 문구를 표시한다' }]]) {
    const r = await run('/form.html', requirements, [() => null]);
    const request = r.send.seen[0];
    const first = String(request.messages[0].content);
    for (const prompt of [JSON.stringify(request.system), first]) {
      assert.ok(prompt.includes(contrast));
      assert.match(prompt, /다시 읽으세요\.[\s\S]*report_issue[\s\S]*pin하고 add_scenarios/);
      assert.match(prompt, /expected.*basis/);
    }
    if (requirements.length) assert.match(first, /해당 기능부터 써 보고, 요구사항마다 시나리오 또는 unplanned 사유[\s\S]*R1: 완료 문구를 표시한다/);
  }
});

test('긴 목록: 같은 이름의 버튼을 상위 항목으로 구분하고, 값이 든 텍스트는 패턴으로 고정한다', async () => {
  const pins: string[] = [];
  const r = await run('/list.html', [{ id: 'R1', text: '담기를 누르면 장바구니 개수가 1 늘어난다' }], [
    () => [{ name: 'snapshot', input: {} }],
    snap => [
      { name: 'pin', input: { ref: ref(snap, 'button "담기"', 16), group: false } },
      { name: 'pin', input: { ref: ref(snap, '- banner'), group: false, text: '장바구니 (0)' } },
      { name: 'pin', input: { ref: ref(snap, '- listitem'), group: true } },
    ],
    out => {
      pins.push(...out.split('\n').filter(l => /^T\d+ =/.test(l)));
      return [{ name: 'submit_plan', input: {
        scenarios: [{ id: 'S1', title: '담기', covers: ['R1'], start: { url: origin + '/list.html' },
          steps: [{ id: 'S1.A1', op: 'click', target: 'T1' }],
          checks: [
            { id: 'S1.C1', after: 'start', target: 'T3', read: 'count', op: 'equals', expected: '30', source: { kind: 'observed' } },
            { id: 'S1.C2', after: 'S1.A1', target: 'T2', read: 'text', op: 'equals', expected: '장바구니 (1)',
              source: { kind: 'requirement', id: 'R1', quote: '장바구니 개수가 1 늘어난다' } },
          ] }],
        unplanned: [],
      } satisfies Draft }];
    },
  ]);
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.equal(pins.length, 3, pins.join('\n'));
  const t = r.plan!.targets;
  assert.ok(t.T1.target.within, JSON.stringify(t.T1));
  assert.ok(!JSON.stringify(t.T2.target).includes('0'), JSON.stringify(t.T2));
  assert.equal(t.T3.group, true);
});

test('모달: 행동 후에 나타난 요소를 그 상태에서 고정하고, 틀린 계획은 오류를 받고 고친다', async () => {
  const reqs = [
    { id: 'R1', text: '쿠폰 SAVE10을 적용하면 결제 금액이 10% 줄어든다' },
    { id: 'R2', text: '쿠폰 사용 내역은 마이페이지에 남는다' },
  ];
  const plan = (unplanned: Draft['unplanned']) => ({ name: 'submit_plan', input: {
    scenarios: [{ id: 'S1', title: '쿠폰', covers: ['R1'], start: { url: origin + '/modal.html' },
      steps: [
        { id: 'S1.A1', op: 'click', target: 'T1' },
        { id: 'S1.A2', op: 'fill', target: 'T2', value: 'SAVE10' },
        { id: 'S1.A3', op: 'click', target: 'T3' },
      ],
      checks: [{ id: 'S1.C1', after: 'S1.A3', target: 'T4', read: 'text', op: 'equals', expected: '결제 금액 18,000원',
        source: { kind: 'requirement', id: 'R1', quote: '결제 금액이 10% 줄어든다' } }] }],
    unplanned,
  } });
  let firstError = '';
  const r = await run('/modal.html', reqs, [
    () => [{ name: 'snapshot', input: {} }],
    snap => [
      { name: 'pin', input: { ref: ref(snap, 'button "쿠폰 적용"'), group: false } },
      { name: 'pin', input: { ref: ref(snap, '결제 금액'), group: false } },
    ],
    () => [{ name: 'click', input: { ref: 'e999' } }],
    () => [{ name: 'snapshot', input: {} }],
    snap => [{ name: 'click', input: { ref: ref(snap, 'button "쿠폰 적용"') } }],
    () => [{ name: 'snapshot', input: {} }],
    (_, all) => [
      { name: 'pin', input: { ref: ref(recent(all), 'textbox "쿠폰 코드"'), group: false } },
      { name: 'pin', input: { ref: ref(recent(all), 'button "확인"'), group: false } },
    ],
    // 대상 번호를 실제 pin 순서대로 쓰도록 계획을 다시 쓴다: T1 쿠폰 적용, T2 결제 금액, T3 코드, T4 확인
    () => { const p = plan([]); renumber(p.input); return [p]; },
    out => { firstError = out; const p = plan([{ requirement: 'R2', reason: '로그인이 필요함' }]); renumber(p.input); return [p]; },
  ]);
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.match(firstError, /R2 is neither covered nor unplanned/);
  assert.ok(r.messages.some(m => Array.isArray(m.content) && m.content.some(b => b.type === 'tool_result' && b.is_error)));
  assert.equal(r.plan!.targets.T3.target.role, 'textbox');
  assert.deepEqual(r.plan!.unplanned, [{ requirement: 'R2', reason: '로그인이 필요함' }]);
});

function renumber(draft: Record<string, any>) {
  const map: Record<string, string> = { T2: 'T3', T3: 'T4', T4: 'T2' };
  for (const s of draft.scenarios) {
    for (const st of s.steps) if (st.target) st.target = map[st.target] ?? st.target;
    for (const c of s.checks) c.target = map[c.target] ?? c.target;
  }
}

test('폼: 탐색 중 쓰기 요청은 서버에 닿지 않고, 허용 밖 이동은 도구 오류가 된다', async () => {
  posts.length = 0;
  let navError = '';
  const r = await run('/form.html', [{ id: 'R1', text: '잘못된 이메일로 가입하면 오류 메시지가 보인다' }], [
    () => [{ name: 'snapshot', input: {} }],
    snap => [
      { name: 'fill', input: { ref: ref(snap, 'textbox "이메일"'), value: 'a@b' } },
      { name: 'click', input: { ref: ref(snap, 'button "가입"') } },
    ],
    () => [{ name: 'navigate', input: { url: 'http://localhost:1/' } }],
    out => { navError = out; return [{ name: 'navigate', input: { url: origin + '/form.html' } }]; },
    () => [{ name: 'snapshot', input: {} }],
    (_, all) => [
      { name: 'pin', input: { ref: ref(recent(all), 'textbox "이메일"'), group: false } },
      { name: 'pin', input: { ref: ref(recent(all), 'button "가입"'), group: false } },
    ],
    out => [{ name: 'submit_plan', input: { scenarios: [], unplanned: [] } }],
  ]);
  assert.deepEqual(posts, []);
  assert.ok(r.blocked.some(b => b.startsWith('POST') && b.includes('/signup')), r.blocked.join('\n'));
  assert.match(navError, /허용되지 않은 origin/);
  // 계획이 비면 요구사항 누락으로 거부한다.
  assert.equal(r.stop, 'no_submit');
  assert.ok(JSON.stringify(r.messages).includes('neither covered'));
});

test('입력 형식: 값을 넣는 시나리오에 형식이 틀린 값 검사가 없으면 한 번 묻고, 그대로 다시 내면 확정한다. 검사가 있으면 묻지 않는다', async () => {
  const sc = (rule?: string) => ({ id: 'S1', title: '가입', covers: ['F1'], start: { url: origin + '/form.html' },
    steps: [{ id: 'S1.A1', op: 'fill', target: 'T1', value: rule ? 'not-an-email' : 'a@b.c' }, { id: 'S1.A2', op: 'click', target: 'T2' }],
    checks: [{ id: 'S1.C1', after: 'S1.A2', target: 'T1', read: 'value', op: 'equals', expected: rule ? 'not-an-email' : 'a@b.c',
      source: { kind: 'inferred', rule: rule ?? 'required-input', quote: '형식이 틀린 이메일은 받아들여지지 않는다' } }] });
  const steps = (rule?: string, again = false) => [
    () => [{ name: 'snapshot', input: {} }],
    (snap: string) => [{ name: 'pin', input: { ref: ref(snap, 'textbox "이메일"'), group: false } }, { name: 'pin', input: { ref: ref(snap, 'button "가입"'), group: false } }],
    () => [{ name: 'submit_plan', input: { features: [{ id: 'F1', name: '가입', page: origin + '/form.html' }], scenarios: [sc(rule)], unplanned: [] } }],
    ...(again ? [(out: string) => { asked = out; return [{ name: 'submit_plan', input: { scenarios: [], unplanned: [] } }]; }] : []),
  ];
  let asked = '';
  const r = await run('/form.html', [], steps(undefined, true));
  assert.match(asked, /형식이 틀린 값을 넣는 검사\(invalid-input-feedback\)가 없습니다/);
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.deepEqual(r.plan!.scenarios.map(x => x.id), ['S1']);
  const ok = await run('/form.html', [], steps('invalid-input-feedback'));
  assert.equal(ok.stop, 'done', ok.detail ?? '');
});

test('예산을 넘을 호출은 보내지 않는다', async () => {
  const r = await run('/form.html', [{ id: 'R1', text: 'x' }], [() => [{ name: 'snapshot', input: {} }]], 0.001);
  assert.equal(r.stop, 'budget');
  assert.equal(r.send.seen.length, 0);
});

test('제출 없이 끝나면 no_submit이고, 비용은 실제 usage로 정산한다', async () => {
  const budget = new Budget(1);
  const send = scripted([() => null]);
  const r = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/form.html',
    requirements: [{ id: 'R1', text: 'x' }], send, model: 'claude-opus-5-5', budget, maxTurns: 5 });
  assert.equal(r.stop, 'no_submit');
  assert.equal(budget.spent, (1000 * 4 + 200 * 20) / 1e6);
});

test('가격을 모르는 모델은 호출하지 않는다', async () => {
  const send = scripted([() => null]);
  const r = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/form.html',
    requirements: [{ id: 'R1', text: 'x' }], send, model: 'claude-unknown', budget: new Budget(100), maxTurns: 5 });
  assert.equal(r.stop, 'budget');
  assert.equal(send.seen.length, 0);
});

test('새로고침하면 바뀌는 요소는 이름으로 고정할 수 없고, 라벨 영역 안 순서로는 고정한다', async () => {
  let byName = '', byPosition = '';
  await run('/related.html', [{ id: 'R1', text: '관련 상품을 누르면 그 상품의 상세가 열린다' }], [
    () => [{ name: 'snapshot', input: {} }],
    snap => [
      { name: 'pin', input: { ref: ref(snap, 'link'), group: false } },
      { name: 'pin', input: { ref: ref(snap, 'link'), group: false, position: true } },
    ],
    (_, all) => { [byName, byPosition] = all.at(-1)!.split('\n').length ? [all.at(-1)!, all.at(-1)!] : ['', '']; return null; },
  ]);
  assert.match(byName, /새로 열면 사라지는/);
  assert.match(byPosition, /"anchor":"\^Related\$","nth":0,"of":2/);
});

test('같은 응답의 pin이 실패하면 뒤따르는 화면 바꾸는 행동은 하지 않고, 다음 응답의 행동은 막지 않는다. 도구 기록이 남는다', async () => {
  let blocked = '', next = '';
  const r = await run('/list.html', [], [
    () => [{ name: 'snapshot', input: {} }],
    snap => [{ name: 'pin', input: { ref: 'e99999', group: false } }, { name: 'click', input: { ref: ref(snap, 'button "담기"', 16) } }],
    out => { blocked = out; return [{ name: 'snapshot', input: {} }]; },
    (_, all) => [{ name: 'click', input: { ref: ref(recent(all), 'button "담기"', 16) } }],
    out => { next = out; return null; },
  ]);
  assert.match(blocked, /앞선 pin이 실패해 이 행동은 하지 않았습니다/);
  assert.doesNotMatch(next, /앞선 pin이 실패해/);
  assert.deepEqual(r.conversations[0].tools, ['1:snapshot', '2:pin!', '2:click!', '3:snapshot', '4:click']);
  assert.deepEqual(r.conversations[0].rejections, []);
});

test('같은 응답에서 pin하고 ID를 짐작해 쓴 제출이 거부되면, 그 응답에서 실제로 받은 ID를 알려 준다', async () => {
  let out = '';
  const r = await run('/list.html', [], [
    () => [{ name: 'snapshot', input: {} }],
    snap => [{ name: 'pin', input: { ref: ref(snap, 'button "담기"', 16), group: false } },
      { name: 'add_scenarios', input: { features: [{ id: 'F1', name: '담기', page: origin + '/list.html' }], scenarios: [{ id: 'S1', title: '담기', covers: ['F1'], start: { url: origin + '/list.html' },
        steps: [{ id: 'S1.A1', op: 'click', target: 'T7' }], checks: [] }] } }],
    o => { out = o; return null; },
  ]);
  assert.match(out, /target "T7" was not pinned/);
  assert.match(out, /이 응답에서 고정한 대상: T1 = .*대상 ID는 pin 결과를 본 뒤에 쓰세요/);
  assert.equal(r.conversations[0].rejections?.length, 1);
});

test('요구사항 없이: 일반 규칙 목록을 받고, 기능(F#) 계획과 업무 규칙 질문이 계획에 남는다', async () => {
  let first = '';
  const r = await run('/list.html', [], [
    (msg) => { first = msg; return [{ name: 'ask_user', input: { question: '장바구니 수량에 상한이 있나요?', options: ['있다', '없다'], feature: 'F1' } },
      ...[2, 3, 4, 5, 6].map(n => ({ name: 'ask_user', input: { question: `질문 ${n}`, options: ['예', '아니오'] } })),
      { name: 'snapshot', input: {} }]; },
    (_, all) => [
      { name: 'pin', input: { ref: ref(all.at(-1)!, 'button "담기"', 16), group: false } },
      { name: 'pin', input: { ref: ref(all.at(-1)!, '- banner'), group: false, text: '장바구니 (0)' } },
    ],
    () => [{ name: 'submit_plan', input: {
      features: [{ id: 'F1', name: '장바구니 담기', page: origin + '/list.html' }],
      scenarios: [{ id: 'S1', title: '담기', covers: ['F1'], start: { url: origin + '/list.html' },
        steps: [{ id: 'S1.A1', op: 'click', target: 'T1' }],
        checks: [
          { id: 'S1.C1', after: 'start', target: 'T2', read: 'text', op: 'equals', expected: '장바구니 (0)', source: { kind: 'observed' }, precondition: true },
          { id: 'S1.C2', after: 'S1.A1', target: 'T2', read: 'text', op: 'equals', expected_from: 'S1.C1', offset: 1, source: { kind: 'inferred', rule: 'step-by-one', quote: '이 검사에 이 일반 규칙이 적용되는 이유를 적는다' } },
        ] }],
      unplanned: [],
    } satisfies Draft }],
  ]);
  assert.match(first, /요구사항: 없음/);
  // 규칙 목록은 대화마다 같아 시스템 프롬프트(대화 간 공통 캐시)에 들어가고, 대화마다 다른 첫 메시지에는 없다.
  assert.match(JSON.stringify(r.send.seen[0].system), /link-target/, '일반 규칙 목록이 시스템 프롬프트에 들어간다');
  assert.doesNotMatch(first, /link-target/);
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.deepEqual(r.plan!.features.map(f => f.id), ['F1']);
  assert.deepEqual(r.plan!.questions[0], { id: 'Q1', page: origin + '/list.html', question: '장바구니 수량에 상한이 있나요?', options: ['있다', '없다'], feature: 'F1' });
  assert.deepEqual(r.plan!.questions.map(q => q.overLimit ?? false), [false, false, false, false, false, true], '한도를 넘은 질문도 규칙 미확인으로 남긴다');
});

test('거부된 제출에서 오류 없는 시나리오는 받아 두고, 다음 제출은 고친 시나리오만 보내도 계획이 완성된다', async () => {
  const s = (id: string, f: string, target: string) => ({ id, title: id, covers: [f], start: { url: origin + '/list.html' },
    steps: [{ id: `${id}.A1`, op: 'click', target: 'T1' }],
    checks: [
      { id: `${id}.C1`, after: 'start', target, read: 'text', op: 'equals', expected: '장바구니 (0)', source: { kind: 'observed' }, precondition: true },
      { id: `${id}.C2`, after: `${id}.A1`, target, read: 'text', op: 'equals', expected_from: `${id}.C1`, offset: 1,
        source: { kind: 'inferred', rule: 'step-by-one', quote: '담기를 한 번 누르면 개수가 하나 는다' } },
    ] });
  let rejected = '';
  const r = await run('/list.html', [], [
    () => [{ name: 'snapshot', input: {} }],
    snap => [
      { name: 'pin', input: { ref: ref(snap, 'button "담기"', 16), group: false } },
      { name: 'pin', input: { ref: ref(snap, '- banner'), group: false, text: '장바구니 (0)' } },
    ],
    // S2는 pin하지 않은 대상(T9)을 써서 거부된다. 기능 F3은 아직 미계획 사유가 없다(전체 오류).
    () => [{ name: 'submit_plan', input: {
      features: [{ id: 'F1', name: '담기', page: origin + '/list.html' }, { id: 'F2', name: '다시 담기', page: origin + '/list.html' }, { id: 'F3', name: '결제', page: origin + '/list.html' }],
      scenarios: [s('S1', 'F1', 'T2'), s('S2', 'F2', 'T9')], unplanned: [],
      observations: [{ page: origin + '/list.html', note: '관찰 하나' }] } }],
    // 고친 S2와 F3의 미계획 사유만 보낸다. S1·기능·관찰은 다시 보내지 않는다.
    out => { rejected = out; return [{ name: 'submit_plan', input: { scenarios: [s('S2', 'F2', 'T2')], unplanned: [{ requirement: 'F3', reason: '결제는 쓰기가 필요함' }] } }]; },
  ]);
  assert.match(rejected, /받아 두었습니다: S1\./);
  assert.match(rejected, /S2\.C1: target "T9" was not pinned/);
  assert.match(rejected, /feature F3 is neither covered nor unplanned/);
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.deepEqual(r.plan!.scenarios.map(x => x.id), ['S1', 'S2']);
  assert.equal(r.plan!.scenarios[1].checks[0].target, 'T2');
  assert.deepEqual(r.plan!.features.map(f => f.id), ['F1', 'F2', 'F3']);
  assert.deepEqual(r.plan!.unplanned, [{ requirement: 'F3', reason: '결제는 쓰기가 필요함' }]);
  assert.equal(r.plan!.observations.length, 1);
});

test('부분 확정: 거부된 채 대화가 끝나면 받아 둔 시나리오만 계획으로 쓰고, 마치지 못한 기능은 미계획에 이유와 함께 남긴다', async () => {
  const s = (id: string, f: string, target: string) => ({ id, title: id, covers: [f], start: { url: origin + '/list.html' },
    steps: [{ id: `${id}.A1`, op: 'click', target: 'T1' }],
    checks: [
      { id: `${id}.C1`, after: 'start', target, read: 'text', op: 'equals', expected: '장바구니 (0)', source: { kind: 'observed' }, precondition: true },
      { id: `${id}.C2`, after: `${id}.A1`, target, read: 'text', op: 'equals', expected_from: `${id}.C1`, offset: 1,
        source: { kind: 'inferred', rule: 'step-by-one', quote: '담기를 한 번 누르면 개수가 하나 는다' } },
    ] });
  const r = await run('/list.html', [], [
    () => [{ name: 'snapshot', input: {} }],
    snap => [
      { name: 'pin', input: { ref: ref(snap, 'button "담기"', 16), group: false } },
      { name: 'pin', input: { ref: ref(snap, '- banner'), group: false, text: '장바구니 (0)' } },
    ],
    () => [{ name: 'submit_plan', input: {
      features: [{ id: 'F1', name: '담기', page: origin + '/list.html' }, { id: 'F2', name: '다시 담기', page: origin + '/list.html' }],
      scenarios: [s('S1', 'F1', 'T2'), s('S2', 'F2', 'T9')], unplanned: [] } }],
    () => null,
  ]);
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.deepEqual(r.plan!.scenarios.map(x => x.id), ['S1']);
  assert.deepEqual(r.plan!.unplanned.map(u => u.requirement), ['F2']);
  assert.match(r.plan!.unplanned[0].reason, /대화가 끝나/);
  assert.match(r.conversations[0].detail ?? '', /받아 둔 시나리오 S1만 씀/);
});

test('부분 확정: 형식이 틀린 ID는 받아 두지 않고, withdraw로 받아 둔 시나리오를 뺄 수 있다', async () => {
  const s = (id: string) => ({ id, title: id, covers: ['F1'], start: { url: origin + '/list.html' },
    steps: [{ id: `${id}.A1`, op: 'click', target: 'T1' }],
    checks: [
      { id: `${id}.C1`, after: 'start', target: 'T2', read: 'text', op: 'equals', expected: '장바구니 (0)', source: { kind: 'observed' }, precondition: true },
      { id: `${id}.C2`, after: `${id}.A1`, target: 'T2', read: 'text', op: 'equals', expected_from: `${id}.C1`, offset: 1,
        source: { kind: 'inferred', rule: 'step-by-one', quote: '담기를 한 번 누르면 개수가 하나 는다' } },
    ] });
  const f = [{ id: 'F1', name: '담기', page: origin + '/list.html' }];
  const outs: string[] = [];
  const r = await run('/list.html', [], [
    () => [{ name: 'snapshot', input: {} }],
    snap => [
      { name: 'pin', input: { ref: ref(snap, 'button "담기"', 16), group: false } },
      { name: 'pin', input: { ref: ref(snap, '- banner'), group: false, text: '장바구니 (0)' } },
    ],
    // "bad"는 ID 형식 오류라 오류가 어느 시나리오인지 가리키지 못한다. 정상인 S1·S2만 받아 둔다.
    () => [{ name: 'submit_plan', input: { features: f, scenarios: [s('bad'), s('S1'), s('S2')], unplanned: [] } }],
    out => { outs.push(out); return [{ name: 'submit_plan', input: { scenarios: [], unplanned: [], withdraw: ['S9'] } }]; },
    out => { outs.push(out); return [{ name: 'submit_plan', input: { scenarios: [], unplanned: [], withdraw: ['S2'] } }]; },
  ]);
  assert.match(outs[0], /받아 두었습니다: S1, S2\./);
  assert.doesNotMatch(outs[0], /받아 두었습니다:.*bad/);
  assert.match(outs[1], /withdraw는 받아 둔 시나리오 ID만/);
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.deepEqual(r.plan!.scenarios.map(x => x.id), ['S1']);
});

test('부분 확정: 앞 제출에서 시작 URL을 새로 열어 확인한 대상은 다음 제출에서도 확인된 것으로 쓴다', async () => {
  const sc = { id: 'S1', title: '담기', covers: ['F1'], start: { url: origin + '/list.html' },
    steps: [{ id: 'S1.A1', op: 'click', target: 'T1' }],
    checks: [
      { id: 'S1.C1', after: 'start', target: 'T2', read: 'text', op: 'equals', expected: '장바구니 (0)', source: { kind: 'observed' }, precondition: true },
      { id: 'S1.C2', after: 'S1.A1', target: 'T2', read: 'text', op: 'equals', expected_from: 'S1.C1', offset: 1,
        source: { kind: 'inferred', rule: 'step-by-one', quote: '담기를 한 번 누르면 개수가 하나 는다' } },
    ] };
  const f1 = { id: 'F1', name: '담기', page: origin + '/list.html' };
  let first = '';
  const r = await run('/list.html?sort=1', [], [
    // F9 질문을 남겼는데 features에 F9가 없어 첫 제출은 질문 오류로 거부된다(시작 페이지 확인은 끝난 뒤).
    () => [{ name: 'ask_user', input: { question: '정렬 기준이 있나요?', options: ['예', '아니오'], feature: 'F9' } }, { name: 'snapshot', input: {} }],
    (_, all) => [
      { name: 'pin', input: { ref: ref(all.at(-1)!, 'button "담기"', 16), group: false } },
      { name: 'pin', input: { ref: ref(all.at(-1)!, '- banner'), group: false, text: '장바구니 (0)' } },
    ],
    () => [{ name: 'submit_plan', input: { features: [f1], scenarios: [sc], unplanned: [] } }],
    out => { first = out; return [{ name: 'submit_plan', input: { features: [f1, { id: 'F9', name: '정렬', page: origin + '/list.html' }], scenarios: [],
      unplanned: [{ requirement: 'F9', reason: '업무 규칙 질문 대기' }] } }]; },
  ]);
  assert.match(first, /question Q1: feature F9 is not in features/);
  assert.match(first, /받아 두었습니다: S1\./);
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.deepEqual(r.plan!.startVerified!.sort(), [`T1 ${origin}/list.html`, `T2 ${origin}/list.html`]);
});

const cartScenario = (id: string, f: string, target = 'T2') => ({ id, title: id, covers: [f], start: { url: origin + '/list.html' },
  steps: [{ id: `${id}.A1`, op: 'click', target: 'T1' }],
  checks: [
    { id: `${id}.C1`, after: 'start', target, read: 'text', op: 'equals', expected: '장바구니 (0)', source: { kind: 'observed' }, precondition: true },
    { id: `${id}.C2`, after: `${id}.A1`, target, read: 'text', op: 'equals', expected_from: `${id}.C1`, offset: 1,
      source: { kind: 'inferred', rule: 'step-by-one', quote: '담기를 한 번 누르면 개수가 하나 는다' } },
  ] });
const cartPins: Step = snap => [
  { name: 'pin', input: { ref: ref(snap, 'button "담기"', 16), group: false } },
  { name: 'pin', input: { ref: ref(snap, '- banner'), group: false, text: '장바구니 (0)' } },
];
const lastText = (req: Anthropic.MessageCreateParamsNonStreaming) => {
  const c = req.messages.at(-1)!.content;
  return Array.isArray(c) ? c.map(b => b.type === 'text' ? b.text : '').join('\n') : String(c);
};

test('add_scenarios: 받아 두고 대화를 이어 가며, 매 턴 진행 현황(받아 둔 시나리오·시나리오 없는 기능·다음 할 일)을 붙이고 submit_plan으로 마친다', async () => {
  const f = [{ id: 'F1', name: '담기', page: origin + '/list.html' }, { id: 'F2', name: '다시 담기', page: origin + '/list.html' }];
  const outs: string[] = [];
  const r = await run('/list.html', [], [
    () => [{ name: 'snapshot', input: {} }],
    cartPins,
    () => [{ name: 'add_scenarios', input: { features: f, scenarios: [cartScenario('S1', 'F1')], next: [{ feature: 'F1', todo: '두 번 누르면 2가 되는지' }] } }],
    out => { outs.push(out); return [{ name: 'snapshot', input: {} }]; },
    // 마지막 제출은 받아 둔 S1·기능을 다시 보내지 않는다.
    () => [{ name: 'submit_plan', input: { scenarios: [], unplanned: [{ requirement: 'F2', reason: '쓰기가 필요함' }] } }],
  ]);
  assert.match(outs[0], /받아 두었습니다: S1 \(받아 둔 시나리오 모두 1개\)\. 대화는 계속됩니다/);
  assert.match(lastText(r.send.seen[3]), /\[진행\] 행동 3\/20 · 받아 둔 시나리오 1개 · 보고한 이상 0건 · 시나리오 없는 기능 F2 · 다음 할 일 F1 두 번 누르면 2가 되는지/);
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.deepEqual(r.plan!.scenarios.map(x => x.id), ['S1']);
  assert.deepEqual(r.plan!.features.map(x => x.id), ['F1', 'F2']);
  assert.deepEqual(r.plan!.unplanned, [{ requirement: 'F2', reason: '쓰기가 필요함' }]);
});

test('add_scenarios: 아직 다루지 않은 기능은 오류로 보지 않고, 거부된 시나리오만 돌려주며, 마치지 못해도 받아 둔 시나리오는 실행한다', async () => {
  const f = [{ id: 'F1', name: '담기', page: origin + '/list.html' }, { id: 'F2', name: '다시 담기', page: origin + '/list.html' }, { id: 'F3', name: '결제', page: origin + '/list.html' }];
  const outs: string[] = [];
  const r = await run('/list.html', [], [
    () => [{ name: 'snapshot', input: {} }],
    cartPins,
    () => [{ name: 'add_scenarios', input: { features: f, scenarios: [cartScenario('S1', 'F1'), cartScenario('S2', 'F2', 'T9')] } }],
    out => { outs.push(out); return null; },
  ]);
  assert.match(outs[0], /받아 두었습니다: S1\./);
  assert.match(outs[0], /S2\.C1: target "T9" was not pinned/);
  assert.match(outs[0], /고친 시나리오만 add_scenarios로/);
  assert.doesNotMatch(outs[0], /neither covered nor unplanned/);
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.deepEqual(r.plan!.scenarios.map(x => x.id), ['S1']);
  assert.deepEqual(r.plan!.unplanned.map(u => u.requirement), ['F2', 'F3']);
});

test('진행 현황: 상한의 1/3이 지나도록 시나리오와 보고가 모두 없으면 한 번 추가를 안내한다', async () => {
  const r = await run('/list.html', [], [...Array(8)].map(() => () => [{ name: 'snapshot', input: {} }]));
  const texts = r.send.seen.map(lastText);
  assert.doesNotMatch(texts[6], /아직 받아 둔 시나리오가 없습니다/);
  assert.match(texts[7], /\[진행\] 행동 7\/20 · 받아 둔 시나리오 0개 · 보고한 이상 0건\n아직 받아 둔 시나리오가 없습니다\. 확인을 마친 기능 중 검사로 쓸 수 있는 것을 add_scenarios로 추가하세요/);
  assert.equal(texts.filter(t => t.includes('아직 받아 둔 시나리오가 없습니다')).length, 1);
});

test('마지막 제출 관문: reviewEarly면 적어 둔 다음 할 일을 한 번 보여 주고, 그대로 다시 내면 확정된다', async () => {
  const outs: string[] = [];
  const send = scripted([
    () => [{ name: 'snapshot', input: {} }],
    cartPins,
    () => [{ name: 'add_scenarios', input: { features: [{ id: 'F1', name: '담기', page: origin + '/list.html' }], scenarios: [cartScenario('S1', 'F1')], next: [{ feature: 'F1', todo: '수량 상한' }] } }],
    () => [{ name: 'submit_plan', input: { scenarios: [], unplanned: [] } }],
    out => { outs.push(out); return [{ name: 'submit_plan', input: { scenarios: [], unplanned: [] } }]; },
  ]);
  const r = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/list.html', requirements: [], reviewEarly: true,
    send, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 20 });
  assert.match(outs[0], /적어 둔 다음 할 일이 남아 있습니다: F1: 수량 상한/);
  assert.match(outs[0], /한 조건을 바꿔 같은 출력을 다시 읽으세요.*report_issue.*계획에 추가할 검사가 있을 때만 add_scenarios/);
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.deepEqual(r.plan!.scenarios.map(x => x.id), ['S1']);
});

test('depthOf: 기능별로 행동 뒤 검사·경계·앞뒤 일치·다른 화면 반영을 센다', () => {
  const page = origin + '/form.html';
  const pinned = new Map([['T1', { target: { role: 'button' }, group: false, url: page }], ['T2', { target: { role: 'status' }, group: false, url: origin + '/done.html' }]]) as Map<string, any>;
  const draft = { unplanned: [], scenarios: [
    { id: 'S1', title: '', covers: ['F1'], start: { url: page }, steps: [{ id: 'S1.A1', op: 'click', target: 'T1' }],
      checks: [{ id: 'S1.C1', after: 'S1.A1', target: 'T1', read: 'visible', op: 'equals', expected: 'true', source: { kind: 'inferred', rule: 'invalid-input-feedback', quote: '' } }] },
    { id: 'S2', title: '', covers: ['F2'], start: { url: page }, steps: [{ id: 'S2.A1', op: 'click', target: 'T1' }],
      checks: [{ id: 'S2.C1', after: 'S2.A1', target: 'T2', read: 'text', op: 'contains', expected: '완료', source: { kind: 'constraint', quote: '완료' } }] },
    { id: 'S3', title: '', covers: ['F3'], start: { url: page }, steps: [],
      checks: [{ id: 'S3.C1', after: 'start', target: 'T1', read: 'visible', op: 'equals', expected: 'true', source: { kind: 'observed' } }] },
  ] } as unknown as Draft;
  const d = depthOf(draft, pinned);
  assert.deepEqual([...d.get('F1')!].sort(), ['경계·오류', '정상'].sort());
  assert.deepEqual([...d.get('F2')!].sort(), ['다른 화면', '정상'].sort());
  assert.deepEqual([...d.get('F3')!], []);
});

test('일찍 통과한 계획: reviewEarly면 한 번 더 볼 것을 묻고, 그대로 다시 내면 확정된다. 두 번째 통과는 묻지 않는다', async () => {
  const sc = (id: string, f: string) => ({ id, title: id, covers: [f], start: { url: origin + '/list.html' },
    steps: [{ id: `${id}.A1`, op: 'click', target: 'T1' }],
    checks: [
      { id: `${id}.C1`, after: 'start', target: 'T2', read: 'text', op: 'equals', expected: '장바구니 (0)', source: { kind: 'observed' }, precondition: true },
      { id: `${id}.C2`, after: `${id}.A1`, target: 'T2', read: 'text', op: 'equals', expected_from: `${id}.C1`, offset: 1,
        source: { kind: 'inferred', rule: 'step-by-one', quote: '담기를 한 번 누르면 개수가 하나 는다' } },
    ] });
  const outs: string[] = [];
  const send = scripted([
    () => [{ name: 'snapshot', input: {} }],
    snap => [
      { name: 'pin', input: { ref: ref(snap, 'button "담기"', 16), group: false } },
      { name: 'pin', input: { ref: ref(snap, '- banner'), group: false, text: '장바구니 (0)' } },
    ],
    () => [{ name: 'submit_plan', input: { features: [{ id: 'F1', name: '담기', page: origin + '/list.html' }], scenarios: [sc('S1', 'F1')], unplanned: [] } }],
    // 더 볼 것이 있다고 보고 기능 하나를 추가해 낸다. 두 번째 통과는 확정된다.
    out => { outs.push(out); return [{ name: 'submit_plan', input: { features: [{ id: 'F1', name: '담기', page: origin + '/list.html' }, { id: 'F2', name: '다시 담기', page: origin + '/list.html' }],
      scenarios: [sc('S2', 'F2')], unplanned: [] } }]; },
  ]);
  const r = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/list.html', requirements: [], reviewEarly: true,
    send, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 20 });
  assert.match(outs[0], /검사를 통과해 받아 두었습니다\(시나리오 S1\)\. 아직 남은 턴이 \d+번/);
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.deepEqual(r.plan!.scenarios.map(x => x.id), ['S1', 'S2']);
  // 끄면(기본) 첫 통과에서 바로 확정된다.
  const off = await run('/list.html', [], [
    () => [{ name: 'snapshot', input: {} }],
    snap => [
      { name: 'pin', input: { ref: ref(snap, 'button "담기"', 16), group: false } },
      { name: 'pin', input: { ref: ref(snap, '- banner'), group: false, text: '장바구니 (0)' } },
    ],
    () => [{ name: 'submit_plan', input: { features: [{ id: 'F1', name: '담기', page: origin + '/list.html' }], scenarios: [sc('S1', 'F1')], unplanned: [] } }],
  ]);
  assert.equal(off.stop, 'done');
  // 안내 뒤 다시 제출하지 않고 끝나도 통과한 계획은 버리지 않는다.
  const quiet = scripted([
    () => [{ name: 'snapshot', input: {} }],
    snap => [
      { name: 'pin', input: { ref: ref(snap, 'button "담기"', 16), group: false } },
      { name: 'pin', input: { ref: ref(snap, '- banner'), group: false, text: '장바구니 (0)' } },
    ],
    () => [{ name: 'submit_plan', input: { features: [{ id: 'F1', name: '담기', page: origin + '/list.html' }], scenarios: [sc('S1', 'F1')], unplanned: [] } }],
    () => null,
  ]);
  const kept = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/list.html', requirements: [], reviewEarly: true,
    send: quiet, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 20 });
  assert.equal(kept.stop, 'done', kept.detail ?? '');
  assert.deepEqual(kept.plan!.scenarios.map(x => x.id), ['S1']);
  // 통과 뒤 남긴 질문도 계획에 담는다(계획에 없는 기능을 가리키면 기능 연결만 뺀다).
  const asked = scripted([
    () => [{ name: 'snapshot', input: {} }],
    snap => [
      { name: 'pin', input: { ref: ref(snap, 'button "담기"', 16), group: false } },
      { name: 'pin', input: { ref: ref(snap, '- banner'), group: false, text: '장바구니 (0)' } },
    ],
    () => [{ name: 'submit_plan', input: { features: [{ id: 'F1', name: '담기', page: origin + '/list.html' }], scenarios: [sc('S1', 'F1')], unplanned: [] } }],
    () => [{ name: 'ask_user', input: { question: '수량 상한이 있나요?', options: ['예', '아니오'], feature: 'F9' } }],
    () => null,
  ]);
  const withQ = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/list.html', requirements: [], reviewEarly: true,
    send: asked, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 20 });
  assert.deepEqual(withQ.plan!.questions.map(q => [q.question, q.feature]), [['수량 상한이 있나요?', undefined]]);
  // 통과 뒤 그 시나리오를 빼는(withdraw) 제출이 거부되고 끝나면, 뺀 시나리오를 되살리지 않는다.
  const changed = scripted([
    () => [{ name: 'snapshot', input: {} }],
    snap => [
      { name: 'pin', input: { ref: ref(snap, 'button "담기"', 16), group: false } },
      { name: 'pin', input: { ref: ref(snap, '- banner'), group: false, text: '장바구니 (0)' } },
    ],
    () => [{ name: 'submit_plan', input: { features: [{ id: 'F1', name: '담기', page: origin + '/list.html' }], scenarios: [sc('S1', 'F1')], unplanned: [] } }],
    () => [{ name: 'submit_plan', input: { scenarios: [sc('S2', 'F1')].map(s => ({ ...s, checks: [] })), unplanned: [], withdraw: ['S1'] } }],
    () => null,
  ]);
  const dropped = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/list.html', requirements: [], reviewEarly: true,
    send: changed, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 20 });
  assert.equal(dropped.plan, undefined, '모델이 뺀 시나리오를 확정하지 않는다');
});

test('다른 쿼리에서 pin한 시작 대상은 시작 URL을 새로 열어 확인하고, 그 확인은 계획에 남아 실행 검증도 통과한다', async () => {
  const r = await run('/list.html?sort=1', [], [
    () => [{ name: 'snapshot', input: {} }],
    snap => [
      { name: 'pin', input: { ref: ref(snap, 'button "담기"', 16), group: false } },
      { name: 'pin', input: { ref: ref(snap, '- banner'), group: false, text: '장바구니 (0)' } },
      { name: 'pin', input: { ref: ref(snap, '- listitem'), group: true } },
    ],
    () => [{ name: 'submit_plan', input: {
      features: [{ id: 'F1', name: '담기', page: origin + '/list.html' }],
      scenarios: [{ id: 'S1', title: '담기', covers: ['F1'], start: { url: origin + '/list.html' },
        steps: [{ id: 'S1.A1', op: 'click', target: 'T1' }],
        checks: [
          { id: 'S1.C1', after: 'start', target: 'T2', read: 'text', op: 'equals', expected: '장바구니 (0)', source: { kind: 'observed' }, precondition: true },
          { id: 'S1.C2', after: 'S1.A1', target: 'T2', read: 'text', op: 'equals', expected_from: 'S1.C1', offset: 1,
            source: { kind: 'inferred', rule: 'step-by-one', quote: '담기를 한 번 누르면 개수가 하나 는다' } },
        ] }],
      unplanned: [],
    } satisfies Draft }],
  ]);
  assert.equal(r.stop, 'done', JSON.stringify(r.messages.at(-1)).slice(0, 800));
  assert.deepEqual(r.plan!.startVerified!.sort(), [`T1 ${origin}/list.html`, `T2 ${origin}/list.html`]);
  assert.deepEqual(validate(r.plan!, r.plan!.requirements, new Map(Object.entries(r.plan!.targets)), [origin], undefined, new Set(r.plan!.startVerified)), []);
});

test('여러 페이지 사이트: 사이트 지도를 만들고 페이지 종류마다 대화를 나눠 계획을 합친다', async () => {
  const firsts: string[] = [];
  // 대화마다 첫 메시지(범위·이어 쓸 ID)를 보고 snapshot → 제목 pin → 계획 제출을 한다.
  const send: Send = async req => {
    const first = String(req.messages[0].content);
    if (req.messages.length === 1) firsts.push(first);
    const last = req.messages.at(-1)!;
    const text = Array.isArray(last.content) ? last.content.map(b => (b.type === 'tool_result' ? String(b.content) : '')).join('\n') : '';
    const S = first.match(/S(\d+)부터/)![1], F = first.match(/F(\d+)부터/)![1];
    const call = (name: string, input: unknown) => ({ id: 'm', type: 'message', role: 'assistant', model: req.model, stop_reason: 'tool_use', stop_sequence: null,
      content: [{ type: 'tool_use', id: `t${req.messages.length}`, name, input }],
      usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } }) as unknown as Anthropic.Message;
    if (req.messages.length === 1) return call('snapshot', {});
    if (req.messages.length === 3) return call('pin', { ref: ref(text, 'heading'), group: false });
    const T = text.match(/(T\d+) =/)![1];
    const title = text.match(/"name":"\^(.*)\$"/)![1];
    return call('submit_plan', { features: [{ id: `F${F}`, name: `${title} 제목`, page: 'x' }], unplanned: [],
      scenarios: [{ id: `S${S}`, title: `${title} 제목`, covers: [`F${F}`], start: { url: first.match(/시작 URL: (\S+)/)![1] }, steps: [],
        checks: [{ id: `S${S}.C1`, after: 'start', target: T, read: 'visible', op: 'equals', expected: 'true', source: { kind: 'inferred', rule: 'no-error-page', quote: '페이지가 오류 없이 열려 제목이 보인다' } }] }] });
  };
  const r = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/home.html',
    requirements: [{ id: 'R1', text: '로그인하면 주문 내역을 본다' }], send, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 20 });
  assert.equal(r.stop, 'done', JSON.stringify(r.conversations));
  assert.deepEqual(r.sitemap!.templates.map(t => t.key.replace(origin, '')), ['/home.html', '/item/:x', '/cart.html']);
  assert.deepEqual(r.conversations.map(c => [c.template.replace(origin, ''), c.planned]), [['/home.html', true], ['/item/:x', true], ['/cart.html', true]]);
  assert.match(firsts[1], /이번 대화의 범위: 페이지 종류 .*\/item\/:x/);
  assert.deepEqual(r.plan!.scenarios.filter(s => !s.variantOf).map(s => [s.id, s.title]), [['S1', '홈 화면 제목'], ['S2', '상품 A 제목'], ['S3', '장바구니 제목']]);
  // 가짜 모델은 상품 제목(h1 "상품 A")을 이름으로 고정한다. 그 이름은 다른 상품 페이지에 없으므로 복제하지 않고 사유를 남긴다.
  assert.deepEqual(r.plan!.scenarios.filter(s => s.variantOf), []);
  assert.deepEqual(r.plan!.variants!.map(v => [v.from, v.url.replace(origin, ''), /주 제목\("상품 A"\)/.test(v.skipped ?? '')]), [['S2', '/item/b.html', true], ['S2', '/item/c.html', true]],
    'C4: 같은 템플릿 다른 페이지 2개(대표 포함 3)를 골라 복제를 시도한다');
  assert.deepEqual(Object.keys(r.plan!.targets).sort(), ['T1', 'T2', 'T3'], '대상 ID는 대화 사이에 겹치지 않는다');
  assert.deepEqual(r.plan!.unplanned, [{ requirement: 'R1', reason: '어느 페이지 종류의 대화에서도 계획하지 않음' }]);
  assert.deepEqual(validate(r.plan!, r.plan!.requirements, new Map(Object.entries(r.plan!.targets)), [origin]), [], '합친 계획은 실행 검증을 통과한다');
  assert.deepEqual([r.sitemap!.visited.filter(u => u.includes('/item/')).length, r.sitemap!.unvisited.map(u => u.replace(origin, ''))], [2, ['/item/c.html']],
    '같은 페이지 종류는 2개까지만 방문하고 나머지는 미방문으로 남긴다');
  assert.equal(r.complete, true);

  const limited = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/home.html',
    requirements: [], send, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 20, maxTemplates: 2 });
  assert.deepEqual(limited.conversations.map(c => [c.template.replace(origin, ''), c.stop, c.detail ?? '']).at(-1), ['/cart.html', 'not_attempted', '페이지 종류 수 한도(2)']);
  assert.equal(limited.complete, false, '시도하지 않은 페이지 종류가 있으면 완료가 아니다');

  // 묶음 모드: 홈(상품 목록·장바구니로 이어지는 중심 노드)과 그 아래 종류를 같은 묶음으로, 종류마다 짧은 대화를 차례로 연다.
  // 대화마다 묶음 구조를 받고, 뒤 대화는 앞 대화가 계획한 시나리오 제목을 받는다(겹치지 않게).
  firsts.length = 0;
  const grouped = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/home.html',
    requirements: [], send, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 20, sessions: 'cluster' });
  assert.deepEqual(grouped.conversations.map(c => [c.template.replace(origin, ''), c.cluster?.replace(origin, ''), c.planned]),
    [['/home.html', '/home.html', true], ['/item/:x', '/home.html', true], ['/cart.html', '/home.html', true]]);
  assert.equal(firsts.length, 3);
  assert.ok(firsts.every(f => /묶음\(3개 종류\)에 속합니다/.test(f) && /\/item\/:x: 대표 \S+\/item\/a\.html/.test(f)));
  assert.ok(!/앞 대화가 이미 계획한/.test(firsts[0]) && /앞 대화가 이미 계획한 시나리오[^]*- 홈 화면 제목/.test(firsts[1]) && /- 상품 A 제목/.test(firsts[2]), firsts[2]);
  assert.equal(grouped.complete, true);

  // 구조 AI 검토(structureModel): 대화 전에 한 번 묻고, 확인된 답(상품 페이지들은 다른 기능)을 사이트 지도에 반영한 뒤 탐색한다.
  let structureAsked = 0;
  const withStructure: Send = async req => {
    if (String(JSON.stringify(req.system)).includes('사이트 구조 분류')) {
      structureAsked++;
      return { id: 'm', type: 'message', role: 'assistant', model: req.model, stop_reason: 'tool_use', stop_sequence: null,
        content: [{ type: 'tool_use', id: 's1', name: 'answer', input: { answers: [{ id: 'A1', decision: 'different', evidence: ['제목 "상품 A"', '제목 "상품 B"'] }] } }],
        usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } as unknown as Anthropic.Message;
    }
    return send(req);
  };
  const reviewed = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/home.html',
    requirements: [], send: withStructure, model: 'claude-opus-5-5', budget: new Budget(2), maxTurns: 20, structureModel: 'claude-sonnet-5-5' });
  assert.equal(structureAsked, 1);
  assert.deepEqual(reviewed.sitemap!.structureReview!.questions.map(q => [q.id, q.decision, q.applied]), [['A1', 'different', true], ['C2', 'unknown', false]], '답하지 않은 질문은 판단 불가로 남고 반영하지 않는다');
  assert.ok(reviewed.sitemap!.templates.some(t => t.key.endsWith('/item/b.html')), JSON.stringify(reviewed.sitemap!.templates.map(t => t.key)));

  // 동시 실행: 대화가 실제로 겹쳐 돌고, 합친 결과는 순차와 같은 순서·대상이며 S#·F#는 대화마다 다른 구간을 쓴다.
  // 각 대화의 첫 호출은 세 대화가 모두 시작할 때까지 기다린다. 순차 실행이면 기다림이 시간 초과로 끝난다.
  let arrived = 0, together = true, release = () => {};
  const gate = new Promise<void>(res => { release = res; });
  const slow: Send = async req => {
    if (req.messages.length === 1) {
      if (++arrived === 3) release();
      if (!await Promise.race([gate.then(() => true), new Promise<boolean>(res => setTimeout(() => res(false), 3000))])) together = false;
    }
    return send(req);
  };
  const par = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/home.html',
    requirements: [], send: slow, model: 'claude-opus-5-5', budget: new Budget(5), maxTurns: 20, concurrency: 3 });
  assert.ok(together && arrived === 3, '세 대화가 동시에 돈다');
  assert.deepEqual(par.conversations.map(c => [c.template.replace(origin, ''), c.planned]), [['/home.html', true], ['/item/:x', true], ['/cart.html', true]]);
  assert.deepEqual(par.plan!.scenarios.filter(s => !s.variantOf).map(s => [s.id, s.title]), [['S1', '홈 화면 제목'], ['S101', '상품 A 제목'], ['S201', '장바구니 제목']]);
  assert.deepEqual(Object.keys(par.plan!.targets).sort(), ['T1', 'T2', 'T3'], '동시에 고정해도 대상 ID는 겹치지 않는다');
  assert.deepEqual(validate(par.plan!, par.plan!.requirements, new Map(Object.entries(par.plan!.targets)), [origin]), []);

  // 큐 순환: 턴 한도로 계획 없이 끝난 페이지 종류는 첫 순회 뒤 새 대화로 한 번 더 시도한다.
  const msg = (req: Anthropic.MessageCreateParamsNonStreaming, content: unknown[], stop = 'tool_use') => ({ id: 'm', type: 'message', role: 'assistant', model: req.model,
    stop_reason: stop, stop_sequence: null, content, usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } }) as unknown as Anthropic.Message;
  const stuck: Send = async req => {
    const first = String(req.messages[0].content);
    if (/범위: 페이지 종류 \S*\/cart\.html/.test(first) && !first.includes('앞선 대화는 턴')) {
      // 계획을 내지 못한 대화가 F3에 질문을 남긴다. 재시도 대화도 자기 기능을 F3으로 쓴다.
      if (req.messages.length === 1) return msg(req, [{ type: 'tool_use', id: 'q1', name: 'ask_user', input: { question: '장바구니는 로그인 없이 유지되나요?', options: ['예', '아니요'], feature: 'F3' } }]);
      return send({ ...req, messages: req.messages.slice(0, 1) });
    }
    return send(req);
  };
  const retried = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/home.html',
    requirements: [], send: stuck, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 20, turnsPerTemplate: 4 });
  assert.deepEqual(retried.conversations.map(c => [c.template.replace(origin, ''), c.stop, c.planned]),
    [['/home.html', 'done', true], ['/item/:x', 'done', true], ['/cart.html', 'max_turns', false], ['/cart.html', 'done', true]]);
  assert.ok(firsts.some(f => f.includes('앞선 대화는 턴 4개를 쓰고 계획 없이 끝났습니다')), '재시도 대화에 앞선 시도를 알린다');
  assert.equal(retried.complete, true, '재시도에서 계획했으면 완료다');
  assert.deepEqual(retried.plan!.questions.map(q => [q.question, q.feature]), [['장바구니는 로그인 없이 유지되나요?', undefined]],
    '계획을 내지 못한 대화의 질문은 다른 대화의 같은 번호 기능에 붙이지 않는다');

  // 정책 위반: 앞 대화가 계획을 냈어도, 어느 대화에서든 허용 origin 밖으로 나간 기록이 있으면 계획을 버린다.
  const away: Send = async req => {
    const first = String(req.messages[0].content);
    if (/범위: 페이지 종류 \S*\/cart\.html/.test(first)) {
      if (req.messages.length === 1) return msg(req, [{ type: 'tool_use', id: 'n1', name: 'navigate', input: { url: origin + '/away' } }]);
      return msg(req, [{ type: 'text', text: '끝' }], 'end_turn');
    }
    return send(req);
  };
  const tainted = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/home.html',
    requirements: [], send: away, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 20 });
  assert.deepEqual([tainted.plan, tainted.stop, tainted.conversations[0].planned], [undefined, 'error', true]);
  assert.match(tainted.detail ?? '', /정책 위반이 있어 계획을 버림: redirect http:\/\/localhost:9\//);

  // 동시 실행의 번호 구간 밖 ID는 제출에서 거부한다(상품 대화가 S1·F1을 쓰려 함).
  const results: string[] = [];
  const outside: Send = async req => {
    const last = req.messages.at(-1)!;
    if (Array.isArray(last.content)) for (const b of last.content) if (b.type === 'tool_result') results.push(String(b.content));
    const first = String(req.messages[0].content);
    return send(first.includes('S101부터') ? { ...req, messages: [{ role: 'user', content: first.replace('S101부터', 'S1부터').replace('F101부터', 'F1부터') }, ...req.messages.slice(1)] } : req);
  };
  await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/home.html',
    requirements: [], send: outside, model: 'claude-opus-5-5', budget: new Budget(5), maxTurns: 20, turnsPerTemplate: 4, concurrency: 3 });
  assert.ok(results.some(t => t.includes('ID는 S101~S200, F101~F200 안에서 쓰세요: S1, F1')), results.join('\n').slice(0, 500));
});

test('C4 페이지 고르기: 경로만 다른 템플릿에서 방문한 페이지를 먼저, 쿼리만 다른 페이지는 고르지 않는다', () => {
  const o = 'http://x.test';
  const map = { visited: [`${o}/p/a`, `${o}/p/c`, `${o}/list`], unvisited: [], failed: [],
    templates: [{ key: `${o}/p/:x`, pages: [`${o}/p/a`, `${o}/p/b`, `${o}/p/c`, `${o}/p/a?x=1`] }, { key: `${o}/list`, pages: [`${o}/list`, `${o}/list?s=1`] }] };
  const plan = { scenarios: [{ id: 'S1', start: { url: `${o}/p/a` } }, { id: 'S2', start: { url: `${o}/list` } }] } as any;
  assert.deepEqual(otherPages(plan, map, 3), { S1: [`${o}/p/c`, `${o}/p/b`] }, '대표 포함 3페이지');
  // 같은 템플릿에서 시작 페이지가 둘이면 합쳐서 3페이지가 되도록 하나만 더 고르고, 두 시나리오가 같은 페이지를 쓴다.
  const two = { scenarios: [{ id: 'S1', start: { url: `${o}/p/a` } }, { id: 'S3', start: { url: `${o}/p/b` } }] } as any;
  assert.deepEqual(otherPages(two, map, 3), { S1: [`${o}/p/c`], S3: [`${o}/p/c`] });
});

test('정체 종료: 화면이 바뀌지 않는 행동이 이어지면 제출을 재촉하고, 더 이어지면 대화를 끝낸다', async () => {
  const results: string[] = [];
  const send: Send = async req => {
    const last = req.messages.at(-1)!;
    if (Array.isArray(last.content)) for (const b of last.content) if (b.type === 'tool_result') results.push(String(b.content));
    // 처음엔 snapshot, 그다음부터는 아무 일도 일어나지 않는 제목을 계속 누른다.
    const [name, input] = req.messages.length === 1 ? ['snapshot', {}] : ['click', { ref: ref(results[0], 'heading') }];
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, stop_reason: 'tool_use', stop_sequence: null,
      content: [{ type: 'tool_use', id: `t${req.messages.length}`, name, input }],
      usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } as unknown as Anthropic.Message;
  };
  const r = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/form.html',
    requirements: [], send, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 20 });
  assert.deepEqual([r.stop, r.detail, r.conversations[0].stop, r.complete], ['stalled', '화면이 바뀌지 않는 행동 8번 연속', 'stalled', false]);
  assert.match(results[1], /화면 변화 없음, 1번 연속/);
  assert.ok(results[5].includes('계획을 제출하거나 다른 기능을 보세요') && !results[4].includes('계획을 제출하거나'), '5번째부터 제출을 재촉한다');
  assert.equal(results.length, 8, '8번째 클릭에서 대화가 끝나 그 결과는 모델에 보내지 않는다(snapshot 1 + 클릭 7)');
});

test('기본 한도: 분류 몫을 남길 수 없거나 탐색 시간이 지나면 새 대화를 시작하지 않고 미완료로 남긴다', async () => {
  const never: Send = async () => { throw new Error('호출하면 안 됨'); };
  const base = { browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/home.html', requirements: [], send: never, model: 'claude-opus-5-5', maxTurns: 20 };
  const keptBudget = new Budget(1);
  const kept = await explore({ ...base, budget: keptBudget, keepUsd: 1.5 });
  assert.equal(keptBudget.floorUsd, 0, '탐색이 끝나면 분류 몫 하한을 되돌린다');
  assert.deepEqual([kept.stop, kept.detail, kept.plan, kept.complete], ['budget', '예산 한도(분류 몫 남김)', undefined, false]);
  assert.ok(kept.conversations.every(c => c.stop === 'not_attempted' && c.detail === '예산 한도(분류 몫 남김)'), JSON.stringify(kept.conversations));
  const late = await explore({ ...base, budget: new Budget(1), deadline: Date.now() - 1 });
  assert.deepEqual([late.stop, late.detail], ['budget', '탐색 시간 한도']);
});

test('사이트 지도 점검: 방문한 페이지를 데스크톱·모바일로 점검하고, 새로 열어 다시 나온 발견만 확인됨으로 둔다. 정상 게시판에서는 발견이 없다', async () => {
  const g = await openContext(browser!, { origins: [origin] });
  try {
    const map = await crawl(await g.context.newPage(), origin + '/audit.html', { origins: [origin] }, { maxPages: 10, perTemplate: 2, timeoutMs: 2000, audit: true });
    assert.ok(map.visited.some(u => u.endsWith('/board.html')) && map.visited.some(u => u.endsWith('/members.html')), JSON.stringify(map.visited));
    assert.deepEqual(map.audit!.map(a => a.url.replace(origin, '')), ['/audit.html'], '정상 게시판 페이지에서는 발견이 없다');
    assert.deepEqual(map.audit![0].findings.map(f => [f.kind, f.viewport, f.confirmed]), [
      ['unnamed-control', 'desktop', true], ['covered-control', 'desktop', true], ['covered-control', 'mobile', true], ['horizontal-overflow', 'mobile', true]]);
  } finally { await g.context.close(); }
});

test('사이트 지도 점검: 해시 주소를 새 문서로 열어 같은 덮개 아래의 링크 목적지 교체를 가려낸다', async () => {
  const policy = { origins: [origin] };
  const g = await openContext(browser!, policy);
  try {
    const page = await g.context.newPage();
    const path = origin + '/pair-check.html';
    const url = path + '#/dispatch';
    let opens = 0;
    await page.route(path, route => {
      const first = opens++ === 0;
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset=utf-8>
        <section><input type="button" aria-label="운행표" style="position:absolute;left:10px;top:30px">
        <a href="${first ? '/fares' : '/stops'}" style="position:absolute;left:110px;top:30px">자세히</a></section>
        <figure id="notice" style="position:absolute;left:0;top:25px;width:220px;height:40px;margin:0;background:#234"></figure>` });
    });
    const map = await crawl(page, url, policy, { audit: true, maxPages: 1, perTemplate: 1, timeoutMs: 1500 });
    assert.equal(opens, 2, '같은 탭의 해시 이동과 문서 재로드를 구별한다');
    const covered = map.audit?.[0].findings.filter(f => f.kind === 'covered-control') ?? [];
    assert.deepEqual(covered.map(f => [f.viewport, f.detail.split(' 를 ')[0], f.confirmed]),
      [['desktop', 'input "운행표"', true], ['desktop', 'a "자세히"', false],
        ['mobile', 'input "운행표"', true], ['mobile', 'a "자세히"', false]]);
  } finally { await g.context.close(); }
});

test('사이트 지도 점검: 크기를 바꾼 뒤 안정되지 않은 모바일 화면의 같은 쌍은 미확인으로 남긴다', async () => {
  const policy = { origins: [origin] };
  const g = await openContext(browser!, policy);
  try {
    const page = await g.context.newPage();
    const url = origin + '/unready-audit.html';
    await page.route(url, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset=utf-8>
      <output></output><button style="position:absolute;left:10px;top:50px">실험실 목록</button>
      <section id="obstruction" style="position:absolute;left:0;top:45px;width:180px;height:34px;background:#345"></section>
      <script>let n = 0; setInterval(() => {
        document.querySelector('output').textContent = innerWidth < 500 ? String(++n) : '준비';
      }, 40);</script>` }));
    const map = await crawl(page, url, policy, { audit: true, maxPages: 1, perTemplate: 1, timeoutMs: 1200 });
    const covered = map.audit?.[0].findings.filter(f => f.kind === 'covered-control');
    assert.deepEqual(covered?.map(f => [f.viewport, f.confirmed]), [['desktop', true], ['mobile', false]]);
    assert.match(map.auditErrors?.join(' ') ?? '', /모바일 화면이 안정되지 않음/);
  } finally { await g.context.close(); }
});

test('탐색 자원: 단발 실패와 정책 차단은 관찰로 남고, 동일 조건 재시도의 기능 실패만 후보가 된다', async () => {
  const policy = { origins: [origin], deny: ['/blocked-feed'] };
  const g = await openContext(browser!, policy);
  try {
    for (const mode of ['recovers', 'persists', 'blocked']) {
      const page = await g.context.newPage();
      const url = origin + '/dispatch.html';
      const path = mode === 'blocked' ? '/blocked-feed' : '/dispatch-feed';
      const failure = '편성표를 불러올 수 없습니다';
      const recovered = '편성표 3건 표시';
      let loads = 0;
      await page.route(url, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset=utf-8>
        <h1>배차</h1><p id="status"></p><script>fetch('${path}').then(async r => { await r.text(); return r.ok ? '${recovered}' : '${failure}' })
        .catch(() => '${failure}')
        .then(t => document.querySelector('#status').textContent = t)</script>` }));
      if (mode !== 'blocked') await page.route(origin + path, route => route.fulfill({ status: ++loads > 1 && mode === 'recovers' ? 200 : 503, body: '[]' }));
      const held: Held = {};
      const tools = exploreTools(page, { policy, startUrl: url, requirements: [] }, g.violations, undefined, undefined, held);
      const invoke = (name: string, input: object) => tools.find(t => t.def.name === name)!.run(input);
      const record = async (quote: string, state: 'failed' | 'recovered') => {
        await page.getByText(quote).waitFor();
        return invoke('report_issue', { note: quote, quote, expected: '배차 편성표를 표시한다',
          basis: { kind: 'inference', detail: '배차 화면의 주 기능' }, resource: { url: path, state } });
      };
      await invoke('navigate', { url });
      const first = await record(failure, 'failed');
      assert.equal(held.issues?.[0].kind, mode === 'blocked' ? 'env' : 'note');
      if (mode === 'blocked') {
        assert.match(first.text, /정책 차단 관련/);
        assert.equal(held.issues?.[0].resource?.status, 'policy-blocked');
        continue;
      }
      assert.match(first.text, /한 번만 다시/);
      await record(failure, 'failed');
      assert.equal(held.issues?.at(-1)?.kind, 'note', '같은 자원 응답을 재시도로 사용할 수 없다');
      await invoke('navigate', { url });
      await record(mode === 'recovers' ? recovered : failure, mode === 'recovers' ? 'recovered' : 'failed');
      assert.equal(held.issues?.at(-1)?.kind, mode === 'recovers' ? 'note' : 'bug');
      assert.equal(held.issues?.at(-1)?.resource?.status, mode === 'recovers' ? 'recovered' : 'repeated-function-failure', JSON.stringify(held.issues));
      assert.equal(loads, 2);
    }
  } finally { await g.context.close(); }
});

test('사이트 지도: 같은 origin 링크가 404면 링크가 있던 페이지의 깨진 링크로 남기고 페이지 종류·방문하지 않은 링크에서 뺀다', async () => {
  const g = await openContext(browser!, { origins: [origin] });
  try {
    const map = await crawl(await g.context.newPage(), origin + '/links.html', { origins: [origin] }, { maxPages: 10, perTemplate: 2, timeoutMs: 2000 });
    assert.deepEqual(map.broken, [{ url: origin + '/NewMail%20page', status: 404, from: origin + '/links.html', text: 'New mail', confirmed: true }]);
    assert.ok(map.visited.some(u => u.endsWith('/board.html')) && !map.visited.some(u => u.includes('NewMail')), JSON.stringify(map.visited));
    assert.ok(!map.templates.some(t => t.key.includes('NewMail')) && !map.unvisited.some(u => u.includes('NewMail')), JSON.stringify(map.templates));
  } finally { await g.context.close(); }
});

test('사이트 지도: 메뉴 버튼(aria-haspopup)을 열어야 생기는 링크도 모으고, 메뉴가 아닌 일반 버튼은 누르지 않는다', async () => {
  const g = await openContext(browser!, { origins: [origin] });
  try {
    const map = await crawl(await g.context.newPage(), origin + '/menulinks.html', { origins: [origin] }, { maxPages: 5, perTemplate: 2, timeoutMs: 2000 });
    assert.ok(map.visited.some(u => u.endsWith('/signup.html')), JSON.stringify(map.visited));
    assert.ok(!JSON.stringify(map).includes('pressed-plain-button'), '메뉴가 아닌 이동 버튼은 누르지 않는다');
  } finally { await g.context.close(); }
});

test('사이트 구조: 공통 메뉴 링크와 본문 링크를 나누고, 목록을 가진 종류를 중심 노드로 묶으며, 폼·API를 남긴다', async () => {
  const g = await openContext(browser!, { origins: [origin] });
  try {
    const start = origin + '/st-index.html';
    const map = await crawl(await g.context.newPage(), start, { origins: [origin] }, { maxPages: 10, perTemplate: 2, timeoutMs: 2000 });
    const home = map.structure![start];
    assert.ok(home.links.find(l => l.to.endsWith('/st-about.html'))!.layout && !home.links.find(l => l.to.endsWith('/st/p/1.html'))!.layout, JSON.stringify(home.links));
    assert.deepEqual(home.api, ['GET /st/api/items']);
    const s = siteStructure(map, start);
    const t = (k: string) => s.templates.find(x => x.key.endsWith(k))!;
    assert.ok(t('/st-index.html').hub && t('/st-index.html').out.some(o => o.to.endsWith('/st/p/:x') && o.list), JSON.stringify(t('/st-index.html')));
    assert.ok(t('/st-about.html').layoutOnly && !t('/st/p/:x').layoutOnly);
    assert.deepEqual(t('/st-join.html').forms.map(f => ({ method: f.method, submit: f.submit, fields: f.fields.map(x => `${x.type}:${x.name}:${x.required}`) })),
      [{ method: 'POST', submit: '가입하기', fields: ['email:이메일:true', 'password:비밀번호:false'] }]);
    assert.deepEqual(s.commonForms.map(f => f.fields.map(x => x.name)), [['검색']], '헤더 검색칸은 공통 폼으로 뺀다');
    // form 밖 입력칸은 버튼이 있는 영역마다 따로 묶고(헤더 검색과 수량이 섞이지 않음), shadow DOM 입력도 세며, 끝나는 애니메이션 뒤 사라진 요소는 읽지 않는다.
    const homeForms = t('/st-index.html').forms.map(f => [f.fields.map(x => x.name).join(), f.submit]);
    assert.ok(homeForms.some(([n, b]) => n === '수량' && b === '담기'), JSON.stringify(homeForms));
    assert.ok(homeForms.some(([n]) => n === '그림자 입력') && !homeForms.some(([n]) => n.includes('검색') || n.includes('떠나는')), JSON.stringify(homeForms));
    // 이미지·JSON은 페이지 종류가 아니다. 막힌 이동(/away) 뒤에도 다음 페이지를 연다.
    assert.deepEqual((map.files ?? []).map(u => u.replace(origin, '')).sort(), ['/st-api.html', '/st-pic.png']);
    assert.ok(!map.templates.some(x => /st-api|st-pic/.test(x.key)));
    assert.ok(map.failed.some(u => u.endsWith('/away')) && map.visited.some(u => u.endsWith('/st-about.html')), JSON.stringify([map.failed, map.failedReasons]));
    const own = (k: string) => s.clusters.find(c => c.templates.some(x => x.endsWith(k)))!.hub;
    assert.equal(own('/st/p/:x'), own('/st-index.html'));
    assert.notEqual(own('/st-join.html'), own('/st-index.html'));
  } finally { await g.context.close(); }
});

test('사이트 구조: 모든 페이지 사이드 메뉴와 목적지가 같아도 홈 본문 목차의 링크는 본문 링크로 남는다', () => {
  const o = 'http://x';
  const sections = ['/a', '/b', '/c', '/d'];
  // 사이드 메뉴(nav#side)는 모든 페이지에 같은 링크가 있고, 홈 본문(ul.toc)에도 같은 목적지 링크가 있다. /a는 하위 페이지 /a/1·/a/2를 본문 목록으로 가진다.
  const nav = sections.map(to => ({ to: o + to, text: '', layout: true, region: 'nav#side' }));
  const info = (body: string[], region: string) => ({ links: [...nav, ...body.map(to => ({ to: o + to, text: '', layout: false, region }))], search: false, shape: '', api: [], forms: [] });
  const map = { visited: [], unvisited: [], failed: [], templates: [{ key: o + '/', pages: [o + '/'] }, ...sections.map(s => ({ key: o + s, pages: [o + s] })),
    { key: o + '/a/:x', pages: [o + '/a/1', o + '/a/2', o + '/a/3'] }],
    structure: { [o + '/']: info(sections, 'ul.toc'), [o + '/a']: info(['/a/1', '/a/2', '/a/3'], 'main'), [o + '/b']: info([], 'main'), [o + '/c']: info([], 'main'), [o + '/d']: info([], 'main') } };
  const s = siteStructure(map, o + '/');
  const home = s.templates.find(t => t.key === o + '/')!;
  assert.ok(home.hub && home.out.length === 4, JSON.stringify(home.out));
  assert.ok(s.templates.find(t => t.key === o + '/a')!.out.some(x => x.to === o + '/a/:x' && x.list));

  // 모든 페이지에 있는 헤더 영역의 링크는 목적지에 현재 주소가 들어가 페이지마다 달라도 공통 링크다(가짜 중심 노드를 만들지 않는다).
  const hdr = (p: string) => [{ to: `${o}/login?back=${encodeURIComponent(o + p)}`, text: '', layout: true, region: 'div#user' }];
  const docs = ['/doc/1', '/doc/2', '/doc/3'];
  const map2 = { visited: [], unvisited: [], failed: [], templates: [{ key: o + '/', pages: [o + '/'] }, { key: o + '/doc/:x', pages: docs.map(d => o + d) },
    { key: o + '/login', pages: ['/', ...docs].map(p => `${o}/login?back=${encodeURIComponent(o + p)}`) }],
    structure: Object.fromEntries(['/', ...docs].map(p => [o + p, { links: hdr(p), search: false, shape: '', api: [], forms: [] }])) };
  const s2 = siteStructure(map2, o + '/');
  assert.ok(!s2.templates.find(t => t.key === o + '/doc/:x')!.hub && s2.templates.find(t => t.key === o + '/login')!.layoutOnly);
});

test('사이트 구조: 같은 종류인데 화면 골격이 다르면 mixed로 표시하고, 묶음은 정한 크기로 나눈다', () => {
  const o = 'http://x';
  const info = (shape: string, links: string[] = []) => ({ links: links.map(to => ({ to: o + to, text: '', layout: false })), search: false, shape, api: [], forms: [] });
  const map = { visited: [], unvisited: [], failed: [], templates: [
    { key: o + '/', pages: [o + '/'] }, { key: o + '/a', pages: [o + '/a'] }, { key: o + '/b', pages: [o + '/b'] },
    { key: o + '/c', pages: [o + '/c'] }, { key: o + '/info/:x', pages: [o + '/info/faq', o + '/info/terms'] }],
    structure: { [o + '/']: info('h1:1', ['/a', '/b', '/c', '/info/faq']), [o + '/info/faq']: info('h1:1 list:5+'), [o + '/info/terms']: info('h1:1 table:1') } };
  const s = siteStructure(map, o + '/', 3);
  assert.ok(s.templates.find(t => t.key === o + '/info/:x')!.mixed);
  assert.deepEqual(s.clusters.map(c => c.templates.length), [3, 2]);
  assert.ok(s.clusters.every(c => c.hub === o + '/'));
});

test('정체 판정: Tab으로 포커스만 옮기는 행동은 화면 변화로 센다', async () => {
  const results: string[] = [];
  const send: Send = async req => {
    const last = req.messages.at(-1)!;
    if (Array.isArray(last.content)) for (const b of last.content) if (b.type === 'tool_result') results.push(String(b.content));
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, stop_reason: 'tool_use', stop_sequence: null,
      content: [{ type: 'tool_use', id: `t${req.messages.length}`, name: 'press', input: { key: 'Tab' } }],
      usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } as unknown as Anthropic.Message;
  };
  const r = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + '/form.html', requirements: [], send, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 6 });
  assert.equal(r.stop, 'max_turns');
  assert.ok(results.length >= 4 && !results.some(t => t.includes('화면 변화 없음')), results.join(' | '));
});

test('화면 크기: 모바일에서 pin한 대상은 모바일 시나리오에서만 쓰고, 실행도 같은 크기에서 한다', async () => {
  const { runPlan } = await import('../src/run.ts');
  const { fileURLToPath } = await import('node:url');
  const draft = (viewport?: 'mobile') => ({ name: 'submit_plan', input: {
    scenarios: [{ id: 'S1', title: '모바일 메뉴', covers: ['R1'], start: { url: origin + '/responsive.html' }, ...(viewport ? { viewport } : {}),
      steps: [{ id: 'S1.A1', op: 'click', target: 'T1' }],
      checks: [{ id: 'S1.C1', after: 'S1.A1', target: 'T2', read: 'visible', op: 'equals', expected: 'true',
        source: { kind: 'requirement', id: 'R1', quote: '주 메뉴 링크가 보인다' } }] }],
    unplanned: [] } });
  let firstError = '';
  const r = await run('/responsive.html', [{ id: 'R1', text: '좁은 화면에서 메뉴 버튼을 누르면 주 메뉴 링크가 보인다' }], [
    () => [{ name: 'viewport', input: { size: 'mobile' } }],
    () => [{ name: 'snapshot', input: {} }],
    // 데스크톱에서는 숨는 버튼이다. 새로 열어 확인할 때도 모바일 크기여야 고정된다.
    snap => [{ name: 'pin', input: { ref: ref(snap, 'button "메뉴 열기"'), group: false } }],
    out => { assert.match(out, /T1 =/, out); return [{ name: 'click', input: { ref: 'e999' } }]; },
    () => [{ name: 'snapshot', input: {} }],
    snap => [{ name: 'click', input: { ref: ref(snap, 'button "메뉴 열기"') } }],
    () => [{ name: 'snapshot', input: {} }],
    (_, all) => [{ name: 'pin', input: { ref: ref(recent(all), 'link "소개"'), group: false } }],
    () => [draft()],
    out => { firstError = out; return [draft('mobile')]; },
  ]);
  assert.equal(r.stop, 'done', r.detail ?? '');
  assert.match(firstError, /pinned at mobile size but the scenario runs at desktop/);
  assert.equal(r.plan!.targets.T1.viewport, 'mobile');
  const res = await runPlan({ plan: r.plan!, policy: { origins: [origin] }, timeoutMs: 1500,
    runDir: fileURLToPath(new URL(`../runs/test-viewport-${Date.now()}`, import.meta.url)) });
  assert.deepEqual(res.scenarios[0].checks.map(c => c.status), ['passed'], JSON.stringify(res.scenarios[0]));
});

test('snapshot 접기: 이 대화에서 글자·ref까지 같은 6줄 이상 하위 트리만 접고, 바뀐 영역·ref가 다른 영역·짧은 영역은 그대로 보낸다', () => {
  const nav = ['  - navigation [ref=e2]:', '    - link "Home" [ref=e3]', '    - link "Shop" [ref=e4]', '    - link "Cart" [ref=e5]', '    - link "Help" [ref=e6]', '    - link "Login" [ref=e7]'];
  const page = (main: string[]) => ['- generic [ref=e1]:', ...nav, '  - main [ref=e8]:', ...main].join('\n');
  const sent = new Set<string>();
  const first = collapseSeen(page(['    - heading "목록" [ref=e9]']), sent);
  assert.ok(!first.includes('이미 본'), '처음 보는 화면은 그대로');
  const second = collapseSeen(page(['    - heading "상세" [ref=e10]']), sent);
  assert.match(second, /- navigation \[ref=e2\] \(이 대화에서 이미 본 것과 같은 6줄, ref 그대로 사용 가능\. 펼치려면 snapshot ref=e2\)/);
  assert.ok(second.includes('heading "상세"') && !second.includes('link "Home"'), '바뀐 본문은 보이고 같은 메뉴는 접힌다');
  // ref가 바뀌면(다른 요소) 접지 않는다.
  const moved = collapseSeen(page([]).replace('[ref=e3]', '[ref=e30]'), new Set(sent));
  assert.ok(moved.includes('link "Home" [ref=e30]'));
  // 짧은 영역은 접어도 아낄 것이 없어 그대로다.
  const small = new Set<string>();
  collapseSeen('- list [ref=e1]:\n  - listitem [ref=e2]: a', small);
  assert.equal(collapseSeen('- list [ref=e1]:\n  - listitem [ref=e2]: a', small), '- list [ref=e1]:\n  - listitem [ref=e2]: a');
});

test('턴 등급: 조작할 것이 없는 화면은 짧게, 입력칸이 많거나 표와 조작이 함께 있으면 길게, 버튼만 있는 화면·수집 실패는 기본값', () => {
  const info = (o: { fields?: number; layoutFields?: number; controls?: number; table?: boolean; shape?: string }) => ({
    links: [], search: false, api: [], controls: o.controls,
    shape: o.shape ?? `h1:1 form:0 field:0 table:${o.table ? 1 : 0} dialog:0`,
    forms: [...(o.fields ? [{ action: '', method: '', submit: '', layout: false, fields: Array.from({ length: o.fields }, () => ({ type: 'text', name: 'x', required: false })) }] : []),
      ...(o.layoutFields ? [{ action: '', method: '', submit: '검색', layout: true, fields: [{ type: 'search', name: '검색', required: false }] }] : [])] });
  const tier = (o: Parameters<typeof info>[0] | undefined) => {
    const map = { visited: ['http://x/p'], templates: [], structure: o ? { 'http://x/p': info(o) } : undefined } as unknown as Parameters<typeof turnTier>[0];
    const r = turnTier(map, { key: 'http://x/p', pages: ['http://x/p'] }, 25);
    return `${r.tier}:${r.maxTurns}`;
  };
  assert.equal(tier({ controls: 0, layoutFields: 1 }), 'simple:10', '머리말 검색칸만 있는 약관');
  assert.equal(tier({ controls: 4 }), 'normal:25', '폼 없이 버튼으로 동작하는 화면(메시지함)은 줄이지 않는다');
  assert.equal(tier({ fields: 6, controls: 1 }), 'complex:30');
  assert.equal(tier({ table: true, fields: 1, controls: 3 }), 'complex:30', '표 + 필터·정렬');
  assert.equal(tier({ table: true, controls: 0 }), 'normal:25', '조작 없는 표는 기본');
  assert.equal(tier(undefined), 'normal:25', '크롤 정보 없음');
  assert.equal(tier({ controls: undefined }), 'normal:25', '조작 수를 모으기 전 기록');
  assert.equal(tier({ controls: 0, shape: '' }), 'normal:25', '수집 실패');
  // 이 페이지만 부르는 데이터 요청이 있으면(빈 장바구니) 상태 화면이라 줄이지 않는다. 모든 페이지가 부르는 요청은 상관없다.
  const withApi = (own: boolean) => {
    const page = (api: string[]) => ({ ...info({ controls: 0 }), api });
    const structure = { 'http://x/cart': page(['GET /api/me', ...(own ? ['GET /api/cart'] : [])]), 'http://x/a': page(['GET /api/me']), 'http://x/b': page(['GET /api/me']) };
    const map = { visited: Object.keys(structure), templates: [], structure } as unknown as Parameters<typeof turnTier>[0];
    return turnTier(map, { key: 'http://x/cart', pages: ['http://x/cart'] }, 25).tier;
  };
  assert.equal(withApi(true), 'normal');
  assert.equal(withApi(false), 'simple');
});

test('확인 대화 턴 상한: 보고 건수에 맞춰 늘리되 하한과 상한을 지킨다', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(confirmationTurns), [10, 10, 13, 17, 20, 20]);
});
test('턴 등급: 입력 묶음이 layout이어도 고유 입력이 5개면 승급하고 반복 머리말 검색은 제외한다', () => {
  type Map = Parameters<typeof turnTier>[0];
  type Info = NonNullable<Map['structure']>[string];
  const group = (name: string, size: number) => ({ action: '', method: '', submit: '', layout: true,
    fields: Array.from({ length: size }, (_, i) => ({ type: 'text', name: `${name}-${i}`, required: false })) });
  const search = group('머리말 검색', 5);
  const local = [group('기준 입력', 3), group('추가 입력', 2)];
  const urls = ['settings', 'history', 'help', 'profile', 'intro', 'legal'].map(path => `http://x/${path}`);
  const [key] = urls;
  const page = (forms: Info['forms'], controls = 1, shape = 'h1:1 form:0 field:5+ table:0 dialog:0'): Info => ({
    links: [], api: [], search: false, forms, controls, shape,
  });
  const tier = (info: Info, visits = 5) => {
    const visited = urls.slice(0, visits);
    const structure = Object.fromEntries(visited.map((url, i) => [url, i === 0 ? info : page(i < 3 ? [search] : [])]));
    return turnTier({ visited, structure, templates: [], failed: [], unvisited: [] }, { key, pages: [key] }, 20);
  };
  assert.deepEqual(tier(page([search, ...local])), { tier: 'complex', maxTurns: 24 });
  assert.deepEqual(tier(page([search], 0)), { tier: 'simple', maxTurns: 10 }, '3/5쪽의 같은 서명은 공통 영역');
  assert.equal(tier(page([search], 0), 6).tier, 'complex', '3/6쪽의 서명은 60%에 못 미침');
  assert.equal(tier(page(local), 2).tier, 'simple', '방문 3쪽 미만');
  assert.equal(tier(page([search, local[0]])).tier, 'simple', '공통 입력을 빼면 5개 미만');
  assert.equal(tier(page(local, 1, 'h1:1 form:0 field:1-4 table:0 dialog:0')).tier, 'simple', '화면 골격에 필드 5+가 없음');
  assert.equal(tier(page(local, 1, '')).tier, 'normal', '수집 실패');
});

test('계산 안내: 유효한 입력을 복원하고 두 모드에서 같은 출력 전후 값을 읽는다', () => {
  assert.match(GUIDES.calc, /유효한 기준 입력을 복원한 뒤[\s\S]*모드 A와 B 각각에서 같은 옵션을[\s\S]*같은 출력의 실제 값 네 개/);
  assert.match(GUIDES.calc, /잘못된 입력이 남은 상태에서는 다른 조건을 비교하지 않습니다/);
  assert.match(GUIDES.calc, /화면 안내나 요구사항이 뒷받침하는 관계만 판정[\s\S]*report_issue[\s\S]*inference[\s\S]*출력을 읽지 못하면 미완료/);
});

test('snapshot 접기: 접두가 붙은 ref(f1e12)도 접는다', () => {
  const nav = ['  - navigation [ref=f1e2]:', ...[3, 4, 5, 6, 7].map(i => `    - link "L${i}" [ref=f1e${i}]`)];
  const sent = new Set<string>();
  collapseSeen(['- generic [ref=f1e1]:', ...nav].join('\n'), sent);
  assert.match(collapseSeen(['- generic [ref=f1e1]:', ...nav, '  - heading "새" [ref=f1e9]'].join('\n'), sent), /navigation \[ref=f1e2\] \(이 대화에서 이미 본 것과 같은 6줄/);
});

test('행동 결과: 같은 화면 안의 변화는 바뀐 요소만 주고, 다시 그려져 사라진 옛 ref는 지금 화면과 함께 알린다', async () => {
  let clicked = '', stale = '';
  await run('/rerender.html', [], [
    () => [{ name: 'snapshot', input: {} }],
    snap => [{ name: 'click', input: { ref: ref(snap, 'button "보기"') } }, { name: 'snapshot', input: { ref: ref(snap, 'paragraph') } }],
    out => { [clicked, stale] = out.split('지금 화면에 없는 ref'); return null; },
  ]);
  assert.match(clicked, /클릭함/);
  assert.match(clicked, /바뀐 부분[\s\S]*\+[\s\S]*heading "바뀐 화면"/, clicked);
  assert.match(clicked, /- 사라짐: heading "처음 화면"/, '사라진 요소도 알린다');
  assert.ok(!clicked.includes('link "실거래가"') && !clicked.includes('banner'), '바뀌지 않은 머리말은 보내지 않는다');
  assert.match(stale ?? '', /새 내용/, '옛 ref 오류에 지금 화면을 붙인다');
});

test('screenDiff: ref로 요소를 맞춰 새로 생긴·내용이 바뀐·사라진 요소만 고르고, 화면 대부분이 바뀌면 전체를 보내게 한다', () => {
  const page = (cart: number, toast: boolean, items: string[]) => ['- generic [ref=e1]:', '  - banner [ref=e2]:', `    - link "Cart (${cart})" [ref=e3]`,
    '  - main [ref=e4]:', '    - heading "상품" [ref=e5]', '    - list "목록" [ref=e6]:', ...items.map((x, i) => `      - listitem [ref=e${10 + i}]: ${x}`),
    '    - generic [ref=e7]:', '      - text: 합계', `      - text: ${cart * 10}원`, ...(toast ? ['    - status [ref=e8]:', '      - text: 담았습니다'] : [])].join('\n');
  const d = screenDiff(page(0, false, ['사과', '배']), page(1, true, ['사과']))!;
  assert.match(d, /\+ 새로 생김:\n  - status \[ref=e8\]:\n    - text: 담았습니다/, d);
  assert.match(d, /~ 바뀜: link "Cart \(0\)" \[ref=e3\]\n  → link "Cart \(1\)" \[ref=e3\]/, d);
  assert.match(d, /~ 바뀜: generic \[ref=e7\]: text: 합계 text: 0원\n  → generic \[ref=e7\]: text: 합계 text: 10원/, 'ref 없는 글자 줄의 변화는 그 요소의 변화로 본다');
  assert.match(d, /- 사라짐: listitem \[ref=e11\]: 배 \(list "목록" 안\)/, d);
  assert.ok(!d.includes('heading "상품"'), '바뀌지 않은 요소는 없다');
  assert.equal(screenDiff(page(0, false, ['사과']), page(0, false, ['사과'])), '');
  const other = page(0, false, ['사과']).replace(/ref=e(\d+)/g, (_, n) => `ref=f1e${n}`);
  assert.equal(screenDiff(page(0, false, ['사과']), other), undefined, '모든 ref가 바뀌면(다시 그려짐) 전체를 보낸다');
});

test('탐색 순서: 시작 페이지, 그다음 공통 레이아웃보다 입력칸이 많은 폼 페이지, 나머지는 발견 순서', () => {
  const o = 'http://x.test';
  const map = { templates: ['/', '/about', '/cart', '/login', '/signup'].map(p => ({ key: o + p, pages: [o + p] })), visited: [o + '/', o + '/about', o + '/cart', o + '/login', o + '/signup'],
    unvisited: [], failed: [], fields: { [o + '/']: 1, [o + '/about']: 1, [o + '/cart']: 1, [o + '/login']: 3, [o + '/signup']: 4 } };
  assert.deepEqual(templateOrder(map, o + '/').map(t => t.key.slice(o.length)), ['/', '/login', '/signup', '/about', '/cart']);
  assert.deepEqual(templateOrder({ ...map, fields: undefined }, o + '/').map(t => t.key.slice(o.length)), ['/', '/about', '/cart', '/login', '/signup'], '입력칸 정보가 없으면 발견 순서');
});

test('정책이 막은 앱 요청을 행동 결과에 알리고, restart로 대화 시작 상태(로그인 여부 포함)로 되돌린다', async () => {
  const policy = { origins: [origin], deny: ['logout'] };
  const outs: string[] = [];
  const send = scripted([
    () => [{ name: 'snapshot', input: {} }],
    snap => [{ name: 'fill', input: { ref: ref(snap, 'textbox "Email"'), value: 'a@b.c' } }, { name: 'click', input: { ref: ref(snap, 'button "Sign In"') } }],
    () => [{ name: 'snapshot', input: {} }],
    snap => [{ name: 'click', input: { ref: ref(snap, 'button "Sign Out"') } }, { name: 'click', input: { ref: ref(snap, 'button "Subscribe"') } }],
    out => { outs.push(out); return [{ name: 'restart', input: { url: origin + '/signin.html' } }, { name: 'snapshot', input: {} }]; },
    out => { outs.push(out); return [{ name: 'pin', input: { ref: ref(out, 'textbox "Email"'), group: false } }]; },
    out => { outs.push(out); return null; },
  ]);
  await explore({ browser: browser!, policy, startUrl: origin + '/signin.html', requirements: [], send, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 10 });
  assert.match(outs[0], /테스트 정책이 막은 앱 요청\(앱 결함 아님\): POST \/api\/logout \(앱 설정의 금지 주소\)/, outs[0]);
  assert.match(outs[0], /POST \/api\/subscribe \(쓰기 차단\)/, outs[0]);
  assert.ok(!posts.some(p => p.includes('/api/')), posts.join(', '));
  // 되돌린 뒤에는 로그인 전 폼이 다시 보이고, 새로 열어도 있는 대상이라 pin된다.
  assert.match(outs[1], /처음 상태로 되돌리고 이동함/);
  assert.match(outs[1], /textbox "Email"/);
  assert.match(outs[2], /^T1 = /m, outs[2]);

  // 로그인 상태로 시작한 대화는 restart 뒤에도 로그인 상태다.
  const state = { cookies: [], origins: [{ origin, localStorage: [{ name: 'user', value: 'demo' }] }] };
  const seen: string[] = [];
  const send2 = scripted([
    () => [{ name: 'restart', input: { url: origin + '/signin.html' } }, { name: 'snapshot', input: {} }],
    out => { seen.push(out); return null; },
  ]);
  await explore({ browser: browser!, policy, startUrl: origin + '/signin.html', requirements: [], send: send2, model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 5, storageState: state });
  assert.match(seen[0], /Already Signed In/, seen[0]);
});

test('첫 메시지: 공통 머리말 기능은 시작 페이지 대화가 맡고, 본문 폼이 있는 종류에는 form 안내를 처음부터 준다', () => {
  const home = { key: 'http://a.test/', pages: ['http://a.test/'] }, join = { key: 'http://a.test/join', pages: ['http://a.test/join'] };
  const form = (layout: boolean) => ({ links: [], search: false, shape: '', api: [], forms: [{ action: '', method: 'post', submit: '가입', layout, fields: [] }] });
  const map = { templates: [home, join], structure: { 'http://a.test/': form(true), 'http://a.test/join': form(false) } } as never;
  const task = { policy: { origins: ['http://a.test'], allowWrites: false } as never, startUrl: 'http://a.test/', requirements: [] };
  const msg = (template: typeof home) => taskMessage(task, { map, template: template as never, url: template.key, nextScenario: 1, nextFeature: 1 });
  assert.match(msg(home), /이 대화\(시작 페이지\)가 맡습니다/);
  assert.ok(!msg(home).includes(GUIDES.form), '머리말·꼬리말 폼만 있는 종류에는 붙이지 않는다');
  assert.match(msg(join), /시작 페이지 대화가 맡습니다/);
  assert.ok(msg(join).includes(GUIDES.form));
  const confirm = taskMessage(task, { map, template: join as never, url: join.key, nextScenario: 1, nextFeature: 1,
    confirm: { observations: [{ page: join.key, note: '결과가 맞지 않음' }], planned: [] } });
  assert.match(confirm, /관찰 확인 대화[^]*보고마다[^]*replay_report[^]*pin[^]*add_scenarios/);
});

const contrastFixtures = [
  { path: '/greeting-preview.html', field: 'textbox "받는 사람"', button: 'button "미리 보기"', region: 'region "인사말 결과"',
    normal: { value: '민서', output: '환영 문구: 반갑습니다, 민서님!' }, variant: { value: '', output: '환영 문구: 반갑습니다, 방문자님!' } },
  { path: '/print-number.html', field: 'spinbutton "시작 번호"', button: 'button "번호 생성"', region: 'region "발급 정보"',
    normal: { value: '7', output: '인쇄 번호 007' }, variant: { value: '0', output: '인쇄 번호 001' }, expected: '인쇄 번호 000' },
];

for (const { path, field, button, region, normal, variant, expected } of contrastFixtures) {
  test(`${path}: 정상 입력과 한 조건을 바꾼 입력의 같은 출력을 읽는다`, async () => {
    const submitValue = (value: string) => (_: string, all: string[]) => [
      { name: 'fill', input: { ref: ref(recent(all), field), value } },
      { name: 'click', input: { ref: ref(recent(all), button) } },
    ];
    const readOutput: Step = (_, all) => [{ name: 'snapshot', input: { ref: ref(recent(all), region) } }];
    const basis = { kind: 'compare', detail: `입력 ${normal.value} → ${normal.output}, 입력 ${variant.value} → ${variant.output}` };
    const note = '0을 입력했지만 생성된 번호가 1로 표시됨';
    const r = await run(path, [], [
      () => [{ name: 'snapshot', input: {} }],
      submitValue(normal.value),
      readOutput,
      (out, all) => {
        assert.ok(out.includes(normal.output), out);
        return submitValue(variant.value)(out, all);
      },
      readOutput,
      out => {
        assert.ok(out.includes(variant.output), out);
        assert.ok(!out.includes(normal.output), out);
        return expected ? [
          { name: 'report_issue', input: { note, quote: normal.output, expected, basis } },
          { name: 'report_issue', input: { note, quote: variant.output, expected, basis } },
        ] : null;
      },
      out => {
        assert.match(out, /지금 화면에 없는 글자입니다/);
        assert.match(out, /보고했습니다\(1건째\)/);
        return [{ name: 'snapshot', input: {} }];
      },
    ]);
    assert.equal(r.stop, 'no_submit', r.detail ?? '');
    assert.equal(r.plan, undefined);
    assert.equal(r.observations.length, expected ? 1 : 0);
    if (!expected) return;
    const progress = lastText(r.send.seen[7]);
    assert.match(progress, /\[진행\] 행동 7\/20 · 받아 둔 시나리오 0개 · 보고한 이상 1건/);
    assert.doesNotMatch(progress, /아직 받아 둔 시나리오가 없습니다/);
    const [issue] = r.observations;
    assert.equal(issue.note, note);
    assert.equal(issue.evidence!.url, origin + path);
    assert.equal(issue.evidence!.quote, variant.output);
    assert.ok(issue.evidence!.excerpt?.includes(variant.output));
    assert.equal(issue.evidence!.expected, expected);
    assert.deepEqual(issue.evidence!.basis, basis);
    assert.deepEqual(issue.evidence!.steps?.slice(1).map(s => [s.op, 'value' in s ? s.value : undefined]),
      [['fill', normal.value], ['click', undefined], ['fill', variant.value], ['click', undefined]]);
  });
}

test('report_issue: 받은 화면에 있는 글자를 인용하면 URL·인용·스크린샷 근거와 함께 버그 후보 관찰로 남고, 없는 글자는 거부한다', async () => {
  let out = '';
  const issue = { note: '담긴 상품이 있는데 개수가 0으로 보임', quote: '장바구니 (0)', expected: '장바구니에 담긴 상품 수를 표시한다.',
    basis: { kind: 'inference', detail: '카운터는 담긴 항목을 나타낸다.' } };
  const r = await run('/list.html', [], [
    () => [{ name: 'snapshot', input: {} }],
    // 기대 동작과 근거가 도구의 필수 입력이 됐으므로 화면 인용 오류도 나머지 입력을 갖춘 채 확인한다.
    () => [{ name: 'report_issue', input: issue },
      { name: 'report_issue', input: { ...issue, note: '없는 문구', quote: '화면에 없는 글자' } },
      { name: 'report_issue', input: { note: '기대 생략', quote: issue.quote } },
      { name: 'report_issue', input: { ...issue, basis: { kind: 'invalid', detail: '알 수 없는 근거' } } }],
    o => { out = o; return [{ name: 'submit_plan', input: { scenarios: [], unplanned: [], observations: [{ page: origin + '/list.html', note: issue.note }] } satisfies Draft }]; },
  ]);
  assert.match(out, /보고했습니다\(1건째\)/);
  assert.match(out, /지금 화면에 없는 글자입니다/);
  const issues = r.plan!.observations.filter(x => x.evidence);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].kind, 'bug');
  assert.equal(issues[0].evidence!.quote, '장바구니 (0)');
  assert.equal(issues[0].evidence!.url, origin + '/list.html');
  assert.deepEqual(r.plan!.observations, r.observations);
  assert.equal(r.observations.length, 1, '같은 메모의 즉시 보고 근거를 보존한다');
  assert.equal(issues[0].evidence!.expected, issue.expected);
  assert.deepEqual(issues[0].evidence!.basis, issue.basis);
  assert.ok(issues[0].evidence!.shotError, '저장 경로가 없을 때도 사진 상태를 남긴다');
});

test('report_issue: 계획 없이 끝나도 전체 행동과 당시 근거를 남기고 비밀번호를 가린다', async () => {
  const url = origin + '/test-preferences';
  const reviewUrl = origin + '/review-preferences';
  const runs = fileURLToPath(new URL('../runs/', import.meta.url));
  mkdirSync(runs, { recursive: true });
  const outDir = mkdtempSync(join(runs, 'test-issue-'));
  const secrets = ['example-password', 'example-confirmation'];
  const issue = { note: '편집 모드를 선택했지만 저장 결과는 읽기 전용으로 표시됨', quote: '저장 결과:   읽기 전용', expected: '저장 결과에 편집 모드가 표시된다.',
    basis: { kind: 'compare', detail: '저장 전에는 이전 모드: 편집, 저장 뒤에는 저장 결과: 읽기 전용' } };
  const rejected = ['저장하기 전 안내', '이전 모드: 편집', 'POST /api/preferences', secrets[0], secrets[1]];
  let afterSave = '', reports = '';
  const r = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: url, requirements: [], maxPages: 1,
    model: 'claude-opus-5-5', budget: new Budget(1), maxTurns: 12, outDir, send: scripted([
      () => [{ name: 'navigate', input: { url: 'http://[' } }, { name: 'viewport', input: { size: 'mobile' } },
        { name: 'restart', input: { url } }, { name: 'snapshot', input: {} }],
      (_, all) => [{ name: 'fill', input: { ref: ref(recent(all), 'searchbox "접근 코드"'), value: secrets[0] } },
        { name: 'fill', input: { ref: ref(recent(all), 'textbox "비밀번호 확인"'), value: secrets[1] } },
        { name: 'press', input: { key: 'KeyX' } },
        { name: 'fill', input: { ref: ref(recent(all), 'textbox "표시 이름"'), value: '팀 계정' } },
        { name: 'select', input: { ref: ref(recent(all), 'combobox "모드"'), value: '편집' } },
        { name: 'click', input: { ref: ref(recent(all), 'button "설정 저장"') } }],
      out => {
        afterSave = out;
        return [...rejected.map(quote => ({ name: 'report_issue', input: { ...issue, quote } })),
          { name: 'report_issue', input: issue }, { name: 'screenshot', input: {} }, { name: 'press', input: { key: 'Tab' } }];
      },
      out => {
        reports = out;
        return [{ name: 'report_issue', input: { ...issue, note: '다른 시점의 관찰', quote: '팀 계정' } },
          { name: 'navigate', input: { url: reviewUrl } }];
      },
      () => [{ name: 'report_issue', input: { ...issue, note: '검토 페이지에도 설정이 빠짐', quote: '검토 결과: 저장 누락' } }],
    ]) });
  assert.equal(r.stop, 'no_submit');
  assert.equal(r.plan, undefined);
  for (const text of rejected.slice(0, 3)) assert.ok(afterSave.includes(text), `${text}\n${afterSave}`);
  assert.ok(secrets.every(secret => !afterSave.includes(secret)), '행동 결과에서도 비밀번호를 가린다');
  assert.equal(reports.match(/지금 화면에 없는 글자입니다/g)?.length, rejected.length);
  assert.match(reports, /보고했습니다\(1건째\)[^]*#FF00FF.*하네스.*비밀번호/);
  const screenshotOutput = r.turns.flatMap(t => t.request.messages).flatMap(m => typeof m.content === 'string' ? [] : m.content)
    .find(b => b.type === 'tool_result' && Array.isArray(b.content) && b.content.some(c => c.type === 'image'));
  assert.match(JSON.stringify(screenshotOutput) ?? '', /#FF00FF.*하네스.*비밀번호/);
  assert.equal(r.observations.length, 3);
  const [first, second, third] = r.observations.map(o => o.evidence!);
  assert.equal(first.expected, issue.expected);
  assert.equal(first.quote, '저장 결과: 읽기 전용');
  assert.match(first.excerpt!, /저장 결과 영역[^]*저장 결과: 읽기 전용/);
  assert.ok(first.excerpt!.length <= 400);
  assert.equal(second.quote, '팀 계정');
  assert.match(second.excerpt!, /textbox "표시 이름".*팀 계정/);
  assert.deepEqual(first.basis, issue.basis);
  assert.deepEqual(first.steps!.map(s => s.op), ['navigate', 'navigate', 'viewport', 'restart', 'fill', 'fill', 'press', 'fill', 'select', 'click']);
  assert.deepEqual(first.steps![1], { op: 'navigate', uncertain: true });
  const restart = first.steps![3];
  assert.ok(!restart.uncertain);
  assert.match(restart.note!, /서버 상태/);
  assert.deepEqual(first.steps!.slice(4), [
    { op: 'fill', target: '••••', value: '••••', url },
    { op: 'fill', target: '••••', value: '••••', url },
    { op: 'press', target: '••••', value: '••••', url },
    { op: 'fill', target: '표시 이름', targetRole: 'textbox', targetSpec: { role: 'textbox', name: '^표시 이름$' }, value: '팀 계정', url },
    { op: 'select', target: '모드', targetRole: 'combobox', targetSpec: { role: 'combobox', name: '^모드$' }, value: '편집', url },
    { op: 'click', target: '설정 저장', targetRole: 'button', targetSpec: { role: 'button', name: '^설정 저장$' }, url },
  ]);
  assert.deepEqual(second.steps, [...first.steps!, {
    op: 'press', target: '설정 저장', targetRole: 'button', targetSpec: { role: 'button', name: '^설정 저장$' }, value: 'Tab', url,
  }]);
  assert.equal(third.url, reviewUrl);
  assert.deepEqual(third.steps, [...second.steps!, { op: 'navigate', url: reviewUrl }]);
  assert.ok(secrets.every(secret => !JSON.stringify(r.observations).includes(secret)));
  assert.ok(first.shot && existsSync(join(outDir, first.shot)));
});

test('제출이 거부되고 남은 시나리오가 없어도 계획에 적은 관찰은 남긴다', async () => {
  const observations = [{ page: origin + '/list.html', note: '일부 항목에 별도 안내가 보임' }];
  const draft = { scenarios: [], unplanned: [] } satisfies Draft;
  const r = await run('/list.html', [{ id: 'R1', text: '담은 항목을 볼 수 있다' }], [
    () => [{ name: 'submit_plan', input: { ...draft, observations, withdraw: ['S9'] } }],
    last => {
      assert.match(last, /withdraw는 받아 둔 시나리오 ID만/);
      return [{ name: 'submit_plan', input: draft }];
    },
  ]);
  assert.equal(r.plan, undefined);
  assert.deepEqual(r.observations, observations);
});


test('P1·P2·P5·P7: 가짜 모델로 즉시 보고부터 확인 검사 실행·재현·보고서까지 검증한다', async () => {
  const requirement = { id: 'R1', text: '계산 버튼을 누르면 결과 영역에 숫자 4를 표시한다.' };
  const source = { kind: 'requirement' as const, id: requirement.id, quote: requirement.text };
  const dir = mkdtempSync(fileURLToPath(new URL('../runs/test-step14-', import.meta.url)));
  const scripts = new Map<string, Send>();
  const draftIds = new Map<string, string>();
  const policy = { origins: [origin] };
  const send: Send = async req => {
    const content = req.messages[0].content;
    const prompt = typeof content === 'string' ? content : content.find(b => b.type === 'text')?.text ?? '';
    if (req.tools?.some(t => 'name' in t && t.name === 'classify')) {
      const checkId = prompt.match(/실패한 항목 (S\d+\.C1)/)![1];
      return scripted([() => [{ name: 'classify', input: { class: 'app_defect_candidate', reason: '계산 결과 불일치',
        quotes: [{ file: 'evidence/' + checkId + '.aria.txt', text: '출고 견적 [합계]' }] } }]])(req);
    }
    const confirming = prompt.includes('이 대화는 관찰 확인 대화입니다');
    const broken = prompt.split('\n')[0].includes('/quote-dispatch');
    const page = origin + (broken ? '/quote-dispatch' : '/quote-inbound');
    const target = broken ? '출고 견적 [합계]' : '입고 비용';
    const button = broken ? '출고 비용 계산' : '입고 비용 적용';
    const key = page + ':' + confirming;
    if (!scripts.has(key)) {
      const id = prompt.match(/시나리오 (S\d+)부터/)![1];
      const feature = prompt.match(/기능 (F\d+)부터/)![1];
      const plans = { scenarios: [], unplanned: [] };
      const click: Step = snap => [{ name: 'click', input: { ref: ref(snap, 'button "' + button + '"') } }];
      const issue = { note: '계산 뒤 결과 숫자 확인', quote: broken ? '[합계]' : '입고 결과 4', expected: requirement.text,
        basis: { kind: 'requirement', detail: requirement.id, requirementId: requirement.id, quote: requirement.text } };
      if (!confirming) {
        scripts.set(key, scripted([
          () => [{ name: 'snapshot', input: {} }], click, () => [{ name: 'snapshot', input: {} }],
          snap => [{ name: 'report_issue', input: { ...issue, ...(broken ? {} : {
            measurement: { targetRef: ref(snap, 'region "' + target + '"'), read: 'text', op: 'equals', expected: '4', pick: '(\\d+)' },
          }) } }],
          (last, all) => {
            assert.match(last, /관찰 ID/);
            return broken ? [{ name: 'report_issue', input: { ...issue, note: '배송 수단 안내 확인', quote: '배송 수단 미정',
              measurement: { targetRef: ref(all.at(-2)!, 'region "' + target + '"'), read: 'text', op: 'equals', expected: '4', pick: '(\\d+)' } } }] :
              [{ name: 'submit_plan', input: plans }];
          }, () => [{ name: 'submit_plan', input: plans }],
        ]));
      } else {
        assert.match(prompt, /원래 시작 URL[^\n]*pin[^\n]*add_scenarios/);
        assert.match(prompt, /"observationId":"O-.*"login":"anonymous".*"viewport":.*"op":"click"/);
        assert.match(prompt, new RegExp(button));
        draftIds.set(page, id);
        let action = '';
        const draft = (t: string): Draft => ({
          scenarios: [{ id, title: target, start: { url: page }, covers: ['R1'], steps: [{ id: id + '.A1', op: 'click', target: action }],
            checks: [{ id: id + '.C1', after: id + '.A1', target: t, read: 'text', op: 'equals', expected: '4', pick: '(\\d+)', source }] }],
          unplanned: [],
        });
        scripts.set(key, scripted([
          () => [{ name: 'navigate', input: { url: page } }, { name: 'snapshot', input: {} }],
          snap => [{ name: 'pin', input: { ref: ref(snap, 'button "' + button + '"'), group: false } }],
          (last, all) => { action = last.match(/T\d+/)![0]; return click(all.at(-2)!, all); },
          () => [{ name: 'snapshot', input: {} }],
          snap => [{ name: 'pin', input: { ref: ref(snap, 'region "' + target + '"'), group: false } }],
          last => {
            const proposal = draft(last.match(/T\d+/)![0]);
            if (!broken) return [{ name: 'add_scenarios', input: proposal }];
            return [
              { name: 'add_scenarios', input: { ...proposal, scenarios: [{ ...proposal.scenarios[0], id: 'S1' }] } },
              { name: 'add_scenarios', input: { ...proposal, scenarios: proposal.scenarios.map(s => ({
                ...s, checks: s.checks.map(c => ({ ...c, target: 'T99999' })),
              })) } },
              { name: 'add_scenarios', input: proposal },
            ];
          },
          last => {
            assert.match(last, /받아 두었습니다/);
            if (!broken) return null;
            assert.match(last, /번호 구간|안에서 쓰세요/);
            assert.match(last, /T99999/);
            return [{ name: 'submit_plan', input: { ...plans, features: [{ id: feature, name: '배송 예정일', page }],
              unplanned: [{ requirement: feature, reason: '예정일의 기준이 없음' }] } }];
          },
        ]));
      }
    }
    return scripts.get(key)!(req);
  };
  const result = await explore({ browser: browser!, policy, startUrl: origin + '/quote-dispatch', requirements: [requirement],
    send, model: 'claude-opus-5-5', observationModel: 'claude-sonnet-5-5', confirmObservations: true,
    concurrency: 2, budget: new Budget(10), maxTurns: 20, pagesPerTemplate: 1, outDir: dir });
  const plan = result.plan;
  assert.ok(plan, JSON.stringify(result.conversations));
  assert.deepEqual(validatePlan(plan, [origin]), []);
  assert.equal(draftIds.size, 2);
  assert.deepEqual(new Set(plan.scenarios.map(s => s.id)), new Set(draftIds.values()));
  assert.equal(new Set(Object.keys(plan.targets)).size, 4);
  assert.equal(plan.features[0].id, plan.unplanned[0].requirement);
  assert.equal(result.conversations.filter(c => c.confirm && c.planned && c.maxTurns === 10).length, 2);
  assert.equal(new Set(result.observations.map(o => o.observationId)).size, 3);
  writeFileSync(join(dir, 'explore.json'), JSON.stringify({ conversations: result.conversations }));
  writeFileSync(join(dir, 'plan.json'), JSON.stringify(plan));
  const run = await runPlan({ plan, policy, runDir: join(dir, 'run'), timeoutMs: 3000 });
  assert.deepEqual(run.problems, []);
  const judgment = await judge({ plan, run, send, model: 'claude-sonnet-5-5', budget: new Budget(1), reproduceDir: join(dir, 'repro'), timeoutMs: 3000 });
  const report = buildReport(dir);
  assert.equal(report.levels.confirmed_bug, 1);
  assert.equal(report.levels.passed, 1);
  assert.equal(report.levels.needs_evidence_review, 2, '일치한 결함 관찰만 별도 집계에서 빠진다');
  assert.equal(report.bugs[0].reproduction?.result, 'reproduced');
  const defect = report.observations.find(o => o.page.endsWith('/quote-dispatch') && o.note.startsWith('계산'));
  const unrelated = report.observations.find(o => o.note.startsWith('배송'));
  const normal = report.observations.find(o => o.page.endsWith('/quote-inbound'));
  assert.deepEqual(report.bugs[0].observationIds, [defect?.observationId]);
  assert.ok(!defect?.held);
  assert.equal(unrelated?.outcome?.reason, '관련 버그 없음');
  assert.equal(unrelated?.evidence?.measurement?.quoteInTarget, false);
  assert.equal(unrelated?.held, true);
  assert.match(normal?.outcome?.reason ?? '', /관련 검사에서 위반 없음/);

  // 형제 URL의 관측은 그 검사 자체의 판정을 바꾸지 않고 원관찰과도 합치지 않는다.
  run.scenarios.find(s => s.id === report.bugs[0].scenario)!.checks[0].url = origin + '/quote-inbound';
  writeFileSync(join(dir, 'run', 'results.json'), JSON.stringify(run));
  const wrongPage = buildReport(dir);
  assert.equal(wrongPage.levels.confirmed_bug, 1);
  assert.equal(wrongPage.observations.find(o => o.observationId === defect?.observationId)?.held, true);
  const candidate = { ...judgment.verdicts.find(v => v.id === report.bugs[0].id)! };
  await reproduce({ run, verdicts: [candidate], runDir: join(dir, 'repro-other-page'), timeoutMs: 3000 });
  assert.equal(candidate.reproduction, 'reproduction_inconclusive');
  assert.match(candidate.reproductionDetail ?? '', /읽기 URL/);
});

for (const [label, invalidId, extraRequirement] of [
  ['미선언 기능', 'F999', false],
  ['실행 요청에 없는 요구사항', 'R99', true],
  ['다른 대화가 사용한 대상 ID', 'T1', false],
] as const) test(`확인 대화 계약 위반(${label}): 다른 대화의 검사는 실행한다`, async () => {
  const requirement = { id: 'R1', text: '정산 결과에 숫자 4를 표시한다.' };
  const unknown = { requirement: invalidId, reason: '확인하지 못함' };
  const reusedTarget = invalidId.startsWith('T');
  const contractError = reusedTarget ? /대상 T1: 다른 대화의 계획이 이미 쓰는 ID/ : new RegExp(`unknown requirement or feature "${invalidId}"`);
  const question = '입고 정산은 어떤 날짜를 기준으로 하나요?';
  const agent: typeof runAgent = async ({ user, tools }) => {
    const prompt = String(user);
    const confirming = prompt.includes('이 대화는 관찰 확인 대화입니다');
    const outgoing = prompt.split('\n')[0].includes('/check-outgoing');
    const feature = prompt.match(/기능 (F\d+)부터/)![1];
    const tool = (name: string, args: object) => tools.find(t => t.def.name === name)!.run(args as never);
    const finish = (result?: unknown) => ({ stop: result ? 'done' as const : 'no_submit' as const, result, turns: [], messages: [] });
    const snap = confirming
      ? await tool('replay_report', { observationId: prompt.match(/"observationId":"([^"]+)"/)![1] })
      : await tool('snapshot', {});
    const targetRef = ref(snap.text, 'region "정산 결과"');
    if (outgoing && !confirming) {
      const report = await tool('report_issue', { note: '정산 숫자가 다름', quote: '계산 완료', expected: '정산 결과 4',
        basis: { kind: 'requirement', detail: requirement.id, requirementId: requirement.id, quote: requirement.text },
        measurement: { targetRef, read: 'text', op: 'equals', expected: '4', pick: '(\\d+)' } });
      assert.ok(!report.isError, report.text);
      const submitted = await tool('submit_plan', { scenarios: [], features: [{ id: feature, name: '출고 내역', page: origin + '/check-outgoing' }],
        unplanned: [{ requirement: feature, reason: '출고 내역의 기준을 확인하지 못함' }] });
      assert.ok(submitted.done, submitted.text);
      return finish(submitted.done);
    }
    const pin = await tool('pin', { ref: targetRef, group: false });
    assert.ok(!pin.isError, pin.text);
    const id = prompt.match(/시나리오 (S\d+)부터/)![1];
    const url = origin + (outgoing ? '/check-outgoing' : '/check-stock');
    const draft: Draft = { scenarios: [{ id, title: '정산 결과', start: { url }, covers: [requirement.id], steps: [],
      checks: [{ id: `${id}.C1`, after: 'start', target: pin.text.match(/T\d+/)![0],
        read: 'text', op: 'equals', expected: '4', pick: '(\\d+)', source: { kind: 'requirement', id: requirement.id, quote: requirement.text } }] }], unplanned: [] };
    if (!confirming) {
      const added = await tool('add_scenarios', draft);
      assert.ok(!added.isError, added.text);
      const asked = await tool('ask_user', { question, options: ['입고일', '정산일'], feature });
      assert.ok(!asked.isError, asked.text);
      return finish();
    }
    if (!reusedTarget) {
      const rejected = await tool('submit_plan', { ...draft, unplanned: [unknown] });
      assert.ok(rejected.isError);
      assert.match(rejected.text, contractError);
    }
    const submitted = await tool('submit_plan', draft);
    assert.ok(submitted.done, submitted.text);
    const plan = submitted.done as Plan;
    // 제출 계약 검사 뒤 계획이 어긋났을 때 최종 방어가 동작하는지 확인한다.
    if (reusedTarget) {
      const check = plan.scenarios[0].checks[0];
      plan.targets = { T1: plan.targets[check.target!] };
      check.target = 'T1';
      return finish(plan);
    }
    return finish({ ...plan, unplanned: [unknown],
      requirements: extraRequirement ? [...plan.requirements, { id: invalidId, text: '이전 실행의 요구사항' }] : plan.requirements });
  };
  const policy = { origins: [origin] };
  const result = await explore({ browser: browser!, policy, startUrl: origin + '/check-stock', requirements: [requirement],
    send: async () => assert.fail('모델 호출 없음'), agent, model: 'fake', observationModel: 'fake', confirmObservations: true,
    budget: new Budget(1), maxTurns: 20, pagesPerTemplate: 1 });
  const confirmation = result.conversations.find(c => c.confirm);
  assert.equal(confirmation?.planned, false);
  assert.equal(confirmation?.stop, 'error');
  assert.match(confirmation?.detail ?? '', contractError);
  const observation = result.observations.find(o => o.note === '정산 숫자가 다름');
  assert.ok(observation?.evidence);
  assert.match(observation.confirmationNote ?? '', contractError);
  assert.deepEqual(result.plan?.scenarios.map(s => s.start.url), [origin + '/check-stock']);
  assert.ok(result.plan?.features.some(f => f.id === 'F1' && f.name === '출고 내역'));
  assert.deepEqual(result.plan?.questions.map(q => [q.question, q.feature]), [[question, undefined]]);
  const dir = mkdtempSync(fileURLToPath(new URL('../runs/test-step12-', import.meta.url)));
  const run = await runPlan({ plan: result.plan!, policy, runDir: join(dir, 'run'), timeoutMs: 1500 });
  assert.deepEqual(run.problems, []);
  assert.deepEqual(run.scenarios.flatMap(s => s.checks).map(c => c.actual), ['4']);
});

test('즉시 보고 A안: 단일 템플릿, 옵션 해제, 예산 소진에서 원관찰과 미시도 사유를 저장한다', async () => {
  for (const [path, enabled, stop, reason] of [
    ['/check-one', true, 'no_submit', '단일 템플릿'],
    ['/check-stock', false, 'no_submit', '옵션 꺼짐'],
    ['/check-stock', true, 'budget', '예산 소진'],
  ] as const) {
    const agent: typeof runAgent = async ({ tools, user }) => {
      assert.ok(!String(user).includes('이 대화는 관찰 확인 대화입니다'));
      const out = await tools.find(t => t.def.name === 'report_issue')!.run({ note: '결과 기준 확인', quote: '계산 완료', expected: '현재 모드의 결과',
        basis: { kind: 'inference', detail: '결과를 표시할 것으로 보임' } });
      assert.ok(!out.isError, out.text);
      return { stop, turns: [], messages: [] };
    };
    const result = await explore({ browser: browser!, policy: { origins: [origin] }, startUrl: origin + path, requirements: [],
      send: async () => assert.fail('모델 호출 없음'), agent, model: 'fake', observationModel: 'fake', confirmObservations: enabled,
      budget: new Budget(1), maxTurns: 10, maxPages: 2 });
    assert.ok(result.observations.length > 0);
    assert.ok(result.observations.every(o => o.observationId && o.confirmationNote?.includes(reason)));
  }
});
