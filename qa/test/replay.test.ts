import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { Budget, type Send } from '../src/agent.ts';
import { codexConversation } from '../src/codex-cli.ts';
import { MOBILE, openContext } from '../src/browser.ts';
import { explore, exploreTools } from '../src/explore.ts';
import type { Observation, ObservationStep } from '../src/plan.ts';
import { buildReport } from '../src/report.ts';
import { runPlan } from '../src/run.ts';
import { judge } from '../src/triage.ts';

let browser: Browser;
let origin: string;
let saves = 0;
const runs = fileURLToPath(new URL('../runs/', import.meta.url));
const visits = new Map<string, number>();
const server = createServer((req, res) => {
  if (req.url === '/save' && req.method === 'POST') { saves++; res.end('저장'); return; }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  if (req.url === '/companion') { res.end('<h1>도움말</h1>'); return; }
  if (req.url?.startsWith('/flow')) {
    visits.set(req.url, (visits.get(req.url) ?? 0) + 1);
    const offset = req.url.endsWith('/broken') ? 1 : 0;
    if (req.url.startsWith('/flow/structured/')) {
      const button = offset ? '다음 단계' : '검토';
      const count = visits.get(req.url)!;
      const controls = `<label>신청 인원 <input id="people"></label>
        <div><p>수량 설정</p><button id="quantity">${offset ? count : `보관함 (${count})`}</button></div>
        <div><p>임시 표시</p><button id="icon"><svg aria-hidden="true" width="12" height="12"></svg></button></div>
        <button id="next">${button}</button>`;
      const cards = offset
        ? `<section aria-label="첫 번째 신청"><button id="wrong">${button}</button></section><section aria-label="본 신청">${controls}</section>`
        : `<ul><li><fieldset><legend>본 신청</legend>${controls}</fieldset></li>
            <li><fieldset><legend>다른 신청</legend><button id="wrong">${button}</button></fieldset></li></ul>`;
      res.end(`<main><h1>인원 접수</h1><div id="entry">${cards}</div>
        <section aria-label="접수 결과" hidden><p></p><p id="actions"></p></section>
        <a href="/companion">도움말</a></main>
        <script>
          let count = ${count}, icon = false;
          const result = document.querySelector('main > section');
          document.querySelector('#quantity').onclick = e => {
            count++;
            e.currentTarget.textContent = ${offset ? 'count' : "'보관함 (' + count + ')'"};
          };
          document.querySelector('#icon').onclick = () => { icon = true; };
          document.querySelector('#wrong').onclick = () => { document.body.dataset.wrong = 'yes'; };
          document.querySelector('#next').onclick = () => {
            if (!icon || count !== ${count} + 1) return;
            result.querySelector('p').textContent = '접수 인원 ' + (Number(document.querySelector('#people').value) + ${offset});
            document.querySelector('#actions').textContent = '초기 수량 ${count}, 변경 수량 ' + count + ', 아이콘 선택';
            result.hidden = false;
            document.querySelector('#entry').remove();
          };
        </script>`);
      return;
    }
    res.end(`<main><h1>인원 접수</h1>
      <div id="entry"><label>신청 인원 <input id="people"></label>
      <button id="next">다음 단계</button></div>
      <section aria-label="접수 결과" hidden><p></p></section>
      <a href="/companion">도움말</a></main>
      <script>document.querySelector('#next').onclick = () => {
        const result = document.querySelector('section');
        result.querySelector('p').textContent = '접수 인원 ' + (Number(document.querySelector('#people').value) + ${offset});
        result.hidden = false;
        document.querySelector('#entry').hidden = true;
      };</script>`);
    return;
  }
  if (req.url === '/busy') {
    res.end('<h1>진행 중</h1><button>저장</button><p>0</p><script>setInterval(() => document.querySelector("p").textContent++, 50)</script>');
    return;
  }
  res.end(`<main><h1>작업 화면</h1>
    <button onclick="document.body.dataset.wrong='1'">같은 버튼</button>
    <button onclick="document.body.dataset.wrong='2'">같은 버튼</button>
    <button autofocus onclick="document.body.dataset.wrong='키'">다른 버튼</button>
    <button>원래 버튼</button>
    <input type="password" aria-label="인증 암호" value="fixture-secret">
    <div><p>발송 설정</p><input type="checkbox" id="toggle"></div>
    <div><p>구독 설정</p><input type="checkbox" id="other"></div>
    <div><p>사용자 입력</p><textarea id="echo" aria-label="이전에 입력한 문자열">이전에 입력한 문자열</textarea></div>
    <button onclick="fetch('/save', {method:'POST'}).catch(() => {})">보관</button>
    <button onclick="new WebSocket(location.origin.replace('http','ws') + '/socket')">연결</button>
    <button onclick="document.body.dataset.wrong='본문'">동명 저장</button>
    <iframe srcdoc="<button onclick=&quot;this.textContent='프레임 저장됨'&quot;>동명 저장</button>"></iframe>
    <p id="state"></p><script>document.querySelector('#state').textContent =
      (document.cookie.includes('session=original') ? '원래 로그인' : '로그인 없음') + ' ' + innerWidth;</script>
    </main>`);
});

