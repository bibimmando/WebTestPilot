// 시각 판정 (설계 4단계 "시각 판정 응답 구조"·"시각 후보의 재현", member-02 판정 모듈에서 가져온 설계).
// 계산할 수 없는 화면 판단(read visual)을 AI가 조건마다 met·unmet·unknown과 근거로 답하고, 판정은 코드가 정한다.
// 코드는 판정을 낮추기만 한다: 하나라도 unknown이면 증거 부족, 근거 있는 unmet이 있을 때만 후보, 모두 met일 때만 통과.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { criteriaOf, type Plan } from './plan.ts';
import { ruleOf } from './rules.ts';
import { blockedSummary } from './browser.ts';
import type { RunResult } from './run.ts';
import type { VisualShot } from './reconcile.ts';
import { runAgent, type Budget, type Send, type Tool } from './agent.ts';
import type { ReproReason, Verdict } from './triage.ts';
import { maskGuidance, type ScreenBox } from './screenshot.ts';
import { intersect, LAYOUT_KINDS, type GeometryFinding, type GeometryKind, type ShotGeometry } from './geometry.ts';

const SYSTEM = readFileSync(new URL('../prompts/visual.md', import.meta.url), 'utf8');
const MIN_EVIDENCE = 6;
const MASKED_EVIDENCE = '가림 영역 밖에서 판정할 수 있는 근거 위치를 확인하지 못함';
const UNPROVEN_LAYOUT = '촬영 기하에서 같은 대상과 화면 영향을 확인하지 못함';

export type CriterionStatus = 'met' | 'unmet' | 'unknown';
type LayoutClaim = GeometryKind | 'overlap';
type LocatedEvidence = { n: number; evidence: string; evidence_box?: ScreenBox | null; geometry_id?: string | null; geometry_unconfirmed?: true };
type Criterion = LocatedEvidence & { status: CriterionStatus; blocks_use?: boolean; layout_claim?: LayoutClaim | null };
export type VisualAssessment = { criteria: Criterion[]; blocks_use: boolean; summary: string };
/** 판정에 쓴 조건·근거와 재현 비교. 모델 원문은 각 대화 로그에 남긴다. */
export type VisualRecord = { criteria: string[]; shot: VisualShot; assessment?: VisualAssessment; decision?: string;
  replay?: { shot?: VisualShot; criteria?: Replay['criteria']; log?: string } };

/** 모델 응답 → 분류. 조건 하나라도 판단 불가면 증거 부족이고, 위반 근거가 있을 때만 후보다. */
export function decide(a: VisualAssessment): { class: Verdict['class']; decision: string } {
  const unknown = a.criteria.filter(c => c.status === 'unknown').map(c => c.n);
  const unmet = a.criteria.filter(c => c.status === 'unmet').map(c => c.n);
  if (unmet.length) return { class: 'app_defect_candidate', decision: `조건 ${unmet.join(', ')} 위반${unknown.length ? `(조건 ${unknown.join(', ')}는 판단 불가)` : ''}` };
  if (unknown.length) return { class: 'uncertain', decision: `증거 부족: 조건 ${unknown.join(', ')}를 화면에서 판단할 수 없음` };
  return { class: 'passed_visual', decision: '모든 조건 충족' };
}

/** 조건 번호가 빠짐없이 한 번씩 있고, met·unmet에는 화면에서 본 근거가 있어야 받는다. */
export function checkAssessment(a: VisualAssessment, count: number): string[] {
  const errors: string[] = [];
  const ns = a.criteria.map(c => c.n).sort((x, y) => x - y);
  if (ns.length !== count || ns.some((n, i) => n !== i + 1)) errors.push(`조건 1~${count}을 한 번씩 답해야 함 (받은 번호: ${ns.join(', ') || '없음'})`);
  for (const c of a.criteria) {
    if (c.status !== 'unknown' && c.evidence.replace(/\s/g, '').length < MIN_EVIDENCE) errors.push(`조건 ${c.n}: ${c.status}에는 화면에서 본 근거(${MIN_EVIDENCE}자 이상)가 필요함. 볼 수 없으면 unknown`);
  }
  return errors;
}

