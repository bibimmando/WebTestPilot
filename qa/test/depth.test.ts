// 2026-11-29 묶음 수정(관찰 확인·값 뽑기·턴 연장·초기화 안내·기본 화면 판정)의 하네스 단위 확인. 모델·브라우저 없음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { Budget, runAgent, type Tool } from '../src/agent.ts';
import { applyPick, compareValues, expectedOf, extract, rangeOf, unreadable, validate, type Draft, type Pinned, type Plan } from '../src/plan.ts';
import { autoVisual, classifyObservations, taskMessage, AUTO_VISUAL_CRITERIA } from '../src/explore.ts';
import { findingKey, type ReportItem } from '../src/report.ts';
import type { SiteMap } from '../src/sitemap.ts';

const reply = (content: unknown[], stop = 'tool_use', model = 'claude-sonnet-5-5') => ({
  id: 'm', type: 'message', role: 'assistant', model, content, stop_reason: stop, stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
}) as unknown as Anthropic.Message;

test('pick: 카드 안 여러 숫자 중 기준 값만 뽑아 정렬·범위·같은 값을 비교한다', () => {
  const cards = JSON.stringify(['래미안 전용 84㎡ 25.5평 34억 3,000 1억 3,406/평', '은마 전용 76㎡ 23.0평 26억 8,000 1억 1,652/평']);
  // 뽑지 않으면 금액이 둘이라 정렬 기준을 특정할 수 없다(값을 못 읽음).
  assert.ok(unreadable('sorted_desc', cards, 'number'));
  const price = applyPick('(\\d[\\d,]*억(?: [\\d,]+)?)', cards, true)!;
  assert.deepEqual(JSON.parse(price), ['34억 3,000', '26억 8,000']);
  assert.equal(unreadable('sorted_desc', price, 'number'), undefined);
  assert.equal(compareValues('sorted_desc', price, 'number'), true);
  assert.equal(compareValues('sorted_asc', price, 'number'), false);
  // 범위: 면적만 뽑아 60㎡ 이하 필터를 본다. 84·76은 범위 밖이라 결함 쪽(false)이다.
  const area = applyPick('([\\d.]+)㎡', cards, true)!;
  assert.equal(compareValues('all_in_range', area, '~60'), false);
  assert.equal(compareValues('all_in_range', area, '70~90'), true);
  assert.equal(compareValues('all_in_range', price, '20억~35억'), true, '억 단위는 환산해 비교');
  // 한 항목이라도 뽑지 못하면 값을 못 읽음(undefined), 결함으로 만들지 않는다.
  assert.equal(applyPick('([\\d.]+)평', JSON.stringify(['25.5평', '평수 없음']), true), undefined);
  // 글자 하나: 두 곳의 평 값만 비교(values-agree)
  assert.equal(applyPick('([\\d.]+)평', '84㎡ (25.4평)', false), '25.4');
  assert.equal(compareValues('same_number', '25.5', '25.4'), false);
  assert.deepEqual(rangeOf('10억~'), { min: 1e9 });
  assert.equal(rangeOf('60'), undefined);
  assert.ok(unreadable('all_in_range', JSON.stringify(['1층 84㎡']), '~60'), '숫자가 둘이면 범위 비교 대상을 특정하지 못함');
});

test('pick·all_in_range 계획 검사: 잘못된 정규식·읽기·범위 형식은 거부한다', () => {
  const origin = 'http://app.test';
  const pins = new Map<string, Pinned>([['T1', { target: { role: 'listitem' }, group: true, url: origin + '/list' }], ['T2', { target: { role: 'combobox', name: '면적' }, group: false, url: origin + '/list' }]]);
  const draft = (check: Record<string, unknown>): Draft => ({ features: [{ id: 'F1', name: '면적 필터', page: origin + '/list' }], unplanned: [], scenarios: [{
    id: 'S1', title: '면적 필터', covers: ['F1'], start: { url: origin + '/list' }, steps: [{ id: 'S1.A1', op: 'select', target: 'T2', value: '60㎡ 이하' }],
    checks: [{ id: 'S1.C1', after: 'S1.A1', target: 'T1', read: 'items', op: 'all_in_range', expected: '~60', pick: '([\\d.]+)㎡', source: { kind: 'inferred', rule: 'filter-matches', quote: '면적 필터를 고르면 그 범위의 단지만 보여야 한다' }, ...check }] }] });
  assert.deepEqual(validate(draft({}), [], pins, [origin]), []);
  assert.match(validate(draft({ pick: '(' }), [], pins, [origin]).join('\n'), /pick must be a valid regular expression/);
  assert.match(validate(draft({ expected: '60' }), [], pins, [origin]).join('\n'), /all_in_range needs expected "min~max"/);
  assert.match(validate(draft({ read: 'count', op: 'equals', expected: '3' }), [], pins, [origin]).join('\n'), /pick is only for read text\|value\|items/);
});

