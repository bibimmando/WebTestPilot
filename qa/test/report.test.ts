import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { buildReport, groundNote, mergeNotes, noticesIn, renderHtml, writeReport } from '../src/report.ts';
import type { Observation, Plan } from '../src/plan.ts';
import type { RunResult } from '../src/run.ts';
import type { Judgment } from '../src/triage.ts';
import { cliTokens, subscriptionUsage, summarizeSubscriptionUsage } from '../src/agent.ts';

const browser = await chromium.launch();
const url = 'http://app.test/list';
after(() => browser.close());

/** 저장된 실행 결과 폴더(cli가 쓰는 모양)를 만든다. 페이지 문구에 HTML이 섞여 있다. */
function savedRun(): string {
  const dir = fileURLToPath(new URL(`../runs/test-report-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, import.meta.url));
  mkdirSync(join(dir, 'run', 'evidence'), { recursive: true });
  const url = 'http://app.test/list';
  const plan: Plan = {
    version: 1, requirements: [], unplanned: [], questions: [{ id: 'Q1', page: url, question: '쿠폰은 중복되나요?', options: ['예', '아니요'], feature: 'F1' }],
    features: [{ id: 'F1', name: '담기', page: url }], observations: [{ page: url, note: '<b>배지</b>가 늦게 바뀜' }],
    targets: {
      T1: { target: { role: 'button', anchor: '^Orb Lamp$', of: 1 }, group: false, url },
      T2: { target: { role: 'listitem', within: { role: 'list', name: '^담은 상품$' } }, group: true, url },
    },
    scenarios: ['S1', 'S2'].map(id => ({ id, title: id === 'S1' ? '<script>alert(1)</script> 담기' : '두 번째', covers: ['F1'], start: { url },
      steps: [{ id: `${id}.A1`, op: 'click' as const, target: 'T1' }],
      checks: [{ id: `${id}.C1`, after: `${id}.A1`, target: 'T2', read: 'count' as const, op: 'equals' as const, expected: '1',
        source: { kind: 'inferred' as const, rule: 'action-has-effect', quote: '담기를 누르면 목록이 늘어난다' } }] })),
  };
  writeFileSync(join(dir, 'plan.json'), JSON.stringify(plan));
  writeFileSync(join(dir, 'run', 'policy.json'), JSON.stringify({ origins: ['http://app.test'] }));
  writeFileSync(join(dir, 'run', 'results.json'), JSON.stringify({ problems: [], requirements: [], scenarios: ['S1', 'S2'].map(id => ({
    id, valid: true, invalid: [], start: 'ok', precondition: 'none', blocked: [], violations: [],
    steps: [{ id: `${id}.A1`, status: 'ok', evidence: [`evidence/${id}.A1.after.png`], ...(id === 'S1' ? { captureErrors: ['screenshot: 시간 초과'] } : {}) }],
    checks: [{ id: `${id}.C1`, status: id === 'S1' ? 'mismatch' : 'not_run', source: 'inferred', expected: '1', actual: '0', evidence: [`evidence/${id}.C1.png`] }], ...(id === 'S1' ? { signalsDropped: 3 } : {}) })) }));
  const system = { requirement: {}, autonomous: { bug_medium: 1, incomplete: 1 }, preparation: {}, variant: {} };
  writeFileSync(join(dir, 'run', 'verdicts.json'), JSON.stringify({ file: 'verdicts.json', stage: 'done', requirements: [], system, variants: [], features: [],
    pendingQuestions: plan.questions,
    errorSignals: [{ kind: 'http', text: 'GET 500', path: 'http://app.test/api', status: 500, at: [{ scenario: 'S1', after: 'S1.A1' }] },
      { kind: 'http', text: 'GET 403', path: 'http://app.test/admin', status: 403, normal: true, at: [{ scenario: 'S1', after: 'S1.A1' }] }],
    verdicts: [
      { id: 'S1.C1', scenario: 'S1', kind: 'check', requirements: [], observed: 'mismatch', class: 'app_defect_candidate', triage: { reason: '목록이 늘지 않음', quotes: [] },
        reproduction: 'reproduced', system: { level: 'bug_medium', reason: '일반 규칙 위반, 재현됨' } },
      { id: 'S2.C1', scenario: 'S2', kind: 'check', requirements: [], observed: 'not_run', class: 'not_run', cause: 'S2.A1', system: { level: 'incomplete', reason: '실행 안 됨(원인 S2.A1)' } },
      { id: 'S2.A1', scenario: 'S2', kind: 'act', requirements: [], observed: 'not_executed:target_changed:0', class: 'automation_failure', triage: { reason: '대상을 잘못 찾음', quotes: [] }, captureErrors: ['aria: 페이지 닫힘'],
        system: { level: 'not_bug', reason: '자동화 실패로 분류(원래 결과는 보존)' } },
    ] }));
  // 중간에 멈춘 재판정 파일. 끝난 판정(verdicts.json)을 가리면 안 된다.
  writeFileSync(join(dir, 'run', 'verdicts-2.json'), JSON.stringify({ stage: 'preclassified', verdicts: [], system: {}, requirements: [] }));
  // 기록 중에 멈춰 깨진 재판정 파일. 보고서 생성을 막지 않는다.
  writeFileSync(join(dir, 'run', 'verdicts-3.json'), '{"stage": "tri');
  writeFileSync(join(dir, 'explore.json'), JSON.stringify({ complete: false, sitemap: { templates: [{ key: url, pages: [url] }, { key: 'http://app.test/cart', pages: ['http://app.test/cart'] }],
    visited: [url], failed: [], unvisited: ['http://app.test/help'],
    audit: [{ url, findings: [{ kind: 'covered-control', viewport: 'mobile', level: 'ui_defect', target: 'button "담기"', detail: 'button "담기" 를 div "" 가 가림',
      pair: { subject: 'add', blocker: 'shade', size: [390, 844], scroll: [0, 0] }, confirmed: true },
      { kind: 'unnamed-control', viewport: 'desktop', level: 'improvement', target: 'button', detail: 'button ("Orb Lamp" 안)', confirmed: false }] }],
    auditErrors: ['http://app.test/cart: 화면 크기를 바꾸지 못함'] },
    conversations: [{ template: url, stop: 'done', planned: true, turns: 9 }, { template: 'http://app.test/cart', stop: 'stalled', planned: false, turns: 12, detail: '화면이 바뀌지 않는 행동 8번 연속' }] }));
  writeFileSync(join(dir, 'summary.json'), JSON.stringify({ startUrl: url, spentUsd: 1.23456, budgetUsd: 10, timingMs: { total: 125_000 } }));
  // 실패 시점 스크린샷(1x1 PNG)
  writeFileSync(join(dir, 'run', 'evidence', 'S1.C1.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  return dir;
}

test('P6: 실행 정보는 구독 토큰, 수집 누락, API 기준 추정을 표시하고 기존 API 비용 표기를 유지한다', () => {
  const dir = savedRun();
  const api = buildReport(dir);
  const apiHtml = renderHtml(api, dir);
  assert.equal(api.run.spentUsd, 1.2346);
  assert.match(apiHtml, /비용\(추정\)[^]*\$1\.23[^]*한도 \$10, 토큰 사용량 기준 추정/);
  assert.doesNotMatch(apiHtml, /구독 사용 토큰/);
  const tokens = cliTokens({ input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3 });
  const usages = summarizeSubscriptionUsage([subscriptionUsage('gpt-6.2-sol', tokens), null]);
  assert.deepEqual(usages.tokens, { input: 10, output: 5, cacheRead: 3, cacheCreation: 0 });
  assert.equal(usages.missingConversations, 1);
  writeFileSync(join(dir, 'summary.json'), JSON.stringify({ startUrl: url, spentUsd: 0, subscriptionUsage: usages }));
  const billed = buildReport(dir);
  assert.equal(billed.run.spentUsd, 0);
  assert.deepEqual(billed.run.subscriptionUsage, usages);
  const html = renderHtml(billed, dir);
  // 대표 보고서처럼 비용 한 값만: 구독 토큰을 단가표로 환산해 비용(추정)에 합치고, 한도·토큰 내역은 보이지 않는다.
  assert.match(html, /비용\(추정\)[^]*\$0\.00[^]*토큰 사용량 기준 추정 · 토큰이 기록되지 않은 대화·호출은 빠짐/);
  assert.doesNotMatch(html, /구독 사용 토큰|API 환산/);
  writeFileSync(join(dir, 'summary.json'), JSON.stringify({ startUrl: url, spentUsd: 0, subscriptionUsage: summarizeSubscriptionUsage([null]) }));
  assert.match(renderHtml(buildReport(dir), dir), /토큰이 기록되지 않은 대화·호출은 빠짐/);
});

test('6칸 집계는 저장된 시나리오 판정과 확정 화면 점검을 함께 센다', () => {
  const report = buildReport(savedRun());
  assert.equal(report.version, 'report/3');
  assert.equal(report.levels.confirmed_bug, 2);
  assert.equal(report.bugTypes?.ui, 1);
  assert.equal(report.levels.check_incomplete, 1);
  assert.equal(report.levels.passed, 0);
  assert.equal(report.levels.needs_rule_clarification, 1);
  assert.equal(report.bugs[0].confidence, 'medium');
});

test('같은 촬영 조건의 같은 DOM 가림 쌍은 시각 판정과 화면 점검에서 한 번 센다', () => {
  const dir = savedRun();
  const verdicts = join(dir, 'run', 'verdicts.json');
  const explore = join(dir, 'explore.json');
  const j = JSON.parse(readFileSync(verdicts, 'utf8'));
  const ex = JSON.parse(readFileSync(explore, 'utf8'));
  const size = { width: 390, height: 844 }, scroll = { x: 0, y: 0 };
  const subject = JSON.stringify(['button "담기"', 'add']), blocker = JSON.stringify(['div', 'shade']);
  const shot = { url, viewport: size, scroll, geometry: 'evidence/layout.json' };
  writeFileSync(join(dir, 'run', shot.geometry), JSON.stringify({ url, viewport: size, scroll,
    elements: [{ key: subject }, { key: blocker }], findings: [{ kind: 'control-cover', target: 0, cover: 1 }] }));
  Object.assign(j.verdicts[0], { visual: { shot, criteria: ['담기 버튼이 가려지지 않는다'],
    assessment: { blocks_use: true, criteria: [{ n: 1, status: 'unmet', evidence: '덮개에 가림', blocks_use: true, layout_claim: 'control-cover', geometry_id: 'G1' }] },
    replay: { shot, criteria: [{ n: 1, same: 'yes', geometry_id: 'G1' }] } } });
  const findings = ex.sitemap.audit[0].findings;
  Object.assign(findings[0].pair, { subject, blocker });
  findings.push({ ...findings[0], pair: { ...findings[0].pair, subject: JSON.stringify(['button "담기"', 'another-add']) } });
  writeFileSync(verdicts, JSON.stringify(j));
  writeFileSync(explore, JSON.stringify(ex));
  const report = buildReport(dir);
  assert.equal(report.bugs.length, 3);
  assert.equal(report.levels.confirmed_bug, 2);
  assert.equal(report.bugTypes?.ui, 2);
  assert.equal(report.bugs[0].findingId, report.bugs[1].findingId);
  assert.notEqual(report.bugs[0].findingId, report.bugs[2].findingId);
});

test('화면 점검 집계는 화면 크기와 페이지를 넘나드는 기존 묶음에 같은 덮개를 합친다', () => {
  const dir = savedRun();
  const explore = join(dir, 'explore.json');
  const { sitemap } = JSON.parse(readFileSync(explore, 'utf8'));
  const cart = 'http://app.test/cart', help = 'http://app.test/help';
  const focus = { kind: 'focus-invisible', target: 'focus', detail: '포커스 표시 없음', viewport: 'desktop', level: 'ui_defect', confirmed: true };
  const cover = (subject: string, blocker: string, viewport: string, scrollY = 0) => ({
    ...focus, kind: 'covered-control', target: 'div "가림막" 아래', detail: subject, viewport,
    pair: { subject, blocker, size: viewport === 'desktop' ? [1280, 720] : [390, 844], scroll: [0, scrollY] },
  });
  sitemap.visited = [url, cart, help];
  sitemap.audit = [
    { url, findings: [focus, cover('저장', '배너', 'desktop'), cover('저장', '배너', 'mobile'),
      cover('취소', '배너', 'desktop'), cover('검색', '다른 덮개', 'desktop'), cover('다음', '배너', 'desktop', 80)] },
    { url: cart, findings: [focus, { ...focus, viewport: 'mobile' }, { ...focus, target: '다른 대상' }] },
    { url: help, findings: [focus, { ...focus, kind: 'low-contrast-text' }] },
  ];
  writeFileSync(explore, JSON.stringify({ sitemap }));
  const report = buildReport(dir);
  const ids = (kind: string, target?: string) => report.bugs.filter(x => x.audit?.kind === kind &&
    (target === undefined || x.audit.target === target)).map(x => x.findingId);
  assert.equal(new Set(ids('focus-invisible', 'focus')).size, 1);
  assert.deepEqual(report.commonAudit?.map(a => [a.kind, a.pages]), [['focus-invisible', 3]]);
  const [desktop, mobile, sameCover, otherCover, otherScroll] = ids('covered-control');
  assert.deepEqual([mobile, sameCover], [desktop, desktop]);
  assert.equal(new Set([desktop, otherCover, otherScroll]).size, 3);
  assert.equal(report.uiDefects.length, 11);
  assert.equal(report.levels.confirmed_bug, 7);
  const { reportSummary } = createRequire(import.meta.url)('../../desktop/report-summary.cjs');
  assert.equal(reportSummary(report).bugTypes.total, 7);
  const html = renderHtml(report, dir);
  assert.match(html, /수정할 버그 7건 · 확정 검사/);
  assert.match(html, /고유 발견 <b>7<\/b>건/);
  assert.equal([...html.matchAll(/class="(?:audit-)?finding" id="f\d+"/g)].length, 7);
  assert.equal([...html.matchAll(/class="audit-finding" id="f\d+"/g)].length, 6);
});

test('데스크톱은 report/3 숫자를 그대로 읽고, 구버전의 보류와 자동화 실패를 매핑한다', () => {
  const { reportSummary } = createRequire(import.meta.url)('../../desktop/report-summary.cjs');
  const report = buildReport(savedRun());
  const current = reportSummary(JSON.parse(JSON.stringify(report)));
  assert.deepEqual(current.levels, report.levels);
  assert.deepEqual(current.bugTypes, report.bugTypes);
  assert.deepEqual(current.checkItems, report.checkItems);
  const old = reportSummary({ version: 'report/2', bugs: [{ level: 'bug_high', scenario: 'S1' }, { level: 'bug_medium', scenario: 'S1' }],
    hold: [{ level: 'hold', reason: '값이 달라짐 · 재현 미실행' }], uiDefects: report.uiDefects, observations: [{ held: true }],
    incomplete: { items: [{ level: 'not_bug', check: {}, classification: { class: 'automation_failure' } }] }, passed: { checks: 4 } });
  assert.deepEqual(Object.values(old.levels), [2, 1, 1, 0, 1, 4]);
  assert.deepEqual([old.bugTypes.function, old.bugTypes.ui], [1, 1]);
});

test('부록 D는 현재 항목의 판정으로 집계하고 원판정과 변경 건수를 남긴다', () => {
  const dir = savedRun();
  const planFile = join(dir, 'plan.json'), verdictFile = join(dir, 'run', 'verdicts.json'), resultFile = join(dir, 'run', 'results.json');
  const p: Plan = JSON.parse(readFileSync(planFile, 'utf8'));
  const j: Judgment = JSON.parse(readFileSync(verdictFile, 'utf8'));
  const r: RunResult = JSON.parse(readFileSync(resultFile, 'utf8'));
  const [required, autonomous] = p.scenarios;
  p.requirements.push({ id: 'R1', text: '담은 항목 한 개가 표시된다' });
  required.covers.push('R1');
  required.checks[0].source = { kind: 'requirement', id: 'R1', quote: p.requirements[0].text };
  const orig = j.verdicts[0];
  Object.assign(orig, { requirements: undefined, source: 'requirement', reproduction: 'reproduction_inconclusive',
    reproductionReason: 'execution_incomplete', reproductionDetail: '재실행 중 대상 미해결', system: { level: 'incomplete', reason: '미완료' } });

  const check = autonomous.checks[0];
  autonomous.checks.push(
    { ...check, id: 'S2.C2', after: 'start', precondition: true },
    { ...check, id: 'S2.C3', op: 'record' },
    { ...check, id: 'S2.C4' },
  );
  const passed = { ...j.verdicts[1], observed: 'passed', class: 'passed_inferred' as const };
  j.verdicts.push(
    { ...passed, id: 'S2.C2', system: { level: 'not_bug', reason: '검사 통과' } },
    { ...passed, id: 'S2.C3' },
    { ...passed, id: 'S2.C4', system: undefined },
  );
  p.targets.T3 = { target: { role: 'textbox', name: '^수량$' }, group: false, url };
  p.scenarios.push({ ...autonomous, id: 'S3', variantOf: 'S2',
    steps: [{ id: 'S3.A1', target: 'T3', op: 'fill', value: '12' }],
    checks: [{ ...check, id: 'S3.C1', after: 'S3.A1', target: 'T3', read: 'value' }],
  });
  r.scenarios.push({ ...r.scenarios[0], id: 'S3', steps: [{ id: 'S3.A1', status: 'ok' }],
    checks: [{ id: 'S3.C1', status: 'mismatch', expected: '1', actual: '12', source: 'inferred', fieldInvalid: 'aria-invalid' }],
  });
  j.verdicts.push({ ...orig, id: 'S3.C1', scenario: 'S3', source: 'inferred', requirements: [], fieldInvalid: 'aria-invalid',
    reproduction: 'reproduced', reproductionReason: undefined, reproductionDetail: undefined, system: { level: 'bug_medium', reason: '버그' },
  });
  writeFileSync(planFile, JSON.stringify(p));
  writeFileSync(verdictFile, JSON.stringify(j));
  writeFileSync(resultFile, JSON.stringify(r));

  const rep = buildReport(dir);
  assert.deepEqual(rep.system, { requirement: { needs_retest: 1 }, autonomous: { check_incomplete: 3 }, preparation: { passed: 1 }, variant: { needs_rule_clarification: 1 } });
  assert.deepEqual(rep.hold.map(x => [x.id, x.storedLevel, x.level]), [['S1.C1', 'incomplete', 'needs_retest'], ['S3.C1', 'bug_medium', 'needs_rule_clarification']]);
  assert.equal(rep.verdictChanges?.length, 5);
  assert.match(rep.hold[0].reason, /실행 미완료.*재실행 중 대상 미해결/);
  assert.deepEqual(rep.passed, { checks: 1, byClass: { passed_inferred: 1 }, records: 1 });
  const total = Object.values(rep.system).flatMap(g => Object.values(g)).reduce((a, b) => a + b, 0);
  assert.equal(total, rep.bugs.filter(x => !x.audit).length + rep.hold.length + rep.visual.length + rep.incomplete.total + rep.passed.checks);
  const html = renderHtml(rep, dir).split('<h2>D 실행 정보</h2>')[1];
  assert.ok(html.includes(`<th>검사 항목</th><td>${rep.checkItems.total}개 <span class="small">버그 확정 검사`));
  assert.match(html, /현재 규칙으로 다시 판정.*5건 바뀜.*미완료→같은 조건에서 재검사/);
});

test('보고서: 행동 뒤 지속과 재시도 상태를 보존하고 독립 재현이 없는 관찰을 결함에 넣지 않는다', () => {
  const dir = savedRun();
  const runPath = join(dir, 'run', 'results.json');
  const run: RunResult = JSON.parse(readFileSync(runPath, 'utf8'));
  const page = 'http://app.test/dispatch';
  run.scenarios[0].audits = [{ after: 'S1.A1', url: page, findings: [{ kind: 'covered-control', viewport: 'desktop', level: 'ui_defect',
    repeat: 'same-screen', target: '배차 열기', detail: '배차 열기 버튼의 클릭을 알림판이 가로챔' }] },
  { after: 'S1.A1', findings: [{ kind: 'broken-link', viewport: 'desktop', level: 'ui_defect',
    target: page, detail: '이동한 주소 /dispatch 가 404' }] }];
  writeFileSync(runPath, JSON.stringify(run));
  const planPath = join(dir, 'plan.json');
  const plan: Plan = JSON.parse(readFileSync(planPath, 'utf8'));
  plan.observations = [
    { page, note: '지도 SDK 로드 실패', kind: 'bug' },
    { page, note: '영상 소스가 차단됨', resource: { status: 'policy-blocked' } },
    { page, note: '편성표가 다시 표시됨', resource: { status: 'recovered' } },
    { page, note: '배차 결과가 두 번 표시되지 않음', resource: { status: 'repeated-function-failure' } },
  ];
  writeFileSync(planPath, JSON.stringify(plan));
  const report = buildReport(dir);
  assert.deepEqual(report.uiDefects.map(f => f.kind), ['covered-control', 'broken-link']);
  assert.ok(report.auditUnconfirmed.some(f => f.page === page && f.repeat === 'same-screen' && f.detail.includes('동일 화면 지속')));
  assert.deepEqual(report.observations.map(o => o.held ?? false), [false, false, false, true]);
  const html = renderHtml(report, dir);
  for (const text of ['정책 차단 관련', '동일 조건 재시도에서 기능 복구', '동일 조건 재시도에서 기대 기능 실패 반복', '동일 화면 지속']) assert.ok(html.includes(text), text);
});

test('보고서 영역: 사이트 구조의 묶음별로 발견을 세고, 여러 페이지에 같은 대상으로 나온 점검은 공통 영역으로 한 번만 보인다', () => {
  const dir = savedRun();
  const old = buildReport(dir);
  assert.deepEqual(old.areas?.map(a => [a.kind, a.templates.map(t => [t.template, t.bugs])]), [['all', [[url, 2], ['http://app.test/cart', 0]]]],
    '구조 정보가 없는 예전 실행은 영역 하나(전체)');
  const ex = JSON.parse(readFileSync(join(dir, 'explore.json'), 'utf8'));
  const [cart, help] = ['http://app.test/cart', 'http://app.test/help'];
  const info = (links: string[]) => ({ links: links.map(to => ({ to, text: '', layout: false })), search: false, shape: '', api: [], forms: [] });
  const unnamed = { kind: 'unnamed-control', viewport: 'desktop', level: 'improvement', target: 'button', detail: 'button', confirmed: true };
  ex.sitemap = { ...ex.sitemap, templates: [...ex.sitemap.templates, { key: help, pages: [help] }], visited: [url, cart, help],
    structure: { [url]: info([cart, help]), [cart]: info([]), [help]: info([]) },
    audit: [...ex.sitemap.audit, ...[cart, help].map(u => ({ url: u, findings: [unnamed] }))] };
  ex.sitemap.audit[0].findings.push(unnamed);
  writeFileSync(join(dir, 'explore.json'), JSON.stringify(ex));
  const r = buildReport(dir);
  assert.deepEqual(r.areas!.map(a => [a.kind, a.hub, a.templates.map(t => [t.template, t.bugs, t.ui, t.improvements])]),
    [['hub', url, [[url, 2, 1, 0], [cart, 0, 0, 0], [help, 0, 0, 0]]]], '목록 페이지가 중심 노드, 공통 영역 점검은 종류별 개수에서 뺀다');
  assert.deepEqual(r.commonAudit?.map(a => [a.kind, a.pages]), [['unnamed-control', 3]]);
  assert.equal(r.improvements.length, 3, 'report.json의 페이지별 점검 목록은 그대로다');
  const html = renderHtml(r, dir);
  assert.ok(!html.includes('공통 영역(헤더·메뉴·푸터 등) 문제다') && html.includes('화면 점검 기록과 개선 제안'), '공통 영역 발견이 개선 제안이면 화면 점검 결함에 넣지 않고 부록 B로');
  assert.ok(html.includes('<tr class="sum"><td>페이지별 합(같은 버그 중복 포함)</td>'), '페이지별 표에 중복 포함 합계 줄');
  assert.ok(html.indexOf('<h2>수정할 버그</h2>') < html.indexOf('<section class="finding"'));
  assert.ok(html.includes('<p class="small">/list에서 이어지는 페이지 › /list'), '발견마다 영역과 페이지 종류를 보인다');
});

test('보고서: 판정을 구역으로 나누고, 사람이 따라 할 절차·근거·증거를 남기며, 미완료와 범위 밖을 숨기지 않는다', async () => {
  const dir = savedRun();
  const r = buildReport(dir);
  assert.deepEqual([r.version, r.run.startUrl, r.run.endReason, r.run.spentUsd], ['report/3', 'http://app.test/list', 'incomplete', 1.2346]);
  assert.deepEqual(r.run.verdicts, { file: 'verdicts.json', stage: 'done', later: [{ file: 'verdicts-3.json', stage: 'unreadable' }, { file: 'verdicts-2.json', stage: 'preclassified' }] },
    '끝난 판정을 쓰고, 그 뒤의 끝나지 않았거나 읽을 수 없는 재판정을 함께 남긴다');
  assert.deepEqual(r.run.incompleteReasons, ['http://app.test/cart: stalled (화면이 바뀌지 않는 행동 8번 연속)'], '계획 못 한 페이지 종류와 사유');
  assert.match(r.run.scope.writes, /차단/);
  assert.deepEqual(r.bugs.map(b => [b.id, b.level, b.basis]), [['S1.C1', 'confirmed_bug', 'autonomous'], ['audit:1', 'confirmed_bug', 'autonomous']]);
  assert.deepEqual(r.bugs[0].steps, ['http://app.test/list 열기', '"Orb Lamp" 영역의 버튼 누르기'], '이름 없는 버튼도 라벨 영역으로, 읽는 말로 적는다');
  assert.deepEqual([r.bugs[0].check!.target, r.bugs[0].check!.expected, r.bugs[0].check!.actual, r.bugs[0].reproduction], ['"담은 상품" 목록 안의 목록 항목', '1', '0', { result: 'reproduced' }]);
  assert.deepEqual(r.bugs[0].evidence, ['run/evidence/S1.C1.png']);
  assert.deepEqual(r.evidenceGaps, { total: 1, items: ['S1.A1: screenshot: 시간 초과'] }, '통과한 행동의 증거 수집 실패도 센다');
  assert.deepEqual(r.incomplete.byReason, { '실행 안 됨(앞 항목에서 멈춤)': 1, '자동화 실패로 분류(원래 결과 보존)': 1 }, '사유는 항목 ID 없이 종류로 세고, 자동화 실패도 미완료 구역에 보인다');
  assert.deepEqual(r.passed, { checks: 0, byClass: {} }, '통과는 실제 통과한 검사만 센다(자동화 실패는 통과가 아니다)');
  assert.deepEqual([r.errorSignals.map(g => g.status), r.normalRejections], [[500, 403], 1], '정상 거절일 수 있는 신호도 지우지 않고 표시만 한다');
  assert.deepEqual([r.uiDefects.map(a => [a.kind, a.viewport]), r.improvements, r.auditUnconfirmed.map(a => a.kind), r.auditErrors],
    [[['covered-control', 'mobile']], [], ['unnamed-control'], ['http://app.test/cart: 화면 크기를 바꾸지 못함']],
    '확인된 점검 발견만 UI 결함·개선 제안으로 세고, 확인하지 못한 것과 점검 실패는 따로 남긴다');
  assert.deepEqual(r.coverage.templates.find(t => t.template === url)!.executedPages, [url]);
  assert.deepEqual([r.questions.map(q => q.id), r.observations.length, r.coverage.unvisitedLinks], [['Q1'], 1, ['http://app.test/help']]);

  const html = renderHtml(r, dir);
  assert.ok(html.includes('수정할 버그 2건') && html.includes('확인하지 못한 점검 발견 <b>1건') && html.includes('정상 거절일 수 있음'));
  assert.ok(html.includes('<b>S2.A1</b>') && html.includes('대상을 잘못 찾음'), '미완료 구역에 항목·원래 결과·분류 근거를 보인다');
  assert.ok(html.includes('수집 실패: aria: 페이지 닫힘'), '미완료 항목 표에도 증거 수집 실패를 보인다');
  assert.ok(html.includes('not_executed:target_changed:0'), '부록의 판정 못 한 항목에 원래 결과를 남긴다');
  assert.ok(html.includes('수집 상한을 넘어 버린 신호 3건'), '버린 오류 신호 수를 숨기지 않는다');
  // 시각 판정이 개선 제안뿐이면 UI 결함 타일에 넣지 않는다.
  const onlyImprovement = renderHtml({ ...r, bugs: [], bugTypes: undefined, visual: [{ ...r.bugs[0], level: 'improvement' }] }, dir);
  assert.ok(onlyImprovement.includes('<div class="cnt zero"><p class="big">0</p><p><i class="dot t-ui"></i><b>UI</b></p></div>'), '개선 제안은 버그 수에 넣지 않는다');
  // 버그 개수(02): 발견 단위, 유형·도메인별. 규칙 action-has-effect는 기능, 점검 가림은 UI.
  assert.deepEqual([r.bugs[0].bugType, r.uiDefects[0].bugType?.type], [{ type: 'function', basis: '일반 규칙 action-has-effect' }, 'ui']);
  assert.deepEqual(r.bugTypes, { total: 2, function: 1, routing: 0, ui: 1, input: 0, byOrigin: [{ origin: 'http://app.test', total: 2, function: 1, routing: 0, ui: 1, input: 0 }],
    byPage: [{ page: url, total: 2, function: 1, routing: 0, ui: 1, input: 0 }] });
  const sections = ['검사 범위', '유형별 버그 수', '페이지별 버그 수', '수정할 버그', '확인할 사항', '검사 미완료 · 사유 확인'];
  assert.ok(sections.every((title, i) => !i || html.indexOf(`<h2>${title}</h2>`) > html.indexOf(`<h2>${sections[i - 1]}</h2>`)));
  assert.doesNotMatch(html, /<h2>통과 검사/);
  assert.match(html, /통과 검사 0개/);
  assert.match(html, /class="lst flist"[\s\S]*?href="#f\d+"/);
  assert.match(html, /class="lbl strong">재현 방법<\/div><div>[\s\S]*?<\/ol><figure>/);
  assert.match(html, /브라우저 계산으로 확인[\s\S]*?사진 기록 없음/);
  assert.match(html, /전체 \d+건 중 대표 \d+건 · 같은 실행의 report\.html/);
  assert.doesNotMatch(html, /max-height: 230px|-webkit-line-clamp|text-overflow: ellipsis/);
  assert.ok(html.includes('<p class="lab">기대</p><p class="strong">1개</p>') && html.includes('<p class="lab">실제</p><p class="strong red">0개</p>'), '대상별 기대·실제');
  assert.ok(html.includes('<td>GET /api<p class="small">요청 오류 응답</p></td><td class="c"><b>500</b></td>'), '오류 신호 표: 경로 | 응답 | 난 곳');
  assert.ok(html.includes('<td>/list</td><td class="tot"><b>2</b></td>'), '페이지별 버그 수');
  const { targetText, readableAudit } = await import('../src/report.ts');
  assert.equal(readableAudit('a "Shop" 를 a "Maison" 가 가림'), '"Shop" 링크를 "Maison" 링크가 가림', '태그 이름을 읽는 말로, 조사는 받침에 맞춰');
  assert.equal(readableAudit('button "Today" 를 div[role=dialog] "" 가 가림'), '"Today" 버튼을 글자 없는 창이 가림', '역할이 있으면 역할 이름, 글자가 없으면 그렇게');
  assert.equal(readableAudit('글자 1곳이 배경과 거의 구분되지 않음, 예: h1 "FAQ" 1.0:1'), '글자 1곳이 배경과 거의 구분되지 않음, 예: "FAQ" 제목 1.0:1');
  assert.ok(html.includes('&quot;담기&quot; 버튼을 글자 없는 묶음이 가림'), '화면 점검 결함은 읽는 말로 보인다');
  assert.equal(readableAudit('""Account" 메뉴 항목 누르기" 뒤: a "Orders" 를 a "Maison" 가 가림'), '"Account" 메뉴 항목 누르기 뒤: "Orders" 링크를 "Maison" 링크가 가림');
  assert.equal(targetText({ role: 'link', name: '^Shop$', href: '/shop', nth: 1, of: 2 }), '"Shop" 링크 (주소 /shop) (2개 중 2번째)', '주소로 구별한 링크는 주소도 적는다');
  assert.equal(targetText({ text: String.raw`^(?!\s*Quantity\s*$)\s*\S.{0,39}$`, anchor: '^Quantity$' }), '"Quantity" 영역의 요소','읽는 말로 못 옮기는 정규식은 보이지 않는다');
  assert.equal(targetText({ role: 'paragraph', name: String.raw`^\d+ pieces? saved$` }), '문단', '선택 문법이 남으면 이름을 빼고 역할만');
  assert.equal(targetText({ role: 'paragraph', name: String.raw`^\d+ pieces saved \(total\)$` }), '"… pieces saved (total)" 문단', '숫자 자리는 …, 이스케이프한 괄호는 글자로');
  assert.equal(targetText({ role: 'paragraph', name: '^.*? (?:pieces|piece) saved$' }), '"… pieces saved" 문단', '단·복수 짝은 처음 본 형태로');
  assert.ok(!html.includes('<script>alert(1)</script>') && html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), '페이지에서 온 글자는 HTML로 해석하지 않는다');
  assert.ok(!html.includes('<b>배지</b>'));
  assert.ok(html.includes('data:image/png;base64,'), '버그 항목에는 실패 시점 화면을 넣는다');

  // 발견 제목: AI가 없으면 기대 동작 + 검사 기록으로 만든 실제 한 줄
  assert.ok(html.includes('<p class="small">&quot;담은 상품&quot; 목록 안의 목록 항목의 개수 0 (기대 1)</p>'), html.match(/실제 동작<\/p>.{0,200}/)?.[0] ?? '실제 줄 없음');

  // AI 제목: 기록에 없는 숫자는 돌려보내고, 고친 제목만 남긴다. 판정은 그대로다.
  const { writeHeadlines } = await import('../src/headline.ts');
  const { checkHeadline, actualLine, headlineFacts, findingGroups } = await import('../src/report.ts');
  const { Budget } = await import('../src/agent.ts');
  const titles = ['담기 뒤 목록 항목이 3개로 보임', '담기 버튼을 눌러도 목록 항목이 0개(기대 1개)'];
  const seen: string[] = [];
  const h = await writeHeadlines({ dir, model: 'claude-sonnet-5-5', budget: new Budget(1), send: async req => {
    const last = req.messages.at(-1)!;
    if (Array.isArray(last.content) && last.content[0].type === 'tool_result') seen.push(String((last.content[0] as { content: unknown }).content));
    const text = titles.shift()!;
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, stop_reason: 'tool_use', stop_sequence: null,
      content: [{ type: 'tool_use', id: `t${titles.length}`, name: 'headline', input: { text, type: 'input', typeReason: '필수 입력을 비운 값이 수락됨' } }],
      usage: { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } as never;
  } });
  assert.match(seen[0], /숫자 3은 검사 기록/);
  assert.deepEqual(Object.values(h).map(x => x.text), ['담기 버튼을 눌러도 목록 항목이 0개(기대 1개)']);
  const titled = buildReport(dir);
  assert.deepEqual(titled.bugs.map(b => b.level), r.bugs.map(b => b.level), '제목은 판정을 바꾸지 않는다');
  // 제목과 함께 받은 AI 유형은 그 발견의 표시 유형과 유형별 집계를 바꾼다(묶음·판정은 그대로).
  assert.deepEqual(Object.values(h).map(x => [x.type, x.typeReason]), [['input', '필수 입력을 비운 값이 수락됨']]);
  assert.deepEqual(titled.bugs[0].bugType, { type: 'input', basis: 'AI 분류: 필수 입력을 비운 값이 수락됨' });
  assert.equal(titled.bugTypes?.input, 1);
  const titledHtml = renderHtml(titled, dir);
  assert.ok(titledHtml.includes('담기 버튼을 눌러도 목록 항목이 0개(기대 1개)') && titledHtml.includes('<p class="lab">기대 동작</p><p class="strong">&lt;script&gt;'), '제목 아래에 기대 동작을 남긴다');
  assert.deepEqual(checkHeadline('"Orb Lamp" 버튼', 'x "Orb Lamp" 영역'), []);
  assert.deepEqual(checkHeadline('"Orb Lampe" 버튼', 'x "Orb Lamp" 영역'), ['인용 "Orb Lampe"은 검사 기록에 그대로 없습니다']);
  assert.match(checkHeadline('가'.repeat(61), '')[0], /60자 이내/);
  // 분류 근거(AI 판단)·영향 페이지 수에만 있는 숫자는 대조에 쓰지 않는다.
  const facts = headlineFacts(findingGroups(titled)[0]);
  assert.ok(facts.text.includes('분류 근거') && !facts.verifiable.includes('분류 근거'));
  // 판정이 바뀌어 사실이 달라졌거나 손으로 고친 제목(대조 실패)은 쓰지 않는다.
  const saved = JSON.parse(readFileSync(join(dir, 'headlines.json'), 'utf8'));
  const key = Object.keys(saved)[0];
  writeFileSync(join(dir, 'headlines.json'), JSON.stringify({ [key]: { ...saved[key], facts: 'stale' } }));
  const stale = buildReport(dir);
  assert.deepEqual([stale.headlines?.[key], stale.headlinesRejected], [undefined, 1], '예전 사실로 만든 제목은 버리고 버린 수를 남긴다');
  assert.ok(renderHtml(stale, dir).includes('0개 사용, 1개 버림'));
  writeFileSync(join(dir, 'headlines.json'), JSON.stringify({ [key]: { ...saved[key], text: '목록 항목이 7개로 보임' } }));
  assert.equal(buildReport(dir).headlines?.[key], undefined, '대조를 통과하지 못한 제목');
  writeFileSync(join(dir, 'headlines.json'), JSON.stringify(saved));
  assert.equal(buildReport(dir).headlinesRejected, 0);
  // 지문은 판정 데이터를 담는다: 필드 하나만 바뀌어도 지문이 바뀐다(보고서 문구는 지문에 들어가지 않는다).
  const { factsHash } = await import('../src/report.ts');
  const b0 = titled.bugs[0];
  const changed = [
    { ...b0, page: 'http://app.test/other' }, { ...b0, steps: [...b0.steps, '하나 더'] }, { ...b0, level: 'confirmed_bug' as const, confidence: 'high' as const },
    { ...b0, check: { ...b0.check!, actual: '9' } }, { ...b0, classification: { ...b0.classification, reason: '다른 근거' } },
    { ...b0, visual: { criteria: [{ text: '조건', status: 'unmet', evidence: '다른 화면' }] } },
  ];
  for (const c of changed) assert.notEqual(factsHash([c]), factsHash([b0]), JSON.stringify(c).slice(0, 80));
  assert.equal(factsHash([structuredClone(b0)]), factsHash([b0]));
  assert.match(factsHash([b0]), /^d1:/, '지문 형식 표시');
  // 비교 방식마다 실패의 뜻을 바꾸지 않고 쓴다.
  const item = (op: string, read: string, expected: string, actual: string) => actualLine({ ...r.bugs[0], check: { ...r.bugs[0].check!, op, read, expected, actual, target: '카드' } });
  assert.equal(item('not_equals', 'items', '["a"]', '["a"]'), '카드: 달라야 할 목록과 같음');
  assert.equal(item('sorted_asc', 'items', 'number', '["3","1"]'), '카드: 오름차순이 아님');
  assert.equal(item('all_contain', 'items', 'Lamp', '["Lamp","Vase"]'), '카드: "Lamp" 미포함 항목 있음');
  assert.equal(item('less', 'text', '10', '12'), '카드의 글자 12 (기대: 10보다 작음)');
  assert.equal(actualLine({ ...r.bugs[0], visual: { criteria: [{ text: '제목이 헤더에 가려지지 않는다', status: 'met' }, { text: '버튼이 보인다', status: 'unmet', evidence: '헤더가 버튼 위를 덮음' }] } }),
    '화면 조건 2개 중 1개 위반 — 헤더가 버튼 위를 덮음', '시각 판정은 첫 위반 조건의 근거를 붙인다');
  assert.equal(item('same_number', 'count', '2 pieces saved', '1'), '카드의 개수 1 (기대: "2 pieces saved"의 숫자와 같음)');

  // 저장된 결과로 보고서만 다시 만든다. 다시 만들어도 같은 report.json이다.
  const first = await writeReport(dir, browser);
  assert.ok(first.pdf, first.pdfError ?? "PDF 없음");
  assert.equal(readFileSync(first.pdf!).subarray(0, 4).toString(), '%PDF');
  const before = readFileSync(join(dir, 'report.json'), 'utf8');
  await writeReport(dir, browser);
  assert.equal(readFileSync(join(dir, 'report.json'), 'utf8'), before);
});

test('버그 유형: 규칙·읽기·앞선 입력으로 나누고, 애매하면 시각 > 입력 규칙 > 이동 규칙 > 그 밖의 규칙 > 앞선 입력 > 주소 순서', async () => {
  const { bugTypeOf } = await import('../src/report.ts');
  const targets = { T1: { target: { role: 'textbox', name: '^Password$' } }, T2: { target: { role: 'searchbox' } } } as unknown as Plan['targets'];
  const steps = [{ id: 'S.A1', op: 'fill' as const, target: 'T1', value: '12345678' }, { id: 'S.A2', op: 'click' as const, target: 'T3' }];
  const chk = (read: string, rule?: string, after = 'S.A2') => ({ id: 'S.C1', after, read, op: 'equals', expected: 'x', source: { kind: rule ? 'inferred' : 'constraint', ...(rule ? { rule } : {}) } }) as never;
  const t = (c: never, st = steps, visual = false) => bugTypeOf(c, st, targets, visual).type;
  assert.equal(t(chk('text', 'required-input')), 'input');
  assert.equal(t(chk('visible', 'no-error-page')), 'routing');
  assert.equal(t(chk('url', 'link-target')), 'routing');
  assert.equal(t(chk('value', 'action-has-effect')), 'function', '값을 넣었어도 다른 버튼 효과를 보는 일반 규칙은 기능');
  assert.equal(t(chk('url')), 'input', '규칙 없이 값을 넣은 뒤 가입이 받아들여졌는지 본 검사는 입력 검증');
  assert.equal(t(chk('text'), [steps[1]]), 'function');
  assert.equal(t(chk('url'), [steps[1]]), 'routing', '값 입력 없이 이동 뒤 주소를 본 검사');
  assert.equal(t(chk('text'), [{ ...steps[0], target: 'T2' }, steps[1]]), 'function', '검색칸 입력은 입력 검증으로 보지 않는다');
  assert.equal(t(chk('text', undefined, 'start')), 'function', '입력 전에 본 검사');
  assert.equal(t(chk('visual', 'content-readable')), 'ui');
  assert.equal(t(chk('text', 'spelling')), 'ui', '품질 규칙(3묶음)');
  assert.equal(t(chk('text', 'required-input'), steps, true), 'ui', '시각 판정이 가장 먼저');
  assert.equal(bugTypeOf(undefined, steps, targets, false).type, 'function', '행동 실패');
  // 고른 값(라디오)을 이동한 다른 화면의 값과 비교하면 라우팅, 링크 글자(고른 값 아님)를 상세와 비교하면 기능 그대로.
  const pages = { R: { target: { role: 'radio', name: '^40년$' }, url: 'http://a.test/rates' }, L: { target: { role: 'link' }, url: 'http://a.test/rates' },
    F: { target: { role: 'spinbutton', name: '^기간$' }, url: 'http://a.test/loan' }, G: { target: { role: 'tab' }, url: 'http://a.test/rates' } } as unknown as Plan['targets'];
  const moves = (first: string) => [{ id: 'S.A1', op: 'click' as const, target: first }, { id: 'S.A2', op: 'click' as const, target: 'L' }];
  const ref = (target: string) => ({ id: 'S.C0', after: 'start', target, read: 'text', op: 'record', source: { kind: 'observed' } }) as never;
  const carry = (target = 'F') => ({ id: 'S.C1', after: 'S.A2', target, read: 'value', op: 'same_number', expected_from: 'S.C0', source: { kind: 'inferred', rule: 'values-agree' } }) as never;
  assert.equal(bugTypeOf(carry(), moves('R'), pages, false, [ref('R'), carry()]).type, 'routing', '라디오로 고른 값이 다음 화면에 이어지는지');
  assert.equal(bugTypeOf(carry(), moves('L'), pages, false, [ref('L'), carry()]).type, 'function', '누른 링크 글자와 상세의 값 비교는 기능');
  assert.equal(bugTypeOf(carry('G'), moves('R'), pages, false, [ref('R'), carry('G')]).type, 'function', '같은 화면 안의 비교는 기능');
});

test('행동 실행 집계: 시도 기준 실패율, 시도하지 못한 행동의 원인, 같은 대상의 반복 실패', async () => {
  const { actionSummary } = await import('../src/report.ts');
  const step = (id: string, target?: string) => ({ id, op: 'click' as const, ...(target ? { target } : {}) });
  const plan = { scenarios: [
    { id: 'S1', steps: [step('S1.A1', 'T1'), step('S1.A2', 'T2')] },
    // 같은 버튼을 다른 ID(T3)로 pin했다. 반복 실패는 같은 대상으로 묶는다.
    { id: 'S2', steps: [step('S2.A1', 'T3')] },
    { id: 'S3', steps: [step('S3.A1')] },
    { id: 'S4', steps: [step('S4.A1')] },
    { id: 'S5', steps: [step('S5.A1')] },
  ], targets: { T1: { target: { role: 'button', name: '^담기$' } }, T3: { target: { role: 'button', name: '^담기$' } } } } as unknown as Plan;
  const res = (id: string, steps: { id: string; status: string; reason?: string }[], extra = {}) =>
    [id, { id, valid: true, invalid: [], start: 'ok', precondition: 'none', steps, checks: [], blocked: [], violations: [], ...extra }] as const;
  const a = actionSummary(plan, new Map<string, any>([
    res('S1', [{ id: 'S1.A1', status: 'not_executed', reason: 'target_changed' }, { id: 'S1.A2', status: 'not_run' }]),
    res('S2', [{ id: 'S2.A1', status: 'uncertain_execution' }]),
    res('S3', [{ id: 'S3.A1', status: 'ok' }]),
    res('S4', [{ id: 'S4.A1', status: 'not_run' }], { start: 'failed' }),
    res('S5', [{ id: 'S5.A1', status: 'ok' }], { valid: false }),
  ]));
  assert.deepEqual(a, { planned: 6, attempted: 3, completed: 1, notExecuted: { target_changed: 1 }, uncertain: 1,
    notRun: { '앞 행동에서 멈춤': 1, '시작 실패': 1 }, invalid: 1, policyBlocked: 0, failureRate: 0.667, repeated: [{ target: 'T1', failures: 2, steps: ['S1.A1', 'S2.A1'] }] });
});

test('공통 원인 의심: 실패 시점 화면 알림(status·alert)에 같은 글자가 보인 발견을 묶어 보이고, 판정은 바꾸지 않는다', async () => {
  // 실제 Playwright snapshot 형식(기본·ai 모드)에서 알림 글자만 읽는지 확인한다.
  const page = await browser.newPage();
  await page.setContent('<div role="status">crypto.randomUUID is not a function</div><div role="alert">저장 실패</div><p>보통 글</p><div role="status"></div>');
  for (const aria of [await page.locator('body').ariaSnapshot(), await page.locator('body').ariaSnapshot({ mode: 'ai' })]) {
    assert.deepEqual(noticesIn(aria), ['crypto.randomUUID is not a function', '저장 실패'], aria);
  }
  await page.close();

  const dir = savedRun();
  const v = JSON.parse(readFileSync(join(dir, 'run', 'verdicts.json'), 'utf8'));
  // S2도 같은 앱 오류 뒤에 실패한 버그로 바꾼다.
  v.verdicts[1] = { ...v.verdicts[0], id: 'S2.C1', scenario: 'S2' };
  writeFileSync(join(dir, 'run', 'verdicts.json'), JSON.stringify(v));
  const res = JSON.parse(readFileSync(join(dir, 'run', 'results.json'), 'utf8'));
  for (const s of res.scenarios) s.checks[0] = { ...s.checks[0], status: 'mismatch', evidence: [`evidence/${s.id}.C1.aria.txt`] };
  writeFileSync(join(dir, 'run', 'results.json'), JSON.stringify(res));
  // S2의 알림은 같은 오류 문구 뒤에 안내가 붙는다. 짧은 "Saved"는 둘 다 보여도 우연일 수 있어 묶지 않는다.
  writeFileSync(join(dir, 'run', 'evidence', 'S1.C1.aria.txt'), '- main:\n  - status: crypto.randomUUID is not a function\n  - alert: S1에만 있는 알림\n  - status: Saved\n');
  writeFileSync(join(dir, 'run', 'evidence', 'S2.C1.aria.txt'), '- main:\n  - status: crypto.randomUUID is not a function Your unsaved input is retained.\n  - status: Saved\n');
  const r = buildReport(dir);
  assert.deepEqual(r.commonNotices, [{ text: 'crypto.randomUUID is not a function', findings: ['S1', 'S2'] }], '한 발견에만 보인 알림·짧은 알림은 묶지 않는다');
  assert.deepEqual(r.bugs.map(x => x.level), ['confirmed_bug', 'confirmed_bug', 'confirmed_bug'], '판정은 그대로');
  assert.match(renderHtml(r, dir), /같은 화면 알림<\/b> · 발견 1, 2/);
  // 알림이 하나의 발견에만 있으면 칸이 없다.
  writeFileSync(join(dir, 'run', 'evidence', 'S2.C1.aria.txt'), '- main:\n  - status: 다른 알림\n');
  assert.equal(buildReport(dir).commonNotices, undefined);
});

test('관찰 메모 합치기: 같은 관찰을 다시 적은 메모는 하나로(긴 글, 버그 후보·검사 연결 모음), 다른 관찰은 그대로', () => {
  const n = (note: string, bug = false, checkedBy: string[] = []) => ({ note, bug, checkedBy });
  const out = mergeNotes([
    n("안내 제목이 '메시지은(는) 로그인하면 볼 수 있어요'로 조사 템플릿이 그대로 노출됨('메시지는'이 맞음)."),
    n('로그인 요청이 쓰기 차단되어 로그인 후 메시지 목록은 확인할 수 없음.'),
    n("안내 제목이 '메시지은(는) 로그인하면 볼 수 있어요'로 조사 템플릿이 그대로 노출됨('메시지는'이 맞음). 템플릿 문제라 관찰로 남김.", true, ['S2301']),
    n('Add All to Bag 안내가 moved인데 위시리스트에 그대로 남아 있음.'),
  ]);
  assert.equal(out.length, 3);
  assert.deepEqual([out[0].merged, out[0].bug, out[0].checkedBy], [1, true, ['S2301']]);
  assert.match(out[0].note, /템플릿 문제라 관찰로 남김/, '긴 글을 남긴다');
  assert.deepEqual(out.slice(1).map(x => x.merged), [0, 0]);
});

test('관찰 전용 실행: 계획·실행 파일 없이 탐색 범위와 종료 상태, 보류 카드가 담긴 보고서를 만든다', async () => {
  const runs = fileURLToPath(new URL('../runs/', import.meta.url));
  mkdirSync(runs, { recursive: true });
  const dir = mkdtempSync(join(runs, 'test-observations-'));
  const page = 'http://other.test/result';
  const issue = { page, note: '저장 결과가 0으로 표시됨', kind: 'bug', evidence: { url: page, quote: '저장 결과 0', expected: '저장 결과는 1이어야 한다.',
    basis: { kind: 'requirement', detail: 'R3' }, excerpt: '- region "저장 결과":\n  - status: 저장 결과 0', shotError: '시간 초과', steps: [
      { op: 'navigate', url }, { op: 'viewport', value: 'mobile', url }, { op: 'click', target: '옵션 열기', url }, { op: 'click', target: '기록 추가', url },
      { op: 'navigate', url: page }, { op: 'click', uncertain: true }, { op: 'press', value: 'Enter', url: page },
    ] } };
  writeFileSync(join(dir, 'explore.json'), JSON.stringify({ stop: 'no_submit', detail: '계획 제출 없이 탐색 종료', complete: false, observations: [issue],
    exploredUrls: [url, page], sitemap: { templates: [{ key: url, pages: [url] }, { key: page, pages: [page] }],
      visited: [url, page], failed: [], unvisited: ['http://app.test/help'] },
    conversations: [{ template: url, stop: 'no_submit', planned: false, turns: 4 }, { template: page, stop: 'not_attempted', planned: false, turns: 0, detail: '탐색 시간 한도' }] }));
  writeFileSync(join(dir, 'summary.json'), JSON.stringify({ startUrl: url, spentUsd: 0.12, budgetUsd: 1 }));
  const r = await writeReport(dir, browser);
  assert.equal(existsSync(join(dir, 'run')), false);
  assert.deepEqual(r.report.run.scenarios, { planned: 0, started: 0 });
  assert.equal(r.report.passed.checks, 0);
  assert.equal(r.report.bugs.length, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')).observations, [{ ...issue, held: true, outcome: { level: 'needs_evidence_review', reason: '관련 버그 없음' } }]);
  assert.ok(r.pdf, r.pdfError ?? 'PDF 파일 없음');
  assert.equal(readFileSync(r.pdf).subarray(0, 5).toString(), '%PDF-');
  const html = readFileSync(join(dir, 'report.html'), 'utf8');
  const card = html.slice(html.indexOf('이상 징후 검토 <b>1건</b></h3>'), html.indexOf('<h2>검사 미완료 · 사유 확인</h2>'));
  for (const text of ['class="hold"', '기대 동작', issue.evidence.expected, '요구사항 R3', issue.note, '증거', '본 순간 보고', '발견 과정',
    '보고 시점 촬영 실패 — 시간 초과', '(실행 여부 불명확)', 'http://other.test/result 열기', 'region &quot;저장 결과&quot;']) assert.ok(card.includes(text), text);
  assert.match(card, /<details[^>]*>[^]*기록 추가[^]*<\/details>/);
  assert.match(html, /실행 검사 0개/);
  assert.match(html, /no_submit[^<]*계획 제출 없이 탐색 종료/);
  assert.match(html, /탐색 시간 한도/);
  assert.match(html, /방문하지 않은 링크 <b>1개/);
  assert.match(html, /\$0\.12/);
});

test('보류 카드: 같은 시나리오의 다른 판정이 있어도 관찰을 유지하고 관련 검사만 표시한다', () => {
  const dir = savedRun();
  const path = join(dir, 'plan.json');
  const plan: Plan = JSON.parse(readFileSync(path, 'utf8'));
  const note = 'S1, S2 장바구니가 갱신된 뒤 배송비가 두 번 합산됨';
  plan.observations.push({ page: url, kind: 'bug', note, evidence: { url, quote: '배송비 6,000원' } });
  plan.scenarios[0].checks.push({ ...plan.scenarios[0].checks[0], id: 'S1.C2' });
  plan.scenarios[1].checks.push({ ...plan.scenarios[1].checks[0], id: 'S2.C2' });
  writeFileSync(path, JSON.stringify(plan));
  const verdictsPath = join(dir, 'run', 'verdicts.json');
  const judgment = JSON.parse(readFileSync(verdictsPath, 'utf8'));
  judgment.verdicts.push({ id: 'S1.C2', scenario: 'S1', kind: 'check', observed: 'passed', class: 'passed_inferred',
    system: { level: 'not_bug', reason: '검사 통과' } });
  judgment.verdicts.push({ id: 'S2.C2', scenario: 'S2', kind: 'check', observed: 'passed', class: 'passed_inferred' });
  writeFileSync(verdictsPath, JSON.stringify(judgment));
  const report = buildReport(dir);
  assert.equal(report.observations.find(o => o.note === note)?.held, true);
  const html = renderHtml(report, dir);
  const card = html.slice(html.indexOf('이상 징후 검토 <b>1건</b></h3>'), html.indexOf('<h2>검사 미완료 · 사유 확인</h2>'));
  assert.match(card, /관련 시나리오\(메모\): S1 \(판정: 수정할 버그, 통과\), S2 \(판정: 검사 미완료 · 사유 확인\)/);
  assert.ok(card.includes(note));
  assert.match(card, /<div class="lbl">증거<\/div>/, '기대가 없는 예전 관찰도 증거를 보인다');
  assert.doesNotMatch(card, /<div class="lbl">기대 동작<\/div>/);
  const appendix = html.slice(html.indexOf('C 탐색 중 관찰한 이상'), html.indexOf('D 실행 정보'));
  assert.ok(!appendix.includes(note));
});

test('P5·P6: 저장본의 링크 유무와 무관하게 실행 조건과 대상이 같은 관찰만 한 번 센다', () => {
  const dir = savedRun();
  writeFileSync(join(dir, 'explore.json'), '{}');
  const planPath = join(dir, 'plan.json');
  const resultsPath = join(dir, 'run', 'results.json');
  const plan: Plan = JSON.parse(readFileSync(planPath, 'utf8'));
  const results: RunResult = JSON.parse(readFileSync(resultsPath, 'utf8'));
  const target = { role: 'region', name: '^목록 결과 \\[새 항목\\]$' };
  plan.targets.T2 = { target, group: false, url };
  const check = plan.scenarios[0].checks[0];
  Object.assign(check, { read: 'text', expected: '완료' });
  const result = results.scenarios[0].checks[0];
  Object.assign(result, { url, expected: '완료', actual: '대기' });
  writeFileSync(resultsPath, JSON.stringify(results));
  writeFileSync(join(dir, 'run', 'manifest.json'), JSON.stringify({ loggedIn: false }));
  const base: Observation = { page: url, observationId: 'O-base', note: '목록이 갱신되지 않음', kind: 'bug',
    occurrence: { conversationId: 'D1', url, login: 'anonymous', viewport: { width: 1280, height: 720 } },
    evidence: { url, quote: '[새 항목]' } };
  const observe = (id: string, opts: Partial<Observation> = {}): Observation => ({ ...base, observationId: id, ...opts });
  const legacy = { confirmation: { checkId: check.id, measurement: '예전 저장 링크' } };
  plan.observations = [
    observe('O-match'),
    { ...observe('O-other', { evidence: { url, quote: '배송료 누락' } }), ...legacy },
    observe('O-ambiguous', { evidence: { url, quote: '[새 항목]', ambiguousQuote: true } }),
    observe('O-other-role', { evidence: { url, quote: '[새 항목]', excerpt: '- status: [새 항목]' } }),
    observe('O-login', { occurrence: { ...base.occurrence!, login: 'authenticated' } }),
    observe('O-size', { occurrence: { ...base.occurrence!, viewport: { width: 390, height: 844 } } }),
    observe('O-page', { occurrence: { ...base.occurrence!, url: 'http://app.test/another' } }),
    observe('O-query', { occurrence: { ...base.occurrence!, url: url + '?id=other' } }),
    observe('O-missing', { occurrence: undefined }),
  ];
  writeFileSync(planPath, JSON.stringify(plan));
  const report = buildReport(dir);
  const outcome = (id: string) => report.observations.find(o => o.observationId === id)?.outcome?.reason;
  assert.equal(report.version, 'report/3');
  assert.equal(report.levels.confirmed_bug, 1);
  assert.equal(report.levels.needs_evidence_review, 8);
  assert.deepEqual(report.bugs[0].observationIds, ['O-match']);
  assert.equal(report.observations.find(o => o.observationId === 'O-match')?.relatedBugId, 'S1.C1');
  assert.equal(outcome('O-match'), undefined);
  assert.equal(outcome('O-ambiguous'), '같은 결함일 수 있음: S1.C1');
  assert.equal(outcome('O-missing'), '같은 결함일 수 있음: S1.C1');
  assert.equal(outcome('O-query'), '같은 결함일 수 있음: S1.C1');
  assert.equal(outcome('O-other-role'), '같은 결함일 수 있음: S1.C1');
  for (const id of ['O-other', 'O-login', 'O-size', 'O-page']) assert.equal(outcome(id), '관련 버그 없음', id);
  const html = renderHtml(report, dir);
  assert.match(html, /관련 버그: S1\.C1/);
  assert.match(html, /같은 결함일 수 있음: S1\.C1/);
  assert.match(html, /버그와 관찰을 각각 집계/);

  // 같은 결과를 읽어도 비교 기준을 다른 URL에서 읽은 경우에는 관찰을 따로 남긴다.
  const reference = { ...check, id: 'S1.C0', after: 'start', op: 'record' as const, target: 'T1' };
  plan.scenarios[0].checks.unshift(reference);
  check.expected_from = reference.id;
  delete check.expected;
  const measurement = { target, quoteInTarget: true, read: check.read, op: check.op,
    reference: { target: plan.targets.T1.target, url, read: 'text' as const, actionIndex: 0 } };
  plan.observations = [observe('O-reference', { evidence: { ...base.evidence!, measurement } })];
  results.scenarios[0].checks.unshift({ ...result, id: reference.id, url: url + '?id=other', status: 'passed' });
  writeFileSync(planPath, JSON.stringify(plan));
  writeFileSync(resultsPath, JSON.stringify(results));
  assert.equal(buildReport(dir).observations[0].outcome?.reason, '같은 결함일 수 있음: S1.C1');
  results.scenarios[0].checks[0].url = url;
  writeFileSync(resultsPath, JSON.stringify(results));
  assert.equal(buildReport(dir).observations[0].relatedBugId, 'S1.C1');

  // 예전 판정이 실제 읽기 URL 미확인으로 미완료였으면 재생성해도 등급을 유지한다.
  Object.assign(check, { confirmationUrl: url + '?id=original' });
  const verdictsPath = join(dir, 'run', 'verdicts.json');
  const judgment: Judgment = JSON.parse(readFileSync(verdictsPath, 'utf8'));
  const verdict = judgment.verdicts[0];
  verdict.system = { level: 'check_incomplete', reason: '관찰과 같은 URL에서 값을 읽었는지 확인하지 못함' };
  writeFileSync(planPath, JSON.stringify(plan));
  writeFileSync(verdictsPath, JSON.stringify(judgment));
  const replay = buildReport(dir);
  assert.equal(replay.levels.confirmed_bug, 0);
  assert.equal(replay.incomplete.items.find(x => x.id === check.id)?.level, 'check_incomplete');

  plan.scenarios[0].checks = [{ ...check, expected_from: undefined, expected: '완료' }];
  plan.observations = [observe('O-assigned'), observe('O-unassigned')];
  result.status = 'passed';
  results.scenarios[0].checks = [result];
  Object.assign(verdict, { class: 'passed_inferred', observed: 'passed', system: { level: 'passed', reason: '통과' } });
  writeFileSync(planPath, JSON.stringify(plan));
  writeFileSync(resultsPath, JSON.stringify(results));
  writeFileSync(verdictsPath, JSON.stringify(judgment));
  writeFileSync(join(dir, 'explore.json'), JSON.stringify({ conversations: [{
    template: url, stop: 'done', turns: 5, planned: true, confirmationScenarios: ['S1'], confirmationObservationIds: ['O-assigned'],
  }] }));
  const passed = buildReport(dir);
  assert.equal(passed.levels.passed, 1);
  assert.deepEqual(passed.observations.map(o => o.outcome?.reason), ['관련 검사에서 위반 없음', '관련 버그 없음']);
});

test('관찰 병합: 대표 메모의 본문·페이지·인용·사진이 한 묶음으로 남는다', () => {
  const note = '저장 결과의 합계 값이 입력한 수량과 달라 보임';
  const original = { note, page: url, bug: true, checkedBy: ['S1'], ground: { quotes: ['이전 값'] } };
  const supported = { ...original, note: note + '. 합계가 7로 표시됨.', page: url + '?after',
    checkedBy: ['S2'], ground: undefined, evidence: { url: url + '?after', quote: '합계 7', shot: 'explore-shots/result.png' } };
  const longer = { ...original, note: supported.note + ' 검토 중 다른 메모를 보탰음.', page: url + '?later', checkedBy: [] };
  assert.deepEqual(mergeNotes([original, supported, longer]), [{ ...supported, merged: 2, checkedBy: ['S1', 'S2'] }]);
  const other = { ...supported, note: note + '. 배송비가 3으로 표시됨.', checkedBy: ['S2'],
    evidence: { ...supported.evidence, quote: '배송비 3', shot: 'explore-shots/fee.png' } };
  assert.deepEqual(mergeNotes([supported, other]), [{ ...supported, merged: 0 }, { ...other, merged: 0 }]);
});

test('보류 카드: 같은 도메인의 서로 다른 페이지에서 본 이상은 각각 남긴다', () => {
  const dir = savedRun();
  const path = join(dir, 'plan.json');
  const plan: Plan = JSON.parse(readFileSync(path, 'utf8'));
  const cart = 'http://app.test/cart';
  const note = '저장 결과의 합계 값이 입력한 수량과 달라 보임';
  plan.observations.push(
    { page: url, kind: 'bug', note: note + '. 목록 합계가 7로 표시됨.', evidence: { url, quote: '목록 합계 7' } },
    { page: cart, kind: 'bug', note: note + '. 장바구니 합계가 8로 표시됨.', evidence: { url: cart, quote: '장바구니 합계 8' } },
    { page: '/settings', kind: 'bug', note: '뒤로 이동 후 탭이 유지되지 않음' },
  );
  writeFileSync(path, JSON.stringify(plan));
  const html = renderHtml(buildReport(dir), dir);
  assert.match(html, /이상 징후 검토 <b>3건/);
  assert.ok(html.includes('목록 합계 7') && html.includes('장바구니 합계 8'));
  assert.ok(html.includes('뒤로 이동 후 탭이 유지되지 않음'));
});

test('관찰 근거: 메모를 낸 탐색 턴을 찾아, 메모가 인용한 글자 중 그 대화가 받은 화면에 있던 것을 남긴다', () => {
  const note = "자기소개 201자가 받아들여지고 카운터가 201/200, 안내 '최대 200자'인데 저장(PATCH /api/me)됨";
  const turns = [
    { request: { messages: [{ role: 'user', content: '시작' }] }, response: { content: [{ type: 'text', text: '다른 말' }] } },
    { request: { messages: [{ role: 'user', content: [{ type: 'tool_result', content: '입력함. 현재 URL: http://x/settings\n바뀐 화면:\n- generic [ref=e9]: 201/200\n- text: 최대 200자' }] }] },
      response: { content: [{ type: 'tool_use', name: 'submit_plan', input: { observations: [{ page: 'http://x/settings', note }] } }] } },
  ];
  const g = groundNote(note, turns)!;
  assert.deepEqual(g.quotes, ['최대 200자', '201/200']);
  assert.equal(g.total, 3, 'PATCH /api/me는 화면 기록에 없다');
  assert.equal(g.url, 'http://x/settings');
  assert.equal(groundNote('어디에도 없는 메모', turns), undefined);
  assert.equal(groundNote(note, [...turns, { response: { content: [{ text: note.slice(0, 40) + ' 다른 뒷부분' }] } }]), undefined);
});

test('관찰 근거: 성공한 화면 본문과 diff의 현재 값만 남기고 비밀번호와 하네스 문장은 가린다', () => {
  const note = "'201/200'과 '최대 200자'가 보임. '200/200', '사라진 안내', '비밀번호 확인', 'abc1234', 'secret-child', '옛 비밀번호 값', '도구 실패', '진행 문구', POST /api/messages";
  const turn = {
    request: { messages: [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'snap', name: 'snapshot' }, { type: 'tool_use', id: 'click', name: 'click' },
        { type: 'tool_use', id: 'failed', name: 'snapshot' }] },
      { role: 'user', content: [
        { type: 'tool_result', tool_use_id: 'snap', content: '- main:\n  - text: 최대 200자\n  - textbox "Password: confirmation" [ref=e3]:\n    - text: secret-child' },
        { type: 'tool_result', tool_use_id: 'click', content: [
          '클릭함. 현재 URL: http://x/settings', '정책 위반: 차단', '테스트 정책이 막은 앱 요청(앱 결함 아님): POST /api/messages (쓰기 차단).',
          '바뀐 부분(행동 전과 비교, 나머지는 그대로. 전체가 필요하면 snapshot):', '~ 바뀜: status [ref=e1]: 200/200', '  → status [ref=e1]: 201/200',
          '- 사라짐: paragraph [ref=e4]: 사라진 안내', '~ 바뀜: textbox "비밀번호 확인" [ref=e2]: 옛 비밀번호 값',
          '  → textbox "비밀번호 확인" [ref=e2]: abc1234', '[진행] 진행 문구',
        ].join('\n') },
        { type: 'tool_result', tool_use_id: 'failed', is_error: true, content: '도구 오류: 도구 실패\n- text: 도구 실패' },
      ] },
    ] },
    response: { content: [{ type: 'tool_use', name: 'submit_plan', input: { observations: [{ note }] } }] },
  };
  const ground = groundNote(note, [turn])!;
  assert.deepEqual(ground.quotes, ['201/200', '최대 200자', '비밀번호 확인']);
  assert.equal(ground.line, '- status [ref=e1]: 201/200');
  assert.equal(ground.url, 'http://x/settings');
  assert.doesNotMatch(groundNote("'비밀번호 확인'", [{ ...turn, response: "'비밀번호 확인'" }])!.line!, /abc1234/);
});