const EVIDENCE_BOX = { description: '판단을 뒷받침하는 가림 밖의 최소 사각형(화면 왼쪽 위 기준 CSS px). 기하 주장 또는 가림 있는 화면의 위반·재현에는 필수.',
  anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: ['x', 'y', 'width', 'height'],
    properties: { x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' } } }] };
const GEOMETRY_ID = { anyOf: [{ type: 'string' }, { type: 'null' }], description: '같은 대상과 영향을 뒷받침하는 현재 이미지의 기하 번호 G… 또는 null.' };
const ASSESS: Anthropic.Tool = { name: 'visual_assessment', strict: true, description: '조건마다 판단과 근거를 제출한다.', input_schema: {
  type: 'object', additionalProperties: false, required: ['criteria', 'blocks_use', 'summary'], properties: {
    criteria: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['n', 'status', 'evidence', 'evidence_box', 'blocks_use', 'layout_claim', 'geometry_id'], properties: {
      n: { type: 'integer', description: '조건 번호(1부터)' }, status: { enum: ['met', 'unmet', 'unknown'] },
      evidence: { type: 'string', description: '이미지에서 본 사실(위치·글자·겹친 요소). 볼 수 없으면 그 이유' }, evidence_box: EVIDENCE_BOX,
      layout_claim: { anyOf: [{ type: 'string', enum: [...LAYOUT_KINDS, 'overlap'] }, { type: 'null' }] }, geometry_id: GEOMETRY_ID,
      blocks_use: { type: 'boolean', description: '이 조건의 위반이 정보 확인이나 조작을 실제로 막는가. met·unknown이면 false.' } } } },
    blocks_use: { type: 'boolean', description: '정보 확인이나 조작을 실제로 막는 위반 조건이 하나라도 있는가' },
    summary: { type: 'string' } } } };

type Same = 'yes' | 'no' | 'unknown';
type Replay = { criteria: (LocatedEvidence & { same: Same })[] };
const REPLAY: Anthropic.Tool = { name: 'replay_assessment', strict: true, description: '최초 화면의 위반 조건마다 재현 화면에도 보이는지 제출한다.', input_schema: {
  type: 'object', additionalProperties: false, required: ['criteria'], properties: {
    criteria: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['n', 'same', 'evidence', 'evidence_box', 'geometry_id'], properties: {
      n: { type: 'integer', description: '위반 조건 번호' },
      same: { enum: ['yes', 'no', 'unknown'], description: 'yes: 같은 위반이 다시 보임, no: 재현 화면에서는 위반이 없음, unknown: 판단 불가' },
      evidence: { type: 'string' }, evidence_box: EVIDENCE_BOX, geometry_id: GEOMETRY_ID } } } } } };

/** 가림이 있는 촬영은 화면 안의 가림과 겹치지 않는 위치를 근거로 요구한다. 이전 촬영에는 위치 안내만 적용한다. */
function visibleEvidence(shot: VisualShot, box?: ScreenBox | null): boolean {
  const masks = shot.maskBoxes;
  if (masks === undefined || masks?.length === 0) return true;
  if (!masks || !box) return false;
  const { x, y, width, height } = box;
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0) return false;
  const right = x + width;
  const bottom = y + height;
  if (shot.viewport && (right > shot.viewport.width || bottom > shot.viewport.height)) return false;
  return !masks.some(m => x < m.x + m.width && right > m.x && y < m.y + m.height && bottom > m.y);
}

function readGeometry(runDir: string, shot: VisualShot): ShotGeometry | undefined {
  if (!shot.geometry) return undefined;
  try {
    const g = JSON.parse(readFileSync(join(runDir, shot.geometry), 'utf8')) as ShotGeometry;
    if (g.url === shot.url && g.viewport.width === shot.viewport?.width && g.viewport.height === shot.viewport.height
      && g.scroll.x === shot.scroll.x && g.scroll.y === shot.scroll.y && Array.isArray(g.elements) && Array.isArray(g.findings)) return g;
  } catch { /* 촬영 기하가 없거나 읽을 수 없으면 해당 주장만 보류한다. */ }
}