test('read url의 pick: 주소 일부(돌아갈 주소 next)를 앞서 읽은 주소의 같은 부분과 비교한다', () => {
  const origin = 'http://app.test';
  const pins = new Map<string, Pinned>([['T1', { target: { role: 'link', name: '^회원가입$' }, group: false, url: origin + '/login?next=%2Finbox' }]]);
  const draft: Draft = { features: [{ id: 'F1', name: '가입 이동', page: origin + '/login' }], unplanned: [], scenarios: [{
    id: 'S1', title: '로그인에서 가입으로 가도 돌아갈 주소가 남는다', covers: ['F1'], start: { url: origin + '/login?next=%2Finbox' }, steps: [{ id: 'S1.A1', op: 'click', target: 'T1' }],
    checks: [{ id: 'S1.C0', after: 'start', read: 'url', op: 'record', pick: 'next=([^&]+)', source: { kind: 'observed' } },
      { id: 'S1.C1', after: 'S1.A1', read: 'url', op: 'equals', expected_from: 'S1.C0', pick: 'next=([^&]+)', source: { kind: 'inferred', rule: 'state-persists', quote: '로그인 화면이 받은 돌아갈 주소는 가입 화면으로 옮겨도 유지돼야 한다' } }] }] };
  assert.deepEqual(validate(draft, [], pins, [origin]), []);
  // 실행·대조와 같은 추출: 두 주소에서 next 값만 꺼내 비교한다(%2F ≠ %2Finbox → 불일치).
  assert.equal(expectedOf(draft.scenarios[0].checks[1], { actual: '%2Finbox', raw: origin + '/login?next=%2Finbox', items: false }), '%2Finbox');
  assert.equal(extract(draft.scenarios[0].checks[1], origin + '/signup?next=%2F', false).value, '%2F');
});

test('턴 연장: 마감 안내 직전에 할 일이 남았으면 한 번만 늘리고 이유를 알린다', async () => {
  const seen: string[] = [];
  const click: Tool = { def: { name: 'click', input_schema: { type: 'object' } }, run: async () => ({ text: 'ok' }) };
  let asked = 0;
  const r = await runAgent({ send: async req => { seen.push(JSON.stringify(req.messages.at(-1))); return reply([use()]); }, model: 'claude-sonnet-5-5', system: 's', tools: [click], user: 'u',
    budget: new Budget(1), maxTurns: 10, extend: () => (asked++, { turns: 4, why: '시나리오 없는 기능 F2' }) });
  assert.equal(r.stop, 'max_turns');
  assert.equal(r.turns.length, 14, '10 + 4턴');
  assert.equal(asked, 1, '한 번만 묻는다');
  assert.equal(seen.filter(m => m.includes('행동 4번을 더 씁니다(시나리오 없는 기능 F2)')).length, 1);
  // 늘린 뒤에도 마감 안내는 새 상한 기준으로 나온다.
  assert.ok(seen.at(-1)!.includes('남은 턴: 1번'));
  // 남은 일이 없으면 늘리지 않는다.
  const r2 = await runAgent({ send: async () => reply([use()]), model: 'claude-sonnet-5-5', system: 's', tools: [click], user: 'u', budget: new Budget(1), maxTurns: 10, extend: () => undefined });
  assert.equal(r2.turns.length, 10);
  function use() { return { type: 'tool_use', id: 't', name: 'click', input: {} }; }
});

test('서버 데이터 안내: 쓰기 허용 실행은 초기화 여부에 맞춰 "탐색 중 만든 데이터를 전제로 하지 말 것"을 알린다', () => {
  const base = { startUrl: 'http://app.test/', requirements: [], policy: { origins: ['http://app.test'], allowWrites: true } };
  assert.match(taskMessage({ ...base, serverReset: true }), /실행 직전에도 다시 초기화합니다/);
  assert.match(taskMessage(base), /남아 있을 수도, 다른 시나리오가 바꿨을 수도/);
  assert.doesNotMatch(taskMessage({ ...base, policy: { ...base.policy, allowWrites: false } }), /서버 데이터:/);
});

