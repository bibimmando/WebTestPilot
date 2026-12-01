// 공통 값 추출기(values.ts)와 양쪽 같은 추출(expectedOf)·계획할 때 미리 읽기(dryRun). 모델·브라우저 없음.
// 표기는 여러 개발 앱에서 실제로 본 형식이다: 면적·평·억 금액(부동산 목록), 통화 기호 가격·"20V"(공구 상점), 정가·할인가(의류 상점).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quantities, byUnit } from '../src/values.ts';
import { compareValues, expectedOf, extract, validate, type Check, type Draft, type Pinned } from '../src/plan.ts';

const units = (t: string) => quantities(t).map(q => `${q.value}${q.unit ? ' ' + q.unit : ''}`);

test('값 조각: 단위·큰 수 묶음·통화·날짜를 표기 그대로 나눈다', () => {
  assert.deepEqual(units('전용 85 평 25.7 ㎡ 13층 2017년'), ['85 평', '25.7 ㎡', '13 층', '2017 년']);
  assert.deepEqual(units('84㎡ (25.4평)'), ['84 ㎡', '25.4 평']);
  assert.deepEqual(units('래미안 전용 84㎡ 25.5평 34억 3,000 1억 3,406/평'), ['84 ㎡', '25.5 평', '3430000000 amount', '134060000 amount/평']);
  assert.deepEqual(units('2억 4,000 · LTV 40.0%'), ['240000000 amount', '40 %']);
  assert.deepEqual(units('Cordless Drill 20V $125.23 $125.23'), ['20 V', '125.23 amount', '125.23 amount']);
  assert.deepEqual(units('최근 실거래 2026.03.15 · 4,732만 원'), ['20260315 date', '47320000 amount']);
  assert.deepEqual(units('월 상환액 -24만 원'), ['-240000 amount']);
  // 식별자 조각·조사·날짜 아닌 숫자 묶음
  assert.deepEqual(units('qa309run@example.com d895140d-1b77'), []);
  assert.deepEqual(units('식탁은 2년에 한 번, 14일입니다, 4시간을'), ['2 년', '14 일', '4 시간']);
  assert.deepEqual(units('Placed On 2026. 11. 20. 입력 2000-13-45'), ['20261120 date'], '날짜가 아닌 묶음은 값으로 쓰지 않는다');
});

test('단위 값 하나: 같은 값이 두 번이면 그 값, 서로 다른 값이 여럿이면 못 읽음(첫 값을 고르지 않음)', () => {
  assert.equal(byUnit('Cordless Drill 20V $125.23 $125.23', 'amount').value, 125.23);
  assert.match(byUnit('$80.00 $100.00', 'amount').why!, /여럿/);
  // 무엇당 금액(평당·㎡당)은 본 금액과 다른 단위라, 카드의 본 가격 하나를 고를 수 있다.
  assert.equal(byUnit('6,400만 평당 530만 · ㎡당 160만 전용 40 평 12.1 ㎡', 'amount').value, 64000000);
  assert.equal(byUnit('6,400만 평당 530만 · ㎡당 160만', 'amount/평').value, 5300000);
  assert.equal(byUnit('34억 3,000 1억 3,406/평', 'amount').value, 3430000000, '평당가는 다른 단위(amount/평)');
  assert.equal(byUnit('60', '㎡').value, 60, '단위 없는 숫자 하나는 그 값(기대값·이미 꺼낸 값)');
  assert.match(byUnit('13층', '㎡').why!, /없음/);
  // 단위가 뒤바뀐 카드와 상세: ㎡끼리 비교하면 25.7 ≠ 85 — 값 읽기는 모호하지 않고 표기가 어긋난다(결함 쪽).
  assert.notEqual(byUnit('전용 85 평 25.7 ㎡', '㎡').value, byUnit('85㎡ (25.7평)', '㎡').value);
});

const check = (x: Partial<Check>): Check => ({ id: 'S1.C2', after: 'S1.A1', target: 'T2', read: 'text', op: 'equals', expected_from: 'S1.C1', source: { kind: 'inferred', rule: 'values-agree' }, ...x });