function geometrySummary(g?: ShotGeometry): string {
  if (!g) return '같은 촬영에서 확보한 DOM 기하 없음.';
  const rows = g.findings.map((f, i) => ({ f, n: i + 1 })).filter(({ f }) =>
    (f.target === undefined || g.elements[f.target]?.key && (!g.scoped || g.elements[f.target].inScope)) &&
    (f.cover === undefined || g.elements[f.cover]?.key));
  rows.sort((a, b) => Number(b.f.target === undefined || g.elements[b.f.target].inScope) - Number(a.f.target === undefined || g.elements[a.f.target].inScope));
  return [`촬영 DOM 기하. 문서 폭 ${g.document.scrollWidth}px, 표시 폭 ${g.document.clientWidth}px. 내부 가로 스크롤 영역 ${g.scrollContainers.length}곳.`,
    ...rows.slice(0, 32).map(({ f, n }) => {
      const label = (id?: number) => id === undefined ? '' : g.elements[id]?.label;
      const { x, y, width, height } = f.region;
      return `G${n} ${f.kind} ${label(f.target) || '문서'} ${label(f.cover)} [${[x, y, width, height].map(Math.round).join(', ')}]`;
    })].join('\n');
}

// 구조화 답에서 유형을 빠뜨렸어도 문장으로 제출한 겹침·가림·잘림·넘침은 증거 없이 위반으로 올리지 않는다.
const LAYOUT_WORDS = /겹침|겹치|겹쳐|포개|가림|가려|가리|가린|덮|잘[림렸려린리라]|가로(?:로)?\s*(?:넘|스크롤)|넘침|삐져|가로채|\b(?:overlap\w*|occlu\w*|cover(?:s|ed|ing)?|obscur\w*|clip(?:s|ped|ping)?|crop(?:s|ped|ping)?|overflow\w*|horizontal scroll)\b/i;
const isLayout = (c: Criterion, condition: string) => Boolean(c.layout_claim) || LAYOUT_WORDS.test(`${condition} ${c.evidence}`);

/** 예전 저장본에도 촬영 기하와 계산 점검이 필요한 시각 주장의 문턱을 적용한다. */
export function visualProofMissing(record: VisualRecord, reproduced: boolean): boolean {
  const unmet = record.assessment?.criteria.filter(c => c.status === 'unmet') ?? [];
  const repeated = unmet.filter(c => record.replay?.criteria?.some(r => r.n === c.n && r.same === 'yes'));
  const eligible = repeated.length ? repeated : unmet;
  const blocking = eligible.filter(c => c.blocks_use === true);
  const relevant = visualBlocksUse(record) && blocking.length ? blocking : eligible;
  return relevant.length > 0 && relevant.every(c => {
    const text = `${record.criteria[c.n - 1]} ${c.evidence}`;
    if (/대비|포커스|\b(?:contrast|focus)\b/i.test(text)) return true;
    if (!isLayout(c, record.criteria[c.n - 1])) return false;
    const replay = record.replay?.criteria?.find(r => r.n === c.n);
    return !record.shot?.geometry || !c.layout_claim || !c.geometry_id ||
      (reproduced && (replay?.same !== 'yes' || !record.replay?.shot?.geometry || !replay.geometry_id));
  });
}