test('기본 화면 판정: 지도의 모든 종류에 데스크톱·모바일 시각 검사를 넣고, 계획 검사를 통과하며 ID가 겹치지 않는다', () => {
  const origin = 'http://app.test';
  const map = { visited: [origin + '/', origin + '/item/1', origin + '/login'], templates: [
    { key: origin + '/', pages: [origin + '/'] }, { key: origin + '/item/:x', pages: [origin + '/item/1', origin + '/item/2'] }, { key: origin + '/login', pages: [origin + '/login'], anon: true },
  ] } as unknown as SiteMap;
  const plan: Plan = { version: 1, requirements: [], features: [{ id: 'F3', name: '검색', page: origin + '/' }], scenarios: [], unplanned: [{ requirement: 'F3', reason: '없음' }], observations: [], questions: [], targets: {} };
  plan.scenarios.push({ id: 'S105', title: '검색', covers: ['F3'], start: { url: origin + '/' }, steps: [], checks: [{ id: 'S105.C1', after: 'start', read: 'url', op: 'contains', expected: '/', source: { kind: 'inferred', rule: 'no-error-page', quote: '첫 화면이 오류 페이지가 아니어야 한다' } }] });
  plan.unplanned = [];
  const out = autoVisual(plan, map.templates, map, origin + '/', origin + '/');
  const added = out.scenarios.filter(s => s.auto === 'visual');
  assert.equal(added.length, 6, '종류 3 × 화면 2');
  assert.equal(added[0].id, 'S106');
  assert.deepEqual(added.map(s => s.viewport ?? 'desktop'), ['desktop', 'mobile', 'desktop', 'mobile', 'desktop', 'mobile']);
  assert.equal(added.at(-1)!.auth, 'anon', '로그인하지 않았을 때만 열리는 종류는 로그인 없이 연다');
  assert.equal(out.features.at(-1)!.id, 'F4');
  assert.equal(added[2].start.url, origin + '/item/1', '방문한 대표 페이지');
  const errors = validate({ features: out.features, scenarios: out.scenarios, unplanned: [] }, [], new Map(), [origin]);
  assert.deepEqual(errors, []);
});

test('기본 화면 판정 묶음: 머리말 조건 위반은 화면 크기마다 한 발견, 본문 위반은 페이지마다 따로', () => {
  const item = (scenario: string, page: string, unmet: number[], viewport: 'desktop' | 'mobile' = 'desktop') => ({
    id: `${scenario}.C1`, scenario, page, auto: { kind: 'visual', viewport },
    visual: { criteria: AUTO_VISUAL_CRITERIA.map((text, i) => ({ text, status: unmet.includes(i + 1) ? 'unmet' : 'met' })) } }) as unknown as ReportItem;
  const keys = [item('S1', '/a', [1]), item('S3', '/b', [1, 2]), item('S5', '/c', [2]), item('S2', '/a', [1], 'mobile')].map(findingKey);
  assert.deepEqual(keys, ['auto-visual:desktop:header', 'auto-visual:desktop:header', 'S5', 'auto-visual:mobile:header']);
  // 모델이 계획한 시각 검사는 그대로 시나리오 단위다.
  assert.equal(findingKey({ id: 'S9.C1', scenario: 'S9', visual: { criteria: [{ text: 'x', status: 'unmet' }] } } as unknown as ReportItem), 'S9');
});

test('관찰 분류: 한 번 호출로 번호마다 종류를 받고, 빠진 번호는 비운다', async () => {
  let prompt = '';
  const send = async (req: Anthropic.MessageCreateParamsNonStreaming) => {
    prompt = JSON.stringify(req.messages[0].content);
    return reply([{ type: 'tool_use', id: 't', name: 'classify', input: { items: [{ n: 1, kind: 'bug' }, { n: 3, kind: 'tool' }] } }]);
  };
  const kinds = await classifyObservations({ send, budget: new Budget(1), observationModel: 'claude-sonnet-5-5' }, [
    { page: 'http://app.test/search?x=1', note: '카드는 25.5평, 상세는 25.4평' }, { page: 'http://app.test/', note: '확인 필요' }, { page: 'http://app.test/', note: '고정하지 못함' }]);
  assert.deepEqual(kinds, ['bug', undefined, 'tool']);
  assert.match(prompt, /1\. \[\/search\] 카드는 25\.5평/);
});
