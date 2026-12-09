import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freeze, mergePlans, observationLinkError, validatePlan, type Observation, type Plan, type Scenario } from '../src/plan.ts';
import { retainConfirmationChecks } from '../src/explore.ts';

const url = 'https://app.test/settings';
const requirement = '편집 모드를 선택하면 읽기 결과에 편집 가능 상태를 표시한다.';

function example() {
  const observation: Observation = {
    kind: 'bug', page: url, note: '권한 결과가 이전 모드에 머무름', observationId: 'O-example',
    occurrence: { conversationId: 'D1', url, login: 'anonymous', viewport: { width: 1280, height: 720 } },
    evidence: { url, quote: '현재 상태: 읽기 전용', excerpt: '- region "권한 결과" [ref=e4]:\n- text: 현재 상태: 읽기 전용',
      expected: '편집 가능', basis: { kind: 'requirement', detail: requirement, requirementId: 'R1', quote: requirement },
      steps: [{ op: 'navigate', url }, { op: 'select', target: '편집 모드', value: '편집', url }] },
  };
  const scenario: Scenario = {
    id: 'S1', title: '권한 변경', covers: ['R1'], start: { url },
    steps: [{ id: 'S1.A1', op: 'select', target: 'T1', value: '편집' }],
    checks: [{ id: 'S1.C1', after: 'S1.A1', target: 'T2', read: 'text', op: 'contains', expected: '편집 가능',
      source: { kind: 'requirement', id: 'R1', quote: requirement } }],
  };
  const targets: Plan['targets'] = {
    T1: { target: { role: 'combobox', name: '^편집 모드$' }, url, group: false },
    T2: { target: { role: 'region', name: '^권한 결과$' }, url, group: false },
  };
  return { observation, scenario, check: scenario.checks[0], targets,
    error: () => observationLinkError(observation, scenario, scenario.checks[0], targets, 'anonymous') };
}

test('P1: 링크나 탭 이름인 인용만으로 대상이나 독립 기대를 증명하지 못한다', () => {
  for (const role of ['link', 'tab']) {
    const { observation, check, targets, error } = example();
    observation.evidence!.quote = '계정 설정';
    observation.evidence!.excerpt = `- ${role} "계정 설정" [ref=e5]`;
    targets.T2.target = { role, name: '^계정 설정$' };
    check.expected = '계정 설정';
    assert.match(error() ?? '', /^b\b/);
    targets.T2.target = { role: 'region', name: '^관련 메뉴$' };
    assert.match(error() ?? '', /^b\b/, '기대값에 인용을 쓴 것만으로는 연결되지 않는다');
  }
  const { observation, error } = example();
  observation.evidence!.ambiguousQuote = true;
  assert.match(error() ?? '', /^b\b/, '같은 인용이 여럿이면 첫 발췌로 대상을 고정하지 않는다');
});

test('P2: 화면에 남은 저장 알림을 검사 기대의 근거로 쓸 수 없다', () => {
  const { observation, check, error } = example();
  observation.evidence!.quote = '설정 한 건 저장됨';
  observation.evidence!.excerpt = '- region "권한 결과" [ref=e4]:\n- status [ref=e5]: 설정 한 건 저장됨';
  observation.evidence!.basis = { kind: 'screen', detail: '알림을 봄' };
  check.source = { kind: 'constraint', quote: observation.evidence!.quote };
  check.expected = observation.evidence!.quote;
  assert.match(error() ?? '', /^d\b/);
});

test('P3: 마스크된 입력이나 가려진 관찰 인용은 연결하지 않는다', () => {
  const { observation, scenario, error } = example();
  const evidence = observation.evidence!;
  evidence.steps![1] = { op: 'select', target: '편집 모드', value: '••••', url };
  scenario.steps[0].value = '••••';
  assert.match(error() ?? '', /^c\b.*마스킹/);
  evidence.quote = '••••';
  evidence.excerpt = '- textbox "접근 코드" [ref=e5]: ••••';
  assert.match(error() ?? '', /^b\b/);
});

test('P4: 같은 라벨이어도 형제 페이지, 다른 초기 URL, 화면 크기는 연결하지 않는다', () => {
  const { scenario, targets, error } = example();
  targets.T2.url += '/other';
  assert.match(error() ?? '', /^a\b/);
  targets.T2.url = url;
  scenario.start.url += '/other';
  assert.match(error() ?? '', /^a\b/);
  scenario.start.url = url;
  scenario.viewport = 'mobile';
  assert.match(error() ?? '', /^a\b/);
});

test('P5: 탐색 중 왕복 행동은 건너뛸 수 있지만 없던 행동이나 순서 변경은 막는다', () => {
  const { observation, scenario, error } = example();
  observation.evidence!.steps!.splice(1, 0, { op: 'click', target: '도움말', url: url + '/help' },
    { op: 'press', value: 'Alt+ArrowLeft', url });
  assert.equal(error(), undefined);
  scenario.steps.push({ id: 'S1.A2', op: 'press', value: 'Alt+ArrowLeft' });
  assert.match(error() ?? '', /^c\b/, '연결 검사 뒤에 붙인 행동도 관찰 순서를 따라야 한다');
  scenario.steps.shift();
  scenario.steps.push({ id: 'S1.A1', op: 'select', target: 'T1', value: '검토' });
  assert.match(error() ?? '', /^c\b/);
  scenario.steps[1].value = '편집';
  assert.equal(error(), undefined);
  observation.evidence!.steps![3] = { op: 'select', target: '편집 모드', targetRole: 'combobox', ambiguousTarget: true, value: '편집', url };
  assert.match(error() ?? '', /^c\b/, '같은 이름의 여러 요소 중 어떤 요소를 조작했는지 증명할 수 없다');
  observation.evidence!.steps![1] = { op: 'click', uncertain: true };
  assert.match(error() ?? '', /^c\b.*불명확/);
});