function matchesGeometry(g: ShotGeometry | undefined, claim: LayoutClaim | null | undefined, c: LocatedEvidence): GeometryFinding | undefined {
  if (!g || !claim || !c.evidence_box || !/^G[1-9][0-9]*$/.test(c.geometry_id ?? '')) return;
  const f = g.findings[Number(c.geometry_id!.slice(1)) - 1];
  if (!f || !(f.kind === claim || claim === 'overlap' && (f.kind === 'control-cover' || f.kind === 'text-cover'))) return;
  if (f.target !== undefined && g.scoped && !g.elements[f.target]?.inScope) return;
  const b = c.evidence_box;
  if (![b.x, b.y, b.width, b.height].every(Number.isFinite) || b.x < 0 || b.y < 0 || b.width <= 0 || b.height <= 0 ||
      b.x + b.width > g.viewport.width || b.y + b.height > g.viewport.height || !intersect(b, f.region)) return;
  if ([f.target, f.cover].some(id => id !== undefined && !g.elements[id]?.key)) return;
  return f;
}

function withVisibleViolations(a: VisualAssessment, shot: VisualShot, conditions: string[], geometry?: ShotGeometry): VisualAssessment {
  const criteria = a.criteria.map(c => {
    if (c.status !== 'unmet') return c;
    const reason = !visibleEvidence(shot, c.evidence_box) ? MASKED_EVIDENCE
      : isLayout(c, conditions[c.n - 1]) && !matchesGeometry(geometry, c.layout_claim, c) ? UNPROVEN_LAYOUT : undefined;
    return reason ? { ...c, status: 'unknown' as const, evidence: reason, evidence_box: null, geometry_id: null, blocks_use: false,
      ...(reason === UNPROVEN_LAYOUT ? { geometry_unconfirmed: true as const } : {}) } : c;
  });
  if (criteria.every((c, i) => c === a.criteria[i])) return a;
  const unmet = criteria.filter(c => c.status === 'unmet');
  return { criteria, blocks_use: unmet.some(c => c.blocks_use === true),
    summary: unmet.map(c => c.evidence).join(' ') || [...new Set(criteria.map(c => c.evidence))].filter(Boolean).join(' ') };
}

function sameLayout(first: ShotGeometry, original: GeometryFinding, again: ShotGeometry, candidate: GeometryFinding): boolean {
  const key = (g: ShotGeometry, id?: number) => id === undefined ? undefined : g.elements[id]?.key;
  return first.url === again.url && original.kind === candidate.kind &&
    key(first, original.target) === key(again, candidate.target) && key(first, original.cover) === key(again, candidate.cover);
}

function confirmsReplay(original: Criterion, first: ShotGeometry | undefined, c: Replay['criteria'][number], again: ShotGeometry | undefined): boolean {
  const f = matchesGeometry(first, original.layout_claim, original);
  if (!first || !f || !again || first.url !== again.url) return false;
  if (c.same === 'yes') {
    const current = matchesGeometry(again, original.layout_claim, c);
    return !!current && sameLayout(first, f, again, current);
  }
  // 위반이 사라졌다고 답해도 같은 요소가 관측돼야 한다. 교체·표본 누락·다른 위치의 같은 위반은 판단 불가다.
  return again.complete && [f.target, f.cover].every(id => id === undefined ||
    again.elements.some(e => e.key && e.key === first.elements[id]?.key))
    && !again.findings.some(current => sameLayout(first, f, again, current));
}

/** 확인한 위반을 유지하고 각 조건의 재현 여부를 함께 보존한다. */
export function replayResult(r: Replay): { reproduction: NonNullable<Verdict['reproduction']>; detail: string; reason?: ReproReason } {
  const by = (s: Same) => r.criteria.filter(c => c.same === s).map(c => c.n);
  const text = r.criteria.map(c => `조건 ${c.n} ${c.same}: ${c.evidence}`).join('; ');
  if (by('yes').length) return { reproduction: 'reproduced', detail: `조건 ${by('yes').join(', ')}의 위반이 다시 보임 — ${text}` };
  if (by('no').length === r.criteria.length) return { reproduction: 'flaky', detail: `재현 화면에서는 위반이 없음 — ${text}` };
  return { reproduction: 'reproduction_inconclusive', reason: 'unclear', detail: `위반 조건마다 재현 결과가 다르거나 판단 불가 — ${text}` };
}