before(async () => {
  mkdirSync(runs, { recursive: true });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await new Promise<void>(resolve => server.close(() => resolve()));
});

const hit = (op: 'fill' | 'click', targetRole: string, target: string, value?: string) =>
  ({ op, targetRole, target, value, url: origin + '/work' });

async function replayFixture(t: TestContext, tail: ObservationStep[], authenticated = false, allowWrites = false, deny?: string[]) {
  const url = origin + '/work';
  const storageState = authenticated ? {
    cookies: [{ name: 'session', value: 'original', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' as const }],
    origins: [],
  } : undefined;
  const policy = { origins: [origin], allowWrites, deny };
  const { context, violations, blocked } = await openContext(browser, policy);
  t.after(() => context.close());
  const page = await context.newPage();
  await page.setViewportSize({ width: 1111, height: 666 });
  await page.goto(url);
  assert.equal(await page.locator('#state').textContent(), '로그인 없음 1111');
  const observation: Observation = {
    page: url, note: '관찰', observationId: 'O-fixture',
    occurrence: { conversationId: 'D1', url, login: authenticated ? 'authenticated' : 'anonymous',
      viewport: authenticated ? MOBILE : { width: 1280, height: 720 } },
    evidence: { url, quote: '작업 화면', steps: [{ op: 'navigate', url }, ...tail] },
  };
  const task = { startUrl: url, policy, requirements: [], storageState };
  const general = exploreTools(page, task, violations);
  const tools = exploreTools(page, task, violations, undefined, undefined, {}, [], undefined,
    { id: 'D2', confirm: { observations: [observation], planned: [] }, blocked });
  const replay = tools.find(t => t.def.name === 'replay_report');
  assert.ok(replay, '확인 대화에 replay_report가 있어야 한다');
  return { page, tools, general, run: (observationId = 'O-fixture') => replay.run({ observationId }) };
}

test('P1·P7: 기록된 이름이 현재 화면에 여럿이면 누르지 않으며 일반 탐색은 read_guide를 유지한다', async t => {
  const { page, run, tools, general } = await replayFixture(t, [hit('click', 'button', '같은 버튼')]);
  assert.ok(general.some(t => t.def.name === 'read_guide'));
  assert.ok(!general.some(t => t.def.name === 'replay_report'));
  assert.ok(!tools.some(t => t.def.name === 'read_guide'));
  assert.match((await run('O-unknown')).text, /관찰 ID/);
  const out = await run();
  assert.ok(out.isError);
  assert.match(out.text, /1\/2[^]*2번[^]*2개/);
  assert.equal(await page.locator('body').getAttribute('data-wrong'), null);
  const missing = await replayFixture(t, [hit('click', 'button', '옛 이름')]);
  assert.match((await missing.run()).text, /대상이 0개/);
});

test('P1: iframe에서 본 행동을 본문의 동명 요소에 재생하지 않는다', async t => {
  const url = origin + '/work';
  const { page, general } = await replayFixture(t, []);
  const normalSteps: ObservationStep[] = [{ op: 'navigate', url }];
  const policy = { origins: [origin] };
  const tools = exploreTools(page, { startUrl: url, policy, requirements: [] }, [], undefined, undefined, {}, normalSteps);
  const snap = await general.find(t => t.def.name === 'snapshot')!.run({});
  const inFrame = snap.text.split('\n').find(line => line.includes('동명 저장') && /\[ref=f\d+e\d+\]/.test(line));
  assert.ok(inFrame, snap.text);
  const clicked = await tools.find(t => t.def.name === 'click')!.run({ ref: ref(inFrame, '동명 저장') });
  assert.ok(!clicked.isError, clicked.text);
  assert.match(await page.frameLocator('iframe').locator('button').textContent() ?? '', /프레임 저장됨/);
  const step = normalSteps.at(-1)!;
  assert.ok(!step.uncertain && step.ambiguousTarget);
  const replayed = await replayFixture(t, [step]);
  assert.match((await replayed.run()).text, /1\/2[^]*불명확/);
  assert.equal(await replayed.page.locator('body').getAttribute('data-wrong'), null);
});

test('P2: 마스크 또는 실행 여부가 불명확한 기록에서 중단하고 비밀번호를 내보내지 않는다', async t => {
  for (const [step, reason] of [
    [hit('fill', 'textbox', '인증 암호', '••••'), /마스크/],
    [{ op: 'click', uncertain: true } as const, /불명확/],
  ] as const) {
    const { page, run } = await replayFixture(t, [step, hit('click', 'button', '보관')]);
    const out = await run();
    assert.ok(out.isError);
    assert.match(out.text, /1\/3[^]*2번/);
    assert.match(out.text, reason);
    assert.doesNotMatch(out.text, /fixture-secret/);
    assert.equal(await page.locator('input[type=password]').inputValue(), 'fixture-secret');
  }
});

test('P2: 키를 누르기 전 포커스의 이름·역할이 기록과 다르면 키를 보내지 않는다', async t => {
  const url = origin + '/work';
  const { page, run } = await replayFixture(t, [{ op: 'press', value: 'Enter', targetRole: 'button', target: '원래 버튼', url }]);
  const out = await run();
  assert.ok(out.isError);
  assert.match(out.text, /1\/2[^]*포커스/);
  assert.equal(await page.locator('body').getAttribute('data-wrong'), null);
});

test('P3: 기존 쓰기 차단이 중단 사유에 남고 허용한 경우 같은 요청이 전송된다', async t => {
  const { run } = await replayFixture(t, [hit('click', 'button', '보관')]);
  const before = saves;
  const out = await run();
  assert.ok(out.isError);
  assert.match(out.text, /1\/2[^]*쓰기 차단/);
  assert.equal(saves, before);
  const allowed = await replayFixture(t, [hit('click', 'button', '보관')], false, true);
  const replayed = await allowed.run();
  assert.ok(!replayed.isError, replayed.text);
  assert.equal(saves, before + 1);
  const socket = await replayFixture(t, [hit('click', 'button', '연결')]);
  assert.match((await socket.run()).text, /1\/2[^]*WebSocket \(쓰기 차단\)/);
});

test('16단계 P2·P6: 고정할 수 없는 아이콘과 변형된 구조에서는 재생을 중단하고 예전 이름도 읽는다', async t => {
  const url = origin + '/work';
  const { page } = await replayFixture(t, []);
  await page.evaluate(() => {
    document.body.innerHTML = '<button></button><button></button>';
  });
  const steps: ObservationStep[] = [];
  const tools = exploreTools(page, { startUrl: url, policy: { origins: [origin] }, requirements: [] }, [], undefined, undefined, {}, steps);
  const snap = await tools.find(t => t.def.name === 'snapshot')!.run({});
  await tools.find(t => t.def.name === 'click')!.run({ ref: ref(snap.text, 'button [ref=') });
  assert.ok(!steps[0].uncertain && !steps[0].targetSpec && steps[0].ambiguousTarget);

  const legacy = await replayFixture(t, [hit('click', 'button', '원래 버튼')]);
  assert.match((await legacy.run()).text, /2\/2단계 성공/);
  for (const [name, count] of [['^없는 버튼$', 0], ['^같은 버튼$', 2]] as const) {
    const replayed = await replayFixture(t, [{
      ...hit('click', 'button', '원래 버튼'), targetSpec: { role: 'button', name },
    }]);
    const out = await replayed.run();
    assert.ok(out.isError, out.text);
    assert.match(out.text, new RegExp(`1/2[^]*대상이 ${count}개`));
    assert.equal(await replayed.page.locator('body').getAttribute('data-wrong'), null);
  }
  const changed = await replayFixture(t, [{
    ...hit('click', 'button', '원래 버튼'),
    targetSpec: { role: 'button', name: '^같은 버튼$', nth: 0, of: 1 },
  }]);
  assert.match((await changed.run()).text, /1\/2[^]*구조/);
  assert.equal(await changed.page.locator('body').getAttribute('data-wrong'), null);
});

test('16단계 P2·P5: 체크와 포커스 대상은 구조로 남기고 입력값과 비밀번호 이름은 보호한다', async t => {
  const url = origin + '/work';
  const { page } = await replayFixture(t, []);
  const steps: ObservationStep[] = [];
  const tools = exploreTools(page, { startUrl: url, policy: { origins: [origin] }, requirements: [] }, [], undefined, undefined, {}, steps);
  const use = (name: string, input: object = {}) => tools.find(t => t.def.name === name)!.run(input);
  const screen = (await use('snapshot')).text;
  const checkbox = ref(screen.split('발송 설정')[1], 'checkbox');
  const checked = await use('check', { ref: checkbox });
  assert.ok(!checked.isError, checked.text);
  const pressed = await use('press', { key: 'Tab' });
  assert.ok(!pressed.isError, pressed.text);
  assert.ok(!steps[0].uncertain && steps[0].targetSpec);
  assert.ok(!steps[1].uncertain && steps[1].targetSpec);
  const replayed = await replayFixture(t, steps.slice());
  const out = await replayed.run();
  assert.match(out.text, /3\/3단계 성공/);
  assert.equal(await replayed.page.locator('#toggle').isChecked(), true);
  assert.equal(await replayed.page.locator('#other').isChecked(), false);
  assert.equal(await replayed.page.locator(':focus').getAttribute('id'), 'other');

  const echo = ref(screen, 'textbox "이전에 입력한 문자열"');
  await use('fill', { ref: echo, value: '새 입력값' });
  assert.ok(!steps[2].uncertain && !steps[2].targetSpec && steps[2].ambiguousTarget);
  const password = ref(screen, '인증 암호');
  await use('click', { ref: password });
  await use('fill', { ref: password, value: '저장 금지 문자열' });
  await use('press', { key: 'KeyZ' });
  await use('press', { key: 'Tab' });
  assert.equal(steps.slice(3).length, 4);
  for (const step of steps.slice(3)) {
    assert.ok(!step.uncertain && !step.targetSpec);
    assert.doesNotMatch(JSON.stringify(step), /인증 암호|fixture-secret|저장 금지 문자열|KeyZ/);
  }
});

test('16단계 P7: 동작 대상 해석이 실패하거나 시간 초과되어도 클릭은 수행한다', { timeout: 5000 }, async t => {
  const url = origin + '/work';
  const { page } = await replayFixture(t, []);
  const steps: ObservationStep[] = [];
  const tools = exploreTools(page, { startUrl: url, policy: { origins: [origin] }, requirements: [] }, [], undefined, undefined, {}, steps);
  const click = tools.find(t => t.def.name === 'click')!;
  const screen = await tools.find(t => t.def.name === 'snapshot')!.run({});
  const button = ref(screen.text, '동명 저장');
  const locator = page.locator.bind(page);
  for (const fail of [() => Promise.reject(new Error('대상 해석 실패')), () => new Promise<never>(() => {})]) {
    const mocked = t.mock.method(page, 'locator', (...args: Parameters<Page['locator']>) => {
      const [selector, options] = args;
      const loc = locator(selector, options);
      if (selector === 'body') t.mock.method(loc, 'ariaSnapshotJSON', fail);
      return loc;
    });
    await page.evaluate(() => delete document.body.dataset.wrong);
    const result = await click.run({ ref: button });
    mocked.mock.restore();
    assert.ok(!result.isError, result.text);
    assert.equal(await page.locator('body').getAttribute('data-wrong'), '본문');
    const step = steps.at(-1)!;
    assert.ok(!step.uncertain && !step.targetSpec && step.ambiguousTarget);
  }
});

test('16단계 P8: 구조화 대상으로 재생해도 쓰기와 금지 주소 정책을 적용한다', async t => {
  const step = { ...hit('click', 'button', '보관'), targetSpec: { role: 'button', name: '^보관$' } };
  const before = saves;
  const denied = await replayFixture(t, [step], false, true, ['/save']);
  assert.match((await denied.run()).text, /1\/2[^]*금지 주소/);
  const readOnly = await replayFixture(t, [step]);
  assert.match((await readOnly.run()).text, /1\/2[^]*쓰기 차단/);
  assert.equal(saves, before);
  const allowed = await replayFixture(t, [step], false, true);
  assert.match((await allowed.run()).text, /2\/2단계 성공/);
  assert.equal(saves, before + 1);
});

test('P4: 원래 로그인과 시작 화면 크기로 열고 기록된 화면 크기 전환을 다시 실행한다', async t => {
  const url = origin + '/work';
  const { page, run } = await replayFixture(t, [{ op: 'viewport', value: 'mobile', url }], true);
  const out = await run();
  assert.ok(!out.isError, out.text);
  assert.match(out.text, /2\/2[^]*원래 로그인 1280/);
  assert.deepEqual(page.viewportSize(), MOBILE);
});

test('재생 중 화면이 계속 바뀌면 준비 여부를 표시하고 뒤 행동은 실행하지 않는다', async t => {
  const url = origin + '/busy';
  const { run } = await replayFixture(t, [{ op: 'navigate', url }, { op: 'click', target: '저장', targetRole: 'button', url }]);
  const out = await run();
  assert.ok(out.isError);
  assert.match(out.text, /1\/3[^]*2번[^]*화면 준비 상태/);
});

const requirement = { id: 'R1', text: '신청 인원 4명을 입력하고 다음 단계로 가면 접수 인원 4를 표시한다.' };
const ref = (snapshot: string, label: string) => {
  const line = snapshot.split('\n').find(line => line.includes(label));
  assert.ok(line, snapshot);
  return line.match(/\[ref=([^\]]+)\]/)![1];
};
const call = (name: string, input: object = {}) => ({ type: 'tool_use' as const, id: 'use-' + name + '-' + Math.random(), name, input });
const proposal = (id: string, url: string, structured = false) => ({
  scenarios: [{ id, title: '입력한 접수 인원 표시', start: { url }, covers: ['R1'],
    steps: [{ id: id + '.A1', op: 'fill', target: 'P1', value: '4' }, ...(structured ? [
      { id: id + '.A3', op: 'click', target: 'P4' }, { id: id + '.A4', op: 'click', target: 'P5' },
    ] : []), { id: id + '.A2', op: 'click', target: 'P2' }],
    checks: [{ id: id + '.C1', after: id + '.A2', target: 'P3', read: 'text', op: 'equals', expected: '4', pick: '(\\d+)',
      source: { kind: 'requirement', id: 'R1', quote: requirement.text } }] }],
});

for (const outcome of ['broken', 'normal', 'held'] as const) {
  test(`16단계 P1~P4 전체 흐름 ${outcome}: 즉시 보고 뒤 같은 대상을 재생하고 검사로 만든다`, async () => {
    const path = '/flow/structured/' + outcome;
    const url = origin + path;
    const policy = { origins: [origin] };
    let beforeReplay: number | undefined;
    let originalCount: string | undefined;
    const send: Send = async req => {
      const initial = req.messages[0].content;
      const first = typeof initial === 'string' ? initial : initial.find(b => b.type === 'text')?.text ?? '';
      const texts = req.messages.at(-1)?.content;
      const result = Array.isArray(texts) ? texts.filter(b => b.type === 'tool_result').map(b => b.content).join('\n') : '';
      const turn = req.messages.filter(m => m.role === 'assistant').length;
      const confirmation = first.includes('이 대화는 관찰 확인 대화입니다');
      let content: ReturnType<typeof call>[] = [];
      if (req.tools?.some(t => 'name' in t && t.name === 'classify')) {
        const check = first.match(/실패한 항목 (S\d+\.C1)/)![1];
        content = [call('classify', { class: 'app_defect_candidate', reason: '접수 인원 불일치',
          quotes: [{ file: 'evidence/' + check + '.aria.txt', text: '- paragraph: 접수 인원 5' }] })];
      } else if (!confirmation && first.split('\n')[0].trim().endsWith('/companion')) {
        content = [call('submit_plan', { scenarios: [], unplanned: [] })];
      } else if (!confirmation) {
        if (turn === 0) content = [call('snapshot')];
        if (turn === 1) content = [call('fill', { ref: ref(result, 'textbox "신청 인원"'), value: '4' }),
          call('click', { ref: ref(result.split('수량 설정')[1], 'button') }),
          call('click', { ref: ref(result.split('임시 표시')[1], 'button [ref=') }),
          call('click', { ref: ref(result.split('본 신청')[1], outcome === 'broken' ? 'button "다음 단계"' : 'button "검토"') })];
        if (turn === 2) {
          assert.match(result, /접수 인원/);
          originalCount = result.match(/초기 수량 (\d+), 변경 수량 \d+, 아이콘 선택/)?.[1];
          assert.ok(originalCount);
          content = [call('report_issue', { quote: '접수 인원 ' + (outcome === 'broken' ? '5' : '4'),
            note: '접수 인원 불일치 의심', expected: '접수 인원 4',
            basis: { kind: 'requirement', detail: 'R1', requirementId: 'R1', quote: requirement.text } })];
        }
        if (turn === 3) {
          assert.match(result, /관찰 ID/);
          beforeReplay = visits.get(path);
          content = [call('submit_plan', { scenarios: [], unplanned: [] })];
        }
      } else {
        assert.match(first, /replay_report[^]*pin[^]*add_scenarios/);
        assert.ok(!req.tools?.some(t => 'name' in t && t.name === 'read_guide'));
        if (turn === 0) {
          assert.equal(visits.get(path), beforeReplay);
          content = [call('replay_report', { observationId: first.match(/"observationId":"([^"]+)"/)![1] })];
        }
        if (turn === 1) {
          assert.equal(visits.get(path), (beforeReplay ?? 0) + 1);
          assert.match(result, /5\/5[^]*접수 인원/);
          const replayedCount = result.match(/초기 수량 (\d+), 변경 수량 (\d+), 아이콘 선택/);
          assert.ok(replayedCount, result);
          assert.notEqual(replayedCount[1], originalCount);
          assert.equal(Number(replayedCount[2]), Number(replayedCount[1]) + 1);
          if (outcome !== 'held') {
            const id = first.match(/시나리오 (S\d+)부터/)![1];
            content = [
              call('pin', { ref: 'replay:2', group: false, as: 'P1' }),
              call('pin', { ref: 'replay:5', group: false, as: 'P2' }),
              call('pin', { ref: ref(result, 'region "접수 결과"'), group: false, as: 'P3' }),
              call('pin', { ref: 'replay:3', group: false, as: 'P4' }),
              call('pin', { ref: 'replay:4', group: false, as: 'P5' }),
              call('add_scenarios', proposal(id, url, true)),
            ];
          }
        }
        if (turn === 2) {
          assert.match(result, /받아 두었습니다/);
          content = [call('submit_plan', { scenarios: [], unplanned: [] })];
        }
      }
      return { model: req.model, content, stop_reason: content.length ? 'tool_use' : 'end_turn',
        usage: { input_tokens: 0, output_tokens: 0 } } as Awaited<ReturnType<Send>>;
    };
    const result = await explore({ browser, policy, startUrl: url, requirements: [requirement], send, model: 'claude-opus-5-5',
      observationModel: 'claude-sonnet-5-5', budget: new Budget(10), maxTurns: 10, confirmObservations: true, pagesPerTemplate: 1 });
    const confirmation = result.conversations.find(c => c.confirm);
    const recorded = result.observations.find(o => o.evidence)?.evidence?.steps;
    assert.equal(recorded?.length, 5);
    const [quantity, icon, next] = recorded!.slice(2);
    assert.ok(!quantity.uncertain && quantity.targetSpec && quantity.targetSpec.name !== `^${quantity.target}$`);
    assert.ok(!icon.uncertain && icon.target === 'button' && icon.targetSpec?.anchor);
    assert.ok(!next.uncertain && next.targetSpec?.within?.name?.includes('본 신청'));
    assert.equal(confirmation?.turns, outcome === 'held' ? 2 : 3, JSON.stringify(result.conversations));
    assert.ok(confirmation?.tools?.includes('1:replay_report'));
    if (outcome === 'held') {
      assert.equal(confirmation.planned, false);
      assert.match(result.observations.find(o => o.evidence)?.confirmationNote ?? '', /추가한 검사 없음/);
      return;
    }
    assert.ok(confirmation.planned, JSON.stringify(confirmation));
    assert.deepEqual(confirmation.tools?.filter(t => t.startsWith('2:')), [...Array(5).fill('2:pin'), '2:add_scenarios']);
    const dir = mkdtempSync(join(runs, 'test-step16-'));
    const plan = result.plan!;
    writeFileSync(join(dir, 'plan.json'), JSON.stringify(plan));
    writeFileSync(join(dir, 'explore.json'), JSON.stringify({ conversations: result.conversations, observations: result.observations }));
    const run = await runPlan({ plan, policy, runDir: join(dir, 'run'), timeoutMs: 3000 });
    assert.deepEqual(run.problems, []);
    await judge({ plan, run, send, model: 'claude-sonnet-5-5', budget: new Budget(1), reproduceDir: join(dir, 'repro'), timeoutMs: 3000 });
    const report = buildReport(dir);
    assert.equal(report.levels.confirmed_bug, outcome === 'broken' ? 1 : 0);
    assert.equal(report.levels.passed, outcome === 'normal' ? 1 : 0);
  });
}

test('가짜 Codex는 MCP 6회로 재생·고정·제출을 끝내고 구독 사용량을 남긴다', async t => {
  const url = origin + '/flow/normal';
  const policy = { origins: [origin] };
  const { context, violations, blocked } = await openContext(browser, policy);
  t.after(() => context.close());
  const page = await context.newPage();
  const observations: Observation[] = [{
    page: url, note: '접수 결과 확인', observationId: 'O-fixture',
    occurrence: { conversationId: 'D1', url, login: 'anonymous', viewport: { width: 1280, height: 720 } },
    evidence: { url, quote: '접수 인원', steps: [
      { op: 'navigate', url }, { op: 'fill', target: '신청 인원', targetRole: 'textbox', value: '4', url },
      { op: 'click', target: '다음 단계', targetRole: 'button', url },
    ] },
  }];
  const tools = exploreTools(page, { startUrl: url, policy, requirements: [requirement] }, violations, undefined, undefined, {}, [], undefined,
    { id: 'D2', blocked, confirm: { observations, planned: [] } });
  const dir = mkdtempSync(join(runs, 'test-step15-codex-'));
  for (const [key, value] of Object.entries({
    QA_CODEX_BIN: fileURLToPath(new URL('./fixtures/fake-codex.mjs', import.meta.url)),
    FAKE_CODEX_LOG: join(dir, 'cli.json'),
    FAKE_CODEX_SCRIPT: JSON.stringify({ calls: [
      call('replay_report', { observationId: 'O-fixture' }),
      call('pin', { ref: 'replay:2', group: false, as: 'P1' }),
      call('pin', { ref: 'replay:3', group: false, as: 'P2' }),
      { ...call('pin', { group: false, as: 'P3' }), snapshotRef: { call: 0, label: 'region "접수 결과"' } },
      call('add_scenarios', proposal('S1', url)),
      call('submit_plan', { scenarios: [], unplanned: [] }),
    ] }),
  })) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
  }
  const budget = new Budget(1, 'subscription');
  const result = await codexConversation({ model: 'gpt-6.2-sol', system: '확인 대화', user: '관찰 복원', tools, maxTurns: 10, budget,
    send: async () => assert.fail('실제 모델을 호출하지 않음') });
  assert.equal(result.stop, 'done', result.detail ?? '');
  assert.equal(result.turns.length, 6);
  assert.ok(result.usage?.apiEquivalentUsd);
  assert.equal(budget.spent, 0);
});