test('P6: 같은 출력의 두 입력 시점은 비교하고 같은 시점의 별칭은 막는다', () => {
  const { observation, scenario, check, targets, error } = example();
  observation.evidence!.basis = { kind: 'compare', detail: '두 모드를 선택했을 때 같은 결과인지 비교' };
  observation.evidence!.steps!.splice(1, 0, { op: 'select', target: '편집 모드', value: '읽기', url });
  scenario.steps.unshift({ ...scenario.steps[0], id: 'S1.A0', value: '읽기' });
  const ref: Scenario['checks'][number] = { id: 'S1.C0', after: 'S1.A0', target: 'T2', read: 'text', op: 'record',
    expected: '', source: { kind: 'observed' } };
  scenario.checks.push(ref);
  Object.assign(check, { expected: undefined, expected_from: ref.id, op: 'not_equals',
    source: { kind: 'inferred', rule: 'action-has-effect', quote: '다른 모드로 변경하면 권한 결과가 바뀐다.' } });
  assert.equal(error(), undefined);
  check.op = 'equals';
  assert.match(error() ?? '', /^d\b/);
  check.op = 'not_equals';
  ref.after = check.after;
  targets.T3 = structuredClone(targets.T2);
  ref.target = 'T3';
  scenario.checks.reverse();
  assert.match(observationLinkError(observation, scenario, check, targets, 'anonymous') ?? '', /^d\b.*별칭/);
});

test('P8: 출처 또는 발췌가 없는 저장본에는 연결 거부 사유를 돌려준다', () => {
  const { observation, error } = example();
  const occurrence = observation.occurrence;
  delete observation.occurrence;
  assert.match(error() ?? '', /^a\b/);
  observation.occurrence = occurrence;
  delete observation.evidence!.excerpt;
  assert.match(error() ?? '', /^b\b/);
});

test('고정 계약을 바꾸거나 판정 대상이 아닌 검사를 연결하지 않는다', () => {
  const { observation, scenario, check, targets, error } = example();
  observation.evidence!.measurement = { target: targets.T2.target, read: 'text', op: 'contains', expected: '편집 가능' };
  assert.equal(error(), undefined);
  check.expected = '읽기 전용';
  assert.match(error() ?? '', /^d\b/);
  check.expected = '편집 가능';
  for (const override of [{ read: 'visual' }, { op: 'record' }, { precondition: true }, { source: { kind: 'observed' } }] as const) {
    assert.match(observationLinkError(observation, scenario, { ...check, ...override }, targets, 'anonymous') ?? '', /^e\b/);
  }
  scenario.variantOf = 'S2';
  assert.match(error() ?? '', /^e\b/);
});

test('P9: 연결된 닫힘 검사의 열림 근거와 그 선행 읽기가 합친 계획에서 보존된다', () => {
  const { scenario, targets } = example();
  targets.T1.target = { role: 'button', name: '^메뉴 열기$' };
  targets.T3 = { target: { role: 'button', name: '^메뉴 닫기$' }, group: false, url };
  scenario.covers = ['F1'];
  scenario.steps = [{ id: 'S1.A1', op: 'click', target: 'T1' }, { id: 'S1.A2', op: 'click', target: 'T3' }];
  scenario.checks = [
    { id: 'S1.C1', after: 'start', target: 'T2', read: 'visible', op: 'record', expected: '', source: { kind: 'observed' } },
    { id: 'S1.C2', after: 'S1.A1', target: 'T2', read: 'visible', op: 'not_equals', expected_from: 'S1.C1',
      source: { kind: 'inferred', rule: 'action-has-effect', quote: '메뉴 열기 버튼을 누르면 메뉴의 표시 상태가 달라진다.' } },
    { id: 'S1.C3', after: 'S1.A2', target: 'T2', read: 'visible', op: 'equals', expected: 'false',
      source: { kind: 'inferred', rule: 'close-dismisses', quote: '메뉴 닫기 버튼을 누르면 열린 메뉴가 사라진다.' } },
    { id: 'S1.C4', after: 'start', target: 'T1', read: 'text', op: 'equals', expected: '메뉴 열기', source: { kind: 'observed' } },
  ];
  const plan = freeze({ scenarios: [scenario], features: [{ id: 'F1', name: '메뉴 접기', page: url }], unplanned: [] },
    [], new Map(Object.entries(targets)), []);
  const origins = [new URL(url).origin];
  assert.deepEqual(validatePlan(plan, origins), []);
  retainConfirmationChecks(plan, new Set(['S1.C3']));
  const combined = mergePlans([plan], []);
  assert.deepEqual(combined.scenarios[0].checks.map(c => c.id), ['S1.C1', 'S1.C2', 'S1.C3']);
  assert.deepEqual(validatePlan(combined, origins), []);
});