export function visualBlocksUse(record: VisualRecord): boolean | undefined {
  const repeated = record.replay?.criteria;
  if (!repeated?.some(c => c.same === 'yes') || repeated.every(c => c.same === 'yes')) return record.assessment?.blocks_use;
  return record.assessment?.criteria.some(c => c.blocks_use && repeated.some(r => r.n === c.n && r.same === 'yes'));
}

const image = (path: string): Anthropic.ImageBlockParam =>
  ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: readFileSync(path).toString('base64') } });

const checkOf = (plan: Plan, id: string) => plan.scenarios.flatMap(s => s.checks).find(c => c.id === id)!;

/** needs_visual 항목마다 별도 대화로 판정한다. 촬영 이미지가 없으면 판정하지 않고 증거 부족으로 남긴다. */
export async function judgeVisual(o: { plan: Plan; run: RunResult; verdicts: Verdict[]; send: Send; model: string; budget: Budget;
  logDir: string; concurrency?: number; onUpdate?: () => void }): Promise<void> {
  const queue = o.verdicts.filter(v => v.class === 'needs_visual');
  await Promise.all(Array.from({ length: Math.max(1, o.concurrency ?? 1) }, async () => {
    for (let v = queue.shift(); v; v = queue.shift()) { await one(v); o.onUpdate?.(); }
  }));

  async function one(v: Verdict) {
    const c = checkOf(o.plan, v.id);
    const s = o.plan.scenarios.find(x => x.id === v.scenario)!;
    const sr = o.run.scenarios.find(x => x.id === v.scenario);
    const shot = sr?.checks.find(x => x.id === v.id)?.visual;
    const blockedNote = sr && blockedSummary(sr.blocked, [new URL(s.start.url).origin]);
    const criteria = criteriaOf(c.expected ?? '') ?? [];
    // 계획 검증을 거치지 않은 조건 없는 검사는 빈 조건으로 "모두 충족"이 되므로 판정하지 않는다.
    if (!criteria.length) { v.class = 'uncertain'; v.triage = { error: '시각 검사의 조건을 읽을 수 없음' }; return; }
    if (!shot || !existsSync(join(o.run.runDir, shot.image))) {
      v.class = 'uncertain';
      v.triage = { error: '증거 부족: 시각 검사 촬영 이미지가 없음' };
      return;
    }
    v.visual = { criteria, shot };
    // 로딩·전환 중에 찍은 화면의 가림·빈칸을 결함으로 만들지 않는다. 판정 모델도 부르지 않는다.
    if (shot.ready === false) {
      v.class = 'uncertain';
      v.triage = { error: '증거 부족: 기한 안에 화면이 멈추지 않은 상태에서 촬영함' };
      return;
    }
    const geometry = readGeometry(o.run.runDir, shot);
    let accepted: VisualAssessment | undefined;
    const tool: Tool = { def: ASSESS, run: async (a: VisualAssessment) => {
      const errors = checkAssessment(a, criteria.length);
      if (errors.length) return { text: `고쳐서 다시 제출하세요:\n- ${errors.join('\n- ')}`, isError: true };
      accepted = a;
      return { text: '받았습니다.', done: true };
    } };
    const rule = ruleOf(c.source.rule);
    const user: Anthropic.ContentBlockParam[] = [{ type: 'text', text: [
      `시나리오 ${s.id}: ${s.title}`,
      `검사 ${c.id}: 아래 화면이 다음 조건을 모두 만족하는지 조건마다 판단하세요.`,
      ...criteria.map((t, i) => `${i + 1}. ${t}`),
      `근거 종류: ${c.source.kind}${c.source.quote ? ` — ${c.source.quote}` : ''}`,
      ...(rule ? [`일반 규칙 ${rule.id}: ${rule.rule}. 정상 예외: ${rule.exceptions ?? '없음'}`] : []),
      `화면 크기 ${JSON.stringify(shot.viewport)}, 스크롤 ${JSON.stringify(shot.scroll)}${shot.box ? `, 검사 대상 위치(화면 기준 px) ${JSON.stringify(shot.box)}` : ', 대상 없음(화면 전체)'}`,
      '이미지는 그 시점의 보이는 영역 스크린샷입니다.',
      maskGuidance(shot.maskBoxes),
      geometrySummary(geometry),
      // 정책이 막은 다른 서버 요청(스크립트 등)이 있으면 알린다. 그 때문에 비거나 깨진 부분은 앱 결함의 근거가 아니다.
      ...(blockedNote ? [`테스트 정책이 이 시나리오에서 다른 서버 요청을 막았습니다(${blockedNote}). 그 때문일 수 있는 빈 영역·깨진 요소는 위반 근거로 삼지 말고 unknown으로 두세요.`] : []),
    ].join('\n') }, image(join(o.run.runDir, shot.image))];
    const result = await runAgent({ send: o.send, model: o.model, system: SYSTEM, tools: [tool], user, budget: o.budget, maxTurns: 3, maxTokens: 4000, nudge: true, cacheTail: false });
    v.triageLog = log(o.run.runDir, o.logDir, v.id, result);
    if (!accepted) {
      v.class = 'uncertain';
      v.triage = { error: `시각 판정 미완료: ${result.stop}${result.detail ? ` (${result.detail})` : ''}` };
      return;
    }
    const assessment = withVisibleViolations(accepted, shot, criteria, geometry);
    const d = decide(assessment);
    v.class = d.class;
    v.visual = { criteria, shot, assessment, decision: d.decision };
    v.triage = { reason: `${d.decision}. ${assessment.summary}`, quotes: [] };
  }
}