test('관측 참조: 기대 쪽도 같은 규칙으로 꺼낸다(앞 검사의 원문에 다시 적용)', () => {
  // 앞 검사는 추출 없이 "최대 대출 2억 4,000"을 읽었고, 이 검사는 pick으로 "2억 4,000"만 꺼낸다. 예전에는 기대 쪽에 접두어가 남아 늘 불일치였다.
  const pick = check({ pick: '(\\d+억(?: [\\d,]+)?)' });
  const exp = expectedOf(pick, { actual: '최대 대출 2억 4,000', items: false })!;
  const act = extract(pick, '2억 4,000 · LTV 40.0%', false).value!;
  assert.equal(compareValues('equals', act, exp), true);
  // unit이면 금액을 환산해 비교한다.
  const unit = check({ unit: 'amount', op: 'same_number' });
  assert.equal(compareValues('same_number', extract(unit, '2억 4,000 · LTV 40.0%', false).value!, expectedOf(unit, { actual: '최대 대출 2억 4,000', items: false })!), true);
  // 앞 검사가 이미 꺼낸 값이면 원문(raw)에 다시 적용한다. 원문이 없으면 실제 값에.
  assert.equal(expectedOf(check({ pick: '전용 ([\\d.]+)' }), { actual: '84', raw: '전용 84㎡ 25.5평', items: false }), '84');
  // 이 검사에 규칙이 없으면 예전처럼 참조 검사의 실제 값 그대로.
  assert.equal(expectedOf(check({}), { actual: '84', raw: '전용 84㎡', items: false }), '84');
  // 꺼내지 못하면 기대값 없음(값을 못 읽음).
  assert.equal(expectedOf(check({ unit: '㎡' }), { actual: '13층', items: false }), undefined);
  // 고정 기대값도 같은 단위로: "34억" = 3400000000
  assert.equal(expectedOf(check({ unit: 'amount', expected_from: undefined, expected: '34억' })), '3400000000');
  // 항목 목록도 항목마다
  assert.equal(extract({ unit: '㎡' }, JSON.stringify(['전용 84㎡ 25.5평', '전용 76㎡ 23평']), true).value, JSON.stringify(['84', '76']));
  assert.match(extract({ unit: '㎡' }, JSON.stringify(['전용 84㎡', '평수 없음']), true).why!, /2번째 항목/);
});

test('계획 검사: unit 형식 오류와, pin할 때 본 글자에 맞지 않는 규칙을 탐색 중에 되돌려 준다', () => {
  const origin = 'http://app.test';
  const sample = JSON.stringify(['전용 85 평 25.7 ㎡ 13층', '전용 77 평 23.3 ㎡ 5층']);
  const pins = new Map<string, Pinned>([['T1', { target: { role: 'listitem' }, group: true, url: origin + '/list', sample }]]);
  const draft = (c: Record<string, unknown>): Draft => ({ features: [{ id: 'F1', name: '목록', page: origin + '/list' }], unplanned: [], scenarios: [{
    id: 'S1', title: '목록', covers: ['F1'], start: { url: origin + '/list' }, steps: [],
    checks: [{ id: 'S1.C1', after: 'start', target: 'T1', read: 'items', op: 'all_in_range', expected: '~60', source: { kind: 'inferred', rule: 'filter-matches', quote: '면적 필터를 고르면 그 범위의 단지만 보여야 한다' }, ...c }] }] });
  const errs = (c: Record<string, unknown>) => validate(draft(c), [], pins, [origin]).join('\n');
  assert.equal(errs({ unit: '㎡' }), '');
  assert.match(errs({ unit: '㎡', pick: '(\\d+)' }), /unit or pick, not both/);
  assert.match(errs({ unit: '㎡', op: 'all_contain', expected: '㎡' }), /unit extracts a number/);
  assert.match(errs({ unit: 'amount' }), /pinned.*amount 값이 없음/);
  assert.match(errs({ pick: '([\\d.]+)평' }), /pick .*맞지 않음/, '“85 평”은 띄어 써 있다');
  // 숫자만 뽑고 "㎡ 포함"을 기대하면 항상 실패한다(집터 11/29 S1410.C1 형태).
  assert.match(errs({ pick: '([\\d.]+)\\s*㎡', op: 'all_contain', expected: '㎡' }), /outside what pick extracts/);
  assert.equal(errs({ pick: '([\\d.]+\\s*㎡)', op: 'all_contain', expected: '㎡' }), '', '단위까지 뽑으면 맞다');
  // 시작 시점이 아닌 검사는 화면이 바뀐 뒤라 미리 읽지 않는다.
  assert.equal(validate({ ...draft({ unit: 'amount' }), scenarios: [{ ...draft({}).scenarios[0], steps: [{ id: 'S1.A1', op: 'click', target: 'T1' }], checks: [{ ...draft({ unit: 'amount' }).scenarios[0].checks[0], after: 'S1.A1' }] }] }, [], pins, [origin]).filter(e => /pinned/.test(e)).length, 0);
});
