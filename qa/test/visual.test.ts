import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import type Anthropic from '@anthropic-ai/sdk';
import { runPlan } from '../src/run.ts';
import { judge } from '../src/triage.ts';
import { buildReport, renderHtml } from '../src/report.ts';
import { writeFileSync } from 'node:fs';
import { Budget, IMAGE_TOKENS, PRICES } from '../src/agent.ts';
import { validate, criteriaOf, type Plan, type Pinned } from '../src/plan.ts';
import { checkAssessment, decide, judgeVisual, replayResult, replayVisual } from '../src/visual.ts';
import type { RunResult } from '../src/run.ts';
import type { Verdict } from '../src/triage.ts';
import { mkdirSync } from 'node:fs';

let server: Server | undefined;
let origin = '';
const opens = new Map<string, number>();
before(async () => {
  server = createServer(async (req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    try {
      const url = new URL(req.url!, 'http://local');
      let html = await readFile(new URL(`./fixtures${url.pathname}`, import.meta.url), 'utf8');
      const seen = opens.get(url.href) ?? 0;
      opens.set(url.href, seen + 1);
      if (seen && url.searchParams.has('transient')) html = html.replace('height:80px', 'height:2px');
      if (seen && url.searchParams.has('replace-after-first')) html = html.replace("location.search === '?replacement'", 'true');
      res.end(html);
    } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise<void>(r => server!.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => { server?.close(); });

test('촬영 기하: 문서 넘침·조상 잘림·부분 글자 가림·포인터 가로채기를 보존하고 인접 요소·내부 스크롤·교체 대상을 보류한다', async () => {
  const plan = overlapPlan('/geometry.html?replace-after-first', '여름 공연 일정');
  const check = plan.scenarios[0].checks[0];
  delete check.target;
  check.expected = ['문서가 가로로 넘치지 않는다', '편성표 글줄이 잘리지 않는다', '고정 안내가 제목을 가리지 않는다',
    '편성 보기가 다른 요소에 덮여도 클릭이 가로채이지 않는다', '글자 대비가 충분하다'].map((t, i) => `${i + 1}. ${t}`).join('\n');
  const out = fileURLToPath(new URL(`../runs/test-visual-geometry-${Date.now()}`, import.meta.url));
  const runs = [];
  for (const [name, query] of [['first', '?replace-after-first'], ['normal', '?normal'], ['replacement', '?replace-after-first']]) {
    const url = `${origin}/geometry.html${query}`;
    const variant: Plan = { ...plan, scenarios: [{ ...plan.scenarios[0], start: { url } }] };
    runs.push(await runPlan({ plan: variant, policy: { origins: [origin] }, runDir: join(out, name), timeoutMs: 1500 }));
  }
  const [broken, normal, replacement] = runs;
  const boxes = [{ x: 1269, y: 272, width: 10, height: 10 }, { x: 111, y: 115, width: 14, height: 10 },
    { x: 30, y: 34, width: 35, height: 6 }, { x: 70, y: 195, width: 20, height: 10 }];
  const kinds = ['horizontal-overflow', 'text-clip', 'text-cover', 'control-cover'];
  const send = async (req: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> => {
    const prompt = (req.messages[0].content as Anthropic.ContentBlockParam[]).find(b => b.type === 'text')?.text ?? '';
    const tool = req.tools![0] as Anthropic.Tool;
    const name = tool.name;
    if (name === 'visual_assessment') {
      const { criteria } = tool.input_schema.properties as Record<string, {
        items: { properties: { layout_claim: { anyOf: { type: string; enum?: string[] }[] } } };
      }>;
      const [layout, none] = criteria.items.properties.layout_claim.anyOf;
      assert.equal(layout.type, 'string');
      assert.deepEqual(layout.enum?.toSorted(), [...kinds, 'overlap'].sort());
      assert.deepEqual(none, { type: 'null' });
    }
    const id = (kind: string) => prompt.match(new RegExp(`^(G[0-9]+) ${kind} `, 'm'))?.[1] ?? 'G999';
    const input = name === 'visual_assessment' ? { blocks_use: true, summary: '화면 조건 불일치', criteria: [
      ...kinds.map((kind, i) => ({ n: i + 1, status: 'unmet', evidence: check.expected!.split('\n')[i], evidence_box: boxes[i],
        layout_claim: kind, geometry_id: id(kind), blocks_use: true })),
      { n: 5, status: 'unmet', evidence: '회색 글자가 배경과 구별되지 않음', evidence_box: null, layout_claim: null, geometry_id: null, blocks_use: false },
    ] } : { criteria: [...kinds, 'contrast'].map((kind, i) => ({ n: i + 1, same: 'yes', evidence: '같은 화면 문제가 다시 보임',
      evidence_box: boxes[i] ?? null, geometry_id: kind === 'contrast' ? null : id(kind) })) };
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, stop_reason: 'tool_use', stop_sequence: null,
      content: [{ type: 'tool_use', id: 'tu', name, input }], usage: { input_tokens: 100, output_tokens: 100 } } as unknown as Anthropic.Message;
  };
  const assess = async (run: RunResult) => {
    const v = { id: check.id, scenario: 'S1', kind: 'check', requirements: [], observed: 'visual_pending', class: 'needs_visual' } as Verdict;
    await judgeVisual({ plan, run, verdicts: [v], send, model: 'claude-sonnet-5-5', budget: new Budget(1), logDir: 'triage' });
    return v;
  };
  const shot = broken.scenarios[0].checks[0].visual!;
  assert.ok(shot.geometry && existsSync(join(broken.runDir, shot.geometry)), '촬영 기하를 이미지에 연결한다');
  const v = await assess(broken);
  assert.deepEqual(v.visual?.assessment?.criteria.map(c => c.status), Array(5).fill('unmet'));
  const overflowBox = boxes[0];
  boxes[0] = { ...overflowBox, y: 530 };
  const unrelated = await assess(broken);
  assert.deepEqual(unrelated.visual?.assessment?.criteria.map(c => c.status), ['unknown', 'unmet', 'unmet', 'unmet', 'unmet']);
  boxes[0] = overflowBox;
  const good = await assess(normal);
  assert.deepEqual(good.visual?.assessment?.criteria.map(c => c.status), ['unknown', 'unknown', 'unknown', 'unknown', 'unmet']);
  await replayVisual({ plan, first: broken, again: replacement, verdicts: [v], send, model: 'claude-sonnet-5-5', budget: new Budget(1), logDir: 'triage' });
  assert.deepEqual(v.visual?.replay?.criteria?.map(c => c.same), ['yes', 'yes', 'yes', 'unknown', 'yes']);
  assert.equal(v.reproduction, 'reproduced', '교체된 조건에 영향받지 않고 확인된 위반을 유지한다');
});

const rule = { kind: 'inferred' as const, rule: 'content-readable', quote: '고정 머리말 아래의 첫 제목이 읽혀야 한다' };

test('시각 판정 결정: 하나라도 판단 불가면 증거 부족, 위반이 있으면 후보, 모두 충족일 때만 통과. 번호 누락·근거 없는 답은 받지 않는다', () => {
  const a = (...s: ('met' | 'unmet' | 'unknown')[]) => ({ criteria: s.map((status, i) => ({ n: i + 1, status, evidence: '제목 위에 검은 머리말이 겹쳐 있음' })), blocks_use: true, summary: '' });
  assert.equal(decide(a('met', 'met')).class, 'passed_visual');
  assert.equal(decide(a('met', 'unknown')).class, 'uncertain', '일부만 확인하고 통과시키지 않는다');
  assert.equal(decide(a('unmet', 'unknown')).class, 'app_defect_candidate');
  assert.deepEqual(checkAssessment(a('met'), 2), ['조건 1~2을 한 번씩 답해야 함 (받은 번호: 1)']);
  assert.match(checkAssessment({ criteria: [{ n: 1, status: 'unmet', evidence: '없음' }], blocks_use: false, summary: '' }, 1)[0], /근거/);
  assert.deepEqual(checkAssessment({ criteria: [{ n: 1, status: 'unknown', evidence: '' }], blocks_use: false, summary: '' }, 1), [], 'unknown은 근거 없이 받는다');
  assert.deepEqual(criteriaOf('1. 제목이 보인다\n2) 메뉴가 가리지 않는다'), ['제목이 보인다', '메뉴가 가리지 않는다']);
  assert.deepEqual(criteriaOf('제목이 보인다'), ['제목이 보인다']);
  assert.equal(criteriaOf('1. 제목이 보인다\n2. 메뉴가 가리지 않는다\n버튼을 누를 수 있다'), undefined, '번호 없는 줄을 조용히 버리지 않는다');
  assert.equal(criteriaOf('1. 제목이 보인다\n3. 메뉴가 가리지 않는다'), undefined, '건너뛴 번호를 다시 매기지 않는다');
  assert.equal(criteriaOf('제목이 보인다\n메뉴가 가리지 않는다'), undefined, '여러 줄이면 번호가 필요하다');
});

test('시각 재현 결과: 재현한 위반을 유지하고 모두 사라지면 재현 안 됨, 재현을 확인하지 못하면 판단 불가', () => {
  const r = (...s: ('yes' | 'no' | 'unknown')[]) => replayResult({ criteria: s.map((same, i) => ({ n: i + 1, same, evidence: '재현 화면에서 본 것' })) }).reproduction;
  assert.deepEqual([r('yes', 'yes'), r('no', 'no'), r('yes', 'no'), r('yes', 'unknown'), r('no', 'unknown')],
    ['reproduced', 'flaky', 'reproduced', 'reproduced', 'reproduction_inconclusive']);
});

test('시각 판정: 화면이 멈추기 전 촬영은 모델을 부르지 않고 증거 부족으로 둔다', async () => {
  const runDir = fileURLToPath(new URL(`../runs/test-visual-unready-${Date.now()}`, import.meta.url));
  mkdirSync(join(runDir, 'evidence'), { recursive: true });
  writeFileSync(join(runDir, 'evidence', 'S1.C1.visual.png'), 'x');
  const run = { runDir, scenarios: [{ id: 'S1', checks: [{ id: 'S1.C1', status: 'visual_pending', visual: { viewport: null, scroll: { x: 0, y: 0 }, box: null, image: 'evidence/S1.C1.visual.png', ready: false } }] }] } as unknown as RunResult;
  const v = { id: 'S1.C1', scenario: 'S1', kind: 'check', requirements: [], observed: 'visual_pending', class: 'needs_visual' } as Verdict;
  let calls = 0;
  await judgeVisual({ plan: overlapPlan(), run, verdicts: [v], send: async () => { calls++; throw new Error('부르면 안 됨'); }, model: 'claude-sonnet-5-5', budget: new Budget(1), logDir: 'triage' });
  assert.deepEqual([v.class, calls], ['uncertain', 0]);
  assert.match(JSON.stringify(v.triage), /멈추지 않은/);
});

test('시각 검사 계약: 번호 조건 필요, 관찰값 근거·관측 참조·선행조건 불가, 시각 규칙과 visual 읽기는 짝', () => {
  const pinned = new Map<string, Pinned>([['T1', { target: { role: 'heading', name: '^공지 제목$' }, group: false, url: 'http://a.test/' }]]);
  const draft = (check: Record<string, unknown>) => ({ features: [{ id: 'F1', name: '공지', page: 'http://a.test/' }], unplanned: [],
    scenarios: [{ id: 'S1', title: '제목', covers: ['F1'], start: { url: 'http://a.test/' }, steps: [],
      checks: [{ id: 'S1.C1', after: 'start', read: 'visual', op: 'satisfies', target: 'T1', expected: '1. 제목 글자가 모두 보인다', source: rule, ...check }] }] });
  const errs = (check: Record<string, unknown>) => validate(draft(check) as never, [], pinned, ['http://a.test']);
  assert.deepEqual(errs({}), []);
  assert.deepEqual(errs({ target: undefined }), [], '대상이 없으면 화면 전체');
  assert.match(errs({ expected: ' ' }).join(), /visual expects 1-6 criteria/);
  assert.match(errs({ expected: '1. 제목이 보인다\n버튼을 누를 수 있다' }).join(), /number every line/);
  assert.match(errs({ expected: Array.from({ length: 7 }, (_, i) => `${i + 1}. 조건`).join('\n') }).join(), /visual expects 1-6 criteria/);
  assert.match(errs({ op: 'equals' }).join(), /read visual allows op satisfies/);
  assert.match(errs({ precondition: true }).join(), /cannot be a precondition/);
  assert.match(errs({ expected: undefined, expected_from: 'S1.C1' }).join(), /not expected_from/);
  assert.match(errs({ source: { kind: 'inferred', rule: 'link-target', quote: '규칙이 적용되는 이유를 적는다' } }).join(), /needs a visual rule/);
  assert.match(errs({ read: 'text', op: 'satisfies' }).join(), /read text allows op/);
  assert.match(validate({ ...draft({}), scenarios: [{ ...draft({}).scenarios[0], checks: [{ ...draft({}).scenarios[0].checks[0], read: 'visible', op: 'equals', expected: 'true' }] }] } as never, [], pinned, ['http://a.test']).join(),
    /rule content-readable is judged from a screenshot/);
});

test('비용 예약: 이미지는 base64 길이가 아니라 장당 상한으로 센다', () => {
  const b = new Budget(10);
  const req = (data: string) => ({ model: 'claude-sonnet-5-5', max_tokens: 100, messages: [{ role: 'user' as const, content: [
    { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png' as const, data } }] }] });
  const small = b.reserve(req('x'));
  const big = b.reserve(req('x'.repeat(2_000_000)));
  assert.equal(small, big, '이미지 크기와 상관없이 같은 상한');
  assert.ok(small >= IMAGE_TOKENS * 1.25 * PRICES['claude-sonnet-5-5'].input / 1e6);
});

/** 가짜 시각 판정 모델: 첫 답은 조건 번호를 빠뜨려 거절되고, 다시 위반으로 답한다. 재현 비교에는 replay로 답한다. */
function fakeVisual(o: { verdict: 'unmet' | 'met' | 'unknown'; replay: 'yes' | 'no' }) {
  const seen: { tool: string; images: number }[] = [];
  const send = async (req: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> => {
    const tool = req.tools![0] as Anthropic.Tool;
    const user = req.messages[0].content as Anthropic.ContentBlockParam[];
    const prompt = user.find(b => b.type === 'text')?.text ?? '';
    const geometry_id = prompt.match(/^(G\d+) text-cover h1 /m)?.[1] ?? null;
    const evidence_box = { x: 16, y: 29, width: 25, height: 12 };
    seen.push({ tool: tool.name, images: user.filter(b => b.type === 'image').length });
    const input = tool.name === 'replay_assessment' ? { criteria: [{ n: 1, same: o.replay, geometry_id, evidence_box,
      evidence: o.replay === 'yes' ? '재현 화면에서도 제목 윗부분이 머리말에 덮여 있음' : '재현 화면에서 제목이 머리말 아래 온전히 보임' }] }
      : req.messages.length === 1 ? { criteria: [], blocks_use: true, summary: '번호 누락' }
      : { criteria: [{ n: 1, status: o.verdict, evidence: '제목 윗부분이 검은 머리말 띠에 덮여 글자 일부가 안 보임',
        geometry_id, evidence_box, layout_claim: 'text-cover', blocks_use: true }], blocks_use: true, summary: '고정 머리말이 제목을 덮음' };
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, stop_reason: 'tool_use', stop_sequence: null,
      content: [{ type: 'tool_use', id: `tu${seen.length}`, name: tool.name, input }],
      usage: { input_tokens: 2000, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } as unknown as Anthropic.Message;
  };
  return Object.assign(send, { seen });
}

const overlapPlan = (path = '/overlap.html', heading = '공지 제목'): Plan => ({
  version: 1, textRead: 'name+content', requirements: [], observations: [], questions: [], unplanned: [],
  features: [{ id: 'F1', name: '공지 보기', page: `${origin}${path}` }],
  targets: { T1: { target: { role: 'heading', name: `^${heading}$` }, group: false, url: `${origin}${path}` } },
  scenarios: [{ id: 'S1', title: heading, covers: ['F1'], start: { url: `${origin}${path}` }, steps: [],
    checks: [{ id: 'S1.C1', after: 'start', target: 'T1', read: 'visual', op: 'satisfies', expected: '1. 제목 글자 전체가 다른 요소에 가려지지 않고 보인다', source: rule }] }],
});

test('비밀번호 가림 사진에서 최초·재현 증거를 걸러도 가림 밖의 제목 겹침은 UI 결함으로 남는다', async () => {
  const plan = overlapPlan('/login-visual.html', '로그인');
  plan.scenarios[0].checks[0].expected += '\n2. 비밀번호 입력칸을 다른 요소가 덮지 않는다';
  const out = fileURLToPath(new URL(`../runs/test-visual-mask-${Date.now()}`, import.meta.url));
  const runDir = join(out, 'run');
  const run = await runPlan({ plan, policy: { origins: [origin] }, runDir, timeoutMs: 1500 });
  const check = run.scenarios[0].checks[0];
  assert.ok(check.visual, JSON.stringify(check));
  const shot = check.visual;
  const masks = [{ x: 20, y: 100, width: 160, height: 24 }, { x: 22, y: 156, width: 140, height: 24 }];
  assert.deepEqual(shot.maskBoxes, masks);
  const outside = { x: 20, y: 18, width: 70, height: 13 };
  const inside = { x: 30, y: 102, width: 20, height: 10 };
  const intersects = { x: 15, y: 104, width: 15, height: 10 };
  for (const [mode, firstBox, replayBox, level] of [
    ['mask-only', null, null, 'check_incomplete'],
    ['missing-box', undefined, null, 'check_incomplete'],
    ['mask-on-replay', outside, intersects, 'needs_retest'],
    ['real-overlap', outside, outside, 'confirmed_bug'],
    ['nonblocking-overlap', outside, outside, 'improvement'],
  ] as const) {
    const requests: Anthropic.MessageCreateParamsNonStreaming[] = [];
    const send = async (req: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> => {
      requests.push(req);
      const name = (req.tools![0] as Anthropic.Tool).name;
      const prompt = (req.messages[0].content as Anthropic.ContentBlockParam[]).find(b => b.type === 'text')?.text ?? '';
      const geometry_id = prompt.match(/^(G\d+) text-cover h1 /m)?.[1] ?? null;
      const masked = { status: 'unmet', evidence: '자홍색 사각형이 비밀번호 칸을 덮고 있음', evidence_box: inside, blocks_use: true };
      const input = name === 'replay_assessment' ? { criteria: [{ n: 1, same: 'yes', evidence: '재현 화면에도 같은 가림이 보임', evidence_box: replayBox, geometry_id }] }
        : { criteria: [firstBox === null ? { n: 1, status: 'unknown', evidence: '', evidence_box: null, blocks_use: false }
          : { n: 1, status: 'unmet', evidence: '제목 윗부분이 머리말에 덮여 있음', evidence_box: firstBox, geometry_id, layout_claim: 'text-cover', blocks_use: mode !== 'nonblocking-overlap' },
        { n: 2, ...masked }], blocks_use: true, summary: '겹침 발생' };
      return { id: 'm', type: 'message', role: 'assistant', model: req.model, stop_reason: 'tool_use', stop_sequence: null,
        content: [{ type: 'tool_use', id: 'tu', name, input }], usage: { input_tokens: 100, output_tokens: 100 } } as unknown as Anthropic.Message;
    };
    const j = await judge({ plan, run, send, model: 'claude-sonnet-5-5', budget: new Budget(1), reproduceDir: join(out, mode) });
    const v = j.verdicts.find(x => x.id === 'S1.C1')!;
    assert.equal(v.system?.level, level, JSON.stringify(v));
    assert.equal(v.visual?.assessment?.criteria[1].status, 'unknown');
    assert.equal(requests.length, replayBox ? 2 : 1);
    for (const request of requests) {
      const blocks = request.messages[0].content as Anthropic.ContentBlockParam[];
      const prompt = blocks.filter(b => b.type === 'text').map(b => b.text).join('\n');
      assert.match(prompt, /#FF00FF.*하네스.*비밀번호/);
      assert.match(prompt, /가림·겹침·대비/);
      assert.ok(prompt.includes(JSON.stringify(masks)));
      if ((request.tools![0] as Anthropic.Tool).name === 'replay_assessment') {
        assert.equal(blocks.filter(b => b.type === 'image').length, 2);
        assert.ok(!prompt.includes('사각형이 비밀번호 칸을 덮고 있음'), '제외된 조건은 재현 비교에 넘기지 않는다');
      }
    }
  }
  const png = await readFile(join(runDir, shot.image), 'base64');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const pixels = await page.evaluate(async ({ png, masks }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return masks.map(b => [...ctx.getImageData(b.x + 10, b.y + 10, 1, 1).data]);
    }, { png, masks });
    assert.deepEqual(pixels, [[255, 0, 255, 255], [255, 0, 255, 255]]);
  } finally {
    await browser.close();
  }
});

for (const c of [
  { verdict: 'unmet' as const, replay: 'yes' as const, level: 'confirmed_bug', reproduction: 'reproduced' },
  { verdict: 'unmet' as const, replay: 'no' as const, level: 'needs_retest', reproduction: 'flaky' },
  { verdict: 'met' as const, replay: 'yes' as const, level: 'passed', reproduction: undefined },
  { verdict: 'unknown' as const, replay: 'yes' as const, level: 'check_incomplete', reproduction: undefined },
]) test(`시각 판정 끝까지: ${c.verdict}${c.verdict === 'unmet' ? `, 재현 ${c.replay}` : ''} → ${c.level}`, async () => {
  // cli와 같은 폴더 모양: 실행 결과(plan.json)와 run/·repro/
  const out = fileURLToPath(new URL(`../runs/test-visual-${c.verdict}-${c.replay}-${Date.now()}`, import.meta.url));
  const runDir = join(out, 'run');
  const plan = overlapPlan(c.replay === 'no' ? '/overlap.html?transient' : '/overlap.html');
  const run = await runPlan({ plan, policy: { origins: [origin] }, runDir, timeoutMs: 1500 });
  const r = run.scenarios[0].checks[0];
  assert.equal(r.status, 'visual_pending', JSON.stringify(r));
  assert.ok(r.visual && existsSync(join(runDir, r.visual.image)) && r.visual.box, '촬영 이미지와 대상 위치를 남긴다');
  const send = fakeVisual(c);
  const j = await judge({ plan, run, send, model: 'claude-sonnet-5-5', budget: new Budget(5), reproduceDir: join(out, 'repro') });
  const v = j.verdicts.find(x => x.id === 'S1.C1')!;
  assert.equal(v.system?.level, c.level, JSON.stringify(v));
  assert.equal(v.reproduction, c.reproduction);
  assert.equal(v.visual?.assessment?.criteria.length, 1, '판정에 사용한 조건별 응답을 남긴다');
  assert.deepEqual(send.seen.slice(0, 2), [{ tool: 'visual_assessment', images: 1 }, { tool: 'visual_assessment', images: 1 }], '번호가 빠진 답은 거절하고 다시 받는다');
  if (c.verdict === 'unmet') assert.deepEqual(send.seen[2], { tool: 'replay_assessment', images: 2 }, '재현은 최초·재현 이미지 두 장을 함께 본다');
  else assert.equal(send.seen.length, 2, '후보가 아니면 재현하지 않는다');
  if (c.level !== 'confirmed_bug') return;
  writeFileSync(join(out, 'plan.json'), JSON.stringify(plan));
  const rep = buildReport(out);
  assert.deepEqual([rep.bugs.map(x => [x.id, x.level]), rep.bugTypes?.ui], [[['S1.C1', 'confirmed_bug']], 1]);
  assert.deepEqual(rep.bugs[0].visual?.criteria.map(x => x.status), ['unmet']);
  assert.ok(rep.bugs[0].reproduction?.evidence?.includes('repro/evidence/S1.C1.visual.png'), '재현 이미지를 연결한다');
  const html = renderHtml(rep, out);
  assert.ok(html.includes('수정할 버그 1건') && html.includes('조작을 막음: <b>예</b>') && html.includes('data:image/png;base64,'));
});