/**
 * 시각 후보의 재현. 재실행이 같은 화면 크기·스크롤 위치에서 촬영됐을 때만, 최초와 재현 이미지를 함께 보내 같은 위반이 다시 보이는지 묻는다.
 * 실행 코드·무효·선행조건 같은 공통 재현 조건은 reproduce()가 먼저 판단한다(그때는 reproduction이 이미 정해져 있다).
 */
export async function replayVisual(o: { plan: Plan; first: RunResult; again: RunResult | undefined; verdicts: Verdict[]; send: Send; model: string; budget: Budget; logDir: string }): Promise<void> {
  for (const v of o.verdicts) {
    if (!v.visual?.assessment || v.class !== 'app_defect_candidate' || v.reproduction) continue;
    const inconclusive = (detail: string, reason: ReproReason = 'execution_incomplete') => { v.reproduction = 'reproduction_inconclusive'; v.reproductionReason = reason; v.reproductionDetail = detail; };
    const second = o.again?.scenarios.find(x => x.id === v.scenario)?.checks.find(x => x.id === v.id);
    if (!o.again || !second) { inconclusive('재실행 결과 없음'); continue; }
    if (second.status !== 'visual_pending' || !second.visual || !existsSync(join(o.again.runDir, second.visual.image))) { inconclusive(`재실행에서 촬영하지 못함(${second.status})`); continue; }
    const first = v.visual.shot;
    v.visual.replay = { shot: second.visual };
    if (JSON.stringify(first.viewport) !== JSON.stringify(second.visual.viewport) || JSON.stringify(first.scroll) !== JSON.stringify(second.visual.scroll)) {
      inconclusive(`화면 크기·스크롤 위치가 최초와 다름(최초 ${JSON.stringify([first.viewport, first.scroll])}, 재실행 ${JSON.stringify([second.visual.viewport, second.visual.scroll])})`, 'view_differs');
      continue;
    }
    if (second.visual.ready === false) { inconclusive('재실행에서 화면이 멈추기 전에 촬영함'); continue; }
    const initialGeometry = readGeometry(o.first.runDir, first);
    const replayGeometry = readGeometry(o.again.runDir, second.visual);
    const unmet = v.visual.assessment.criteria.filter(c => c.status === 'unmet').sort((a, b) => a.n - b.n);
    let answer: Replay | undefined;
    const tool: Tool = { def: REPLAY, run: async (a: Replay) => {
      const want = unmet.map(c => c.n).join(','), got = a.criteria.map(c => c.n).sort((x, y) => x - y).join(',');
      if (want !== got) return { text: `위반 조건 ${want}마다 한 번씩 답해야 함 (받은 번호: ${got || '없음'})`, isError: true };
      if (a.criteria.some(c => c.same !== 'unknown' && c.evidence.replace(/\s/g, '').length < MIN_EVIDENCE)) return { text: `yes·no에는 재현 화면에서 본 근거(${MIN_EVIDENCE}자 이상)가 필요함`, isError: true };
      answer = a;
      return { text: '받았습니다.', done: true };
    } };
    const user: Anthropic.ContentBlockParam[] = [{ type: 'text', text: [
      `검사 ${v.id}. 첫 이미지는 최초 실행, 둘째 이미지는 같은 시작 조건·같은 화면 크기·같은 스크롤 위치에서 다시 실행한 화면입니다.`,
      `최초 이미지 ${first.url ?? ''}. ${maskGuidance(first.maskBoxes)}`,
      `재현 이미지 ${second.visual.url ?? ''}. ${maskGuidance(second.visual.maskBoxes)}`,
      geometrySummary(replayGeometry),
      '최초 실행에서 판단한 위반:',
      ...unmet.map(c => `${c.n}. ${v.visual!.criteria[c.n - 1]} — ${c.evidence}`),
      '위반 조건마다 재현 화면에도 같은 대상에 같은 영향이 보이는지 답하세요. 겹침·가림·잘림·가로 넘침의 yes는 둘째 이미지에서 해당 기하 번호를 적으세요.',
      'evidence_box에는 둘째 이미지에서 확인한 근거 위치만 적으세요.',
    ].join('\n') }, image(join(o.first.runDir, first.image)), image(join(o.again.runDir, second.visual.image))];
    const result = await runAgent({ send: o.send, model: o.model, system: SYSTEM, tools: [tool], user, budget: o.budget, maxTurns: 3, maxTokens: 2000, nudge: true, cacheTail: false });
    v.visual.replay.log = log(o.first.runDir, o.logDir, `${v.id}.replay`, result);
    if (!answer) { inconclusive(`재현 비교 미완료: ${result.stop}`); continue; }
    const replayShot = second.visual;
    const replayCriteria = answer.criteria.map(c => {
      if (c.same === 'unknown') return c;
      const original = unmet.find(x => x.n === c.n)!;
      const reason = !visibleEvidence(replayShot, c.evidence_box) ? MASKED_EVIDENCE
        : isLayout(original, v.visual!.criteria[c.n - 1]) && !confirmsReplay(original, initialGeometry, c, replayGeometry) ? UNPROVEN_LAYOUT : undefined;
      return reason ? { ...c, same: 'unknown' as const, evidence: reason, evidence_box: null, geometry_id: null,
        ...(reason === UNPROVEN_LAYOUT ? { geometry_unconfirmed: true as const } : {}) } : c;
    });
    v.visual.replay.criteria = replayCriteria;
    const res = replayResult({ criteria: replayCriteria });
    v.reproduction = res.reproduction;
    v.reproductionDetail = res.detail;
    if (res.reason) v.reproductionReason = res.reason;
  }
}

function log(runDir: string, dir: string, id: string, result: Awaited<ReturnType<typeof runAgent>>): string {
  mkdirSync(join(runDir, dir), { recursive: true });
  const path = `${dir}/${id}.visual.json`;
  // 이미지 base64는 기록에서 뺀다(증거 파일로 이미 있다).
  writeFileSync(join(runDir, path), JSON.stringify({ stop: result.stop, detail: result.detail, turns: result.turns },
    function (this: { type?: string }, k, val) { return k === 'data' && this?.type === 'base64' ? '(이미지 생략)' : val; }, 2));
  return path;
}
