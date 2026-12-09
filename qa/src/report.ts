// ⑧·⑨ 결과 JSON과 보고서. 저장된 실행 결과(explore·plan·results·verdicts·summary)만 읽어 report.json을 만들고,
// 같은 내용을 HTML로 그려 Playwright로 PDF를 만든다. 새 검사를 하지 않으므로 저장된 결과로 몇 번이든 다시 만들 수 있다(설계 OUT-4).
// 설계: docs/design/V2_ARCHITECTURE.md 5장 8·9단계. 바꿀 때는 version을 올리고 PDF·웹 화면 담당과 맞춘다.
//   node src/report.ts <실행 결과 폴더>
// shortcut: 보고서 AI는 발견 제목(headline.ts, 숫자·인용 대조)뿐이고 요약 문장은 없다. 나머지 문장은 JSON 값을 그대로 옮긴 틀이다. 요약이 필요해지면 JSON 값을 바꾸지 않는 조건으로 붙인다.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import { compareValues, rangeKeys, rangeOf, sameTarget, type Plan, type Check, type Observation, type ObservationStep, type Pinned } from './plan.ts';
import type { CheckResult, VisualShot } from './reconcile.ts';
import { BUG_BASIS_TEXT, REPRO_REASON_TEXT, SYSTEM_LEVEL_TEXT, systemGroup, systemVerdict, type Judgment, type Verdict, type OutcomeLevel, type LegacySystemLevel, type SystemDecision, type SystemLevel } from './triage.ts';
import { visualBlocksUse } from './visual.ts';
import type { RunResult } from './run.ts';
import type { SiteMap } from './sitemap.ts';
import { MOBILE, VIEWPORTS, auditMatchKey, hashRoute, type AuditFinding, type Policy, type Target } from './browser.ts';
import { RESOURCE_TEXT, scoredObservation } from './resource-observation.ts';
import { lostReturnLinks, pathOf } from './sitemap.ts';
import { covers, maskPasswordLines } from './explore.ts';
import { siteStructure } from './structure.ts';
import { ruleOf } from './rules.ts';
import { cliTokens, subscriptionUsage, summarizeSubscriptionUsage, turnUsageSum, type SubscriptionSummary } from './agent.ts';

import type { ShotGeometry } from './geometry.ts';
import { PASSWORD_NAME } from './screenshot.ts';

export type ReportItem = {
  /** 판정 항목 ID(검사·행동·시작). 다른 페이지에서 실행한 복제는 별도 항목이다 */
  id: string; scenario: string; variantOf?: string; page: string; title: string;
  /** 하네스 기본 화면 판정과 그 화면 크기(같은 머리말 위반을 페이지를 넘어 묶는다) */
  auto?: { kind: 'visual'; viewport: 'desktop' | 'mobile' };
  /** 요구사항 검사와 자율 검사를 나눠 센다 */
  basis: 'requirement' | 'autonomous';
  level: OutcomeLevel; reason: string;
  confidence?: SystemDecision['confidence']; bugBasis?: SystemDecision['bugBasis'];
  question?: string; questionId?: string;
  audit?: AuditItem;
  observationIds?: string[];
  findingId?: string;
  /** 연결할 다른 고유 발견과 같은 원본 검사를 통과한 복제 페이지. */
  possibleFindingIds?: string[];
  passingVariants?: { id: string; page: string }[];
  /** 저장된 판정 파일의 레벨. 임시 판정에 레벨이 없으면 비어 있다. */
  storedLevel?: OutcomeLevel | LegacySystemLevel;
  /** 검사면 무엇을 어떻게 비교했는지(사실 원본). 보고서 문장은 이 값을 바꾸지 않는다 */
  /** expectedFromText: 관측 참조 기대값을 어디서 읽었는지(사람이 읽는 말). expectedFrom은 내부 검사 ID */
  check?: { read: string; op: string; target?: string; url?: string; expected?: string; expectedFrom?: string; expectedFromText?: string; actual?: string;
    source: { kind: string; id?: string; rule?: string; quote?: string } };
  /** 사람이 따라 할 수 있는 재현 절차: 시작 URL과 이 항목까지의 행동 */
  steps: string[];
  /** 저장된 시작 조건과, 미실행·실행 불명확 직전까지 확인된 행동 수 */
  startContext?: { login?: boolean; size: { width: number; height: number }; completed?: number };
  /** 시작 조건(선행조건 검사) */
  preconditions: string[];
  /** 원래 실행 결과. 분류로 덮지 않는다 */
  observed: string;
  classification: { class: string; reason?: string; error?: string };
  /** 재현 두 축: 결과와 사유(판단 불가일 때). M5에서 초기화 불가·시작 상태 다름 같은 사유가 늘어난다 */
  /** 재현 두 축: 결과, 판단 불가 사유(reasonCode·이름), 설명 */
  reproduction?: { result: 'reproduced' | 'not_reproduced' | 'inconclusive'; reasonCode?: string; reasonName?: string; reason?: string; evidence?: string[] };
  /** 보고서 폴더 기준 증거 경로(최초 실행). 재실행 증거는 reproduction.evidence */
  evidence: string[];
  /** 이 항목의 실패 시점 증거 수집 실패. 촬영 실패는 사이트 결함이 아니다 */
  captureErrors?: string[];
  /** 시각 검사: 조건마다 판정 AI의 답과 근거, 조작을 막는지 */
  visual?: { criteria: { text: string; status?: string; evidence?: string; replay?: { same: 'yes' | 'no' | 'unknown'; evidence: string } }[];
    blocksUse?: boolean; decision?: string;
    capture?: Pick<VisualShot, 'url' | 'viewport' | 'scroll'>;
    geometry?: string[] };
  /** 버그 유형과 근거: 코드 분류(bugTypeOf), AI 제목 호출이 고른 유형이 있으면 그것(basis "AI 분류: …"). 판정·등급은 바꾸지 않고 보고서 집계·묶음에만 쓴다 */
  bugType?: { type: BugType; basis: string };
};

export type BugType = 'function' | 'routing' | 'ui' | 'input';
const CONFIDENCE_TEXT = { high: '확신 높음', medium: '확신 중간' } as const;
export const BUG_TYPE_TEXT: Record<BugType, string> = { function: '기능', routing: '라우팅', ui: 'UI', input: '입력 검증' };
const INPUT_RULES = ['invalid-input-feedback', 'required-input'], ROUTING_RULES = ['no-error-page', 'link-target'];
/** 눌러서 값을 고르는 조작(이 값을 다음 화면으로 들고 가는지가 라우팅 검사다) */
const SETTING_ROLES = new Set(['radio', 'checkbox', 'option', 'tab', 'switch', 'menuitemradio', 'menuitemcheckbox']);
/**
 * 검사 하나의 버그 유형. 애매하면 위에서 먼저 맞는 것을 쓴다(사이트·문구로 가르지 않고 검사 기록의 규칙·읽기·행동만 본다).
 * ① 시각 판정·품질 규칙(3묶음) → UI ② 입력 규칙 → 입력 검증 ③ 이동 규칙 → 라우팅 ④ 그 밖의 일반 규칙 → 기능.
 * ⑤ 규칙 없는 검사(요구사항·화면 안내 등)는 앞에서 값을 넣었으면(fill·select, 검색칸 제외) 입력 검증, 주소를 읽으면 라우팅, 아니면 기능.
 * ③ 다음에: 사용자가 고르거나 넣은 값(입력칸·선택·라디오 등, checks로 찾음)을 이동한 다른 화면·주소의 값과 비교하는 검사는 라우팅(값을 들고 이동)이다.
 *   집터 12/1: "40년 고른 뒤 대출 계산으로 가면 기간이 안 이어짐"·"기간 50년으로 금리 표를 열면 30년"이 values-agree라 기능으로 세졌다. 카드 글자↔상세처럼 고른 값이 아닌 비교는 기능 그대로.
 * 일반 규칙을 입력 여부만으로 바꾸지 않는다. 입력 조건이나 수락·거부 근거가 있을 때만 아래에서 보완한다.
 * shortcut: ⑤는 값을 넣은 뒤의 모든 규칙 없는 검사를 입력 검증으로 본다(넣은 값과 무관한 결과 확인도 포함), 실측에서 섞이면 대상·행동 관계로 좁힌다.
 */
function previousBugTypeOf(c: Check | undefined, steps: Plan['scenarios'][number]['steps'], targets: Plan['targets'], visual: boolean, checks: Check[]): { type: BugType; basis: string } {
  if (!c) return { type: 'function', basis: '행동 자체의 실패' };
  const rule = c.source.rule;
  if (visual || c.read === 'visual' || ruleOf(rule)?.group === 3) return { type: 'ui', basis: `화면 판정${rule ? `(${rule})` : ''}` };
  if (rule && INPUT_RULES.includes(rule)) return { type: 'input', basis: `입력 규칙 ${rule}` };
  if (rule && ROUTING_RULES.includes(rule)) return { type: 'routing', basis: `이동 규칙 ${rule}` };
  const ref = c.expected_from ? checks.find(x => x.id === c.expected_from) : undefined;
  const chosen = !!ref?.target && steps.some(st => st.target === ref.target && (st.op === 'fill' || st.op === 'select' || (st.op === 'click' && SETTING_ROLES.has(String(targets[ref.target!]?.target.role ?? '')))));
  const path = (t?: string) => { const u = t ? targets[t]?.url : undefined; try { return u ? new URL(u).pathname : undefined; } catch { return undefined; } };
  if (chosen && (c.read === 'url' || (!!path(c.target) && path(c.target) !== path(ref!.target)))) return { type: 'routing', basis: '앞 화면에서 고르거나 넣은 값이 이동한 화면에 이어지는지' };
  if (rule) return { type: 'function', basis: `일반 규칙 ${rule}` };
  const upto = c.after === 'start' ? -1 : steps.findIndex(x => x.id === c.after);
  const filled = steps.slice(0, upto + 1).find(x => (x.op === 'fill' || x.op === 'select') && targets[x.target ?? '']?.target.role !== 'searchbox');
  if (filled) return { type: 'input', basis: `값을 넣은 뒤(${filled.id}) 결과 확인` };
  if (c.read === 'url') return { type: 'routing', basis: '이동 뒤 주소 확인' };
  return { type: 'function', basis: '그 밖의 동작 확인' };
}

// 글자 수·형식·범위는 입력 제약의 표현으로 확인한다. 결과 목록이나 계산값의 단위 자체는 입력 조건이 아니다.
const INPUT_LENGTH = /\d+\s*(?:(?:글자|문자|자리|자)(?=\s|$|[.,!?’”]|(?:로|여야|이어야|까지|이하|이상|미만|초과))|characters?\b|digits?\b)/i;
const INPUT_WORD = /입력|기입|\b(?:enter|input|type|provide|field)\b/i;
const LENGTH_LIMIT = /최소|최대|이상|이하|미만|초과|이내|정확히|\b(?:at least|at most|exactly|minimum|maximum|must (?:be|contain|have))\b/i;
const OUTPUT_WORD = /(?:출력|표시|결과|계산값)|\b(?:(?:display|return|show|print)(?:s|ed|ing)?|calculated|computed|result|output)\b/i;
const INPUT_FORMAT = /\b(?:minlength|maxlength)\b|\b(?:min|max|required|pattern)\s*=|(?:입력(?:값|란|칸)?|값의)\s*(?:형식|길이|범위)|(?:형식|패턴)에\s*맞|필수(?:로)?\s*(?:입력|항목|값)|\b(?:required\s+(?:field|input)|(?:input|value)\s+(?:format|length|range)|match(?:es)?\s+(?:the\s+)?(?:format|pattern)|(?:enter|provide)\s+(?:an?\s+)?valid)\b/i;
const FORMAT_EXAMPLE = /\b[A-Z]{2,4}(?:[./-][A-Z]{2,4}){1,3}\b/;
const INPUT_RANGE = /(?:입력(?:값| 범위)|허용(?:되는)?\s*(?:입력값|범위)|\b(?:input|allowed)\s+(?:value|range)\b)[^!?\n]{0,35}\d+\s*(?:~|～|–|\bto\b|이상|이하|미만|초과)|\b(?:must|needs? to|has to)\s+be\s+between\s+\d+(?:\.\d+)?\s+and\s+\d/i;
const INPUT_RESULT = /(?:입력(?:값|한 값)?|유효한 값|잘못된 값)(?:은|는|이|을|를)?\s*(?:(?:이|가|으로)\s*)?(?:수락|허용|거부|받아들)|\b(?:input|value)\s+(?:(?:is|was)\s+)?(?:accepted|rejected|invalid)\b|\b(?:accepts?|rejects?)\s+(?:(?:valid|invalid|the)\s+)*(?:input|value)\b/i;
const inputConstraint = (text: string) => text.split(/(?<=[.!?])\s+|\n/).some(clause => {
  const input = INPUT_WORD.test(clause);
  const output = OUTPUT_WORD.test(clause);
  return INPUT_FORMAT.test(clause) || (!output && INPUT_RANGE.test(clause)) ||
    (input && FORMAT_EXAMPLE.test(clause)) ||
    (!output && INPUT_LENGTH.test(clause) && (input || LENGTH_LIMIT.test(clause)));
});
const quotedParts = (text: string) => [...text.matchAll(/“([^”]+)”|‘([^’]+)’|"([^"]+)"|'([^']+)'/g)]
  .map(m => m.slice(1).find(Boolean)!);

export function bugTypeOf(c: Check | undefined, steps: Plan['scenarios'][number]['steps'], targets: Plan['targets'], visual: boolean, checks: Check[] = [], actual = ''): { type: BugType; basis: string } {
  const previous = previousBugTypeOf(c, steps, targets, visual, checks);
  if (!c || previous.type !== 'function') return previous;
  const upto = steps.findIndex(st => st.id === c.after);
  if (!steps.slice(0, upto + 1).some(st => st.op === 'fill' || st.op === 'select')) return previous;
  const quote = c.source.quote ?? '';
  const rule = ruleOf(c.source.rule)?.rule ?? '';
  if (inputConstraint(quote) || inputConstraint(rule))
    return { type: 'input', basis: '기대 근거의 입력값 제약' };
  if ([quote, rule, c.expected ?? '', actual].some(text => INPUT_RESULT.test(text)))
    return { type: 'input', basis: '입력값 수락·거부 확인' };
  return previous;
}

/** 가림표 자체의 길이는 원래 입력 길이가 아니다. */
const maskedValue = (value?: string, length?: number) => {
  const known = length ?? (typeof value === 'string' && !/^•+$/.test(value) && !value.includes('••••') ? value.length : undefined);
  return `•••• (${known === undefined ? '길이 기록 없음' : `${known}자`})`;
};
/** 이동 결함인 화면 점검 종류(깨진 링크, 다른 곳으로 가는 링크) */
const isRoute = (k: AuditFinding['kind']) => k === 'broken-link' || k === 'misdirected-link' || k === 'login-return' || k === 'back-state' || k === 'return-lost';
/** 화면 점검 결함의 유형: 이동 결함은 라우팅, 나머지는 UI */
const auditBugType = (a: AuditFinding): { type: BugType; basis: string } => isRoute(a.kind) ? { type: 'routing', basis: `${AUDIT_TEXT[a.kind]}(화면 점검)` } : a.kind === 'invalid-input-sent' ? { type: 'input', basis: `${AUDIT_TEXT[a.kind]}(입력 점검)` } : { type: 'ui', basis: `화면 점검 ${a.kind}` };
const TAG_TEXT: Record<string, string> = { a: '링크', button: '버튼', div: '묶음', span: '글자', img: '이미지', input: '입력칸', textarea: '입력칸', select: '선택 상자', label: '라벨',
  p: '문단', li: '목록 항목', ul: '목록', ol: '목록', nav: '메뉴', header: '머리말', footer: '꼬리말', section: '구역', form: '입력 양식', svg: '아이콘', table: '표', td: '표 칸', th: '표 칸' };
/** 받침이 있으면 앞 조사, 없으면(또는 한글이 아니면) 뒤 조사 */
const josa = (ch: string, withFinal: string, without: string) => { const c = ch.charCodeAt(0) - 0xac00; return c >= 0 && c <= 11171 && c % 28 ? withFinal : without; };
/**
 * 화면 점검 기록의 요소 표기(`a "Shop"`, `div[role=dialog] ""` — 태그 이름과 글자)를 읽는 말로(`"Shop" 링크`). 조사는 받침에 맞춘다.
 * 태그·역할 이름만 일반 규칙으로 바꾸고 사이트별 표현은 넣지 않는다. 기록 원문은 report.json과 부록 B에 그대로 있다.
 */
export function readableAudit(s: string): string {
  const name = (tag: string, role?: string) => (role && ROLE_TEXT[role]) ?? TAG_TEXT[tag] ?? (/^h[1-6]$/.test(tag) ? '제목' : '요소');
  // 행동 뒤 점검의 앞머리 `"<행동>" 뒤: `는 행동 문구에 따옴표가 있어 겹쳐 보이므로 바깥 따옴표를 뺀다.
  return s.replace(/^"(.*?)" 뒤: /, '$1 뒤: ').replace(/(?<![\w"])([a-z][a-z0-9]*)(?:\[role=([a-z]+)\])? "([^"]*)"/g, (_, tag: string, role: string | undefined, text: string) => text ? `"${text}" ${name(tag, role)}` : `글자 없는 ${name(tag, role)}`)
    .replace(/(\S) 를 /g, (_, c: string) => `${c}${josa(c, '을', '를')} `).replace(/(\S) 가 (가림|투명)/g, (_, c: string, w: string) => `${c}${josa(c, '이', '가')} ${w}`);
}
export const originOf = (u: string) => { try { return new URL(u).origin; } catch { return ''; } };
type BugCount = { total: number } & Record<BugType, number>;
/**
 * 확인된 시나리오 판정과 화면 점검을 보고서의 고유 발견 묶음으로 센다.
 */
export function bugCounts(rep: Pick<Report, 'bugs' | 'visual'>, origins: string[]): BugCount & { byOrigin: ({ origin: string } & BugCount)[]; byPage: ({ page: string } & BugCount)[] } {
  const zero = (): BugCount => ({ total: 0, function: 0, routing: 0, ui: 0, input: 0 });
  const by = new Map<string, BugCount>(origins.map(o => [o, zero()]));
  const add = (origin: string, t: BugType) => { const c = by.get(origin) ?? zero(); c.total++; c[t]++; by.set(origin, c); };
  // 페이지별: 한 발견이 여러 페이지에 나오면 페이지마다 센다(그래서 합이 버그 수보다 클 수 있다).
  const pages = new Map<string, BugCount>();
  const addPage = (page: string, t: BugType) => { const c = pages.get(page) ?? zero(); c.total++; c[t]++; pages.set(page, c); };
  for (const g of findingGroups({ bugs: rep.bugs, visual: [] })) {
    const t = g[0].bugType?.type ?? (g[0].visual ? 'ui' : 'function');
    add(originOf(g[0].page), t);
    for (const p of new Set(g.map(x => x.page))) addPage(p, t);
  }
  const all = zero();
  for (const c of by.values()) for (const k of Object.keys(all) as (keyof BugCount)[]) all[k] += c[k];
  return { ...all, byOrigin: [...by].map(([origin, c]) => ({ origin, ...c })), byPage: [...pages].map(([page, c]) => ({ page, ...c })).sort((a, b) => b.total - a.total) };
}

/** 사이트 지도에서 페이지마다 계산한 품질·사용성 점검(AI 없음). confirmed = 새로 열어 다시 점검해도 같음 */
export type AuditItem = AuditFinding & { page: string; confirmed: boolean; rechecked?: true; bugType?: { type: BugType; basis: string };
  start?: { url: string; login?: boolean; actions: string[] } };

/** 두 점검이 같은 DOM 쌍과 촬영 조건을 기록했을 때만 같은 가림 발견으로 연결한다. */
function coveredPairKey(url: string, subject: string | null | undefined, blocker: string | null | undefined, size: number[], scroll: number[]): string | undefined {
  const element = (key?: string | null) => {
    if (!key) return undefined;
    try {
      const [label, id] = JSON.parse(key);
      const tag = typeof label === 'string' ? label.match(/^[a-z][a-z0-9-]*/)?.[0] : undefined;
      return tag && typeof id === 'string' && id ? [tag, id] : undefined;
    } catch { return undefined; }
  };
  const a = element(subject), b = element(blocker);
  return a && b ? JSON.stringify([url, a, b, size, scroll]) : undefined;
}

function matchVisualAudit(dir: string, recorded: Verdict[], bugs: ReportItem[]) {
  const keys = new Map<string, Set<string>>();
  for (const item of bugs) {
    const a = item.audit;
    if (a?.kind !== 'covered-control' || !a.pair) continue;
    const key = coveredPairKey(a.page, a.pair.subject, a.pair.blocker, a.pair.size, a.pair.scroll);
    if (key) keys.set(key, (keys.get(key) ?? new Set()).add(findingKey(item)));
  }
  if (!keys.size) return;
  const byId = new Map(recorded.map(v => [v.id, v]));
  for (const item of bugs) {
    const v = byId.get(item.id)?.visual;
    const geometry = v?.shot?.geometry;
    const repeated = v?.assessment?.criteria.filter(c => c.status === 'unmet' && c.blocks_use &&
      v.replay?.criteria?.some(r => r.n === c.n && r.same === 'yes'));
    if (!geometry || repeated?.length !== 1 || !/^G[1-9]\d*$/.test(repeated[0].geometry_id ?? '')) continue;
    try {
      const g = read<ShotGeometry>(join(dir, 'run', geometry));
      const f = g.findings[Number(repeated[0].geometry_id!.slice(1)) - 1];
      if (f?.kind !== 'control-cover' || f.target === undefined || f.cover === undefined) continue;
      const key = coveredPairKey(g.url, g.elements[f.target]?.key, g.elements[f.cover]?.key,
        [g.viewport.width, g.viewport.height], [g.scroll.x, g.scroll.y]);
      const matched = key ? keys.get(key) : undefined;
      if (matched?.size === 1) item.findingId = [...matched][0];
    } catch { /* 함께 셀 수 있는 증거가 없는 저장본은 각 기록을 유지한다. */ }
  }
}


/** 발견(findingKey)마다 AI가 쓴 문제 한 줄. 숫자·인용이 검사 기록에 있는지 코드가 대조해 통과한 것만 둔다(headline.ts). facts: 입력 사실의 지문 */
/** type·typeReason: 같은 호출에서 AI가 고른 버그 유형과 근거. 통과한 제목에 있으면 보고서의 표시 유형·유형별 집계를 이것으로 바꾼다(시각 판정·화면 점검 항목은 제외) */
export type Headlines = Record<string, { text: string; model: string; facts: string; type?: BugType; typeReason?: string }>;

export type Report = {
  version: 'report/3';
  /** 수정할 버그는 고유 발견, 미완료·통과는 검사 수, 확인할 사항은 항목 수다. */
  levels: Record<SystemLevel, number>;
  checkItems: { total: number; confirmed: number };
  reviewQuestions: string[];
  run: {
    name: string; startUrl: string; origins: string[];
    /** 시작 페이지의 문서 제목(사이트 구조 기록에서). 보고서 표지에 쓴다 */
    title?: string;
    /** 계획한 시나리오 수와 시작한 수, 검사에 쓴 화면 크기 */
    scenarios?: { planned: number; started: number }; viewports?: string[]; conversations?: number;
    /** 완료 = 발견한 모든 페이지 종류를 계획함. 아니면 미완료 사유를 함께 남긴다 */
    endReason: 'completed' | 'incomplete';
    incompleteReasons: string[];
    /** 계획 없이 관찰만 남긴 실행의 탐색 종료 정보 */
    exploreStop?: { stop: string; detail?: string };
    /** 보고서에 쓴 판정 파일과 그 단계(done이 아니면 임시 결과), 그보다 뒤의 끝나지 않았거나 읽을 수 없는 재판정 */
    verdicts: { file: string; stage: string; later: { file: string; stage: string }[] };
    /** 이번 실행이 다루지 않는 범위(M5 전까지 로그인·초기화 없음). 결과를 "사이트 전체 정상"으로 읽지 않게 한다 */
    scope: { writes: string; login: string; reset: string };
    models?: { plan?: string; triage?: string };
    /** 토큰 사용량 기준 추정이며 청구서가 아니다 */
    spentUsd?: number; budgetUsd?: number; durationMs?: number; subscriptionUsage?: SubscriptionSummary;
    /** 구독 CLI로 부른 판정·분류·제목 단발 호출(calls.json). 탐색·확인 대화는 subscriptionUsage */
    callUsage?: SubscriptionSummary;
  };
  coverage: {
    templates: { template: string; conversations: { stop: string; planned: boolean; turns: number; detail?: string }[]; executedPages: string[] }[];
    unvisitedLinks: string[]; failedUrls: string[];
    exploredUrls?: string[];
    requirements: Judgment['requirements'];
    features: Judgment['features'];
  };
  /** 시스템 판정 집계(요구사항·자율·준비 확인·복제) */
  system: Judgment['system'];
  /** 현재 규칙으로 다시 판정하면서 레벨이 바뀐 항목 */
  verdictChanges?: { id: string; storedLevel: OutcomeLevel | LegacySystemLevel; level: OutcomeLevel }[];
  bugs: ReportItem[];
  hold: ReportItem[];
  questions: Judgment['pendingQuestions'];
  /** checkedBy: 메모가 언급한 관련 시나리오 ID */
  /** held는 이상 징후 검토에 집계한 관찰이다. */
  /** ground: 탐색 기록에서 찾은 근거(그 메모를 낸 대화가 받은 화면에서 확인한 인용). report_issue 근거(evidence)가 있으면 만들지 않는다 */
  observations: (Plan['observations'][number] & { checkedBy?: string[]; held?: boolean; relatedBugId?: string; reviewGroupId?: number;
    possibleFindingIds?: string[]; ground?: Ground; replays?: string[]; outcome?: { level: OutcomeLevel; reason: string } })[];
  /** 관련 시나리오에서 나온 판정. 관찰 자체의 판정은 아니다. */
  scenarioVerdicts?: Record<string, string[]>;
  /** 기대값 없이 잡힌 오류 신호. 판정이 아니라 검토 대상. normal은 정상 거절(401·403·422)일 수 있는 것 */
  errorSignals: NonNullable<Judgment['errorSignals']>;
  normalRejections: number;
  /** 시나리오별 상한을 넘어 버린 신호 수 */
  signalsDropped: number;
  /** 발견 제목(AI). 없으면 보고서는 기대 동작과 코드가 만든 실제 한 줄을 보인다. 판정·등급에는 쓰지 않는다 */
  headlines?: Headlines;
  /** 저장돼 있었지만 쓰지 않은 제목 수(판정 데이터가 바뀜·지문 형식이 다름·사실 대조 실패) */
  headlinesRejected?: number;
  /** 실패 시점 화면 알림(status·alert)에 같은 글자가 보인 발견들. 같은 원인일 수 있다는 검토 단서이며 판정·등급은 바꾸지 않는다 */
  commonNotices?: { text: string; findings: string[] }[];
  uiDefects: AuditItem[];
  improvements: AuditItem[];
  /** 다시 나오지 않았거나 화면이 안정되지 않아 확인하지 못한 점검 발견(관찰). 결함 건수에 넣지 않는다 */
  auditUnconfirmed: AuditItem[];
  /** 점검하지 못한 페이지와 사유 */
  auditErrors: string[];
  /** 자동화 실패(분류 결과, 원래 불일치 보존)·미완료: 사유별 개수와 항목 */
  incomplete: { total: number; byReason: Record<string, number>; items: ReportItem[] };
  /** 계획된 행동의 실행 결과. failureRate = (미실행 + 실행 여부 불명확) / 시도. 시도하지 못한 행동은 notRun에 원인별로 */
  actions: { planned: number; attempted: number; completed: number; notExecuted: Record<string, number>; uncertain: number;
    notRun: Record<string, number>; invalid: number; policyBlocked: number; failureRate: number | null; repeated: { target: string; failures: number; steps: string[] }[] };
  /** 증거 수집 실패: 실패한 기록 수와 위치(항목 ID: 사유). 행동 전후·시작·실패 시점 모두 센다 */
  evidenceGaps: { total: number; items: string[] };
  /** 행동이 새 탭·창을 연 시나리오(검사는 원래 탭을 읽었다) */
  newTabs: { scenario: string; after: string; url: string }[];
  /** 시각 검사에서 재현된 개선 제안. */
  visual: ReportItem[];
  /** 실제로 통과한 검사 범위. 사이트 정상 보장이 아니다 */
  /** records: 판정하지 않는 기준값 읽기(op record) 수. 검사 항목(통과·미완료)에 넣지 않았다 */
  passed: { checks: number; byClass: Record<string, number>; records?: number };
  /**
   * 사이트 구조의 묶음(영역)별 결과. kind: hub = 중심 노드와 그 아래 종류, menu = 메뉴로만 가는 단독 페이지 모음, all = 구조 정보가 없는 예전 실행.
   * 개수는 발견(같은 시나리오 묶음) 수이고, 점검 개수는 공통 영역 발견을 뺀 것이다. 판정·위의 목록 개수는 바꾸지 않는다.
   */
  areas?: { hub: string; kind: 'hub' | 'menu' | 'all'; templates: { template: string; bugs: number; ui: number; hold: number; improvements: number }[] }[];
  /** 확인된 고유 발견의 유형·도메인·페이지별 수. */
  bugTypes?: ReturnType<typeof bugCounts>;
  /** 페이지 → 페이지 종류(영역 표시용) */
  templateOf?: Record<string, string>;
  /** 여러 페이지(방문한 페이지의 60% 이상, 최소 3곳)에 같은 대상으로 나온 점검 발견. 헤더·푸터 같은 공통 영역 문제라 한 번만 센다 */
  commonAudit?: { kind: AuditFinding['kind']; viewport: string; level: string; target: string; detail: string; pages: number }[];
};

const AUDIT_TEXT: Record<AuditFinding['kind'], string> = { 'unnamed-control': '이름 없는 조작 요소', 'covered-control': '가려진 조작 요소', 'horizontal-overflow': '가로 넘침', 'low-contrast-text': '읽기 어려운 글자 대비', 'invisible-control': '보이지 않는데 눌리는 조작 요소', 'clipped-content': '잘린 스크롤 영역', 'broken-link': '깨진 링크', 'misdirected-link': '다른 곳으로 가는 링크', 'unrendered-value': '채워지지 않은 값', 'clipped-text': '잘린 글자', 'focus-invisible': '보이지 않는 키보드 포커스', 'invalid-input-sent': '막지 않는 잘못된 입력', 'login-return': '로그인 뒤 돌아오지 않음', 'return-lost': '돌아갈 주소를 잃는 링크', 'back-state': '뒤로 가기에서 사라진 상태' };
const auditLevel = (a: AuditFinding) => a.level !== 'ui_defect' ? '개선 제안' : SYSTEM_LEVEL_TEXT.confirmed_bug;
const LEVEL_TEXT = { ...SYSTEM_LEVEL_TEXT, improvement: '개선 제안(시각 판정)' };
const STORED_LEVEL_TEXT = { ...LEVEL_TEXT, bug_high: LEVEL_TEXT.confirmed_bug, bug_medium: LEVEL_TEXT.confirmed_bug,
  hold: '확인할 사항', not_bug: '기존 분류', incomplete: '검사 미완료', ui_defect: LEVEL_TEXT.confirmed_bug };
const reviewLevels = ['needs_evidence_review', 'needs_retest', 'needs_rule_clarification'] as const;

/**
 * 판정 파일은 다시 판정할 때마다 verdicts-2.json …으로 늘어난다. 판정이 끝난(stage done) 것 중 가장 최근 것을 쓰고,
 * 끝난 것이 없으면 가장 최근 것을 쓰되 보고서에 그 단계를 남긴다(중간에 멈춘 재판정이 끝난 판정을 가리지 않게).
 */
function latestVerdicts(runDir: string): { path: string; later: { file: string; stage: string }[] } {
  const files = readdirSync(runDir).map(f => f.match(/^verdicts(?:-(\d+))?\.json$/)).filter(m => m)
    .map(m => ({ n: Number(m![1] ?? 1), file: m![0] })).sort((a, b) => b.n - a.n)
    // 기록 중에 멈춰 읽을 수 없는 파일은 고르지 않고 "읽을 수 없음"으로 남긴다.
    .map(f => { try { return { ...f, stage: read<{ stage?: string }>(join(runDir, f.file)).stage ?? 'unknown' }; } catch { return { ...f, stage: 'unreadable' }; } });
  const usable = files.filter(f => f.stage !== 'unreadable');
  if (!usable.length) throw new Error(`읽을 수 있는 판정 파일이 없음: ${runDir}`);
  const pick = usable.find(f => f.stage === 'done') ?? usable[0];
  return { path: join(runDir, pick.file), later: files.filter(f => f.n > pick.n).map(f => ({ file: f.file, stage: f.stage })) };
}

const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8'));

/** 관찰 메모의 근거: 메모가 인용한 글자(따옴표 안 문구, 12/34 같은 카운터, 요청 경로) 중 그 메모를 낸 대화가 받은 화면 기록에 있던 것 */
export type Ground = { quotes: string[]; total: number; url?: string; line?: string };
type Turn = { request?: { messages?: { role: string; content: unknown }[] }; response?: unknown };
type LogBlock = { input?: { observationId?: string }; type?: string; id?: string; name?: string; tool_use_id?: string; is_error?: boolean; content?: unknown };
const SCREEN_ACTIONS = new Set(['click', 'fill', 'select', 'check', 'press', 'navigate', 'restart', 'viewport']);
const SCREEN_LINE = /^\s*(?:- [a-z][\w-]*(?=[: \[]|$)|\/[\w-]+:)/;

const logText = (content: unknown) => typeof content === 'string' ? content : Array.isArray(content)
  ? content.filter(part => part?.type === 'text').map(part => part.text ?? '').join('\n') : '';

/** 재생 도구 호출 ID와 결과를 맞춘다. 화면 원문과 요청 상세는 발견 과정에 옮기지 않는다. */
function observationReplays(turns: Turn[]): Map<string, string[]> {
  const replays = new Map<string, string[]>();
  turns.forEach((turn, i) => {
    const blocks = (turn.response as { content?: LogBlock[] } | undefined)?.content;
    if (!Array.isArray(blocks)) return;
    for (const call of blocks) {
      const id = call.input?.observationId;
      if (call.type !== 'tool_use' || call.name !== 'replay_report' || !call.id || !id) continue;
      const result = turns[i + 1]?.request?.messages?.findLast(m => m.role === 'user' && Array.isArray(m.content));
      const block = (result?.content as LogBlock[] | undefined)?.find(b => b.type === 'tool_result' && b.tool_use_id === call.id);
      const [progress, stop] = logText(block?.content).split(/\r?\n/, 2);
      let text = '재생 호출 뒤 결과 기록을 찾지 못함';
      const match = progress.match(/^재생 (\d+(?:\/\d+)?)단계(?: 성공|: (.*))$/);
      if (match) {
        const stopped = stop?.match(/^중단\((\d+)번\): (.*)$/);
        const reason = match[2] ?? stopped?.[2];
        const safeReason = reason?.match(new RegExp('^(?:' + [
          '테스트 정책이 막은 (?:앱 요청|주소)', '이동 중 정책 위반', '기록과 다른 (?:URL에 도착함|화면 크기)',
          '원래 보고와 다른 URL에 도착함', '원래 시작 URL·로그인·화면 크기의 기록이 없습니다', '원래 대화와 로그인 조건이 다릅니다',
          '현재 화면에서 (?:포커스 )?대상이 \\d+개', '원래 대상의 영역 구조가 바뀜', '현재 대상이 비밀번호 칸이라 값을 입력하지 않음',
          '현재 화면에서 선택 옵션을 유일하게 찾지 못함', '원래 화면 크기를 설정하지 못함', '행동을 끝냈는지 확인하지 못함',
          '지원하지 않는 행동', '실행 여부 또는 행동이 불명확한 기록', '행동에 필요한 값이 불명확한 기록',
          '마스크된 값이 있는 기록', '원래 대상이 불명확한 기록', '원래 탭의 브라우저 방문 기록을 확인할 수 없음',
          '원래 키 입력의 포커스가 불명확한 기록',
        ].join('|') + ')'))?.[0];
        const position = stopped ? stopped[1] + '번 단계 중단' : '중단';
        text = `다시 실행 ${match[1]}단계 완료${reason ? ` · ${position}: ${safeReason ?? '도구가 행동을 완료하지 못함'}` : ''}`;
      } else if (block?.is_error) text = '재생 도구가 실행을 시작하지 못함';
      const entries = replays.get(id) ?? [];
      entries.push(text);
      replays.set(id, entries);
    }
  });
  return replays;
}

function screenBlock(text: string, tool?: string): { lines: string[]; url?: string } | undefined {
  const lines = text.split(/\r?\n/);
  const url = lines[0].match(/\. 현재 URL: (\S+)$/)?.[1];
  let body: string[];
  if (url && (!tool || SCREEN_ACTIONS.has(tool))) {
    const start = lines.findIndex(line => line === '바뀐 화면:' || /^바뀐 부분\(.*\):$/.test(line));
    if (start < 0) return undefined;
    body = lines.slice(start + 1);
    if (lines[start] !== '바뀐 화면:') {
      // 추가된 하위 트리와 변경 후 줄만 화면 본문이다. 변경 전·제거·위치 안내 줄은 제외한다.
      body = body.flatMap(line => line.startsWith('  → ') ? [`- ${line.slice(4)}`] : line.startsWith('  ') ? [line] : []);
    }
  } else if ((!tool || tool === 'snapshot') && SCREEN_LINE.test(lines[0])) body = lines;
  else return undefined;
  return { url, lines: maskPasswordLines(body.filter(line => SCREEN_LINE.test(line)).map(line => line.replace(
    / \((?:이 대화에서 이미 본 것과|행동 전과) 같은 \d+줄, ref 그대로 사용 가능\. 펼치려면 snapshot ref=[^)]+\)$/, ''))) };
}

/**
 * 메모 앞부분이 유일하게 나온 응답을 찾아, 그 대화의 화면 본문에서 사후에 참고용 인용을 찾는다.
 */
export function groundNote(note: string, turns: Turn[], said = turns.map(t => JSON.stringify(t.response ?? ''))): Ground | undefined {
  const head = JSON.stringify(note.slice(0, 40)).slice(1, -1);
  if (!head) return undefined;
  const i = said.findIndex(r => r.includes(head));
  if (i < 0 || said.some((r, j) => j > i && r.includes(head))) return undefined;
  const tools = new Map<string, string>();
  const screens: { lines: string[]; url?: string }[] = [];
  let currentUrl: string | undefined;
  for (const message of turns[i].request?.messages ?? []) {
    if (!Array.isArray(message.content)) {
      if (message.role === 'user' && typeof message.content === 'string' && !tools.size && !screens.length)
        currentUrl = message.content.match(/^시작 URL: (https?:\/\/\S+)\s*$/m)?.[1] ?? currentUrl;
      continue;
    }
    for (const block of message.content as LogBlock[]) {
      if (message.role === 'assistant' && block.type === 'tool_use' && block.id && block.name) tools.set(block.id, block.name);
      if (message.role !== 'user' || block.type !== 'tool_result') continue;
      const tool = tools.get(block.tool_use_id ?? '');
      const text = logText(block.content);
      if (tool && SCREEN_ACTIONS.has(tool)) currentUrl = block.is_error ? undefined : text.split(/\r?\n/, 1)[0].match(/\. 현재 URL: (\S+)$/)?.[1];
      if (block.is_error) continue;
      const screen = screenBlock(text, tool);
      if (screen) screens.push({ ...screen, url: screen.url ?? currentUrl });
    }
  }
  const wanted = [...new Set([...[...note.matchAll(/['"‘“]([^'"’”]{2,60})['"’”]/g)].map(m => m[1].replace(/^[.… ]+|[.… ]+$/g, '')).filter(q => q.length >= 2),
    ...note.match(/\d+\/\d+/g) ?? [], ...note.match(/(?:GET|POST|PATCH|PUT|DELETE) \/[^\s)]+/g) ?? []])];
  const quotes = wanted.filter(q => screens.some(screen => screen.lines.some(line => line.includes(q))));
  const matching = quotes.length ? screens.filter(screen => screen.lines.some(line => line.includes(quotes[0]))) : [];
  // 어느 페이지인지 모르는 나중 스냅샷보다 주소가 기록된 같은 인용을 우선한다.
  const at = matching.findLast(screen => screen.url) ?? matching.at(-1);
  const line = at?.lines.find(line => line.includes(quotes[0]));
  return { quotes, total: wanted.length, ...(at?.url ? { url: at.url } : {}), ...(line ? { line: line.trim().slice(0, 200) } : {}) };
}

const ROLE_TEXT: Record<string, string> = { link: '링크', button: '버튼', textbox: '입력칸', searchbox: '검색칸', checkbox: '체크박스', radio: '라디오 버튼', combobox: '선택 상자',
  listbox: '목록 상자', option: '선택지', heading: '제목', listitem: '목록 항목', list: '목록', article: '카드', paragraph: '문단', img: '이미지', banner: '머리말',
  contentinfo: '꼬리말', navigation: '메뉴', main: '본문', region: '영역', dialog: '창', tab: '탭', menuitem: '메뉴 항목', spinbutton: '숫자 입력칸', switch: '스위치',
  slider: '슬라이더', table: '표', row: '표 행', cell: '표 칸', status: '상태 표시', alert: '알림', form: '입력 양식', group: '묶음', complementary: '보조 영역', search: '검색 영역' };
/** 대상 패턴(정규식)을 읽는 글자로: 아무 글자·숫자 자리는 "…", 이스케이프는 원래 글자, 너무 길면 줄인다. 그 밖의 정규식 문법(그룹·글자 묶음·반복)이 남으면 읽는 말로 못 옮기므로 undefined. */
const shownText = (p: string) => {
  // 숫자 뒤 단·복수 짝(valuePattern의 "(?:pieces|piece)")은 처음 본 형태로 읽는다.
  const t = p.replace(/^\^|\$$/g, '').replace(/\\d(?:[+*]|\{[\d,]+\})?|\.[*+]\??/g, '…').replace(/\(\?:([A-Za-z]+)\|[A-Za-z]+\)/g, '$1').trim();
  if (/\\[a-zA-Z]|(?<!\\)[()[\]{}|+*?]/.test(t)) return undefined;
  const u = t.replace(/\\(.)/g, '$1');
  return u.length > 40 ? `${u.slice(0, 38)}…` : u;
};
/** 대상 설명: "Start Shopping" 링크, "수량" 영역의 버튼 (2개 중 2번째) */
export function targetText(x: Target): string {
  if (x.mainTitle) return '페이지 주 제목';
  const role = x.role ? ROLE_TEXT[x.role] ?? x.role : '';
  const name = x.name ?? x.text, shown = name && shownText(name), area = x.anchor && shownText(x.anchor);
  let s = shown ? `"${shown}" ${role || '글자'}` : role || '요소';
  if (area) s = x.anchorTitle ? `페이지 제목("${area}") 영역의 ${s}` : `"${area}" 영역의 ${s}`;
  if (x.href) s += ` (주소 ${x.href})`;
  if (x.hrefPrefix) s += ` (주소가 ${x.hrefPrefix}로 시작)`;
  if (x.column !== undefined) s += ` (${x.column}번째 열)`;
  if (x.nth !== undefined && (x.of ?? 0) > 1) s += ` (${x.of}개 중 ${x.nth + 1}번째)`;
  return x.within ? `${targetText(x.within)} 안의 ${s}` : s;
}
/** 조건 설명: "빈 위시리스트" 제목 — 보임, 결과 목록 — 13개 */
function checkText(c: Check, target?: string): string {
  const t = target ?? '현재 주소';
  const v = c.expected !== undefined ? `"${c.expected}"` : '앞에서 읽은 값';
  const not = c.op === 'not_equals';
  if (c.read === 'visible') return `${t} — ${(c.expected === 'true') !== not ? '보임' : '보이지 않음'}`;
  if (c.read === 'checked') return `${t} — ${(c.expected === 'true') !== not ? '선택됨' : '선택 안 됨'}`;
  if (c.read === 'count') return `${t} — ${c.op === 'greater' ? `${c.expected}개보다 많음` : c.op === 'less' ? `${c.expected}개보다 적음` : not ? `${c.expected}개가 아님` : `${c.expected ?? '앞에서 읽은 수'}개`}`;
  return `${t}의 ${READ_TEXT[c.read] ?? c.read} — ${{ equals: v, not_equals: `${v}와 다름`, contains: `${v} 포함`, less: `${v}보다 작음`, greater: `${v}보다 큼`, same_number: `${v}의 숫자와 같음` }[c.op as string] ?? `${OP_TEXT[c.op] ?? c.op} ${v}`}`;
}

/** 미완료 사유의 종류(항목 ID·세부 값 없이). 원인 항목 ID·세부 값은 각 항목에 남아 있다 */
const incompleteKind = (x: ReportItem) => x.classification.class === 'automation_failure' ? '자동화 실패로 분류(원래 결과 보존)'
  : x.reason.replace(/\(원인 [^)]*\)/, '(앞 항목에서 멈춤)').replace(/\(unresolved[^)]*\)/, '').replace(/^실행 환경 네트워크 끊김\(.*\)$/, '실행 환경 네트워크 끊김');

/** 저장된 실행 결과 폴더에서 report.json 내용을 만든다. 새 검사·모델 호출은 하지 않는다. */
const observationPage = (url: string) => {
  try {
    const parsed = new URL(url);
    return { path: parsed.origin + parsed.pathname + hashRoute(parsed), query: parsed.search };
  } catch { return undefined; }
};
const observationText = (value?: string) => (value ?? '').replace(/\s+/g, ' ').trim();
// 대상의 이름과 텍스트는 정규식으로 저장된다. 인용과 비교할 때 정규식 구문을 글자로 오인하지 않는다.
function literalLabel(pattern?: string): string {
  const match = /^\^?((?:\\[.*+?^$\x7b\x7d()[\]|\\/]|[^\\.*+?^$\x7b\x7d()[\]|])*)\$?$/.exec(pattern ?? '');
  return observationText(match?.[1].replace(/\\(.)/g, '$1'));
}

/** 원관찰과 검사 판정의 관계를 표시하는 데만 쓰며, 검사 등급에는 관여하지 않는다. */
function observationMatch(o: Observation, c: {
  check: Check; target: Pinned; result?: CheckResult;
  reference?: { target?: Target; read: Check['read']; url?: string; actionIndex: number };
  login?: 'anonymous' | 'authenticated'; viewport: { width: number; height: number };
}): 'same' | 'possible' | undefined {
  const { evidence, occurrence } = o;
  const page = observationPage(occurrence?.url ?? evidence?.url ?? o.page);
  const at = observationPage(c.result?.url ?? c.target.url);
  if (!page || !at || page.path !== at.path) return;
  if (occurrence?.login && c.login && occurrence.login !== c.login) return;
  if (occurrence?.viewport && (!c.viewport || occurrence.viewport.width !== c.viewport.width || occurrence.viewport.height !== c.viewport.height)) return;
  const quote = observationText(evidence?.quote);
  if (!quote) return;
  const measurement = evidence?.measurement;
  const target = c.target.target;
  const identical = !!measurement?.target && sameTarget(measurement.target, target);
  const label = [target.name, target.text].some(p => literalLabel(p).includes(quote));
  const read = observationText(c.result?.raw ?? c.result?.actual).includes(quote);
  if (measurement?.quoteInTarget === false && !label && !read) return;
  if (!identical && !label && !read) return;
  const ref = measurement?.reference;
  const observedRef = ref && observationPage(ref.url);
  const plannedRef = c.reference?.url && observationPage(c.reference.url);
  const sameClaim = !measurement || (measurement.read === c.check.read && measurement.op === c.check.op &&
    measurement.expected === c.check.expected && measurement.offset === c.check.offset &&
    measurement.pick === c.check.pick && measurement.unit === c.check.unit &&
    (!ref || (!!c.reference && sameTarget(ref.target, c.reference.target) && ref.read === c.reference.read &&
      ref.actionIndex === c.reference.actionIndex && !!observedRef && !!plannedRef &&
      observedRef.path === plannedRef.path && observedRef.query === plannedRef.query)));
  const basis = evidence?.basis;
  if (!sameClaim || (basis?.kind === 'requirement' && basis.requirementId &&
      (c.check.source.kind !== 'requirement' || basis.requirementId !== c.check.source.id))) return 'possible';
  if (!c.result?.url || !occurrence?.viewport || !occurrence.login || !c.login || c.target.group || page.query !== at.query) return 'possible';
  if (identical && measurement?.quoteInTarget !== false && (measurement?.quoteInTarget || label || read)) return 'same';
  const owner = evidence?.excerpt?.trim().split('\n').at(-1)?.match(/^- ([\w-]+)/)?.[1];
  const sameRole = !owner || owner === 'text' || !target.role || owner === target.role;
  return !measurement?.target && sameRole && label && !evidence?.ambiguousQuote ? 'same' : 'possible';
}

/** 저장된 판정의 필수 읽기 URL 조건은 예전 실행을 재생성할 때만 복원한다. */
function legacyReadUnverified(v: Verdict, check?: Check, result?: RunResult['scenarios'][number]): boolean {
  const legacy = check as (Check & { confirmationUrl?: string; confirmationReferenceUrl?: string }) | undefined;
  if (v.system?.level !== 'check_incomplete' || !legacy?.confirmationUrl ||
      (v.observed !== 'mismatch' && v.observed !== 'passed')) return false;
  return result?.checks.find(c => c.id === v.id)?.url !== legacy.confirmationUrl ||
    (!!legacy.confirmationReferenceUrl && result?.checks.find(c => c.id === legacy.expected_from)?.url !== legacy.confirmationReferenceUrl);
}

/**
 * 대화 합계가 빠진 대화가 있으면(구독 CLI가 result 전에 끝남) 탐색 기록에 남은 응답별 사용량을 모두 더해 대신 쓴다.
 * 입력·캐시는 정확하고 출력은 적게 잡혀 하한값이다. 빠진 대화가 없으면 원래 합계를 그대로 쓴다.
 */
function recoveredUsage(s: SubscriptionSummary, turns: Turn[] | undefined, model: string | undefined): SubscriptionSummary {
  if (!s.missingConversations || !turns?.length || !model) return s;
  const u = subscriptionUsage(model, turnUsageSum(turns.map(t => (t.response as { usage?: Parameters<typeof turnUsageSum>[0][number] } | undefined)?.usage)));
  if (!u) return s;
  const r = summarizeSubscriptionUsage([u]);
  // 합친 값이 원래 합계보다 작으면(출력 과소 등) 원래 값을 둔다.
  if ((r.apiEquivalentUsd ?? 0) <= (s.apiEquivalentUsd ?? 0)) return s;
  return { ...r, collectedConversations: s.collectedConversations, missingConversations: s.missingConversations, pricedConversations: s.pricedConversations, recoveredFromTurns: true };
}

/** 구독 CLI 단발 호출만 환산한다. API 호출은 이미 spentUsd(실지출)에 들어 있다. */
function callUsageOf(dir: string): { callUsage?: SubscriptionSummary } {
  if (!existsSync(join(dir, 'calls.json'))) return {};
  const calls = read<{ model: string; provider?: string; usage?: unknown; error?: string }[]>(join(dir, 'calls.json'))
    .filter(c => (c.provider === 'codex-cli' || c.provider === 'claude-cli') && !c.error);
  return calls.length ? { callUsage: summarizeSubscriptionUsage(calls.map(c => subscriptionUsage(c.model, cliTokens(c.usage)))) } : {};
}

export function buildReport(dir: string): Report {
  const explore = existsSync(join(dir, 'explore.json'))
    ? read<{ sitemap?: SiteMap; conversations?: { template: string; templates?: string[]; stop: string; planned: boolean; turns: number; detail?: string;
      confirmationScenarios?: string[]; confirmationObservationIds?: string[] }[]; complete?: boolean; turns?: Turn[];
      stop?: string; detail?: string; observations?: Observation[]; exploredUrls?: string[]; policy?: Policy }>(join(dir, 'explore.json')) : {};
  const summary = existsSync(join(dir, 'summary.json'))
    ? read<{ startUrl?: string; reset?: { registered: boolean; used?: boolean; calls: { at: 'explore' | 'run' | 'retry' | 'repro'; ok: boolean; reason?: string }[] }; login?: { status: 'none' | 'ok' | 'failed'; reason?: string }; spentUsd?: number; budgetUsd?: number; models?: { plan?: string; triage?: string }; timingMs?: { total?: number }; subscriptionUsage?: SubscriptionSummary }>(join(dir, 'summary.json')) : {};

  const planPath = join(dir, 'plan.json');
  const replays = observationReplays(explore.turns ?? []);
  const observationOnly = !existsSync(planPath) && !!explore.observations?.length;
  const plan: Plan = observationOnly
    ? { version: 1, requirements: [], features: [], scenarios: [], unplanned: [], observations: explore.observations!, questions: [], targets: {} }
    : read<Plan>(planPath);
  const runDir = join(dir, 'run');
  const results = observationOnly ? { scenarios: [] } : read<RunResult>(join(runDir, 'results.json'));
  const { path: verdictsFile, later: laterVerdicts } = observationOnly ? { path: '', later: [] } : latestVerdicts(runDir);
  const judgment: Partial<Judgment> & Pick<Judgment, 'verdicts' | 'requirements'> & { stage?: string } = observationOnly
    ? { stage: 'not_run', verdicts: [], requirements: [] }
    : read<Judgment & { stage?: string }>(verdictsFile);
  const policy = observationOnly ? explore.policy ?? { origins: [originOf(summary.startUrl ?? explore.sitemap?.visited[0] ?? plan.observations[0].page)].filter(Boolean) }
    : read<Policy>(join(runDir, 'policy.json'));
  const exploreStop = observationOnly ? { stop: explore.stop ?? 'unknown', detail: explore.detail } : undefined;

  const scenarioOf = new Map(plan.scenarios.map(s => [s.id, s]));
  let saidCache: string[] | undefined;
  const said = () => saidCache ??= (explore.turns ?? []).map(t => JSON.stringify(t.response ?? ''));
  const resultOf = new Map(results.scenarios.map(s => [s.id, s]));
  const manifestPath = join(runDir, 'manifest.json');
  let loggedIn = summary.login ? summary.login.status === 'ok' : undefined;
  if (existsSync(manifestPath)) try {
    loggedIn = read<{ loggedIn?: boolean }>(manifestPath).loggedIn ?? loggedIn;
  } catch { /* 실행 조건이 저장되지 않으면 확인 가능한 범위에서만 비교한다. */ }
  const requirementIds = new Set(plan.requirements.map(r => r.id));
  const system: Judgment['system'] = { requirement: {}, autonomous: {}, preparation: {}, variant: {} };
  // 사람이 따라 할 수 있게 대상·행동·조건을 읽는 말로 적는다(내부 패턴·역할 코드를 그대로 쓰지 않는다).
  const describe = (t?: string) => !t ? undefined : plan.targets[t] ? targetText(plan.targets[t].target as Target) : t;
  const describeCheck = (c: Check) => checkText(c, describe(c.target));
  const stepText = (st: Plan['scenarios'][number]['steps'][number]) => {
    const t = describe(st.target);
    const secret = PASSWORD_NAME.test(t ?? '') || (st.target && /password/i.test(plan.targets[st.target]?.target.role ?? ''));
    const value = secret ? maskedValue(st.value) : st.value;
    return st.op === 'click' ? `${t} 누르기` : st.op === 'fill' ? `${t}에 "${value}" 입력`
      : st.op === 'select' ? `${t}에서 "${value}" 선택` : t ? `${t}에서 ${value} 키 누르기` : `${value} 키 누르기`;
  };

  const item = (v: Verdict): ReportItem => {
    const s = scenarioOf.get(v.scenario)!;
    const r = resultOf.get(v.scenario);
    const c = v.kind === 'check' ? s.checks.find(x => x.id === v.id) : undefined;
    const res = c ? r?.checks.find(x => x.id === c.id) : undefined;
    // 재현 절차: 이 항목 전까지의 행동. 행동 항목이면 그 행동까지.
    const upto = v.kind === 'start' ? -1 : v.kind === 'act' ? s.steps.findIndex(x => x.id === v.id) : c!.after === 'start' ? -1 : s.steps.findIndex(x => x.id === c!.after);
    const steps = [`${s.start.url} 열기${s.viewport === 'mobile' ? ` (화면 폭 ${MOBILE.width}px, 모바일)` : ''}`, ...s.steps.slice(0, upto + 1).map(stepText)];
    const completed = s.steps.slice(0, upto + 1).findIndex(st => !r?.steps.some(x => x.id === st.id && x.status === 'ok'));
    const startContext = { login: s.auth === 'anon' ? false : loggedIn, size: VIEWPORTS[s.viewport ?? 'desktop'],
      ...(completed >= 0 ? { completed } : {}) };
    const ref = c?.expected_from ? s.checks.find(x => x.id === c.expected_from) : undefined;
    const stepEvidence = v.kind === 'act' ? r?.steps.find(x => x.id === v.id)?.evidence : undefined;
    const rep = v.reproduction;
    const shot = v.visual?.shot;
    const geometry = shot?.geometry ? (() => {
      try {
        const g = read<ShotGeometry>(join(runDir, shot.geometry!));
        if (g.url !== shot.url || g.viewport.width !== shot.viewport?.width || g.viewport.height !== shot.viewport.height ||
            g.scroll.x !== shot.scroll?.x || g.scroll.y !== shot.scroll?.y) return [];
        return [...new Set(v.visual?.assessment?.criteria.flatMap(c => {
          if (!/^G[1-9]\d*$/.test(c.geometry_id ?? '')) return [];
          const f = g.findings[Number(c.geometry_id!.slice(1)) - 1];
          if (!f?.region) return [];
          const { x, y, width, height } = f.region;
          const kind = { 'control-cover': '조작 요소 가림', 'text-cover': '글자 가림', 'text-clip': '글자 잘림', 'horizontal-overflow': '가로 넘침' }[f.kind];
          return [c.geometry_id + ' ' + kind + ' · 위치 (' + Math.round(x) + ', ' + Math.round(y) + ') · ' + Math.round(width) + '×' + Math.round(height) + 'px'];
        }) ?? [])];
      } catch { return []; }
    })() : [];
    // 저장된 분류·재현 기록에 현재 규칙을 적용하고, 같은 항목을 부록 D에 센다.
    const verdict: SystemDecision = !v.system ? { level: 'check_incomplete', reason: '판정 없음' }
      : legacyReadUnverified(v, c, r) ? { level: 'check_incomplete', reason: v.system.reason } : systemVerdict(plan, v, r);
    const group = system[systemGroup(v, requirementIds, s, c)];
    if (verdict.level !== 'improvement') group[verdict.level] = (group[verdict.level] ?? 0) + 1;
    return {
      id: v.id, scenario: v.scenario, ...(s.variantOf ? { variantOf: s.variantOf } : {}), ...(s.auto ? { auto: { kind: s.auto, viewport: s.viewport ?? 'desktop' } } : {}), page: s.start.url, title: s.title,
      basis: (c ? c.source.kind === 'requirement' : s.covers.some(x => x.startsWith('R'))) ? 'requirement' : 'autonomous',
      ...verdict, ...(v.system ? { storedLevel: v.system.level } : {}),
      ...(c ? { check: { read: c.read, op: c.op, target: describe(c.target), ...(res?.url ? { url: res.url } : {}), ...(res?.expected !== undefined ? { expected: res.expected } : c.expected !== undefined ? { expected: c.expected } : {}),
        ...(c.expected_from ? { expectedFrom: c.expected_from } : {}),
        ...(ref ? { expectedFromText: `${ref.after === 'start' ? '시작할 때' : '앞 단계에서'} ${describe(ref.target) ?? '현재 주소'}의 ${READ_TEXT[ref.read] ?? ref.read}를 읽은 값${c!.offset ? `에 ${c!.offset > 0 ? '+' : ''}${c!.offset}` : ''}` } : {}),
        ...(res?.actual !== undefined ? { actual: res.actual } : {}),
        source: { kind: c.source.kind, ...(c.source.id ? { id: c.source.id } : {}), ...(c.source.rule ? { rule: c.source.rule } : {}), ...(c.source.quote ? { quote: c.source.quote } : {}) } } } : {}),
      steps, startContext, preconditions: s.checks.filter(x => x.precondition).map(describeCheck), observed: v.observed,
      classification: { class: v.class, ...(v.triage && 'reason' in v.triage ? { reason: v.triage.reason } : {}), ...(v.triage && 'error' in v.triage ? { error: v.triage.error } : {}) },
      ...(rep ? { reproduction: { result: rep === 'reproduced' ? 'reproduced' as const : rep === 'flaky' ? 'not_reproduced' as const : 'inconclusive' as const,
        ...(v.reproductionReason ? { reasonCode: v.reproductionReason, reasonName: REPRO_REASON_TEXT[v.reproductionReason] } : {}),
        ...(v.reproductionDetail ? { reason: v.reproductionDetail } : {}),
        // 재실행 폴더(repro/)에 같은 항목의 증거가 있으면 연결한다. 재현 판정을 따라가 확인할 수 있게 한다.
        ...(() => { const e = ['png', 'aria.txt', 'visual.png', 'visual.geometry.json'].map(x => `${judgment.reproduceDir ?? 'repro'}/evidence/${v.id}.${x}`).filter(p => existsSync(join(dir, p))); return e.length ? { evidence: e } : {}; })() } } : {}),
      evidence: [...(res?.evidence ?? []), ...(stepEvidence ?? [])].map(e => `run/${e}`),
      ...(v.captureErrors ? { captureErrors: v.captureErrors } : {}),
      ...(v.visual ? { visual: { criteria: v.visual.criteria.map((text, i) => {
        const a = v.visual!.assessment?.criteria.find(x => x.n === i + 1);
        const r = v.visual!.replay?.criteria?.find(x => x.n === i + 1);
        return { text, ...(a ? { status: a.status, evidence: a.evidence } : {}), ...(r ? { replay: { same: r.same, evidence: r.evidence } } : {}) };
      }), ...(shot ? { capture: { url: shot.url, viewport: shot.viewport, scroll: shot.scroll } } : {}),
        ...(geometry.length ? { geometry } : {}), ...(v.visual.assessment ? { blocksUse: visualBlocksUse(v.visual) } : {}), ...(v.visual.decision ? { decision: v.visual.decision } : {}) } } : {}),
      bugType: verdict.bugBasis === 'interface' ? { type: 'ui', basis: BUG_BASIS_TEXT.interface } : previousBugTypeOf(c, s.steps, plan.targets, !!v.visual, s.checks),
    };
  };

  // record(기준값 읽기)는 판정하지 않는 읽기라 검사 항목(통과·미완료)에 넣지 않는다. 그 값을 쓰는 뒤 검사가 판정된다.
  // 전에는 "통과(시작 상태)"로 세져 통과 수를 부풀렸다(집터 12/1: record 33개 중 23개).
  const isRecord = (v: Verdict) => v.kind === 'check' && scenarioOf.get(v.scenario)?.checks.find(x => x.id === v.id)?.op === 'record';
  const verdicts = judgment.verdicts.filter(v => !isRecord(v));
  const items = verdicts.map(item);
  const verdictChanges = items.flatMap(({ id, storedLevel, level }) => storedLevel && storedLevel !== level ? [{ id, storedLevel, level }] : []);
  const of = (...levels: OutcomeLevel[]) => items.filter(x => levels.includes(x.level));
  const confirmationScenarios = new Map(explore.conversations?.flatMap(c =>
    (c.confirmationScenarios ?? []).map(id => [id, c.confirmationObservationIds ?? []] as const)));
  const comparable = items.flatMap(x => {
    if (x.level !== 'confirmed_bug' && (x.level !== 'passed' || !confirmationScenarios.has(x.scenario))) return [];
    const s = scenarioOf.get(x.scenario)!;
    const check = s.checks.find(c => c.id === x.id);
    const target = check?.target ? plan.targets[check.target] : undefined;
    if (!check || !target || check.precondition || check.read === 'visual' || check.source.kind === 'observed') return [];
    const result = resultOf.get(s.id)?.checks.find(c => c.id === check.id);
    const baseline = s.checks.find(c => c.id === check.expected_from);
    const reference = baseline ? { target: baseline.target ? plan.targets[baseline.target]?.target : undefined,
      read: baseline.read, url: resultOf.get(s.id)?.checks.find(c => c.id === baseline.id)?.url,
      actionIndex: baseline.after === 'start' ? 0 : s.steps.findIndex(a => a.id === baseline.after) + 1 } : undefined;
    const login: NonNullable<Observation['occurrence']>['login'] | undefined =
      s.auth === 'anon' ? 'anonymous' : loggedIn === undefined ? undefined : loggedIn ? 'authenticated' : 'anonymous';
    return [{ item: x, check, target, result, login, viewport: VIEWPORTS[s.viewport ?? 'desktop'], reference }];
  });
  const observations: Report['observations'] = (plan.observations ?? []).map(scoredObservation).map(o => {
    const ids = [...new Set(o.note.match(/\bS\d+\b/g) ?? [])].filter(id => o.kind === 'bug' || scenarioOf.has(id));
    const replay = o.observationId ? replays.get(o.observationId) : undefined;
    const observed = { ...o, ...(ids.length ? { checkedBy: ids } : {}), ...(replay ? { replays: replay } : {}) };
    if (o.kind !== 'bug') return observed;
    const matches = comparable.flatMap(c => {
      if (c.item.level === 'passed' && (!o.observationId || !confirmationScenarios.get(c.item.scenario)?.includes(o.observationId))) return [];
      const match = observationMatch(o, c);
      return match ? [{ item: c.item, match }] : [];
    });
    const bugs = matches.filter(x => x.item.level === 'confirmed_bug');
    const definite = bugs.filter(x => x.match === 'same');
    if (definite.length === 1 && o.observationId) {
      const bug = definite[0].item;
      (bug.observationIds ??= []).push(o.observationId);
      return { ...observed, relatedBugId: bug.id };
    }
    const passed = matches.some(x => x.item.level === 'passed' && x.match === 'same');
    const reason = bugs.length ? `같은 결함일 수 있음: ${bugs.map(x => x.item.id).join(', ')}`
      : passed ? '관련 검사에서 위반 없음' : '관련 버그 없음';
    const ground = o.evidence || !explore.turns ? undefined : groundNote(o.note, explore.turns, said());
    return { ...observed, held: true, outcome: { level: 'needs_evidence_review', reason },
      ...(bugs.length ? { possibleFindingIds: bugs.map(x => x.item.id) } : {}), ...(ground ? { ground } : {}) };
  });
  // 메모에 적힌 시나리오 번호는 사람이 보는 참고다.
  const relatedIds = new Set(observations.filter(o => o.held).flatMap(o => o.checkedBy ?? []));
  const scenarioVerdicts = new Map<string, Set<string>>();
  for (const x of items) {
    if (!relatedIds.has(x.scenario)) continue;
    const label = LEVEL_TEXT[x.level];
    scenarioVerdicts.set(x.scenario, (scenarioVerdicts.get(x.scenario) ?? new Set()).add(label));
  }
  const bugs = of('confirmed_bug');
  const hold = of(...reviewLevels);
  const incomplete = of('check_incomplete');
  const byReason: Record<string, number> = {};
  // 사유는 종류별로 센다. 원인 항목 ID·세부 값은 각 항목에 남아 있다.
  for (const x of incomplete) {
    const kind = incompleteKind(x);
    byReason[kind] = (byReason[kind] ?? 0) + 1;
  }
  const passedClasses: Record<string, number> = {};
  for (const x of items) if (x.check && x.level === 'passed' && x.classification.class.startsWith('passed')) {
    const k = x.classification.class;
    passedClasses[k] = (passedClasses[k] ?? 0) + 1;
  }

  const conversations = explore.conversations ?? [];
  const templates = (explore.sitemap?.templates ?? []).map(t => ({
    template: t.key,
    conversations: conversations.filter(c => covers(c, t.key)).map(c => ({ stop: c.stop, planned: c.planned, turns: c.turns, ...(c.detail ? { detail: c.detail } : {}) })),
    // 계획만 있고 시작하지 못한 시나리오의 페이지는 넣지 않는다.
    executedPages: [...new Set(plan.scenarios.filter(s => resultOf.get(s.id)?.start === 'ok').map(s => s.start.url).filter(u => t.pages.some(p => pathOf(p, explore.sitemap?.scheme) === pathOf(u, explore.sitemap?.scheme))))],
  }));
  const incompleteReasons: string[] = [...new Set(templates.filter(t => !t.conversations.some(c => c.planned))
    .map(t => `${t.template}: ${t.conversations.map(c => `${c.stop}${c.detail ? ` (${c.detail})` : ''}`).join(', ') || '대화 없음'}`))];
  const signals = judgment.errorSignals ?? [];
  const auditStart = (url: string) => ({ url, actions: [],
    login: explore.sitemap?.templates.some(t => t.anon && t.pages.includes(url)) ? false : loggedIn });
  const audit: AuditItem[] = (explore.sitemap?.audit ?? []).flatMap(a => a.findings.map(f => {
    const keyed = auditMatchKey(f);
    return { ...f, page: a.url, start: auditStart(f.photo?.url ?? a.url),
      confirmed: f.confirmed && !!keyed, ...(f.confirmed && keyed ? { rechecked: true } : {}),
      detail: keyed ? f.detail : `${f.detail} (대상과 경계를 유일하게 다시 찾을 단서 부족)` };
  }));
  for (const b of explore.sitemap?.broken ?? []) audit.push({ kind: 'broken-link', viewport: 'desktop', level: 'ui_defect', target: b.url, page: b.from, start: auditStart(b.from), confirmed: b.confirmed,
    detail: `"${b.text || '(글자 없음)'}" 링크 → ${new URL(b.url).pathname}${new URL(b.url).search}${hashRoute(new URL(b.url))} 가 ${b.status}` });
  // 링크 이름과 도착 페이지 불일치: 링크의 실제 주소와 도착 페이지 제목을 비교한 결정적 결과라 확인됨으로 둔다(AI 없음).
  const route = (u: string) => { const x = new URL(u); return `${x.pathname}${x.search}${hashRoute(x)}`; };
  for (const m of explore.sitemap?.misdirected ?? []) audit.push({ kind: 'misdirected-link', viewport: 'desktop', level: 'ui_defect', target: m.to, page: m.from, start: auditStart(m.from), confirmed: true,
    detail: `"${m.text.trim()}" 링크 → ${route(m.to)}(제목 "${m.toHeading}"), 이 이름의 페이지는 ${route(m.named)}` });
  // 돌아갈 주소를 잃는 링크: 페이지 주소와 링크 주소의 쿼리 값을 비교한 결정적 결과라 확인됨으로 둔다(AI 없음).
  // 저장된 사이트 구조(수집한 페이지의 링크)로 계산하므로 지난 실행도 보고서를 다시 만들면 나온다.
  for (const m of lostReturnLinks(explore.sitemap?.structure ?? {})) audit.push({ kind: 'return-lost', viewport: 'desktop', level: 'ui_defect', target: m.to, page: m.from, start: auditStart(m.from), confirmed: true,
    detail: `"${m.text.trim()}" 링크 → ${route(m.to)}: 이 페이지 주소의 ${m.key}=${m.kept}를 ${m.key}=${m.sent}로 바꿔 넘긴다` });
  // 같은 탭에서 두 번 보인 화면 영향은 독립 재현이 없는 행동 뒤 관측으로 남긴다.
  for (const r of results.scenarios) for (const a of r.audits ?? []) {
    const s = scenarioOf.get(r.id);
    const st = s?.steps.find(x => x.id === a.after);
    if (!s) continue;
    const step = r.steps.find(x => x.id === a.after);
    const start = { url: s.start.url, login: s.auth === 'anon' ? false : loggedIn,
      actions: s.steps.slice(0, s.steps.findIndex(x => x.id === a.after) + 1)
        .filter(x => r.steps.some(y => y.id === x.id && y.status === 'ok')).map(stepText) };
    for (const f of a.findings) {
      // 주 문서의 응답 상태는 auditPage의 화면 추정과 별개의 이동 증거다.
      if (f.kind === 'broken-link') {
        const page = step?.urlBefore ?? s.start.url;
        if (!audit.some(x => x.confirmed && x.kind === f.kind && x.target === f.target && x.page === page))
          audit.push({ ...f, page, start, confirmed: true, detail: `${st ? `"${stepText(st)}" 뒤: ` : ''}${f.detail}` });
        continue;
      }
      const repeat = f.repeat === 'single-measurement' ? '한 번 관측' : '동일 화면 지속';
      audit.push({ ...f, page: a.url ?? step?.url ?? s.start.url, start, confirmed: false,
        detail: `${st ? `"${stepText(st)}" 뒤: ` : ''}${f.detail} (${repeat}, 독립 재현 미확인)` });
    }
  }
  if (!explore.sitemap) incompleteReasons.push('탐색 기록(explore.json의 사이트 지도) 없음: 탐색 범위를 알 수 없다');
  const actions = actionSummary(plan, resultOf);
  const gaps = results.scenarios.flatMap(s => [
    ...(s.startCaptureErrors ?? []).map(e => `${s.id}(시작): ${e}`),
    ...[...s.steps, ...s.checks].flatMap(x => (x.captureErrors ?? []).map(e => `${x.id}: ${e}`))]);
  actions.repeated = actions.repeated.map(r => ({ ...r, target: describe(r.target) ?? r.target }));
  const uiDefects = audit.filter(a => a.confirmed && a.level === 'ui_defect').map(a => ({ ...a, bugType: auditBugType(a) }));
  bugs.push(...uiDefects.map((a, i): ReportItem => ({
    id: `audit:${i + 1}`, scenario: '', title: AUDIT_TEXT[a.kind], page: a.page, basis: 'autonomous', level: 'confirmed_bug',
    bugBasis: isRoute(a.kind) || a.kind === 'invalid-input-sent' ? 'rule'
      : ['low-contrast-text', 'focus-invisible', 'unrendered-value'].includes(a.kind) ? 'calculation' : 'interface',
    reason: a.detail, steps: [`${a.page} 열기`], preconditions: [], observed: '확정 화면 점검',
    classification: { class: 'audit_confirmed' }, evidence: [], audit: a, bugType: a.bugType,
  })));
  for (const bug of bugs) bug.findingId = findingKey(bug);
  mergeAuditCovers(bugs);
  matchVisualAudit(dir, verdicts, bugs);
  const sm = explore.sitemap, scheme = sm?.scheme;
  const templateOf: Record<string, string> = {};
  const keyOfPage = (u: string) => templateOf[u] ??= sm?.templates.find(t => t.pages.some(p => pathOf(p, scheme) === pathOf(u, scheme)))?.key ?? '';
  groupScenarioBugs(bugs, items, plan, keyOfPage, scheme);
  // 표시 유형이 바뀌어도 기존 발견의 묶음과 판정·개수는 그대로 둔다.
  for (const x of bugs) {
    const s = scenarioOf.get(x.scenario);
    const c = s?.checks.find(check => check.id === x.id);
    if (s && c && x.bugType?.type === 'function')
      x.bugType = bugTypeOf(c, s.steps, plan.targets, !!x.visual, s.checks, x.check?.actual);
  }
  // AI 유형(제목 호출과 함께 받음)이 있으면 묶음이 정해진 뒤, 유형별 집계 전에 표시 유형을 바꾼다. 묶음과 판정·개수는 그대로다.
  const visualItems = of('improvement');
  const savedHeadlines = existsSync(join(dir, 'headlines.json')) ? read<Headlines>(join(dir, 'headlines.json')) : undefined;
  const headlines = savedHeadlines && validHeadlines(savedHeadlines, { bugs, visual: visualItems });
  for (const g of headlines ? findingGroups({ bugs, visual: [] }) : []) {
    const h = headlines![findingKey(g[0])];
    if (h?.type && h.type in BUG_TYPE_TEXT) for (const x of g) if (!x.visual && !x.audit) x.bugType = { type: h.type, basis: `AI 분류: ${h.typeReason ?? ''}` };
  }
  groupReviewObservations(observations, comparable, dir, scheme, keyOfPage);
  // 같은 앱 오류가 여러 시나리오의 실패로 따로 나오는 경우를 보이게 한다(Adminator 10/26: 오탐 6건 중 4건이 같은 화면 알림 뒤 실패).
  const notices = new Map<string, Set<string>>();
  for (const x of bugs) for (const e of x.evidence.filter(e => e.endsWith('.aria.txt'))) {
    if (!existsSync(join(dir, e))) continue;
    for (const t of noticesIn(readFileSync(join(dir, e), 'utf8'))) notices.set(t, (notices.get(t) ?? new Set()).add(findingKey(x)));
  }
  // 같은 오류 문구 뒤에 안내가 덧붙는 알림도 있어(“… is not a function Your unsaved input is retained.”), 다른 알림 글자를 그대로 품은 알림도 같은 단서로 센다.
  // 짧은 글자("Saved")는 우연히 겹치므로 10자 이상만. 더 짧은 단서에 이미 포함되는 긴 글자는 따로 내지 않는다.
  const MIN_NOTICE = 10;
  const sharing = (t: string) => new Set([...notices].filter(([u]) => u.includes(t)).flatMap(([, k]) => [...k]));
  const common = [...notices.keys()].filter(t => t.length >= MIN_NOTICE && sharing(t).size > 1);
  const commonNotices = common.filter(t => !common.some(u => u !== t && t.includes(u))).map(text => ({ text, findings: [...sharing(text)] }));

  // 영역별 결과: 사이트 구조의 묶음마다 페이지 종류별 발견 수. 구조 정보가 없는 예전 실행은 영역 하나(전체)로 둔다.
  const startUrl = summary.startUrl ?? sm?.visited[0] ?? plan.scenarios[0]?.start.url ?? (observationOnly ? plan.observations[0].page : '');
  const commonMin = Math.max(3, (sm?.visited.length ?? 0) * 0.6);
  const auditKey = (a: AuditItem) => `${a.kind}|${a.viewport}|${a.target}`;
  const auditPages = new Map<string, Set<string>>();
  for (const a of audit.filter(a => a.confirmed)) auditPages.set(auditKey(a), (auditPages.get(auditKey(a)) ?? new Set()).add(a.page));
  const isCommon = (a: AuditItem) => (auditPages.get(auditKey(a))?.size ?? 0) >= commonMin;
  const commonAudit = [...auditPages].filter(([, ps]) => ps.size >= commonMin).map(([k, ps]) => {
    const a = audit.find(x => auditKey(x) === k)!;
    return { kind: a.kind, viewport: a.viewport, level: a.level, target: a.target, detail: a.detail, pages: ps.size };
  });
  for (const x of items) keyOfPage(x.page);
  for (const a of audit) keyOfPage(a.page);
  const groupsOf = (xs: ReportItem[]) => findingGroups({ bugs: xs, visual: [] });
  const countIn = (key: string) => {
    const touches = (g: ReportItem[]) => g.some(x => keyOfPage(x.page) === key);
    const auditIn = (level: string) => new Set(audit.filter(a => a.confirmed && a.level === level && !isCommon(a) && keyOfPage(a.page) === key).map(auditKey)).size;
    return { bugs: groupsOf(bugs).filter(touches).length, ui: groupsOf(bugs.filter(x => x.bugType?.type === 'ui')).filter(touches).length,
      hold: new Set(hold.filter(x => keyOfPage(x.page) === key).map(x => `${findingKey(x)}${x.id.slice(x.scenario.length)}`)).size,
      improvements: groupsOf(visualItems.filter(x => x.level === 'improvement')).filter(touches).length + auditIn('improvement') };
  };
  const st = sm?.structure ? siteStructure(sm, new URL(startUrl, 'http://x').href) : undefined;
  const areas = sm ? (st ? st.clusters.map(c => ({ hub: c.hub, kind: c.hub ? 'hub' as const : 'menu' as const, templates: c.templates.map(k => ({ template: k, ...countIn(k) })) }))
    : [{ hub: '', kind: 'all' as const, templates: sm.templates.map(t => ({ template: t.key, ...countIn(t.key) })) }]) : undefined;

  const bugTypes = bugCounts({ bugs, visual: [] }, policy.origins);
  const questions = judgment.pendingQuestions ?? plan.questions ?? [];
  const attached = new Set(hold.flatMap(x => x.questionId ?? []));
  const reviewQuestions = questions.filter(q => !attached.has(q.id)).map(q => q.id);
  const passedChecks = Object.values(passedClasses).reduce((a, b) => a + b, 0);
  const levels: Report['levels'] = {
    confirmed_bug: bugTypes.total,
    needs_evidence_review: hold.filter(x => x.level === 'needs_evidence_review').length + heldObservationGroups(observations).length,
    needs_retest: hold.filter(x => x.level === 'needs_retest').length,
    needs_rule_clarification: hold.filter(x => x.level === 'needs_rule_clarification').length + reviewQuestions.length,
    check_incomplete: incomplete.filter(x => x.check).length, passed: passedChecks,
  };
  return {
    version: 'report/3', levels, checkItems: { total: items.filter(x => x.check).length, confirmed: bugs.filter(x => x.check).length }, reviewQuestions,
    ...(areas ? { areas, templateOf } : {}),
    ...(commonAudit.length ? { commonAudit } : {}),
    run: {
      name: basename(dir), startUrl, origins: policy.origins,
      ...(() => { const t = sm?.structure?.[startUrl]?.title ?? Object.values(sm?.structure ?? {})[0]?.title; return t ? { title: t } : {}; })(),
      scenarios: { planned: plan.scenarios.length, started: results.scenarios.filter(s => s.start === 'ok').length },
      ...(explore.conversations ? { conversations: conversations.filter(c => c.turns > 0).length } : {}),
      viewports: [...new Set(['desktop', ...plan.scenarios.map(s => s.viewport ?? 'desktop'), ...audit.map(a => a.viewport)])],
      // complete가 없는 예전 결과는 대화 기록으로 판단한다.
      endReason: !observationOnly && (explore.complete ?? templates.every(t => t.conversations.some(c => c.planned))) && !incompleteReasons.length ? 'completed' : 'incomplete',
      incompleteReasons,
      ...(exploreStop ? { exploreStop } : {}),
      verdicts: { file: basename(verdictsFile), stage: judgment.stage ?? 'unknown', later: laterVerdicts },
      scope: {
        writes: policy.allowWrites ? '허용' : '차단 — 서버에 저장되는 흐름(등록·주문 등)은 검사하지 않았다',
        login: summary.login?.status === 'ok' ? `앱 설정의 테스트 계정으로 로그인한 상태에서 ${observationOnly ? '탐색' : '검사'}(로그아웃 등 앱 설정의 금지 주소는 요청하지 않음)`
          : summary.login?.status === 'failed' ? `로그인 실패 — 로그인하지 않은 상태로 ${observationOnly ? '탐색' : '탐색·실행'}했다. 로그인 이후 기능은 미검사(${summary.login.reason ?? '사유 없음'})`
          : '로그인 안 함 — 로그인 이후 기능은 이번 범위 밖',
        reset: observationOnly && !summary.reset?.calls.length ? '초기화 호출 없음'
          : summary.reset?.registered && !policy.allowWrites ? '등록된 초기화가 있지만 부르지 않음 — 쓰기를 막아 서버 상태를 바꾸지 않으므로 초기화 없이 같은 시작 URL에서 재현'
          : !summary.reset?.registered
          ? (policy.allowWrites ? '등록된 초기화 없음 — 쓰기 허용 실행이라 재현은 판단 불가(초기화 불가)' : '등록된 초기화 없음 — 쓰기를 막아 서버 상태를 바꾸지 않으므로 초기화 없이 같은 시작 URL에서 재현')
          : summary.reset.calls.every(c => c.ok) ? `등록된 초기화를 호출하고 확인함(${summary.reset.calls.map(c => RESET_AT[c.at]).join('·') || '호출 없음'})`
          : `초기화 실패 — ${summary.reset.calls.filter(c => !c.ok).map(c => `${RESET_AT[c.at]}: ${c.reason}`).join('; ')}`,
      },
      ...(summary.models ? { models: summary.models } : {}),
      ...(summary.spentUsd !== undefined ? { spentUsd: Number(summary.spentUsd.toFixed(4)) } : {}),
      ...(summary.budgetUsd !== undefined ? { budgetUsd: summary.budgetUsd } : {}),
      ...(summary.subscriptionUsage ? { subscriptionUsage: recoveredUsage(summary.subscriptionUsage, explore.turns, summary.models?.plan) } : {}),
      ...callUsageOf(dir),
      ...(summary.timingMs?.total !== undefined ? { durationMs: summary.timingMs.total } : {}),
    },
    coverage: { templates, unvisitedLinks: explore.sitemap?.unvisited ?? [], failedUrls: explore.sitemap?.failed ?? [],
      ...(observationOnly ? { exploredUrls: explore.exploredUrls ?? explore.sitemap?.visited ?? [] } : {}),
      requirements: judgment.requirements, features: judgment.features ?? [] },
    system, verdictChanges,
    bugs, hold, visual: visualItems, questions, observations,
    ...(scenarioVerdicts.size ? { scenarioVerdicts: Object.fromEntries([...scenarioVerdicts].map(([id, labels]) => [id, [...labels]])) } : {}),
    errorSignals: signals, normalRejections: signals.filter(g => g.normal).length,
    signalsDropped: results.scenarios.reduce((n, s) => n + (s.signalsDropped ?? 0), 0),
    ...(commonNotices.length ? { commonNotices } : {}),
    uiDefects, bugTypes, improvements: audit.filter(a => a.confirmed && a.level === 'improvement'),
    auditUnconfirmed: audit.filter(a => !a.confirmed), auditErrors: explore.sitemap?.auditErrors ?? [],
    incomplete: { total: incomplete.length, byReason, items: incomplete },
    actions,
    evidenceGaps: { total: gaps.length, items: gaps },
    newTabs: results.scenarios.flatMap(s => (s.newTabs ?? []).map(t => ({ scenario: s.id, ...t }))),
    passed: { checks: passedChecks, byClass: passedClasses, ...(judgment.verdicts.length > verdicts.length ? { records: judgment.verdicts.length - verdicts.length } : {}) },
    ...(savedHeadlines && headlines ? { headlines, headlinesRejected: Object.keys(savedHeadlines).length - Object.keys(headlines).length } : {}),
  };
}

/**
 * 화면 알림 영역(status·alert 역할)의 글자. 알림 영역은 앱이 결과·오류를 알리는 곳이라, 같은 글자가 여러 실패에 보이면 공통 원인 단서다.
 * shortcut: "- status: 글자"처럼 한 줄에 붙은 글자만 읽는다. 자식 줄로 나뉜 알림은 놓친다, 실측에서 놓치면 넓힌다.
 */
export function noticesIn(aria: string): string[] {
  return [...new Set([...aria.matchAll(/^\s*- (?:status|alert)(?: "[^"\n]*")?(?: \[[^\]\n]*\])*: (.+)$/gm)].map(m => m[1].trim()).filter(Boolean))];
}

/** 발견 묶기: 원래 시나리오 하나가 한 발견이다(같은 종류 다른 페이지 복제 포함). 심각한 순서. 보고서 본문과 AI 제목이 같은 묶음을 쓴다 */
/** 기본 화면 판정에서 첫 조건(머리말)을 어긴 것은 여러 페이지가 함께 쓰는 영역이라 화면 크기마다 한 발견이다(공통 영역 점검과 같은 기준). */
function auditFindingKey(a: AuditItem): string {
  const p = a.pair;
  return 'audit:' + JSON.stringify([originOf(a.page), a.kind, ...(p?.subject && p.blocker ? [p.subject, p.blocker, p.effect] : [a.target])]);
}

/** 덮개와 측정 조건이 같은 경우 기존 점검 묶음 전체를 합친다. */
function mergeAuditCovers(bugs: ReportItem[]): void {
  const parents = new Map<string, string>();
  const rootsByCover = new Map<string, string>();
  const root = (key: string) => {
    let parent: string | undefined;
    while ((parent = parents.get(key)) !== undefined) key = parent;
    return key;
  };
  for (const bug of bugs) {
    const a = bug.audit, p = a?.pair;
    if (!a || !p?.subject || !p.blocker) continue;
    if (!(a.kind === 'covered-control' && a.target.endsWith(' 아래')) && a.kind !== 'clipped-content') continue;
    const cover = JSON.stringify([originOf(a.page), a.kind, a.target, a.viewport, p.size, p.scroll, p.effect, p.blocker]);
    const key = root(findingKey(bug));
    const previous = rootsByCover.get(cover);
    if (previous === undefined) rootsByCover.set(cover, key);
    else {
      const representative = root(previous);
      if (key !== representative) parents.set(key, representative);
    }
  }
  for (const bug of bugs) if (bug.audit) bug.findingId = root(findingKey(bug));
}

export const findingKey = (x: ReportItem) => x.findingId ?? (x.audit ? auditFindingKey(x.audit)
  : x.auto && x.visual?.criteria[0]?.status === 'unmet' ? 'auto-visual:' + x.auto.viewport + ':header' : x.variantOf ?? x.scenario);
const checkSuffix = (id: string, scenario: string) => id.startsWith(scenario + '.') ? id.slice(scenario.length) : id;

function groupScenarioBugs(bugs: ReportItem[], items: ReportItem[], plan: Plan, template: (url: string) => string, scheme: SiteMap['scheme']) {
  const scenarios = new Map(plan.scenarios.map(s => [s.id, s]));
  const failing = new Map(bugs.map(x => [x.id, x]));
  const passes = new Map<string, ReportItem[]>(items.flatMap(x => !x.variantOf && x.level === 'passed' && x.check?.actual !== undefined
    ? [[x.id, [x]] as const] : []));
  const checks = new Map(plan.scenarios.flatMap(s => s.checks.map(c => [c.id, c] as const)));
  for (const x of items) {
    if (!x.variantOf || x.auto || x.audit || x.visual) continue;
    const c = checks.get(x.id);
    const originalId = x.variantOf + checkSuffix(x.id, x.scenario);
    const base = checks.get(originalId);
    const original = failing.get(originalId);
    // 복제 과정에서 읽기 전용으로 바꾸거나 뺀 검사는 같은 실패로 취급하지 않는다.
    if (c && base && originOf(x.page) === originOf(scenarios.get(x.variantOf)?.start.url ?? '') &&
        c.read === base.read && c.op === base.op && c.target === base.target && c.pick === base.pick &&
        c.unit === base.unit && c.offset === base.offset && c.expected === base.expected &&
        c.source.kind === base.source.kind && c.source.rule === base.source.rule && c.source.id === base.source.id &&
        checkSuffix(c.expected_from ?? '', x.scenario) === checkSuffix(base.expected_from ?? '', x.variantOf) &&
        checkSuffix(c.after, x.scenario) === checkSuffix(base.after, x.variantOf)) {
      if (x.level === 'confirmed_bug') x.findingId = original && !original.visual ? findingKey(original) : originalId;
      if (x.level === 'passed' && x.check?.actual !== undefined) passes.set(originalId, [...passes.get(originalId) ?? [], x]);
    } else if (x.level === 'confirmed_bug') x.findingId = x.scenario;
  }
  for (const x of bugs) {
    const id = (x.variantOf ?? x.scenario) + checkSuffix(x.id, x.scenario);
    const passed = passes.get(id);
    if (passed?.length) x.passingVariants = passed.map(({ id, page }) => ({ id, page }));
  }
  const entries = bugs.flatMap(x => {
    const c = checks.get(x.id), s = scenarios.get(x.scenario);
    const pinned = c?.target && plan.targets[c.target];
    if (!c || !s || !pinned || !x.check || x.visual || x.check.actual === undefined) return [];
    const readUrl = x.check.url ?? pinned.url;
    if (!originOf(readUrl)) return [];
    return [{ x, c, s, target: pinned.target, group: pinned.group, readUrl }];
  });
  type Entry = typeof entries[number];
  const targetMatches = (a: Target, b: Target) => {
    if (sameTarget(a, b)) return !!(a.name || a.text || a.anchor || a.within || a.href || a.mainTitle);
    // 같은 영역·역할에 유일한 대상을 읽을 때 개수 확인의 명시 여부만 허용한다.
    // 접근 가능한 이름의 영역(within)과 눈에 보이는 글자로 찾는 영역(anchor)은 서로 다른 대상일 수 있다.
    const { of: aCount, ...left } = a, { of: bCount, ...right } = b;
    return !!(left.role && (left.within || left.anchor)) && left.nth === undefined &&
      (aCount === 1 && bCount === undefined || bCount === 1 && aCount === undefined) && sameTarget(left, right);
  };
  const equivalent = (a: Entry, b: Entry) => {
    const left = a.x.check!, right = b.x.check!;
    const start = template(a.x.page), readAt = template(a.readUrl);
    // pin의 주소는 읽은 주소와 다를 수 있다. 독립 실패는 실제 읽기 위치가 기록됐을 때만 합친다.
    if (!left.url || !right.url || !start || !readAt || start !== template(b.x.page) || readAt !== template(b.readUrl) ||
        a.s.variantOf || b.s.variantOf || a.group !== b.group || a.s.auth !== b.s.auth ||
        (a.s.viewport ?? 'desktop') !== (b.s.viewport ?? 'desktop') || !targetMatches(a.target, b.target) ||
        a.x.bugType?.type !== b.x.bugType?.type || a.c.read !== b.c.read || a.c.op !== b.c.op ||
        a.c.source.kind !== b.c.source.kind || a.c.source.rule !== b.c.source.rule || a.c.source.id !== b.c.source.id ||
        a.c.unit !== b.c.unit || a.c.offset !== b.c.offset || a.c.expected_from || b.c.expected_from ||
        left.expected !== right.expected || !left.actual || !right.actual) return false;
    if (a.c.pick === b.c.pick && left.actual === right.actual) return true;
    // 추출식이 다르면 두 읽기가 모두 명시적으로 금지한 같은 값으로 판정된 경우만 묶는다.
    return a.c.op === 'not_equals' && !!left.expected && [left.actual, right.actual].every(value => observationText(value) === left.expected);
  };
  const groups = findingGroups({ bugs, visual: [] });
  const entryById = new Map(entries.map(e => [e.x.id, e]));
  const merged: { key: string; checks: Entry[][] }[] = [];
  for (const g of groups) {
    const originals = g.filter(x => !x.variantOf);
    if (!originals.length || !g.every(x => entryById.has(x.id))) continue;
    const es = originals.map(x => entryById.get(x.id)!);
    const sameFailure = (a: Entry, b: Entry) => a.x.scenario !== b.x.scenario &&
      originOf(a.x.page) === originOf(b.x.page) && equivalent(a, b);
    // 양쪽의 실패가 모두 대응할 때만 카드 전체를 합친다. 한쪽에만 남은 실패는 그 카드에서 계속 센다.
    const group = merged.find(m => m.checks.every(prior => es.every(a => prior.some(b => sameFailure(a, b))) &&
      prior.every(a => es.some(b => sameFailure(a, b)))));
    if (!group) merged.push({ key: findingKey(g[0]), checks: [es] });
    else {
      for (const x of g) x.findingId = group.key;
      group.checks.push(es);
    }
  }
  // 다른 시나리오라도 재현 절차(행동 하나 이상)가 글자 그대로 같고 같은 페이지 종류에서 읽은 실패는 같은 화면 상태를 다른 대상으로 읽은 것이다.
  // 검사 근거(인용·규칙·요구사항)까지 같으면 한 발견으로 묶고, 근거가 다르거나 관찰뿐이면 같은 결함일 수 있음으로만 잇는다.
  const replayOf = (x: ReportItem) => {
    const c = checks.get(x.id), at = x.check?.url && template(x.check.url);
    return c && at && !x.variantOf && !x.visual && !x.audit && !x.auto && x.steps.length > 1 && x.check?.actual !== undefined
      ? { x, at, steps: JSON.stringify(x.steps), source: c.source.kind === 'observed' ? '' : JSON.stringify(c.source) } : undefined;
  };
  const replays = bugs.flatMap(x => replayOf(x) ?? []);
  for (const [i, a] of replays.entries()) for (const b of replays.slice(i + 1)) {
    const ka = findingKey(a.x), kb = findingKey(b.x);
    if (ka === kb || a.x.scenario === b.x.scenario || a.steps !== b.steps || a.at !== b.at || a.x.bugType?.type !== b.x.bugType?.type) continue;
    if (a.source && a.source === b.source) { for (const y of bugs) if (findingKey(y) === kb) y.findingId = ka; continue; }
    (a.x.possibleFindingIds ??= []).push(kb);
    (b.x.possibleFindingIds ??= []).push(ka);
  }
  for (const [i, a] of entries.entries()) for (const b of entries.slice(i + 1)) {
    if (findingKey(a.x) === findingKey(b.x) || originOf(a.x.page) !== originOf(b.x.page)) continue;
    const left = a.x.check!, right = b.x.check!;
    const similar = targetMatches(a.target, b.target) && a.c.op === b.c.op &&
      ((left.actual && left.actual === right.actual) || noteSimilarity(a.x.title, b.x.title) >= 0.5);
    const oppositeRoutes = a.x.bugType?.type === 'routing' && b.x.bugType?.type === 'routing' &&
      a.c.op === b.c.op && a.c.source.rule === b.c.source.rule && left.actual && left.actual === right.actual &&
      pathOf(a.x.page, scheme) !== pathOf(a.readUrl, scheme) && pathOf(a.x.page, scheme) === pathOf(b.readUrl, scheme) &&
      pathOf(b.x.page, scheme) === pathOf(a.readUrl, scheme);
    if (!similar && !oppositeRoutes) continue;
    (a.x.possibleFindingIds ??= []).push(findingKey(b.x));
    (b.x.possibleFindingIds ??= []).push(findingKey(a.x));
  }
}

export function findingGroups(rep: Pick<Report, 'bugs' | 'visual'>): ReportItem[][] {
  const severity = (x: ReportItem) => x.confidence === 'high' ? 0 : x.level === 'confirmed_bug' ? 1 : 2;
  const bySeverity = (a: ReportItem, b: ReportItem) => severity(a) - severity(b);
  const groups = new Map<string, ReportItem[]>();
  for (const x of [...rep.bugs, ...rep.visual]) groups.set(findingKey(x), [...groups.get(findingKey(x)) ?? [], x]);
  return [...groups.values()].map(items => items.sort((a, b) => Number(!!a.variantOf) - Number(!!b.variantOf) || bySeverity(a, b)))
    .sort((a, b) => bySeverity(a[0], b[0]));
}

type Note = Pick<Observation, 'note' | 'evidence' | 'resource'> & { bug: boolean; checkedBy: string[] };
const noteGrams = (s: string) => {
  const t = s.replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
  return new Set(Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2)));
};
const gramSimilarity = (a: Set<string>, b: Set<string>) => {
  const overlap = [...a].filter(x => b.has(x)).length;
  return overlap / ((a.size + b.size - overlap) || 1);
};
const noteSimilarity = (a: string, b: string) => gramSimilarity(noteGrams(a), noteGrams(b));
type ReportObservation = Report['observations'][number];
const heldObservationGroups = (observations: ReportObservation[]) => [...Map.groupBy(
  observations.filter(o => o.held), o => o.reviewGroupId ?? o).values()];
const QUOTED_TEXT = /['"‘“]([^'"’”]+)['"’”]/g;
const quotedText = (s: string) => [...s.matchAll(QUOTED_TEXT)].map(m => observationText(m[1]));

/** 면적의 단위만 바꿔 붙였을 때 성립하는 환산. 표시된 각각의 자릿수에서 생긴 반올림 오차만 허용한다. */
function reversedAreas(text: string) {
  const units: Record<string, number> = { '㎡': 1, 'm²': 1, 평: 400 / 121, 'ft²': 0.09290304 };
  return [...text.matchAll(/(?<![\d.,+-])(\d+(?:\.\d+)?)\s*(㎡|m²|평|ft²)[\s/·,]+(\d+(?:\.\d+)?)\s*(㎡|m²|평|ft²)(?![\p{L}\d])/gu)]
    .flatMap(([sample, a, u, b, v]) => {
      const precision = (s: string) => 0.5 * 10 ** -(s.split('.')[1]?.length ?? 0);
      const fits = (f: number, g: number) => Math.abs(Number(a) * f - Number(b) * g) <= precision(a) * f + precision(b) * g;
      return !fits(units[u], units[v]) && fits(units[v], units[u])
        ? [{ key: [units[u], units[v]].sort().join('/'), values: [Number(a), Number(b)], units: [u, v], sample }] : [];
    });
}

/** 줄 들여쓰기로 저장된 영역과 카드의 하위 노드만 고른다. 영역이나 카드의 출처가 모호하면 빈 목록이다. */
function cardAreaLines(snapshot: string, target: Target): string[] {
  const lines = snapshot.split(/\r?\n/);
  const area = target.within;
  const indent = (line: string) => line.search(/\S/);
  const endOf = (start: number) => {
    const depth = indent(lines[start]);
    let end = start + 1;
    while (end < lines.length && (indent(lines[end]) < 0 || indent(lines[end]) > depth)) end++;
    return end;
  };
  if (!area?.role || !area.name || area.within || Object.keys(area).length !== 2 || Object.keys(target).length !== 2) return [];
  const label = literalLabel(area.name);
  if (!label || !area.name.startsWith('^') || !area.name.endsWith('$')) return [];
  const prefix = '- ' + area.role + ' ' + JSON.stringify(label);
  const starts = lines.flatMap((line, i) => line.trimStart().startsWith(prefix) ? [i] : []);
  if (starts.length !== 1) return [];
  const start = starts[0], end = endOf(start);
  const cardPrefix = '- ' + target.role;
  return lines.slice(start + 1, end).flatMap((line, i) => {
    const node = line.trimStart();
    return node.startsWith(cardPrefix) && /^[: ["]/.test(node.slice(cardPrefix.length))
      ? lines.slice(start + 1 + i, endOf(start + 1 + i)) : [];
  });
}

function groupReviewObservations(observations: ReportObservation[], checks: {
    item: ReportItem; check: Check; target: Pinned; login?: string; viewport: { width: number; height: number }; result?: CheckResult
  }[], dir: string, scheme: SiteMap['scheme'], template: (url: string) => string) {
  const byId = new Map(checks.map(c => [c.item.id, c.item]));
  const cardRoles = new Set(['listitem', 'article']);
  const areaClaims = new Map<ReportObservation, { note: string; quote?: string }>();
  // 목록 범위 실패만으로 단위 뒤바뀜을 단정할 수 없다. 같은 검사 스냅샷에 실제 범위 밖 값과 환산 쌍이 함께 있어야 한다.
  const areaChecks = checks.flatMap(({ item, check, target }) => {
    if (item.level !== 'confirmed_bug' || check.op !== 'all_in_range' || !check.unit ||
        !target.group || !cardRoles.has(target.target.role ?? '') || !item.check?.actual || !item.check.expected) return [];
    const outside = (rangeKeys(item.check.actual) ?? []).filter(value => !compareValues('all_in_range', JSON.stringify([value]), item.check!.expected!));
    const aria = item.evidence.find(p => p.endsWith('.aria.txt') && existsSync(join(dir, p)));
    if (!outside.length || !aria) return [];
    const pairs = cardAreaLines(readFileSync(join(dir, aria), 'utf8'), target.target).filter(line => /^\s*- (?:link|paragraph|listitem|article)\b/.test(line))
      .flatMap(reversedAreas).filter(pair => pair.units.some((u, i) => u === check.unit && outside.includes(pair.values[i])));
    return pairs.length ? [{ item, target, pairs }] : [];
  });
  for (const o of observations.filter(o => o.held)) {
    const possible = o.possibleFindingIds?.flatMap(id => byId.has(id) ? [findingKey(byId.get(id)!)] : []) ?? [];
    const evidence = o.evidence, m = evidence?.measurement;
    const measured = evidence && m?.target && m.quoteInTarget && !m.reference && !evidence.ambiguousQuote && observationText(evidence.quote)
      ? checks.filter(({ item, check, target, login, viewport, result }) => {
        const where = o.occurrence, url = result?.url;
        return item.level === 'confirmed_bug' && !!url && !!where && where.url === evidence.url && !!login && where.login === login &&
          originOf(url) === originOf(evidence.url) && where.viewport.width === viewport.width && where.viewport.height === viewport.height &&
          !target.group && sameTarget(m.target, target.target) && !check.expected_from && m.read === check.read &&
          m.op === check.op && m.expected === check.expected && m.pick === check.pick && m.unit === check.unit && m.offset === check.offset &&
          observationText(result?.actual) === observationText(evidence.quote) &&
          (!evidence.basis?.requirementId || evidence.basis.requirementId === check.source.id);
      }) : [];
    const matchingTemplate = measured.filter(({ result }) => template(evidence!.url) && template(evidence!.url) === template(result!.url!));
    if (new Set(matchingTemplate.map(({ item }) => findingKey(item))).size === 1) {
      o.relatedBugId = matchingTemplate[0].item.id;
      delete o.held;
      delete o.outcome;
      delete o.possibleFindingIds;
      continue;
    }
    possible.push(...measured.map(({ item }) => findingKey(item)));
    if (possible.length) o.possibleFindingIds = [...new Set(possible)];
    if (!/\bcards?\b|카드/i.test(o.note) || !/뒤바뀌|뒤바뀐|뒤바뀜|서로 바뀌|\b(?:swapped|reversed)\b/i.test(o.note)) continue;
    const pairs = quotedText(o.note).flatMap(reversedAreas);
    if (!pairs.length) continue;
    const candidates = areaChecks.filter(({ item, pairs: measured }) =>
      originOf(item.page) === originOf(o.page) && measured.some(m => pairs.some(p => p.key === m.key)));
    const measuredQuote = (o.evidence && !o.evidence.ambiguousQuote
      ? [o.evidence.quote] : o.ground?.line ? [o.ground.line] : []).flatMap(reversedAreas);
    const samePage = (url: string) => originOf(url) === originOf(o.page) && pathOf(url, scheme) === pathOf(o.page, scheme);
    const evidenceUrl = o.evidence?.url ?? o.ground?.url;
    const samePair = (a: typeof pairs[number], b: typeof pairs[number]) =>
      a.key === b.key && a.units.every((u, i) => u === b.units[i] && a.values[i] === b.values[i]);
    const verified = evidenceUrl && samePage(evidenceUrl) ? pairs.filter(p => measuredQuote.some(q => samePair(p, q))) : [];
    if (verified.length && !evidence?.ambiguousQuote && m?.quoteInTarget !== false &&
        (!m?.target || cardRoles.has(m.target.role ?? ''))) {
      // 화면으로 확인한 환산 쌍에 한해서 수치만 자리표시자로 바꾼다. 메모의 다른 숫자와 인용은 그대로 비교한다.
      const normalize = (quote: string) => {
        const pair = reversedAreas(quote).find(p => verified.some(q => samePair(p, q)));
        return pair ? quote.replace(pair.sample, 'N ' + pair.units[0] + ' M ' + pair.units[1]) : quote;
      };
      areaClaims.set(o, { note: o.note.replace(QUOTED_TEXT, (_, q: string) => '"' + normalize(q) + '"'),
        ...(o.evidence ? { quote: normalize(o.evidence.quote) } : {}) });
    }
    const exact = candidates.filter(({ item, target, pairs: measured }) => {
      const observationTarget = o.evidence?.measurement?.target;
      if (o.evidence?.ambiguousQuote || o.evidence?.measurement?.quoteInTarget === false ||
          observationTarget && !cardRoles.has(observationTarget.role ?? '')) return false;
      return !!verified.length || samePage(item.check?.url ?? target.url) && pairs.some(p => measured.some(q => samePair(p, q)));
    });
    if (new Set(exact.map(({ item }) => findingKey(item))).size === 1) {
      o.relatedBugId = exact[0].item.id;
      delete o.held;
      delete o.outcome;
      delete o.possibleFindingIds;
    } else if (candidates.length) o.possibleFindingIds = [...new Set([...o.possibleFindingIds ?? [], ...candidates.map(({ item }) => findingKey(item))])];
  }

  const entries = observations.flatMap((o, i) => {
    if (!o.held) return [];
    const claim = areaClaims.get(o);
    const text = claim?.note ?? o.note;
    const quotes = [...quotedText(text), ...(o.evidence ? [claim?.quote ?? o.evidence.quote] : [])].map(q => observationText(q.replace(/\s*[/·]\s*/g, ' ')));
    // 숫자는 값으로 보존한다. 비슷한 문장 속 다른 날짜, 횟수, 범위를 같은 주장으로 세지 않는다.
    const claimMarkers = o.note.match(/않|없|못|미만|이상|이하|초과|보다 크|보다 작|\b(?:not|never|no|less|more|before|after)\b/gi);
    const signature = JSON.stringify([quotes, text.match(/\d+(?:[.,]\d+)*/g), claimMarkers, o.evidence?.expected,
      o.resource?.status, o.resource?.url, o.resource?.signal, o.evidence?.basis?.requirementId,
      o.occurrence?.login, o.occurrence?.viewport.width, o.occurrence?.viewport.height,
      o.evidence?.excerpt?.trim().split('\n').at(-1)?.match(/^- ([\w-]+)/)?.[1],
      o.evidence?.measurement?.read, o.evidence?.measurement?.op, o.evidence?.measurement?.expected, o.evidence?.measurement?.offset,
      o.evidence?.measurement?.unit, o.evidence?.measurement?.pick, o.evidence?.measurement?.reference]);
    return [{ o, i, signature, grams: noteGrams(text), quotes }];
  });
  const groups: (typeof entries)[] = [];
  for (const n of entries) {
    const found = groups.find(g => g.every(p => {
      if (p.signature !== n.signature || !originOf(n.o.page) || originOf(p.o.page) !== originOf(n.o.page) ||
          p.o.evidence?.ambiguousQuote || n.o.evidence?.ambiguousQuote) return false;
      const acrossPages = p.o.page !== n.o.page;
      const sameResource = !!n.o.resource?.url && !!n.o.resource.signal;
      if (acrossPages && (!sameResource && (p.o.resource || !n.quotes.some(q => q.length >= 4)))) return false;
      // 같은 페이지 안의 쿼리나 실제 실행 위치가 다르면 같은 메모로 합치지 않는다.
      if (!acrossPages && (p.o.occurrence?.url !== n.o.occurrence?.url || p.o.evidence?.url !== n.o.evidence?.url)) return false;
      if (acrossPages && [p.o, n.o].some(o => o.occurrence && o.evidence && o.occurrence.url !== o.evidence.url)) return false;
      if (p.o.evidence?.measurement?.target || n.o.evidence?.measurement?.target) {
        if (!sameTarget(p.o.evidence?.measurement?.target, n.o.evidence?.measurement?.target)) return false;
      }
      if (observationText(p.o.note) === observationText(n.o.note)) return true;
      // 같은 페이지의 기존 0.5 기준에 숫자·인용 일치를 추가한다. 다른 페이지는 같은 인용과 더 높은 겹침(2/3)을 요구한다.
      return gramSimilarity(p.grams, n.grams) >= (acrossPages ? 2 / 3 : 0.5);
    }));
    if (found) {
      found.push(n);
      n.o.reviewGroupId = found[0].o.reviewGroupId = found[0].i;
    } else groups.push([n]);
  }
}

/**
 * 같은 페이지의 비슷한 관찰 메모를 하나로 합친다. 탐색 대화와 확인 대화가 같은 관찰을 다시 적어 부록이 길고 겹쳤다(집터 12/1: 79건).
 * 글자 두 개 묶음의 겹침(Jaccard)이 threshold 이상이면 같은 메모로 본다.
 * 즉시 보고의 주소·인용이 다르면 각각 남긴다. 합칠 때는 증거가 있는 메모를 우선하고, 증거 유무가 같으면 더 긴 메모의 필드를 통째로 남긴다.
 */
export function mergeNotes<T extends Note>(notes: T[], threshold = 0.5): (T & { merged: number })[] {
  const out: { representative: T; bug: boolean; checkedBy: string[]; merged: number; g: Set<string> }[] = [];
  for (const n of notes) {
    const g = noteGrams(n.note);
    const hit = out.find(o => {
      const a = o.representative.evidence, b = n.evidence;
      const first = o.representative.resource, next = n.resource;
      if (first?.status !== next?.status || first?.url !== next?.url) return false;
      if (a && b && (a.url !== b.url || a.quote !== b.quote)) return false;
      return gramSimilarity(g, o.g) >= threshold;
    });
    if (!hit) { out.push({ representative: n, bug: n.bug, checkedBy: n.checkedBy, merged: 0, g }); continue; }
    hit.merged++;
    hit.bug ||= n.bug;
    hit.checkedBy = [...new Set([...hit.checkedBy, ...n.checkedBy])];
    const prior = hit.representative;
    if ((n.evidence && !prior.evidence) || (!!n.evidence === !!prior.evidence && n.note.length > prior.note.length)) {
      hit.representative = n;
      hit.g = g;
    }
  }
  return out.map(({ representative, bug, checkedBy, merged }) => ({ ...representative, bug, checkedBy, merged }));
}

const clip = (s: string, n: number) => s.length > n ? `${s.slice(0, n - 1)}…` : s;
// 목록 비교가 실패했을 때의 뜻(비교 방식마다 다르다). 값 비교는 실제 값 옆에 기대 조건을 쓴다.
const ITEMS_FAILED: Record<string, (e: string) => string> = {
  any_contain: e => `"${e}" 포함 항목 없음`, any_equal: e => `"${e}"와 같은 항목 없음`, all_contain: e => `"${e}" 미포함 항목 있음`, all_equal: e => `"${e}"와 다른 항목 있음`,
  sorted_asc: () => '오름차순이 아님', sorted_desc: () => '내림차순이 아님', equals: () => '기대한 목록과 다름', not_equals: () => '달라야 할 목록과 같음' };
const EXPECTED_AS: Record<string, (e: string) => string> = {
  equals: e => `기대 ${e}`, not_equals: e => `기대: ${e}와 달라야 함`, contains: e => `기대: ${e} 포함`, less: e => `기대: ${e}보다 작음`,
  greater: e => `기대: ${e}보다 큼`, same_number: e => `기대: "${e}"의 숫자와 같음` };
/** 검사 기록만으로 만든 "실제" 한 줄(모델 없음). 발견 제목이 기대 동작이라 무엇이 틀렸는지 보이게 한다 */
export function actualLine(x: ReportItem): string {
  const c = x.check;
  // 시각 판정은 위반한 첫 조건의 근거(판정 AI가 화면에서 본 것)를 붙인다. 판정 자체가 그 근거에 기대므로 새 주장이 아니다.
  if (x.visual) { const unmet = x.visual.criteria.filter(k => k.status === 'unmet'); return `화면 조건 ${x.visual.criteria.length}개 중 ${unmet.length}개 위반${unmet[0]?.evidence ? ` — ${clip(unmet[0].evidence, 70)}` : ''}`; }
  if (!c) return clip(x.reason, 80);
  const target = c.target ?? '현재 주소';
  if (c.actual === undefined) return `${target}의 ${READ_TEXT[c.read] ?? c.read}을 읽지 못함`;
  const e = clip(c.expected ?? '', 40);
  if (c.read === 'items') return `${target}: ${ITEMS_FAILED[c.op]?.(e) ?? `${OP_TEXT[c.op] ?? c.op} 아님 (기대 ${e})`}`;
  return `${target}의 ${READ_TEXT[c.read] ?? c.read} ${clip(c.actual, 40)} (${EXPECTED_AS[c.op]?.(e) ?? `${OP_TEXT[c.op] ?? c.op} ${e}`})`;
}

/**
 * AI 제목에 주는 사실. text는 모델 입력 전체, verifiable은 제목의 숫자·인용을 대조할 기록(재현 절차 글자, 검사 대상·기대·실제, 화면 조건과 그 근거).
 * 분류 근거(AI 판단)·영향 페이지 수·절차 번호는 맥락으로만 주고 대조에 쓰지 않는다. 같은 검사의 페이지별 값이 다르면 조합마다 페이지 수를 준다.
 */
export function headlineFacts(items: ReportItem[]): { text: string; verifiable: string } {
  const x = items[0];
  const steps = items.reduce((a, y) => y.steps.length > a.steps.length ? y : a, x).steps;
  const byCheck = new Map<string, ReportItem[]>();
  for (const y of items) { const k = y.id.slice(y.scenario.length); byCheck.set(k, [...byCheck.get(k) ?? [], y]); }
  const cut = (s = '', n = 400) => s.length > n ? `${s.slice(0, n)}…` : s;
  const verifiable: string[] = [...steps];
  const checks = [...byCheck.values()].map(ys => {
    const y = ys[0];
    const lines = [`- ${actualLine(y)}`];
    if (y.check && y.check.read !== 'visual') {
      const pairs = new Map<string, number>();
      for (const z of ys) { const k = JSON.stringify([z.check?.expected ?? '', z.check?.actual ?? '(읽지 못함)']); pairs.set(k, (pairs.get(k) ?? 0) + 1); }
      lines.push(`  대상: ${y.check.target ?? '현재 주소'} / 읽은 것: ${y.check.read} / 비교: ${y.check.op}`);
      for (const [k, n] of pairs) { const [exp, act] = JSON.parse(k) as string[]; lines.push(`  ${n}곳: 기대 ${cut(exp)} / 실제 ${cut(act)}`); verifiable.push(exp, act); }
      verifiable.push(y.check.target ?? '');
    }
    for (const c of y.visual?.criteria ?? []) {
      lines.push(`  화면 조건: ${c.text} — ${c.status === 'unmet' ? '위반' : c.status === 'met' ? '만족' : '판단 불가'}${c.evidence ? `: ${cut(c.evidence, 300)}` : ''}`);
      verifiable.push(c.text, c.evidence ?? '');
    }
    if (y.classification.reason) lines.push(`  분류 근거(AI 판단, 사실 대조 대상 아님): ${cut(y.classification.reason)}`);
    return lines.join('\n');
  });
  return { text: [
    `기대 동작(계획의 시나리오 제목): ${x.title.replace(' (같은 템플릿 다른 페이지)', '')}`,
    `영향 페이지: ${new Set(items.map(y => y.page)).size}곳`,
    `재현 절차:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
    `실패한 검사:\n${checks.join('\n')}`,
  ].join('\n'), verifiable: verifiable.join('\n') };
}

const HEADLINE_MAX = 60;
/** 제목 대조: 한 줄·길이, 숫자와 따옴표 인용이 대조용 기록(verifiable)에 그대로 있어야 한다. 틀린 점 목록(비면 통과) */
export function checkHeadline(text: string, verifiable: string): string[] {
  const errors: string[] = [];
  const t = text.trim();
  if (!t || /\n/.test(t)) errors.push('한 줄로 쓰세요');
  if (t.length > HEADLINE_MAX) errors.push(`${HEADLINE_MAX}자 이내로 줄이세요(지금 ${t.length}자)`);
  const nums = new Set(verifiable.match(/\d+(?:[.,]\d+)*/g) ?? []);
  for (const n of t.match(/\d+(?:[.,]\d+)*/g) ?? []) if (!nums.has(n)) errors.push(`숫자 ${n}은 검사 기록(대상·기대·실제·화면 조건·절차)에 없습니다`);
  for (const m of t.matchAll(/["“'‘]([^"”'’]+)["”'’]/g)) if (!verifiable.includes(m[1])) errors.push(`인용 "${m[1]}"은 검사 기록에 그대로 없습니다`);
  return errors;
}
/** 제목을 만든 판정 데이터의 지문. 재판정·재실행으로 사실이 바뀌면 예전 제목을 쓰지 않는다. 보고서 문구가 바뀌어도 지문은 같다 */
// 앞의 "d1:"은 지문 형식이다. 형식이 다른 예전 지문은 맞지 않아 버려지고, 버린 수는 보고서 실행 정보에 남는다.
export const factsHash = (items: ReportItem[]) => `d1:${createHash('sha256')
  // 기존 제목 지문에는 가림표까지만 들어갔다. 새 길이 표기만으로 저장 제목을 버리지 않는다.
  .update(JSON.stringify(items.map(y => [y.id, y.page, y.level, y.confidence ?? null, y.bugBasis ?? null, y.title,
    y.steps.map(s => s.replace(/•••• \((?:\d+자|길이 기록 없음)\)/g, '••••')), y.check ?? null, y.visual ?? null, y.classification.reason ?? null]))).digest('hex').slice(0, 16)}`;

/** 저장된 제목 중 지금 사실과 지문이 같고 대조를 다시 통과한 것만 쓴다(손으로 고친 파일·예전 판정의 제목을 막는다) */
function validHeadlines(saved: Headlines, rep: Pick<Report, 'bugs' | 'visual'>): Headlines {
  const out: Headlines = {};
  for (const g of findingGroups(rep)) {
    const h = saved[findingKey(g[0])];
    if (!h) continue;
    const f = headlineFacts(g);
    if (h.facts === factsHash(g) && !checkHeadline(h.text, f.verifiable).length) out[findingKey(g[0])] = h;
  }
  return out;
}

/**
 * 계획된 행동마다 시도·완료·미실행(사유별)·실행 여부 불명확·실행 안 됨(원인별)을 센다. 실패율은 시도한 행동 기준이고,
 * 시도하지 못한 행동은 분모에서 숨기지 않고 원인과 함께 따로 남긴다. 무효 시나리오의 행동은 믿을 수 없어 invalid로만 센다.
 * 같은 대상에서 두 번 이상 실패한 행동은 평균에 묻히지 않게 따로 보인다(복제 페이지·여러 시나리오의 같은 대상).
 */
export function actionSummary(plan: Plan, resultOf: Map<string, RunResult['scenarios'][number]>): Report['actions'] {
  const a: Report['actions'] = { planned: 0, attempted: 0, completed: 0, notExecuted: {}, uncertain: 0, notRun: {}, invalid: 0, policyBlocked: 0, failureRate: null, repeated: [] };
  const add = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1; };
  const failed = new Map<string, { id: string; steps: string[] }>();
  for (const s of plan.scenarios) {
    const r = resultOf.get(s.id);
    a.planned += s.steps.length;
    if (r && !r.valid) { a.invalid += s.steps.length; continue; }
    // 실행 안 된 행동의 원인: 시나리오가 돌지 않음 → 시작 실패 → 선행조건 실패 → 앞 행동에서 멈춤 → 검사 오류로 멈춤.
    const stoppedAt = r?.steps.find(x => x.status === 'not_executed' || x.status === 'uncertain_execution');
    const cause = !r || r.start === 'not_run' ? '시나리오 실행 안 됨' : r.start === 'failed' ? '시작 실패'
      : r.precondition === 'failed' ? '선행조건 실패' : stoppedAt ? `앞 행동(${stoppedAt.id})에서 멈춤` : r.checks.some(c => c.status === 'error') ? '검사 오류로 멈춤' : '기록 없음';
    for (const st of s.steps) {
      const x = r?.steps.find(y => y.id === st.id);
      if (!x || x.status === 'not_run') { add(a.notRun, cause.startsWith('앞 행동') ? '앞 행동에서 멈춤' : cause); continue; }
      if (x.status === 'not_executed' && x.reason === 'denied_by_app_config') { a.policyBlocked++; continue; }
      a.attempted++;
      if (x.status === 'ok') { a.completed++; continue; }
      if (x.status === 'uncertain_execution') a.uncertain++;
      else add(a.notExecuted, x.reason ?? 'unknown');
      // 같은 요소를 다른 ID로 pin한 경우도 한 대상으로 묶는다(대상 설명이 같으면 같은 대상).
      if (st.target) { const k = JSON.stringify(plan.targets?.[st.target]?.target ?? st.target); failed.set(k, { id: failed.get(k)?.id ?? st.target, steps: [...failed.get(k)?.steps ?? [], st.id] }); }
    }
  }
  a.failureRate = a.attempted ? Number(((a.attempted - a.completed) / a.attempted).toFixed(3)) : null;
  a.repeated = [...failed.values()].filter(f => f.steps.length > 1).map(f => ({ target: f.id, failures: f.steps.length, steps: f.steps }));
  return a;
}

const actionText = (a: Report['actions']) => {
  const list = (m: Record<string, number>) => Object.entries(m).map(([k, n]) => `${esc(k)} ${n}`).join(', ');
  return `계획 ${a.planned} · 시도 ${a.attempted} · 완료 ${a.completed} · 미실행 ${Object.values(a.notExecuted).reduce((x, y) => x + y, 0)}${Object.keys(a.notExecuted).length ? ` (${list(a.notExecuted)})` : ''}`
    + ` · 실행 여부 불명확 ${a.uncertain} · 실행 실패율 ${a.failureRate === null ? '—' : `${(a.failureRate * 100).toFixed(1)}%`}`
    + `${Object.keys(a.notRun).length ? `. 시도하지 못한 행동: ${list(a.notRun)}` : ''}${a.invalid ? `. 무효 시나리오의 행동 ${a.invalid}개는 세지 않음` : ''}${a.policyBlocked ? `. 앱 설정이 금지해 누르지 않은 행동 ${a.policyBlocked}개(시도에 넣지 않음)` : ''}`;
};

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));

// 보고서에 보이는 말. 내부 코드(report.json 값)는 그대로 두고 읽는 사람의 말로만 바꾼다.
const RESET_AT: Record<string, string> = { explore: '탐색 전', run: '실행 전', retry: '시작 실패 다시 실행 전', repro: '재현 전' };
const READ_TEXT: Record<string, string> = { text: '글자', value: '값', checked: '선택 상태', visible: '보임 여부', count: '개수', url: '주소', items: '항목 목록', visual: '화면' };
const OP_TEXT: Record<string, string> = { equals: '기대와 같은지', not_equals: '기대와 다른지', contains: '기대를 포함하는지', less: '기대보다 작은지', greater: '기대보다 큰지',
  same_number: '기대 문구의 숫자와 같은지', all_equal: '모든 항목이 기대와 같은지', all_contain: '모든 항목이 기대를 포함하는지', any_equal: '기대와 같은 항목이 있는지',
  any_contain: '기대를 포함한 항목이 있는지', sorted_asc: '오름차순인지', sorted_desc: '내림차순인지', satisfies: '조건을 모두 만족하는지', record: '기록' };
const CLASS_TEXT: Record<string, string> = { passed: '통과', passed_inferred: '통과(일반 규칙)', passed_observed: '통과(시작 상태)', passed_visual: '통과(화면)', mismatch: '불일치(분류 전)',
  app_defect_candidate: '앱 결함 후보', automation_failure: '자동화 실패', uncertain: '판단 불가', not_run: '실행 안 됨', invalid: '무효', uncertain_execution: '실행 여부 불명확',
  precondition_failed: '시작 조건 준비 실패', not_applicable: '다른 페이지에 대상 없음', needs_triage: '분류 미완료', needs_visual: '시각 판정 필요', policy_blocked: '정책이 막음', write_blocked: '쓰기 차단' };
/** 미완료 사유(앞부분)별 뜻. 판정하지 못한 이유를 읽는 사람이 이해하도록 */
const INCOMPLETE_MEANING: [string, string][] = [
  ['실행 안 됨', '앞 단계가 실패해 뒤 검사를 하지 못했다.'],
  ['시작 조건 준비 실패', '검사를 시작할 화면 상태를 만들지 못했다(예: 기대한 목록·문구가 시작 화면에 없음).'],
  ['자동화 실패', '앱 문제가 아니라 자동화가 다른 요소를 누르거나 값을 잘못 읽은 것으로 판단했다. 원래 결과는 부록에 남겼다.'],
  ['AI 분류가 판단 불가', '실패 원인이 앱인지 자동화인지 증거로 가르지 못했다.'],
  ['분류 미완료', '실패 원인 분류를 끝내지 못했다.'],
  ['쓰기 차단으로 확인 불가', '앱의 저장·전송 요청을 검사 정책이 막아서, 그 뒤 화면 결과가 앱 탓인지 알 수 없다. 테스트 계정과 초기화를 준비해 쓰기 허용 실행에서 다시 확인한다.'],
  ['재현 판단 불가', '다시 실행해 같은 결과인지 확인하지 못했다.'],
  ['시각 위반 재현 판단 불가', '다시 실행한 화면으로 같은 위반인지 확인하지 못했다.'],
  ['실행 여부 불명확', '행동이 실제로 실행됐는지 확인하지 못했다.'],
  ['실제 값을 읽지 못함', '비교할 값을 화면에서 읽지 못했다.'],
  ['증거 부족', '판정에 필요한 증거(화면·기록)가 없다.'],
  ['앱 설정이 금지한 행동', '앱 설정이 막은 주소(로그아웃 등)라 실행하지 않았다.'],
];
const meaningOf = (reason: string) => INCOMPLETE_MEANING.find(([k]) => reason.startsWith(k))?.[1] ?? '';
const AUDIT_MEANING: Record<AuditFinding['kind'], string> = {
  'unnamed-control': '화면 낭독기 같은 보조 기술이 무엇을 하는 조작인지 알 수 없다(접근성).',
  'covered-control': '다른 요소가 덮고 있어 누르면 엉뚱한 요소가 눌린다.',
  'horizontal-overflow': '화면보다 넓은 내용이 있어 페이지가 가로로 밀린다.',
  'low-contrast-text': '글자색과 배경색이 거의 같아 읽을 수 없다(대비 2:1 미만, WCAG 계산식).',
  'invisible-control': '투명해서 보이지 않는데 그 자리를 누르면 동작한다(마우스를 올려도 나타나지 않음).',
  'unrendered-value': '화면 글자나 링크 주소에 undefined·NaN·[object Object]·{{이름}} 같은 프로그램 값이 그대로 나온다(데이터를 못 받았거나 화면에 채우지 못함).',
  'clipped-content': '좁은 화면에서 작은 스크롤 영역 아래로 조작 요소가 잘려, 안을 스크롤해야 있는 줄 안다(터치 화면은 스크롤 막대가 잘 안 보임).',
  'broken-link': '같은 사이트 링크를 따라가면 없는 페이지(404)나 서버 오류(5xx)가 나온다. 두 번 요청해 같았던 것만 센다.',
  'misdirected-link': '링크 글자가 사이트의 한 페이지 이름과 같은데(또는 그 이름으로 시작하는데) 그 페이지가 아닌 곳으로 간다. 도착한 페이지 제목에도 그 이름이 없다.',
  'clipped-text': '글자가 들어 있는 상자보다 길어 말줄임(…) 표시 없이 잘려 일부가 보이지 않는다.',
  'focus-invisible': 'Tab 키로 조작 요소에 포커스를 옮겨도 모양이 바뀌지 않아 키보드 사용자가 지금 어디에 있는지 알 수 없다(둘 이상일 때만 센다).',
  'invalid-input-sent': '이메일·전화·숫자·필수 칸에 형식에 맞지 않는 값을 넣고 제출했는데 화면에서 막지 않고 서버로 보냈다. 쓰기가 허용된 실행에서 서버가 받아들였으면 결함, 쓰기를 막은 실행이면 서버 검사 여부를 모르는 개선 제안이다.',
  'login-return': '로그인해야 열리는 페이지를 열면 로그인 화면이 나오는데, 로그인하면 그 페이지가 아닌 곳으로 간다. 로그인 화면 주소가 돌아갈 주소를 담고 있었으면 결함, 아니면 개선 제안이다.',
  'return-lost': '페이지 주소에 돌아갈 곳(next=/… 같은 사이트 경로)이 있는데, 본문 링크가 같은 이름의 값을 다른 경로로 바꿔 넘긴다. 그 링크를 따라가면(로그인 → 회원가입 등) 원래 가려던 페이지로 돌아오지 못한다.',
  'back-state': '선택 상자에서 값을 고르고 다른 페이지에 갔다가 뒤로 가기를 누르면 고른 상태로 돌아오지 않는다. 돌아온 주소가 다르거나 주소와 화면 값이 다르면 결함, 고른 값이 주소에 남지 않는 앱이면 개선 제안이다.',
};
const HOLD_TEXT: [string, string][] = [
  ['같은 템플릿 다른 페이지에서 이름으로 고정한 대상이 없음', '같은 종류의 다른 페이지에 같은 이름의 요소가 없다. 페이지마다 이름이 다른 것인지(예: 상품 이름) 요소가 빠진 것인지 사람이 확인해야 한다.'],
  ['시각 위반이 재현 화면에서 보이지 않음', '처음 화면에서는 위반이 보였지만 다시 실행한 화면에서는 보이지 않았다.'],
  ['행동 실패가 재현됨', '같은 행동이 다시 실패했지만, 앱이 바뀐 것인지 결함인지 판단할 근거가 없다.'],
];
const holdText = (reason: string) => HOLD_TEXT.find(([k]) => reason.startsWith(k))?.[1] ?? reason;

/** 저장된 실행을 요약, 수정할 버그, 확인할 사항, 검사 미완료, 부록 순으로 표시한다. */
export function renderHtml(rep: Report, dir: string): string {
  const img = (path: string, alt: string) => {
    try { return `<img src="data:image/png;base64,${readFileSync(join(dir, path)).toString('base64')}" alt="${esc(alt)}">`; }
    catch { return ''; }
  };
  const figure = (image: string, caption: string) => `<figure>${image}<p class="cap">${esc(caption)}</p></figure>`;
  const photoNote = (text: string) => `<p class="small">${esc(text)}</p>`;
  const shot = (x: ReportItem) => {
    const png = x.evidence.find(e => e.endsWith('.png') && !e.includes('.before.'));
    const image = png ? img(png, `${x.title} 화면`) : '';
    if (image) return figure(image, '검사 시점 화면');
    const replay = x.reproduction?.result === 'reproduced' && x.reproduction.evidence?.find(e => e.endsWith(x.visual ? '.visual.png' : `/${x.id}.png`));
    const replayImage = replay ? img(replay, `${x.title} 재실행 화면`) : '';
    if (replayImage) return figure(replayImage, '같은 결과를 확인한 재실행 시점 화면');
    const error = x.captureErrors?.find(e => /^(?:shot|screenshot|png|화면|사진)/i.test(e));
    return photoNote(png ? '저장한 사진 파일을 찾지 못함'
      : error ? `촬영 실패 — ${error}` : '사진 기록 없음 · 저장된 검사 기록을 근거로 표시');
  };
  const omitted = (n: number, k: number, section: string) => n > k
    ? `<p class="small print-only">전체 ${n}건 중 대표 ${k}건 · 같은 실행의 report.html → ${section}</p>` : '';
  const splitView = (n: number, k: number, section: string, summary: string, full: string) => n > k
    ? `<div class="print-only">${summary}</div>${omitted(n, k, section)}<div class="screen-only">${full}</div>` : full;
  const host = (u: string) => { try { const x = new URL(u); return x.pathname + x.search + hashRoute(x) || '/'; } catch { return u; } };
  const pageList = (pages: string[], max = 6) => `${pages.slice(0, max).map(p => esc(host(p))).join(', ')}${pages.length > max ? ` 외 ${pages.length - max}곳` : ''}`;
  const r = rep.run;
  const usage = r.subscriptionUsage;
  const missing = usage?.missingConversations ?? 0;
  const calls = r.callUsage;
  const apiEquivalentTotal = usage?.apiEquivalentUsd === undefined && calls?.apiEquivalentUsd === undefined ? undefined
    : (usage?.apiEquivalentUsd ?? 0) + (calls?.apiEquivalentUsd ?? 0);
  // 비용은 대표 보고서처럼 한 값만 보인다: API 호출 비용 + 구독 CLI 호출을 같은 단가표로 환산한 값(둘 다 토큰 기준 추정).
  const cost = r.spentUsd === undefined && apiEquivalentTotal === undefined ? undefined : (r.spentUsd ?? 0) + (apiEquivalentTotal ?? 0);
  const costRows: [string, string][] = [
    ['비용', cost === undefined ? '사용량 비용 기록이 없음' : `<span class="small">비용(추정)</span> $${cost.toFixed(2)} <span class="small">${r.budgetUsd && apiEquivalentTotal === undefined ? `한도 $${r.budgetUsd}, ` : ''}토큰 사용량 기준 추정${usage?.recoveredFromTurns ? ' · 일부 대화는 응답별 기록으로 추정(출력 토큰 과소, 하한)' : missing || calls?.missingConversations ? ' · 토큰이 기록되지 않은 대화·호출은 빠짐' : ''}</span>`],
  ];
  const TYPES = Object.keys(BUG_TYPE_TEXT) as BugType[];
  const dot = (t: BugType) => `<i class="dot t-${t}"></i>`;
  const chip = (x: ReportItem) => `<span class="chip ${x.level}">${esc(LEVEL_TEXT[x.level])}</span>`;
  const fbadge = (n: number, level: OutcomeLevel) => `<span class="fb ${level}">발견 ${n}</span>`;
  const sh = (no: string, title: string, right = '') => `<div class="sh"><span class="no">${no}</span><h2>${title}</h2>${right ? `<span class="right">${right}</span>` : ''}</div>`;
  const kv = (rows: [string, string][]) => `<table class="kv">${rows.filter(([, v]) => v).map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>`;
  const viewport = (v: string) => v === 'mobile' ? '모바일' : '데스크톱';

  // 도메인(origin): 허용 origin 순서, 그 밖에 결과에 나온 origin을 뒤에. 4~8은 내용이 있는 도메인마다 반복한다(없으면 첫 도메인 한 번).
  const signalOrigin = (g: Report['errorSignals'][number]) => originOf(g.path) || originOf(r.startUrl);
  const lineOrigin = (line: string) => originOf(line.match(/^(.*?): /)?.[1] ?? line);
  const heldObservations = heldObservationGroups(rep.observations);
  // 저장 계획에 상대 경로만 있는 메모도 시작 도메인의 보류에 표시한다.
  const heldByOrigin = Map.groupBy(heldObservations, ([o]) => originOf(o.page) || originOf(r.startUrl) || r.origins[0] || '페이지 주소 미상');
  const domains = [...new Set([...r.origins, originOf(r.startUrl), ...[...rep.bugs, ...rep.visual, ...rep.hold, ...rep.incomplete.items, ...rep.uiDefects, ...rep.improvements].map(x => originOf(x.page)),
    ...heldByOrigin.keys(),
    ...rep.errorSignals.map(signalOrigin), ...rep.coverage.failedUrls.map(lineOrigin), ...rep.auditErrors.map(lineOrigin)].filter(Boolean))];
  const dIdx = (u: string) => domains.indexOf(originOf(u));
  // 발견 번호는 도메인 순서 → 시나리오 발견 → 화면 점검 발견 순서(보고서에 나오는 순서와 같다). sort는 안정 정렬이라 그 안의 심각도 순서가 유지된다.
  const auditOnly = (g: ReportItem[]) => Number(g.every(y => y.audit));
  const findings = findingGroups({ bugs: rep.bugs, visual: [] }).sort((a, b) => dIdx(a[0].page) - dIdx(b[0].page) || auditOnly(a) - auditOnly(b));
  const has = (d: string) => [...rep.bugs, ...rep.visual, ...rep.hold, ...rep.incomplete.items, ...rep.uiDefects, ...rep.improvements].some(x => originOf(x.page) === d)
    || heldByOrigin.has(d) || rep.questions.some(q => originOf(q.page) === d) || rep.errorSignals.some(g => signalOrigin(g) === d) || [...rep.coverage.failedUrls, ...rep.auditErrors].some(l => lineOrigin(l) === d);
  const shown = domains.some(has) ? domains.filter(has) : domains.slice(0, 1);
  const bc = rep.bugTypes ?? bugCounts(rep, domains);
  const numOf = (g: ReportItem[]) => findings.indexOf(g) + 1;
  const findingNumbers = new Map(findings.map((g, i) => [findingKey(g[0]), i + 1]));
  const possibleLinks = (keys: string[], prefix = '같은 결함일 수 있음: ') => {
    const numbers = [...new Set(keys.flatMap(k => findingNumbers.get(k) ?? []))].sort((a, b) => a - b);
    return numbers.length ? prefix + numbers.map(n => `<a href="#f${n}">발견 ${n}</a>`).join(', ') : '';
  };

  const checkKey = (x: ReportItem) => (x.variantOf ?? x.scenario) + checkSuffix(x.id, x.scenario);
  const pagesOf = (items: { page: string }[]) => [...new Set(items.map(x => x.page))];
  const plainTitle = (t: string) => t.replace(' (같은 템플릿 다른 페이지)', '');
  // 발견 제목: AI가 쓴 문제 한 줄(사실 대조를 통과한 것)이 있으면 그것, 없으면 기대 동작(시나리오 제목).
  const headlineOf = (g: ReportItem[]) => rep.headlines?.[findingKey(g[0])]?.text;
  const typeOf = (x: ReportItem): BugType => x.bugType?.type ?? (x.visual ? 'ui' : 'function');
  const areaOfTemplate = (key: string) => rep.areas?.find(a => a.templates.some(t => t.template === key));
  const areaName = (a: NonNullable<Report['areas']>[number]) => a.kind === 'hub' ? `${host(a.hub)}에서 이어지는 페이지` : a.kind === 'menu' ? '메뉴로 가는 페이지' : '전체';
  const areaLine = (page: string) => { const key = rep.templateOf?.[page]; const a = key ? areaOfTemplate(key) : undefined; return key && a ? `${esc(areaName(a))} › ${esc(host(key))}` : ''; };

  const auditStatus = (a: AuditItem) => {
    if (a.rechecked || a.photo?.phase === 'recheck') return '다시 열어 확인됨';
    if (a.repeat === 'same-screen') return '동일 화면 지속 · 재확인 기록 없음';
    if (a.repeat === 'single-measurement') return '한 번 관측 · 재확인 기록 없음';
    if (a.confirmed && a.kind === 'broken-link' && !a.detail.includes(' 뒤: ')) return '다시 요청해 응답 확인';
    return '재확인 기록 없음';
  };
  const reproText = (x: ReportItem) => x.reproduction
    ? `${{ reproduced: '재현됨', not_reproduced: '재현 안 됨', inconclusive: '재현 시도 결과 미확인' }[x.reproduction.result]}${x.reproduction.reasonName ? ` (${x.reproduction.reasonName})` : ''}`
    : x.audit ? auditStatus(x.audit) : '재현 시도 안 함';
  // 인용이 없으면 일반 규칙의 설명 한 줄, 관찰값 비교면 그 사실을 판단 기준으로 쓴다(카드가 기대·실제만 남지 않게).
  const ruleBasis = (x: ReportItem) => {
    const s = x.check?.source;
    const rule = s?.rule ? ruleOf(s.rule) : undefined;
    return rule ? `일반적인 웹 동작 규칙 “${esc(rule.rule)}”${s?.quote ? `<p class="small">“${esc(clip(s.quote.replace(/\s+/g, ' ').trim(), 160))}”</p>` : ''}`
      : s?.kind === 'observed' ? '탐색 때 같은 화면에서 관측한 값과 비교' : '';
  };
  // 검사가 아니라 행동 자체가 실패한 발견(가려져 누를 수 없음 등)은 그 행동을 기준으로 쓴다.
  const actionBasis = (x: ReportItem) => !x.check && !x.visual && !x.audit && x.steps.length > 1 ? `계획한 행동을 화면에서 실행할 수 있어야 한다 · 실패한 행동: ${esc(x.steps.at(-1)!)}` : '';
  const basisLine = (x: ReportItem) => quoteBasis(x) || ruleBasis(x) || actionBasis(x);
  // 판정: 판정 AI가 실패 화면에서 확인한 내용(자동화가 한 일과 앱이 보인 결과)이 있으면 그것, 없으면 코드 판정 사유. 그 아래 판정 근거·확신·다시 실행.
  const judgmentOf = (x: ReportItem) => {
    const detail = x.classification.reason?.trim();
    const full = detail || (x.level === 'confirmed_bug' ? x.reason : holdText(x.reason));
    // 인쇄는 한 발견 한 쪽을 지키려고 줄이고, HTML에는 전문을 둔다.
    const lead = full.length > 170 ? `<span class="print-only">${esc(clip(full, 170))}</span><span class="screen-only">${esc(full)}</span>` : esc(full);
    const meta = [x.level !== 'confirmed_bug' ? `${LEVEL_TEXT[x.level]}${detail ? ` · ${esc(holdText(x.reason))}` : ''}` : '',
      x.bugBasis ? `판정 근거 ${BUG_BASIS_TEXT[x.bugBasis]}` : '',
      x.confidence ? CONFIDENCE_TEXT[x.confidence] : '', `다시 실행 <b>${esc(reproText(x))}</b>`].filter(Boolean).join(' · ');
    return `<p>${lead}</p><p class="small">${meta}</p>${x.captureErrors?.length ? evidenceLine('증거 수집 실패', x.captureErrors.map(esc).join(' · ')) : ''}`;
  };
  const quoteBasis = (x: ReportItem) => {
    const s = x.check?.source;
    if (!s?.quote) return '';
    const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
    const format = (label: string, quote: string) => `${esc([label, s.id].filter(Boolean).join(' '))} · “${esc(clip(oneLine(quote), 160))}”`;
    if (s.kind === 'constraint' || s.kind === 'requirement') return format(s.kind === 'constraint' ? '화면 안내' : '요구사항', s.quote);
    const quote = x.bugType?.type === 'input' ? quotedParts(s.quote).find(inputConstraint) : undefined;
    if (!quote) return '';
    // 일반 규칙의 설명에 섞인 인용은 이 검사의 저장 화면에서 원문이 확인될 때만 표시한다.
    const found = x.evidence.filter(path => path.endsWith('.aria.txt')).some(path => {
      try { return oneLine(readFileSync(join(dir, path), 'utf8')).includes(oneLine(quote)); }
      catch { return false; }
    });
    return found ? format('화면 안내', quote) : '';
  };
  const targetOf = (x: ReportItem) => x.check?.target ?? (x.check?.read === 'visual' ? '화면' : x.check ? '현재 주소' : x.steps.at(-1) ?? '행동');
  // 기대·실제 값 한 줄: 조건 설명(checkText)에서 대상 부분을 뺀 것, 읽은 값은 읽는 말로(보임·개수).
  const expValue = (x: ReportItem) => !x.check ? esc(plainTitle(x.title)) : esc(checkText(x.check as unknown as Check, '').split(' — ').slice(1).join(' — '));
  const actValue = (x: ReportItem) => {
    const c = x.check;
    if (!c) return esc(x.observed.startsWith('not_executed') ? `행동을 실행하지 못함(${x.observed.split(':').slice(1).join(':')})` : x.observed === 'uncertain_execution' ? '행동이 실행됐는지 확인하지 못함' : x.observed);
    if (c.actual === undefined) return `${esc(READ_TEXT[c.read] ?? c.read)}을 읽지 못함`;
    if (c.read === 'visible') return c.actual === 'true' ? '보임' : '보이지 않음';
    if (c.read === 'checked') return c.actual === 'true' ? '선택됨' : '선택 안 됨';
    if (c.read === 'count') return `${esc(c.actual)}개`;
    return esc(c.actual);
  };
  // 긴 목록의 범위 위반은 이미 실행에서 쓴 비교 규칙으로 정확한 실제 값만 고른다.
  const outOfRange = (x: ReportItem) => {
    const c = x.check;
    if (c?.op !== 'all_in_range' || !c.actual || c.actual.length <= 160 || !c.expected || !rangeKeys(c.actual) || !rangeOf(c.expected)) return '';
    try {
      const values: unknown = JSON.parse(c.actual);
      if (!Array.isArray(values) || !values.every(v => typeof v === 'string' && v.length <= 48)) return '';
      const outside = values.filter(v => !compareValues('all_in_range', JSON.stringify([v]), c.expected!));
      if (!outside.length) return '';
      return `범위 밖 ${outside.length}개 · 예: ${[...new Set(outside)].slice(0, 4).map(esc).join(', ')} · 전체 기록 ${esc(x.id)}`;
    } catch { return ''; }
  };
  const compareActual = (x: ReportItem) => {
    const summary = outOfRange(x);
    if (summary) return `<span class="print-only">${summary}</span><span class="screen-only">${actValue(x)}</span>`;
    // 페이지 본문 같은 긴 실제 값이 PDF 여러 쪽을 차지하지 않게 PDF에서는 앞부분만 보인다. 전체는 HTML.
    const raw = x.check?.actual;
    return raw && raw.length > 300 && !['visible', 'checked', 'count'].includes(x.check!.read)
      ? `<span class="print-only">${esc(clip(raw, 300))} <span class="small">(전체 ${raw.length}자 · report.html)</span></span><span class="screen-only">${actValue(x)}</span>`
      : actValue(x);
  };
  const steps = (xs: string[], start = 1) => `<ol class="steps"${start > 1 ? ` start="${start}" style="counter-reset: s ${start - 1}"` : ''}>${xs.map(s => `<li>${esc(s)}</li>`).join('')}</ol>`;

  const checkValues = (x: ReportItem) => `
      <div class="box"><p class="lab">기대</p><p class="strong">${expValue(x)}</p>${x.check?.expectedFromText ? `<p class="small">${esc(x.check.expectedFromText)}</p>` : ''}</div>
      <div class="box"><p class="lab">실제</p><p class="strong red">${compareActual(x)}</p></div>`;
  const sameCheck = (others: ReportItem[]) => others.length ? `<p class="small">같은 검사를 다른 페이지에서도 실행한 결과</p>
    <table class="lst"><tr><th>페이지</th><th>판정</th><th>기대</th><th>실제</th><th>다시 실행</th></tr>${others.map(y => `<tr><td>${esc(host(y.page))}</td><td>${chip(y)}</td>
      <td><div class="bounded">${esc(y.check?.expected ?? '')}</div></td><td><div class="bounded">${outOfRange(y) ? compareActual(y) : esc(y.check?.actual ?? '(읽지 못함)')}</div></td>
      <td><b>${esc(reproText(y))}</b></td></tr>`).join('')}</table>` : '';
  const targetRow = (items: ReportItem[], i: number) => {
    const [x, ...others] = items;
    return `<div class="trow"><div><p><span class="light">${i}</span> ${esc(targetOf(x))}</p>${x.confidence ? `<p class="small">${CONFIDENCE_TEXT[x.confidence]}</p>` : ''}</div>${checkValues(x)}</div>${sameCheck(others)}`;
  };
  const criteria = (x: ReportItem, onlyUnmet = false) => `<ol class="crit">${x.visual!.criteria.flatMap((c, i) => onlyUnmet && c.status !== 'unmet' ? [] : [`<li value="${i + 1}"><p>${esc(c.text)}</p>${c.status ? `<p class="small"><span class="${c.status === 'unmet' ? 'red' : ''}">${c.status === 'met' ? '만족' : c.status === 'unmet' ? '위반' : '판단 불가'}</span> ${esc(c.evidence)}</p>` : ''}
    ${c.replay ? `<p class="small">재현 ${{ yes: '확인', no: '위반 사라짐', unknown: '미확인' }[c.replay.same]} · ${esc(c.replay.evidence)}</p>` : ''}</li>`]).join('')}</ol>`;

  const SIGNAL_TEXT: Record<string, string> = { http: '요청 오류 응답', console: '콘솔 오류', pageerror: '페이지 스크립트 오류', requestfailed: '요청 실패' };

  // 긴 절차도 시작 주소를 바로 보여 준다. PDF에서 줄인 중간 단계는 HTML에서 펼칠 수 있다.
  const processSteps = (xs: string[], preferredStart = 0) => {
    const at = Math.max(preferredStart, xs.length - 6);
    return at > 1 ? steps(xs.slice(0, 1))
      + `<details class="screen-only"><summary>중간 단계 ${at - 1}개</summary>${steps(xs.slice(1, at), 2)}</details>${omitted(xs.length, xs.length - at + 1, '발견 상세의 절차')}`
      + steps(xs.slice(at), at + 1) : steps(xs);
  };
  const evidenceLine = (label: string, value: string) => value ? `<p>${label ? `<b>${label}</b> ` : ''}${value}</p>` : '';

  const row = (label: string, content: string, extra = '') => content
    ? `<div class="row${extra === 'rule' ? ' rule' : ''}"><div class="lbl${extra === 'process' ? ' strong' : ''}">${label}</div><div>${content}</div></div>` : '';
  const pair = (expected: string, actual: string) => `<div class="pair">
    <div class="box"><p class="lab">기대 동작</p><p class="strong">${expected || '기대 동작 기록 없음'}</p></div>
    <div class="box"><p class="lab">실제 동작</p>${actual || '실제 동작 기록 없음'}</div></div>`;
  const openAt = (url: string, login?: boolean, size?: { width: number; height: number }) =>
    `${url ? `${url} 열기` : '시작 주소 미기록'} (${login === undefined ? '로그인 여부 미기록' : login ? '로그인' : '비로그인'} · ${size ? `${size.width}×${size.height}px` : '화면 크기 미기록'})`;
  const scrollTo = (x = 0, y = 0) => x || y ? `기록된 위치(가로 ${x}px, 세로 ${y}px)까지 스크롤한다.` : '';
  const auditSteps = (a: AuditItem) => {
    const size = a.photo?.size ?? a.pair?.size;
    const detail = readableAudit(a.detail);
    const examples = detail.match(/예:\s*(.+)$/)?.[1];
    const look = a.kind === 'focus-invisible' ? `Tab 키로 포커스를 옮겨 표시가 바뀌는지 확인한다.${examples ? ` 기록된 대상 예: ${examples}` : ''}`
      : a.kind === 'low-contrast-text' && examples ? `기록된 글자와 그 배경의 대비를 확인한다. ${examples}`
      : `기록된 화면에서 다음 항목을 확인한다. ${detail}`;
    // Tab 이동 자체로 화면이 스크롤될 수 있으므로 포커스 점검에 별도 스크롤을 추가하지 않는다.
    const scroll = a.kind === 'focus-invisible' ? '' : scrollTo(...(a.photo?.scroll ?? a.pair?.scroll ?? [0, 0]));
    return processSteps([openAt(a.start?.url ?? a.photo?.url ?? a.page, a.start?.login,
      size ? { width: size[0], height: size[1] } : VIEWPORTS[a.viewport]), ...a.start?.actions ?? [], scroll, look].filter(Boolean));
  };
  const auditPhoto = (a: AuditItem) => {
    const p = a.photo;
    const image = p?.path ? img(p.path, '화면 점검에서 표시한 대상') : '';
    return p && image ? figure(image, `${p.phase === 'recheck' ? '다시 열어 확인한 시점' : '발견 시점'} · ${host(p.url)} · ${viewport(a.viewport)}
      ${p.size.join('×')}px · 스크롤 (${p.scroll.join(', ')}) · 빨강: 대상${a.kind === 'covered-control' ? ' · 파랑: 가린 요소' : a.kind === 'clipped-content' ? ' · 파랑: 잘라 낸 영역' : ''}`)
      : photoNote(p?.path ? '저장한 사진 파일을 찾지 못함' : p?.error ?? '사진 기록 없음 · 저장된 점검 기록을 근거로 표시');
  };
  const hasAuditPhoto = (a: AuditItem) => !!a.photo?.path && existsSync(join(dir, a.photo.path));
  const auditLocations = (items: ReportItem[], section: string) => {
    const all = items.flatMap(y => y.audit ?? []);
    const locations = [...new Map(all.map(a => [JSON.stringify([a.page, a.viewport, a.pair, a.detail]), a])).values()];
    const table = (xs: AuditItem[]) => `<table class="lst"><tr><th>대상과 측정값</th><th>화면</th><th>페이지</th></tr>${xs.map(a => {
      const common = rep.commonAudit?.find(c => c.kind === a.kind && c.target === a.target && c.viewport === a.viewport);
      return `<tr><td>${esc(readableAudit(a.detail))}<p class="small">${esc(AUDIT_MEANING[a.kind])}${common ? ` · 공통 영역 ${common.pages}곳` : ''}</p>
        <details class="screen-only"><summary>발견 과정</summary>${auditSteps(a)}</details></td>
        <td>${viewport(a.viewport)}${a.pair ? `<p class="small">${a.pair.size.join('×')}px · 스크롤 (${a.pair.scroll.join(', ')})</p>` : ''}</td>
        <td>${esc(host(a.page))}<p class="small">${esc(auditStatus(a))}</p></td></tr>`;
    }).join('')}</table>`;
    const shown = [...locations].sort((a, b) => Number(hasAuditPhoto(b)) - Number(hasAuditPhoto(a))).slice(0, 2);
    const photos = shown.filter(hasAuditPhoto);
    // 인쇄는 대표 사진 하나의 크기를 유지하고, HTML에는 같은 발견의 다른 사진도 남긴다.
    const images = photos.length > 1 ? `<div class="print-only">${auditPhoto(photos[0])}</div><div class="screen-only">${photos.map(auditPhoto).join('')}</div>`
      : photos.length ? auditPhoto(photos[0]) : shown.length ? auditPhoto(shown.find(a => a.photo?.error) ?? shown[0]) : '';
    return splitView(locations.length, shown.length, section, table(shown), table(locations))
      + images;
  };
  const itemProcedure = (x: ReportItem) => {
    const v = x.visual, capture = v?.capture;
    // 실제로 완료된 행동만 발견 과정에 넣고, 실행이 불명확하거나 멈춘 행동은 시도로 표시한다.
    const context = x.startContext;
    const stopped = /^(?:not_executed|uncertain_execution)/.test(x.observed);
    const runnable = Boolean(!v && x.scenario && x.steps.length && !stopped && context?.completed === undefined);
    const actions = x.steps.slice(1, context?.completed === undefined ? (stopped ? 1 : undefined) : context.completed + 1);
    const attempted = stopped ? x.steps[(context?.completed ?? x.steps.length - 2) + 1] : undefined;
    const look = v ? `촬영 위치 ${capture?.url ?? x.check?.url ?? x.page}에서 확인한다. 대상: ${x.check?.target ?? '시각 판정 조건에 기록된 요소'}`
      : x.check?.target ? `${x.check.target} 확인하기` : '';
    const scroll = v && capture?.scroll ? scrollTo(capture.scroll.x, capture.scroll.y) : '';
    const start = openAt(x.page || capture?.url || '', context?.login, context?.size ?? capture?.viewport ?? undefined);
    const html = processSteps([start, ...actions, scroll, v || !runnable ? look : ''].filter(Boolean))
      + (attempted ? photoNote(`기록된 시도: ${attempted} · ${x.observed.startsWith('uncertain_execution') ? '실행 여부 불명확' : '미실행'}`) : '')
      + shot(x) + (v?.geometry?.length ? photoNote(v.geometry.join(' · ')) : '');
    return { html, label: runnable ? '재현 방법' : '발견 과정' };
  };
  const itemCard = (items: ReportItem[], n?: number) => {
    const x = items[0], v = x.visual;
    const pages = pagesOf(items);
    const comparison = (y: ReportItem) => JSON.stringify([y.check?.target, y.check?.read, y.check?.op, y.check?.expected,
      y.check?.expectedFromText, y.check?.actual]);
    const checks = [...Map.groupBy(items.filter(y => y.check && !y.visual), checkKey).values()]
      .filter(g => g.length > 1 || g[0].scenario === x.scenario || !items.some(y => y.scenario === x.scenario && comparison(y) === comparison(g[0])));
    const process = itemProcedure(x);
    const violations = v?.criteria.filter(c => c.status === 'unmet').length ?? 0;
    const actual = v ? `<p class="strong red">${violations ? `${violations}개 조건 위반` : '확인된 위반 조건 없음'}</p>`
      : `<p class="strong red">${compareActual(x)}</p>${x.check ? '' : photoNote(actualLine(x))}`;
    const linked = new Set(items.map(y => y.id));
    const observationIds = new Set(items.flatMap(y => y.observationIds ?? []));
    const related = rep.observations.filter(o => (o.relatedBugId && linked.has(o.relatedBugId)) || (o.observationId && observationIds.has(o.observationId)));
    const relatedObs = related.length ? evidenceLine(`관련 관찰 ${related.length}건`, pageList(pagesOf(related), Infinity))
      + related.map(observationDetails).join('') : '';
    const possibleObs = rep.observations.filter(o => o.held && o.possibleFindingIds?.includes(findingKey(x)));
    const observationLinks = possibleObs.map(o => `<a href="#${obsAnchor(o)}">${esc(o.observationId ?? host(o.page))}</a>`);
    const possible = possibleLinks(items.flatMap(y => y.possibleFindingIds ?? []));
    const extra = items.filter(y => y !== x && !y.audit && y.scenario !== x.scenario);
    const failed = pagesOf(items.filter(y => y.variantOf && y.page !== x.page));
    const failedSet = new Set([x.page, ...failed]);
    const passed = [...new Map(items.flatMap(y => y.passingVariants ?? []).map(y => [y.id, y])).values()];
    const passedOnly = passed.filter(y => !failedSet.has(y.page));
    const otherRepros = extra.length ? evidenceLine('재현 절차', extra.map(y => `<a class="screen-only" href="#repro-${esc(y.id)}">${esc(y.scenario)} · ${esc(host(y.page))}</a><span class="print-only">${esc(y.id)} · ${esc(host(y.page))}</span>`).join(', ')
      + '<span class="print-only"> · 같은 실행의 report.html에서 열기</span>')
      + extra.map(y => `<details class="screen-only"><summary>${esc(y.id)} · ${esc(host(y.page))}</summary>
        <div id="repro-${esc(y.id)}">${steps(y.steps)}${shot(y)}${y.visual ? criteria(y) : ''}
        ${y.check && !y.visual ? pair(expValue(y), compareActual(y)) : ''}
        ${evidenceLine('증거 파일', [...y.evidence, ...y.reproduction?.evidence ?? []].map(esc).join(', '))}
        ${y.captureErrors?.length ? evidenceLine('증거 수집 실패', y.captureErrors.map(esc).join(' · ')) : ''}</div></details>`).join('') : '';
    const relatedContent = evidenceLine('', possible) + (observationLinks.length ? evidenceLine('같은 결함일 수 있는 관찰', observationLinks.join(', ')) : '')
      + (failed.length ? evidenceLine(`다른 페이지에서도 재현: ${failed.length}곳`, pageList(failed, Infinity)) : '')
      + (passedOnly.length ? evidenceLine('같은 검사 통과', pageList(pagesOf(passedOnly), Infinity)) : '')
      + (passed.some(y => failedSet.has(y.page)) ? evidenceLine('다른 검사 항목 통과', passed.filter(y => failedSet.has(y.page)).map(y => `${esc(host(y.page))} · ${esc(y.id)}`).join(', ')) : '')
      + otherRepros + relatedObs;
    const question = x.questionId ? rep.questions.find(q => q.id === x.questionId) : undefined;
    const visualDetail = v?.blocksUse === undefined ? '' : `<p class="small">조작을 막음: <b>${v.blocksUse ? '예' : '아니요'}</b></p>`;
    const comparisons = v ? (violations ? row('위반 조건', criteria(x, true) + visualDetail) : !n ? row('시각 판정 기록', criteria(x) + visualDetail) : '')
      : checks.length ? `<h4>대상별 기대와 실제</h4>${checks.map((g, i) => targetRow(g, i + 1)).join('')}` : '';
    const summary = pair(esc(plainTitle(x.title)), actual + (!v && checks.length ? photoNote(actualLine(x)) : ''));
    // 카드 순서(12/5 대표 보고서 형식): 요약 → 재현 방법 → 판단 기준 → 대상별 기대와 실제 → 관련 항목.
    const body = row('요약', summary)
      + row(process.label, process.html, 'process')
      + row('판단 기준', basisLine(x), 'rule')
      + comparisons
      + row('관련 항목', relatedContent)
      + (items.some(y => y.audit) ? row('같은 가림 점검', auditLocations(items, '발견 상세 → 같은 가림 점검')) : '');
    const title = esc(headlineOf(items) ?? plainTitle(x.title));
    const meta = [areaLine(x.page), x.preconditions.length ? `시작 조건: ${x.preconditions.map(esc).join(', ')}` : ''].filter(Boolean).join(' · ');
    return n ? `<section class="finding" id="f${n}">
      <div class="row"><div>${fbadge(n, x.level)}<p class="small">${x.basis === 'requirement' ? '요구사항 검사' : '자율 검사'}</p></div>
        <div><h3>${title}</h3><p class="meta">${dot(typeOf(x))}<b>${BUG_TYPE_TEXT[typeOf(x)]} 버그</b>${v ? ', 시각 판정' : ''}${x.confidence ? `, ${CONFIDENCE_TEXT[x.confidence]}` : ''}<span class="gap"></span>${pageList(pages, 13)} ${pages.length}곳</p>
        ${meta ? `<p class="small">${meta}</p>` : ''}</div></div>${body}</section>`
      : `<div class="hold" id="${esc(x.id)}"><p class="hh"><b>${title}</b><span class="small">${esc(host(x.page))} · ${esc(x.id)}</span></p>
      ${row('요약', summary)}${row(process.label, process.html, 'process')}${row('판단 기준', basisLine(x), 'rule')}${row('판정', judgmentOf(x))}
      ${comparisons}${row('시작 조건', meta)}
      ${question ? questionCard(question) : x.question ? row('업무 규칙 질문', esc(x.question)) : ''}</div>`;
  };

  const groundText = (o: Report['observations'][number]) => {
    if (o.evidence) return `본 순간 보고: "${esc(o.evidence.quote)}" <span class="small">${esc(host(o.evidence.url))}</span>${o.evidence.excerpt ? `<p class="small">${esc(o.evidence.excerpt).replaceAll('\n', '<br>')}</p>` : ''}`;
    const g = o.ground;
    if (!g) return '<span class="muted">근거 미확인</span>';
    if (g.quotes.length) return `탐색 기록 일치(참고): ${g.quotes.map(q => `"${esc(q)}"`).join(', ')}${g.total > g.quotes.length ? ` <span class="small">(인용 ${g.total}개 중 ${g.quotes.length}개)</span>` : ''}${g.line ? `<p class="small">${esc(g.line)}${g.url ? ` — ${esc(host(g.url))}` : ''}</p>` : ''}`;
    return `<span class="muted">${g.total ? `메모가 인용한 글자 ${g.total}개를 화면 기록에서 찾지 못함` : '메모에 인용한 화면 글자가 없어 기록으로 확인하지 못함'}</span>`;
  };
  const resourceText = ({ resource }: Pick<Observation, 'resource'>) => resource
    ? [RESOURCE_TEXT[resource.status], resource.url, resource.signal].filter(Boolean).map(s => esc(s!)).join(' · ') : '';
  const operation: Record<ObservationStep['op'], string> = {
    navigate: '이동', restart: '브라우저 상태 초기화', click: '클릭', fill: '입력', select: '선택', check: '체크', press: '키 누르기', viewport: '화면 크기 변경',
  };
  // 발견 과정은 저장된 행동의 이름만 보여 준다. 구버전의 입력값·문자 키·주소 매개변수도 옮기지 않는다.
  const discoveryUrl = (url: string) => {
    try {
      const u = new URL(url);
      const hash = hashRoute(u);
      return u.origin + u.pathname + hash.split('?')[0] + (u.search || hash.includes('?') ? ' (주소 매개변수 가림)' : '');
    } catch { return '주소 미기록'; }
  };
  const discoveryTarget = (s: Extract<ObservationStep, { uncertain?: false }>) => {
    const spec = s.targetSpec;
    const withoutAddresses = (t: Target): Target => ({ ...t, href: undefined, hrefPrefix: undefined,
      within: t.within && withoutAddresses(t.within) });
    const name = spec ? targetText(withoutAddresses(spec)) : s.target;
    if (!name || name.includes('••••') || (s.op === 'fill' || s.op === 'select') && s.value && name.includes(s.value))
      return ROLE_TEXT[s.targetRole ?? spec?.role ?? ''] ?? '요소';
    return name;
  };
  const observationSteps = (xs: ObservationStep[]) => xs.map(s => {
      if (s.uncertain) return `${operation[s.op] ?? '행동'} (실행 여부 불명확)`;
      const target = discoveryTarget(s);
      const secret = s.value?.includes('••••') || s.target?.includes('••••') || PASSWORD_NAME.test(s.target ?? '') || /password/i.test(s.targetRole ?? '');
      const safeLength = 'valueLength' in s && Number.isSafeInteger(s.valueLength) && Number(s.valueLength) >= 0 ? Number(s.valueLength) : undefined;
      switch (s.op) {
        case 'navigate': return `${discoveryUrl(s.requestedUrl ?? s.url)} 열기`;
        case 'restart': return `브라우저를 탐색 시작 상태로 되돌리고 ${discoveryUrl(s.requestedUrl ?? s.url)} 열기`;
        case 'click': return `${target} 누르기`;
        case 'fill': return `${target}에 값 입력 ${secret ? maskedValue(s.value, safeLength) : '(값 가림)'}`;
        case 'select': return `${target}에서 항목 선택${secret ? ` ${maskedValue(s.value, safeLength)}` : ''}`;
        case 'check': return `${target} 체크하기`;
        case 'press': return /^(?:Enter|Tab|Escape|Space|Backspace|Delete|Arrow(?:Up|Down|Left|Right)|Home|End|Page(?:Up|Down))$/.test(s.value ?? '')
          ? `${s.value} 키 누르기` : '키 입력 (값 가림)';
        case 'viewport': return `화면 크기를 ${viewport(s.value ?? 'desktop')}로 바꾸기`;
        default: return '저장된 동작 종류를 읽지 못함';
      }
  });
  const observationProcedure = (o: ReportObservation) => {
    const e = o.evidence, where = o.occurrence, recorded = e?.steps ?? [];
    const first = recorded[0];
    const entry = first && !first.uncertain && first.op === 'navigate' ? first : undefined;
    const login = where ? where.login === 'authenticated' : undefined;
    const size = entry?.startViewport ?? (recorded.some(s => s.op === 'viewport') ? undefined : where?.viewport);
    const url = entry?.requestedUrl ?? entry?.url ?? e?.url ?? where?.url ?? o.page;
    const quote = e?.quote ?? o.ground?.quotes[0];
    const target = e?.measurement?.target ? discoveryTarget({ op: 'check', targetSpec: e.measurement.target, url }) : '';
    const look = target ? `${target} 확인하기` : quote ? `화면에서 “${quote}” 문구 확인하기` : '이 화면에서 관찰 내용에 해당하는 위치를 확인한다.';
    const uncertain = recorded.findIndex(s => s.uncertain);
    const through = uncertain < 0 ? recorded : recorded.slice(0, uncertain);
    const lastEntry = through.findLastIndex(s => !s.uncertain && (s.op === 'navigate' || s.op === 'restart'));
    const connected = entry ? observationSteps(through.slice(1)) : [];
    const disconnected = !entry ? recorded : uncertain < 0 ? [] : recorded.slice(uncertain);
    return processSteps([openAt(discoveryUrl(url), login, size), ...connected, ...(!entry || uncertain < 0 ? [look] : [])],
      entry && lastEntry >= 4 ? lastEntry : 0)
      + (entry && uncertain >= 0 ? evidenceLine('발견 시점 위치', `${esc(discoveryUrl(e?.url ?? where?.url ?? o.page))} · ${esc(look)}`) : '')
      + (disconnected.length ? evidenceLine('절차 밖에 남은 행동 기록', observationSteps(disconnected).map(esc).join(' · ')) : '');
  };
  const observationContent = (o: Report['observations'][number]) => {
    const e = o.evidence;
    const image = e?.shot ? img(e.shot, '보고 시점 화면') : '';
    const shotError = e?.shotError ?? (e?.shot && !image ? '저장한 사진 파일을 찾지 못함' : undefined);
    const basis = e?.basis;
    const basisDetail = basis?.kind === 'requirement'
      ? ['요구사항', ...new Set([basis.requirementId, basis.detail].filter(Boolean))].join(' ') : basis?.detail;
    const evidence = groundText(o) + evidenceLine('판단 근거', esc(basisDetail))
      + (image ? `<figure>${image}<p class="cap">보고 시점 화면</p></figure>`
        : `<p class="small">${e?.shotError ? `보고 시점 촬영 실패 — ${esc(shotError)}` : esc(shotError ?? '사진 기록 없음')}</p>`)
      + (o.resource ? evidenceLine('자원 확인', resourceText(o)) : '');
    const process = observationProcedure(o)
      + (o.replays ?? []).map(text => `<p>${esc(text)}</p>`).join('')
      + (o.confirmationNote ? evidenceLine('확인 대화', esc(o.confirmationNote)) : '');
    const scenarios = (o.checkedBy ?? []).map(id => `${esc(id)} (판정: ${(rep.scenarioVerdicts?.[id] ?? ['판정 기록 없음']).map(esc).join(', ')})`).join(', ');
    const reason = o.outcome?.reason;
    const linked = reason?.startsWith('같은 결함일 수 있음: ') ?
      [esc(reason), possibleLinks(o.possibleFindingIds ?? [], '')].filter(Boolean).join(' · ')
      : possibleLinks(o.possibleFindingIds ?? []) || esc(reason);
    const related = [o.relatedBugId ? `관련 버그: ${esc(o.relatedBugId)}` : linked,
      scenarios ? `관련 시나리오(메모): ${scenarios}` : ''].filter(Boolean).map(t => `<p>${t}</p>`).join('');
    const status = o.replays?.some(line => /^다시 실행 ([1-9]\d*)\/\1단계 완료$/.test(line)) ? '다시 실행해 위치 확인(관찰)'
      : o.replays?.length ? '재현 시도 결과 미확인' : '재현 시도 안 함';
    return { evidence, process, related, status };
  };
  const observationAnchors = new Map(rep.observations.map((o, i) => [o, esc(o.observationId ?? 'observation-' + (i + 1))]));
  const obsAnchor = (o: ReportObservation) => observationAnchors.get(o)!;
  const observationDetails = (o: ReportObservation) => {
    const details = observationContent(o);
    return `<details class="screen-only" id="${obsAnchor(o)}"><summary>관찰 기록 ${esc(o.observationId ?? host(o.page))}</summary><p>${esc(o.note)}</p>
      ${kv([['기대 동작', esc(o.evidence?.expected)], ['증거', details.evidence], ['발견 과정', details.process],
        ['확인 상태', details.status], ['관련 항목', details.related]])}</details>`;
  };
  const observationCard = (o: ReportObservation, others: ReportObservation[] = []) => {
    const details = observationContent(o);
    const pages = pagesOf([o, ...others]);
    const locations = others.length ? evidenceLine(`${pages.length}곳에서 관찰`, pageList(pages, Infinity)) : '';
    return `<div class="hold" id="${obsAnchor(o)}">
      <p class="hh"><b>${esc(o.note)}</b><span class="small">${esc(host(o.page))} ${esc(o.observationId)}</span></p>
      ${locations}
      ${row('기대 동작', esc(o.evidence?.expected))}${row('증거', details.evidence)}${row('발견 과정', details.process, 'process')}
      ${row('확인 상태', details.status)}${row('관련 항목', details.related)}${others.map(observationDetails).join('')}</div>`;
  };
  const questionCard = (q: Report['questions'][number]) => `<div class="qbox" id="${esc(q.id)}">
    <p class="strong">${esc(q.question)}</p><p class="small">${esc(host(q.page))} · ${esc(q.id)}${q.feature ? ` · 관련 기능 ${esc(q.feature)}` : ''}</p>
    ${q.options.length ? `<ul>${q.options.map(o => `<li>${esc(o)}</li>`).join('')}</ul>` : '<p>선택지 기록 없음</p>'}
    <p class="small">${q.overLimit ? '질문 한도 초과로 답변을 수집하지 못함' : '기대 동작을 정하는 답변을 받지 못함'}</p></div>`;

  const domainBlock = (d: string, i: number) => {
    const fs = findings.filter(g => originOf(g[0].page) === d);
    const holds = rep.hold.filter(x => originOf(x.page) === d);
    const heldObs = heldByOrigin.get(d) ?? [];
    const sig = rep.errorSignals.filter(g => signalOrigin(g) === d);
    const failed = [...rep.coverage.failedUrls.filter(u => lineOrigin(u) === d).map(u => [u, '페이지 열기 실패', '열지 못해 그 페이지를 탐색·검사하지 못함']),
      ...rep.auditErrors.filter(e => lineOrigin(e) === d).map(e => [e.match(/^(.*?): /)?.[1] ?? e, '화면 점검 실패', e.replace(/^.*?: /, '')])];
    const qs = rep.questions.filter(q => rep.reviewQuestions.includes(q.id) && (originOf(q.page) === d || (i === 0 && !domains.includes(originOf(q.page)))));
    const label = `<p class="dline"><span class="light">도메인${shown.length > 1 ? ` ${i + 1}/${shown.length}` : ''}</span> ${esc(d)}</p>`;
    const calculated = fs.filter(g => g.every(y => y.audit));
    const review = reviewLevels.map(level => {
      const checks = holds.filter(x => x.level === level);
      const observed = level === 'needs_evidence_review' ? heldObs : [];
      const questions = level === 'needs_rule_clarification' ? qs : [];
      if (!checks.length && !observed.length && !questions.length) return '';
      const strongestOf = (group: ReportObservation[]) => [...group].sort((a, b) => Number(!!b.evidence) - Number(!!a.evidence) ||
        (b.ground?.quotes.length ?? 0) - (a.ground?.quotes.length ?? 0))[0];
      // 카드는 한 쪽에 하나씩이라, 수정할 버그처럼 소제목 쪽에 색인을 둔다.
      const index = [...checks.map(x => [esc(x.id), esc(headlineOf([x]) ?? plainTitle(x.title)), esc(host(x.page))]),
        ...observed.map(group => { const o = strongestOf(group); return [obsAnchor(o), esc(o.note), pageList(pagesOf(group))]; })];
      return `<h3 class="sub">${LEVEL_TEXT[level]} <b>${checks.length + observed.length + questions.length}건</b></h3>
        ${index.length ? `<table class="lst flist"><tr><th>번호</th><th>내용</th></tr>${index.map(([id, text, pages], i) => `<tr><td><a href="#${id}">${i + 1}</a></td><td>${text}<p class="small">${pages}</p></td></tr>`).join('')}</table>` : ''}
        ${checks.map(x => itemCard([x])).join('')}
        ${observed.map(group => {
          const strongest = strongestOf(group);
          return observationCard(strongest, group.filter(o => o !== strongest));
        }).join('')}
        ${questions.map(questionCard).join('')}`;
    }).join('');
    // 오류 신호가 난 시나리오에서 나온 발견: 같은 요청을 다시 보지 않게 연결한다.
    const sameAs = sig.flatMap(g => { const f = findings.find(f => f.some(y => g.at.some(a => a.scenario === y.scenario))); return f ? [`${esc(g.text.split(' ')[0])} ${esc(host(g.path))}의 ${g.status ?? ''}은 발견 ${numOf(f)}(${esc(clip(headlineOf(f) ?? plainTitle(f[0].title), 40))})과 같은 시나리오에서 났다.`] : []; });
    return {
    bugs: fs.length ? `<section class="domain${i ? ' next' : ''}">${label}
      ${i === 0 ? (rep.commonNotices ?? []).map(n => `<p class="small"><b>같은 화면 알림</b> · 발견 ${n.findings.map(k => findings.findIndex(g => findingKey(g[0]) === k) + 1).filter(Boolean).join(', ')} · “${esc(clip(n.text, 120))}”</p>`).join('') : ''}
      <h3 class="sub">발견 색인 <b>${fs.length}건</b></h3>
      <p class="small">시각 판정 (${fs.filter(g => g[0].visual).length}) · 브라우저 화면 점검과 시나리오 검사의 발견을 같은 번호로 안내한다.</p>
      <table class="lst flist"><tr><th>발견</th><th>내용</th></tr>${fs.map(g => `<tr><td><a href="#f${numOf(g)}">${fbadge(numOf(g), g[0].level)}</a></td>
        <td>${esc(headlineOf(g) ?? (g[0].audit ? readableAudit(g[0].audit.detail) : plainTitle(g[0].title)))}<p class="small">${dot(typeOf(g[0]))}${BUG_TYPE_TEXT[typeOf(g[0])]} · ${pageList(pagesOf(g))}</p></td></tr>`).join('')}</table>
      ${fs.filter(g => g.some(y => !y.audit)).map(g => itemCard(g, numOf(g))).join('')}
      ${calculated.length ? `<section class="sec next"><h3 class="sub">화면 점검 결함 <b>${calculated.length}건</b></h3>
        <p class="small">브라우저 계산으로 확인 · 이동은 저장된 주소 또는 응답을 비교했다.</p>
        ${calculated.map(g => {
          const representative = g.find(y => y.audit && hasAuditPhoto(y.audit))?.audit ?? g[0].audit!;
          return `<div class="audit-finding${hasAuditPhoto(representative) ? ' with-photo' : ''}" id="f${numOf(g)}"><p class="hh">${fbadge(numOf(g), g[0].level)} <b>${esc(g[0].title)}</b></p>
            ${row('발견 과정', auditSteps(representative), 'process')}${auditLocations(g, '수정할 버그 → 화면 점검 결함')}</div>`;
        }).join('')}</section>` : ''}</section>` : '',
    review: review ? label + review : '',
    signals: `${label}
    ${(() => {
      const table = (xs: typeof sig, failures: string[][]) => xs.length + failures.length ? `<table class="lst"><tr><th>경로</th><th class="c">응답</th><th>난 곳</th></tr>
        ${xs.map(g => `<tr><td>${esc(g.kind === 'http' ? `${g.text.split(' ')[0]} ${host(g.path)}` : host(g.path))}<p class="small">${esc(SIGNAL_TEXT[g.kind] ?? g.kind)}${g.normal ? ', 정상 거절일 수 있음' : ''}${g.kind === 'http' ? '' : `: ${esc(clip(g.text, 120))}`}</p></td><td class="c"><b>${g.status ?? '—'}</b></td><td>시나리오 ${g.at.length}곳</td></tr>`).join('')}
        ${failures.map(([u, kind, why]) => `<tr><td>${esc(host(u))}<p class="small">${esc(kind)}: ${esc(why)}</p></td><td class="c">—</td><td>${kind === '페이지 열기 실패' ? '탐색' : '화면 점검'}</td></tr>`).join('')}</table>` : '<p class="empty">이 도메인에서 잡힌 오류 신호와 열지 못한 페이지가 없다.</p>';
      const sample = [...Map.groupBy(sig.filter(g => !g.normal), g => g.kind).values()].map(xs => xs[0]);
      return splitView(sig.length + failed.length, sample.length + failed.length, '부록 A 오류 신호', table(sample, failed), table(sig, failed));
    })()}
    ${sameAs.map(s => `<p class="small">${s}</p>`).join('')}
    ${i === 0 && rep.signalsDropped ? `<p class="small">단계마다 수집 상한이 있어 수집 상한을 넘어 버린 신호 ${rep.signalsDropped}건은 목록에 없다.</p>` : ''}
    `,
    };
  };
  const sections = shown.map(domainBlock);
  const joined = (key: keyof ReturnType<typeof domainBlock>) => sections.map(x => x[key]).join('') || '<p class="empty">없음</p>';

  const incompleteGroups = [...Map.groupBy(rep.incomplete.items, incompleteKind)].sort((a, b) => b[1].length - a[1].length);
  const incompleteSummary = () => {
    const uncovered = new Set(rep.coverage.requirements.filter(q => !Object.keys(q.classes).some(k => k.startsWith('passed') || k === 'app_defect_candidate')).map(q => q.id));
    const representatives = (xs: ReportItem[]) => xs.filter((x, i) => i === 0
      || !!x.check?.source.id && uncovered.has(x.check.source.id)
      || !x.check && /^(시작 조건 준비 실패|쓰기 차단으로 확인 불가)/.test(x.reason));
    return rep.incomplete.items.length ? `<table class="lst"><tr><th>사유</th><th class="c">검사</th><th class="c">행동·시작</th><th>대표 ID와 영향</th></tr>
      ${incompleteGroups.map(([reason, xs]) => {
        const checked = xs.filter(x => x.check).length;
        const examples = representatives(xs);
        return `<tr><td>${esc(reason)}</td><td class="c">${checked}</td><td class="c">${xs.length - checked}</td>
          <td>${examples.map(x => `<b>${esc(x.id)}</b> ${esc(plainTitle(x.title))}${x.check?.source.id ? ` · ${esc(x.check.source.id)}` : ''}`).join('<br>')}
          <p class="small">${esc(meaningOf(reason) || examples[0].reason)}${examples.some(x => x.captureErrors?.length) ? ' · 증거 수집 실패 기록 있음' : ''}</p></td></tr>`;
      }).join('')}</table>${omitted(rep.incomplete.items.length, incompleteGroups.reduce((n, [, xs]) => n + representatives(xs).length, 0), '검사 미완료 · 사유 확인')}` : '<p class="empty">없음</p>';
  };
  // 미완료 전체: 원래 결과와 근거를 ID로 찾을 수 있게 사유별로 남긴다.
  const incompleteByReason = () => {
    const ev = (x: ReportItem) => `${x.evidence.map(esc).join('<span class="gap"></span>')}`;
    const expAct = (x: ReportItem) => x.check && x.check.read !== 'visual' && (x.check.expected !== undefined || x.check.actual !== undefined) ? `기대 ${esc(x.check.expected ?? '')} / 실제 ${esc(x.check.actual ?? '(읽지 못함)')}` : '';
    return incompleteGroups.map(([k, xs]) => {
      const plain = xs.every(x => !x.classification.reason && !x.evidence.length && !x.captureErrors);
      return `<h3 class="sub line">${esc(k)} <b>${xs.length}건</b></h3>${plain
        ? `<table class="lst fixed"><col style="width:12%"><col style="width:40%"><col style="width:34%"><col style="width:14%"><tr><th>항목</th><th>검사</th><th>기대와 실제</th><th>멈춘 원인</th></tr>${xs.map(x => `<tr id="${esc(x.id)}"><td>${esc(x.id)}</td><td>${esc(plainTitle(x.title))}<p class="small">${esc(host(x.page))}</p></td><td class="small">${expAct(x) || esc(x.observed)}</td><td>${esc(x.reason.match(/원인 ([^)]*)/)?.[1] ?? x.reason)}</td></tr>`).join('')}</table><p class="small">이 항목들은 실행되지 않아 증거 파일이 없다.</p>`
        : xs.map(x => `<div class="card" id="${esc(x.id)}"><p><b>${esc(x.id)}</b><span class="gap"></span><b>${esc(plainTitle(x.title))}</b> <span class="small">${esc(host(x.page))}</span></p>
          <p class="small"><span class="ink">${esc(x.observed)}</span><span class="gap"></span>${expAct(x)}</p>
          ${x.classification.reason ? `<p>${esc(x.classification.reason)}</p>` : `<p>${esc(x.reason)}</p>`}${x.classification.error ? `<p class="small">${esc(x.classification.error)}</p>` : ''}${x.captureErrors ? `<p class="small">수집 실패: ${x.captureErrors.map(esc).join('; ')}</p>` : ''}
          ${x.evidence.length ? `<p class="ev">${ev(x)}</p>` : ''}</div>`).join('')}`;
    }).join('');
  };
  // 부록 B: 페이지별로 한 줄씩.
  const auditByPage = (list: AuditItem[], showPhotos = true) => {
    const g = new Map<string, AuditItem[]>();
    for (const a of list) g.set(a.page, [...g.get(a.page) ?? [], a]);
    return list.length ? `<table class="lst ab"><tr><th>구분</th><th>종류</th><th>화면</th><th>내용</th></tr>${[...g].map(([page, xs]) => `<tr class="pg"><td colspan="4"><b>${esc(host(page))}</b></td></tr>${xs.map(a => `<tr class="${a.confirmed && a.level === 'ui_defect' ? '' : 'soft'}"><td class="nw">${a.confirmed ? auditLevel(a) : '미확인'}</td><td class="nw">${esc(AUDIT_TEXT[a.kind])}</td><td class="nw">${viewport(a.viewport)}</td><td>${esc(a.detail)}<p class="small">${esc(auditStatus(a))}</p>
      <details class="screen-only"><summary>발견 과정</summary>${auditSteps(a)}</details><div class="print-only"><b>발견 과정</b>${auditSteps(a)}</div>
      ${showPhotos && a.photo ? `<details class="screen-only"><summary>점검 사진 기록</summary>${auditPhoto(a)}</details>` : ''}</td></tr>`).join('')}`).join('')}</table>` : '<p class="empty">없음</p>';
  };
  const auditOverview = (list: AuditItem[]) => {
    const picks = [...Map.groupBy(list, a => `${a.level}|${a.kind}`).values()].map(xs => xs.find(a => a.photo?.path) ?? xs[0]);
    const photos = picks.filter(a => a.photo?.path).map(auditPhoto).join('');
    if (picks.length === list.length && photos)
      return `<div class="print-only">${auditByPage(picks, false)}${photos}</div><div class="screen-only">${auditByPage(list)}</div>`;
    return splitView(list.length, picks.length, '부록 B 화면 점검 기록과 개선 제안',
      auditByPage(picks, false) + photos, auditByPage(list));
  };
  const restObs = rep.observations.filter(o => !o.held && !o.outcome && !o.relatedBugId);
  const obsCount = [...restObs.reduce((m, o) => m.set(o.page, [...m.get(o.page) ?? [], { note: o.note, resource: o.resource, bug: false, checkedBy: [] }]), new Map<string, Note[]>()).values()].reduce((n, xs) => n + mergeNotes(xs).length, 0);
  const obsByPage = (list = restObs) => {
    // 분류(탐색 뒤 분류 모델)에서 버그 후보로 간 관찰을 앞에 두고, 그다음 검사로 만든 관찰을 둔다. 판정을 거치지 않았으므로 버그 수에는 넣지 않는다.
    const g = new Map<string, (Note & { observation: ReportObservation })[]>();
    for (const o of list) g.set(o.page, [...g.get(o.page) ?? [], { note: o.note, evidence: o.evidence, resource: o.resource, bug: o.kind === 'bug', checkedBy: o.checkedBy ?? [], observation: o }]);
    const rank = (n: Note) => n.bug ? 0 : n.checkedBy.length ? 1 : 2;
    return [...g].map(([page, notes]) => `<h3 class="sub line">${esc(host(page))}</h3><ul class="dots">${mergeNotes(notes).sort((a, b) => rank(a) - rank(b)).map(n =>
      `<li>${n.bug ? '<b class="red">버그 후보</b> ' : ''}${n.checkedBy.length ? `<span class="small">검사로 만듦 ${n.checkedBy.map(esc).join(', ')}</span> ` : ''}${esc(n.note)}${n.resource ? ` <span class="small">(${resourceText(n)})</span>` : ''}${n.merged ? ` <span class="small">(비슷한 메모 ${n.merged}개 합침)</span>` : ''}
      ${row('발견 과정', observationProcedure(n.observation))}</li>`).join('')}</ul>`).join('');
  };
  // 부록 E 영역별 표: 영역(사이트 구조의 묶음)마다 페이지 종류, 검사한 페이지, 발견 수.
  const cov = new Map(rep.coverage.templates.map(t => [t.template, t]));
  const nz = (v: number) => v ? `<b>${v}</b>` : '<span class="faint">0</span>';
  const areaTable = () => {
    const areas = rep.areas ?? [{ hub: '', kind: 'all' as const, templates: rep.coverage.templates.map(t => ({ template: t.template, bugs: 0, ui: 0, hold: 0, improvements: 0 })) }];
    return `<table class="lst"><tr><th>페이지 종류</th><th>검사한 페이지</th>${rep.areas ? '<th class="c">수정할 버그</th><th class="c">그중 UI</th><th class="c">확인할 사항</th><th class="c">개선</th>' : ''}</tr>
    ${areas.map(a => `${areas.length > 1 ? `<tr class="pg"><td colspan="${rep.areas ? 6 : 2}"><b>${esc(areaName(a))}</b></td></tr>` : ''}${a.templates.map(t => {
      const c = cov.get(t.template);
      return `<tr><td class="muted">${esc(host(t.template))}${c?.conversations.some(x => x.planned) ? '' : ' (계획 못 함)'}</td><td>${c?.executedPages.length ? pageList(c.executedPages, 13) : '<span class="muted">실행된 페이지 없음</span>'}</td>${rep.areas ? `<td class="c">${nz(t.bugs)}</td><td class="c">${nz(t.ui)}</td><td class="c">${nz(t.hold)}</td><td class="c">${nz(t.improvements)}</td>` : ''}</tr>`;
    }).join('')}`).join('')}</table>`;
  };

  const pagesRun = new Set(rep.coverage.templates.flatMap(t => t.executedPages)).size;
  const execPages = [...new Set(rep.coverage.templates.flatMap(t => t.executedPages))];
  const dateM = r.name.match(/(\d{4})-(\d{2})-(\d{2})/);
  // 판정 항목 전체: 버그·시각 위반·보류·판정 못 함·통과(각각 report.json 개수). 버그 아님으로 끝난 자동화 실패는 판정 못 함에 이미 들어 있다.
  const judgedTotal = rep.checkItems.total;
  const incompleteRate = judgedTotal ? Math.round(rep.levels.check_incomplete / judgedTotal * 100) : 0;
  const count = (o: Record<string, number | undefined>) => Object.entries(o).filter(([, n]) => n).map(([k, n]) => `${esc(LEVEL_TEXT[k as OutcomeLevel] ?? k)} ${n}`).join(', ') || '없음';
  const transitions = new Map<string, number>();
  for (const x of rep.verdictChanges ?? []) {
    const previous = STORED_LEVEL_TEXT[x.storedLevel], current = LEVEL_TEXT[x.level];
    const label = previous === current ? current : `${previous}→${current}`;
    transitions.set(label, (transitions.get(label) ?? 0) + 1);
  }
  const changeText = [...transitions].map(([label, n]) => `${esc(label)} ${n}`).join(', ');
  const loginShort = r.scope.login.startsWith('로그인 안 함') ? '비로그인' : r.scope.login.startsWith('로그인 실패') ? '로그인 실패(비로그인)' : '테스트 계정 로그인';
  const viewportText = (r.viewports ?? ['desktop']).map(v => v === 'mobile' ? `모바일(폭 ${MOBILE.width}px)` : '데스크톱').join('과 ');
  const pageSum = bc.byPage.reduce((n, p) => n + p.total, 0);
  const noBug = execPages.filter(p => !bc.byPage.some(b => b.page === p));
  const tail = (s: string) => s.split(' — ').slice(1).join(' — ');

  const pagesTable = () => `${bc.byPage.length ? `<table class="lst pages"><tr><th>페이지</th><th class="tot">합계</th>${TYPES.map(t => `<th class="c">${dot(t)}${BUG_TYPE_TEXT[t]}</th>`).join('')}</tr>
      ${bc.byPage.map(p => `<tr><td>${esc(domains.length > 1 ? p.page : host(p.page))}</td><td class="tot"><b>${p.total}</b></td>${TYPES.map(t => `<td class="n${p[t] ? '' : ' z'}">${p[t] ? `<b>${p[t]}</b>` : 0}</td>`).join('')}</tr>`).join('')}
      <tr class="sum"><td>페이지별 합(같은 버그 중복 포함)</td><td class="tot">${pageSum}</td>${TYPES.map(t => `<td class="n${bc.byPage.some(p => p[t]) ? '' : ' z'}">${bc.byPage.reduce((n, p) => n + p[t], 0)}</td>`).join('')}</tr></table>
      <p class="small">고유 발견 ${bc.total}건</p>` : '<p class="empty">버그가 나온 페이지가 없다.</p>'}
    ${noBug.length ? `<p class="small" style="margin-top:6px"><b>버그 없음 ${noBug.length}곳</b><span class="gap"></span>
      <span class="screen-only">${pageList(noBug, noBug.length)}</span><span class="print-only">부록 D 실행 경로 참고</span></p>` : ''}`;

  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(r.title ?? host(r.startUrl))} 검사 보고서</title><style>
    :root { --ink: #23272c; --muted: #5e646b; --light: #8c9198; --faint: #b4b8bd; --line: #d6d9dd; --box: #f2f3f4; --red: #b42318;
      --med: #f7dedb; --vis: #dce7f4; --vis-ink: #21497a; --fn: #3e5c8a; --rt: #2f7f79; --ui: #7a5a9a; --in: #9a7b2f; }
    * { box-sizing: border-box; }
    body { font-family: "Pretendard", "Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; font-size: 9pt; line-height: 1.6; color: var(--ink); margin: 0; }
    @media screen { body { max-width: 840px; margin: 0 auto; padding: 32px 36px 60px; } }
    p { margin: 0; } b, .strong { font-weight: 600; } .red { color: var(--red); } .muted { color: var(--muted); } .light { color: var(--light); } .faint { color: var(--faint); } .ink { color: var(--ink); }
    .small { font-size: 7.8pt; color: var(--muted); } .gap { display: inline-block; width: 18px; } .empty { color: var(--light); margin: 6px 0; }
    a { color: inherit; text-decoration: none; }
    /* 표지 */
    .brand { display: flex; align-items: center; gap: 8px; padding-bottom: 12px; border-bottom: 1px solid var(--ink); }
    .brand b { font-size: 11.5pt; } .brand .q { font-size: 7.8pt; color: var(--muted); } .brand .date { margin-left: auto; font-size: 8.2pt; color: var(--muted); }
    .logo { display: inline-flex; align-items: flex-end; gap: 2px; height: 12px; } .logo i { display: block; width: 3px; background: var(--ink); }
    .logo i:nth-child(1) { height: 6px; background: var(--light); } .logo i:nth-child(2) { height: 9px; } .logo i:nth-child(3) { height: 12px; }
    h1.site { font-size: 30pt; font-weight: 700; margin: 34px 0 2px; line-height: 1.2; } .url { color: var(--light); font-size: 8.2pt; margin-bottom: 26px; word-break: break-all; }
    .sh { display: flex; align-items: baseline; gap: 18px; margin: 30px 0 10px; break-after: avoid; } .sh .no { color: var(--light); font-size: 11.5pt; min-width: 12px; }
    .sh h2 { font-size: 11.5pt; font-weight: 700; margin: 0; } .sh .right { margin-left: auto; font-size: 8.2pt; color: var(--muted); } .sh .right b { font-size: 12pt; color: var(--ink); }
    .lead { font-size: 10pt; margin-bottom: 4px; } .lead .muted { color: var(--muted); }
    .counts { display: grid; grid-template-columns: repeat(4, 1fr) 1.2fr; align-items: start; margin-top: 6px; }
    .cnt .big { font-size: 25pt; font-weight: 600; line-height: 1.15; margin-bottom: 4px; } .cnt.zero, .cnt.zero b { color: var(--faint); } .cnt.zero .dot { opacity: .45; }
    .cnt.total { background: var(--box); padding: 8px 14px 12px; }
    .dot { display: inline-block; width: 7px; height: 7px; margin-right: 6px; vertical-align: 1px; } .t-function { background: var(--fn); } .t-routing { background: var(--rt); } .t-ui { background: var(--ui); } .t-input { background: var(--in); }
    /* 표 */
    table { border-collapse: collapse; width: 100%; margin: 4px 0 10px; }
    th { font-weight: 400; color: var(--light); font-size: 7.5pt; text-align: left; padding: 4px 8px 6px; border-bottom: 1px solid var(--ink); }
    td { padding: 7px 8px; vertical-align: top; font-size: 8.4pt; word-break: break-word; } tr { break-inside: avoid; }
    .c { text-align: center; } .r { text-align: right; } td.nw, th.nw { white-space: nowrap; } td.big2 { font-size: 12.5pt; font-weight: 600; }
    table.fixed { table-layout: fixed; } table.fixed td { overflow-wrap: anywhere; }
    table.pages td { padding: 5px 8px; } table.pages .tot { background: var(--box); text-align: center; } table.pages td.n { text-align: center; }
    table.pages tr.sum td { border-top: 1px solid var(--ink); font-weight: 600; } table.pages td.z { color: var(--faint); font-weight: 400; }
    tr.pg td { padding-top: 14px; border-bottom: 1px solid var(--line); } tr.soft td { color: var(--muted); }
    table.flist td:first-child { width: 72px; } table.flist td { padding: 9px 8px; }
    /* 배지 */
    .fb { display: inline-block; padding: 2px 9px; font-size: 8.2pt; font-weight: 600; border-radius: 2px; white-space: nowrap; background: var(--box); color: var(--muted); }
    .fb.confirmed_bug { background: var(--red); color: #fff; } .fb.improvement { background: var(--vis); color: var(--vis-ink); }
    .chip { font-size: 7.5pt; color: var(--muted); white-space: nowrap; } .chip::before { content: ""; display: inline-block; width: 14px; height: 8px; margin-right: 5px; vertical-align: -1px; background: var(--box); }
    .chip.confirmed_bug::before { background: var(--red); } .chip.improvement::before { background: var(--vis); }
    /* 도메인·구역 */
    .cover, .domain.next, .sec.next { break-before: page; } .cover { break-before: auto; break-after: page; }
    .dline { padding-bottom: 10px; border-bottom: 1px solid var(--line); font-size: 8.4pt; } .dline .light { margin-right: 8px; }
    h3.sub { font-size: 9.2pt; font-weight: 700; margin: 22px 0 4px; break-after: avoid; } h3.sub b { margin-left: 8px; } h3.sub .small { font-weight: 400; margin-left: 10px; }
    h3.sub.line { padding-bottom: 6px; border-bottom: 1px solid var(--line); }
    .finding { break-before: page; }
    .finding h3 { font-size: 11.5pt; font-weight: 700; margin: 0 0 6px; line-height: 1.45; overflow-wrap: anywhere; }
    .row { display: grid; grid-template-columns: 112px 1fr; gap: 12px; margin: 12px 0; } .row.rule { border-top: 1px solid var(--ink); padding-top: 12px; margin-top: 16px; }
    /* 확인할 사항 카드도 발견처럼 한 쪽에 하나씩 둔다. 소제목 바로 뒤 첫 카드는 소제목과 같은 쪽에 둔다 */
    @media print { .hold { break-before: page; } }

    .finding .row { margin: 8px 0; } .finding h4 { margin: 12px 0 6px; } .finding .trow { margin: 4px 0; }
    .lbl { color: var(--muted); } .lbl.strong { color: var(--ink); } .meta { margin-bottom: 2px; }
    .row > div, .trow > div, .qbox { min-width: 0; overflow-wrap: anywhere; } .row:first-child, .pair { break-inside: avoid; }
    .audit-finding { margin: 10px 0; } .audit-finding .hh { break-after: avoid; }
    .print-only { display: none; }
    @media print {
      .screen-only { display: none !important; }
      .print-only { display: block; }
      span.print-only { display: inline; }
      table.print-only { display: table; }
      .cover table.pages td { padding-block: 2px; }
      .cover .counts { margin-bottom: 3px; }
      .cover .sh { margin-top: 24px; }
      .hold .kv th, .hold .kv td { padding-block: 2px; }
      .hold h4 { margin-top: 12px; }
      .audit-finding ~ .audit-finding.with-photo, .audit-finding.with-photo + .audit-finding { break-before: page; }
      .finding figure, .audit-finding figure { margin-top: 8px; }
      .finding figure img, .audit-finding.with-photo figure img { max-height: 260px; }
    }
    .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; } .box { background: var(--box); padding: 8px 10px; } .lab { font-size: 7.5pt; color: var(--light); }
    .pair.long { display: block; break-inside: auto; } .pair.long .box + .box { margin-top: 4px; }
    ol.steps { list-style: none; padding: 0; margin: 0; counter-reset: s; } ol.steps li { counter-increment: s; padding: 2px 0 2px 22px; text-indent: -22px; }
    ol.steps li::before { content: counter(s); display: inline-block; width: 22px; text-indent: 0; color: var(--light); }
    /* 증거 화면: 데스크톱(1280×720)은 본문 칸 폭을 다 쓰고, 모바일(390×844)은 높이 600px(약 159mm)로 한 쪽 안에 두고 가운데에 놓는다. 전에는 높이 260px로 묶여 데스크톱도 폭의 절반쯤으로 작게 보였다. */
    figure { margin: 12px 0 0; break-inside: avoid; } figure img { display: block; width: auto; height: auto; max-width: 100%; max-height: 600px; margin: 0 auto; } .cap { font-size: 7.5pt; color: var(--light); margin-top: 4px; } figure .cap { text-align: center; }
    h4 { font-size: 9pt; font-weight: 700; margin: 22px 0 8px; padding-bottom: 8px; border-bottom: 1px solid var(--ink); break-after: avoid; }
    .trow { display: grid; grid-template-columns: 112px 1fr 1fr; gap: 4px; margin: 6px 0; break-inside: avoid; } .trow > div:first-child { padding-right: 6px; }
    ol.crit { padding-left: 16px; margin: 0 0 8px; } ol.crit li { margin-bottom: 8px; } ol.crit li::marker { color: var(--light); }
    /* 보류·질문·비율 */
    .hold { border-top: 1px solid var(--ink); padding-top: 10px; margin-top: 14px; } .hold .row { margin: 12px 0; } .hh { margin-bottom: 12px; break-inside: avoid; break-after: avoid; } .hh .small { margin-left: 8px; }
    table.kv { margin: 0; } table.kv th { width: 112px; border: none; padding: 3px 0; color: var(--muted); font-size: 8.4pt; vertical-align: top; } table.kv td { padding: 3px 0; }
    .qbox { background: var(--box); padding: 12px 16px; margin-top: 22px; break-inside: avoid; } .qbox .strong { margin-bottom: 4px; } .qbox ul { margin: 4px 0 6px; padding-left: 16px; }
    .rate { display: flex; align-items: center; gap: 40px; margin: 22px 0 18px; } .rate .big { font-size: 25pt; font-weight: 700; }
    /* 부록 */
    .kicker { font-size: 7.8pt; color: var(--muted); margin-bottom: 6px; }
    .ap { margin-top: 24px; } .ap h2 { break-after: avoid; font-size: 14pt; font-weight: 700; margin: 0 0 4px; } .ap > .small:first-of-type { margin-bottom: 14px; }
    .card { border-top: 1px solid var(--line); padding: 10px 0; break-inside: avoid; } .card p { margin-bottom: 4px; } .ev { font-size: 7.5pt; color: var(--light); word-break: break-all; }
    ul.dots { padding-left: 16px; margin: 6px 0 0; } ul.dots li { margin-bottom: 4px; } ul.dots li::marker { color: var(--faint); }
    .rec { border-top: 1px solid var(--line); padding-top: 10px; margin-top: 14px; break-inside: avoid; } .fh { margin: 22px 0 6px; padding-bottom: 8px; border-bottom: 1px solid var(--ink); break-after: avoid; } .fh .fb { margin-right: 10px; }
    .links { font-size: 7.8pt; color: var(--muted); } .links span { margin-right: 16px; display: inline-block; }
  </style></head><body>

  <section class="cover">
    <div class="brand"><span class="logo"><i></i><i></i><i></i></span><b>WebTestPilot</b><span class="q">QA 보고서</span>${dateM ? `<span class="date">${dateM[1]}년 ${Number(dateM[2])}월 ${Number(dateM[3])}일</span>` : ''}</div>
    <h1 class="site">${esc(r.title ?? host(r.startUrl))}</h1>
    <p class="url">${esc(r.startUrl)}</p>
    ${sh('1', '검사 범위', `${cost !== undefined ? `$${cost.toFixed(2)} ` : ''}${r.durationMs !== undefined ? `${Math.round(r.durationMs / 60000)}분 소요` : ''}`)}
    ${r.exploreStop ? `<p class="lead"><b>실행 검사 0개</b> <span class="muted">(페이지 종류 ${rep.coverage.templates.length}개, 도메인 ${domains.length}개)</span></p>
    <p class="small">탐색 종료: ${esc(r.exploreStop.stop)}${r.exploreStop.detail ? ` (${esc(r.exploreStop.detail)})` : ''}</p>` : `<p class="lead"><b>${pagesRun}곳 검사</b> <span class="muted">(페이지 종류 ${rep.coverage.templates.length}개, 도메인 ${domains.length}개)</span><span class="gap"></span><b>${esc(loginShort)}, 쓰기 ${policyWord(r.scope.writes)}</b> 상태로 ${viewportText}에서 검사</p>
    <p class="small">${rep.coverage.requirements.length ? `주어진 요구사항 ${rep.coverage.requirements.length}개를 먼저 계획하고 사이트를 탐색해 다른 기능도 검사했다.` : '요구사항 없이 사이트를 탐색해 기대 동작을 정했다.'} 검사 미완료 비율은 <b class="ink">${incompleteRate}%</b>다.${r.endReason === 'completed' ? '' : ' 일부 페이지 종류는 계획하지 못했다(부록 D).'}</p>`}

    ${sh('2', '유형별 버그 수')}
    <div class="counts">${TYPES.map(t => `<div class="cnt${bc[t] ? '' : ' zero'}"><p class="big">${bc[t]}</p><p>${dot(t)}<b>${BUG_TYPE_TEXT[t]}</b></p></div>`).join('')}
      <div class="cnt total"><p class="big">${bc.total}</p><p><b>합계</b></p><p class="small">고유 발견</p></div></div>
    <p class="small">수정할 버그 ${bc.total}건 · 확정 검사 ${rep.checkItems.confirmed}개 · 전체 검사 ${judgedTotal}개</p>
    <p class="small">${reviewLevels.map(level => `${LEVEL_TEXT[level]} <b>${rep.levels[level]}건</b>`).join(' · ')} · 검사 미완료 ${rep.levels.check_incomplete}개 · 통과 검사 ${rep.levels.passed}개</p>
    ${bc.byOrigin.length > 1 ? `<table class="lst"><tr><th>도메인</th><th class="c">총</th>${TYPES.map(t => `<th class="c">${BUG_TYPE_TEXT[t]}</th>`).join('')}</tr>${bc.byOrigin.map(o => `<tr><td>${esc(o.origin)}</td><td class="c"><b>${o.total}</b></td>${TYPES.map(t => `<td class="c">${nz(o[t])}</td>`).join('')}</tr>`).join('')}</table>` : ''}
    ${sh('3', '페이지별 버그 수')}${pagesTable()}
  </section>

  <section class="sec${findings.length ? ' next' : ''}">${sh('4', '수정할 버그', `고유 발견 <b>${bc.total}</b>건`)}${joined('bugs')}

  </section>
  <section class="sec${sections.some(s => s.review) ? ' next' : ''}">${sh('5', '확인할 사항', `<b>${reviewLevels.reduce((sum, level) => sum + rep.levels[level], 0)}</b>건`)}
    ${heldObservations.length ? '<p class="small">같은 결함인지 확실하지 않으면 버그와 관찰을 각각 집계한다.</p>' : ''}${joined('review')}</section>
  <section class="sec${rep.incomplete.items.length ? ' next' : ''}">${sh('6', '검사 미완료 · 사유 확인', `미완료 검사 <b>${rep.levels.check_incomplete}</b>개`)}
    <p class="small">전체 검사 ${judgedTotal}개 중 미완료 검사 ${rep.levels.check_incomplete}개(${incompleteRate}%) · 별도 행동·시작 기록 ${rep.incomplete.items.filter(x => !x.check).length}개</p>
    ${incompleteSummary()}<div class="screen-only">${incompleteByReason()}</div></section>
  <section class="ap sec next"><p class="kicker">부록</p><h2>A 오류 신호</h2>${joined('signals')}
    ${rep.actions.repeated.length ? `<h3 class="sub">같은 요소에서 반복된 행동 실패</h3><table class="lst">${rep.actions.repeated.map(x => `<tr><td>${esc(x.target)}</td><td>${x.failures}번</td></tr>`).join('')}</table>` : ''}</section>
  <section class="ap"><h2>B 화면 점검 기록과 개선 제안</h2>
    <p class="small">확정 점검 ${rep.uiDefects.length}건 · 개선 제안 ${rep.improvements.length + rep.visual.length}건 · 미확인 ${rep.auditUnconfirmed.length}건 (점검 위치와 시각 판단 기록)</p>
    ${omitted(rep.uiDefects.length, 0, '부록 B 화면 점검의 확정 위치 · 본문에는 발견 단위로 표시')}
    <div class="screen-only">${rep.uiDefects.length ? auditByPage(rep.uiDefects) : ''}</div>
    ${auditOverview(rep.improvements)}
    ${rep.visual.map(x => {
      const process = itemProcedure(x);
      return `<div class="card"><h3>${esc(x.title)}</h3><p>${esc(x.reason)}</p>${x.visual ? criteria(x) : ''}${row(process.label, process.html)}</div>`;
    }).join('')}
    ${rep.auditUnconfirmed.length ? `<h3 class="sub">확인하지 못한 점검 발견 <b>${rep.auditUnconfirmed.length}건</b></h3><p class="small">독립 재현의 동일 조건과 영향을 확인하지 못한 화면 점검 기록이다.</p>${auditOverview(rep.auditUnconfirmed)}` : ''}
    ${rep.auditErrors.length ? `<p class="small">점검하지 못한 페이지: ${rep.auditErrors.map(esc).join('; ')}</p>` : ''}</section>
  <section class="ap"><h2>C 탐색 중 관찰한 이상 <span class="light">${obsCount}건</span></h2>
    <p class="small">사이트를 탐색하며 적어 둔 참고 관찰이다.${heldObservations.length ? ` 이상 징후 검토 ${heldObservations.length}건의 증거와 발견 과정은 확인할 사항에 있다.` : ''}</p>
    ${restObs.length ? splitView(restObs.length, Math.min(2, restObs.length), '부록 C 탐색 중 관찰한 이상',
      obsByPage([...restObs].sort((a, b) => Number(b.kind === 'bug') - Number(a.kind === 'bug')).slice(0, 2)), obsByPage()) : '<p class="empty">없음</p>'}</section>
  <section class="ap"><h2>D 실행 정보</h2>
    ${kv([['실행 ID', esc(r.name)], ['허용 origin', r.origins.map(esc).join(', ')],
      ['모델', r.models ? `계획 ${esc(r.models.plan)}, 분류 ${esc(r.models.triage)}` : ''],
      ['탐색·확인 대화', r.conversations === undefined ? '기록 없음' : `${r.conversations}개`], ...costRows,
      ['판정 파일', r.exploreStop ? '실행 판정 없음' : `${esc(r.verdicts.file)} <span class="small">${r.verdicts.stage === 'done' ? '판정 완료' : `판정 미완료: ${esc(r.verdicts.stage)} 단계 — 임시 결과`}${r.verdicts.later.length ? `. 이후 재판정: ${r.verdicts.later.map(l => `${esc(l.file)} ${esc(l.stage)}`).join(', ')}` : ''}</span>`],
      ['AI 발견 제목', rep.headlines ? `${Object.keys(rep.headlines).length}개 사용${rep.headlinesRejected ? `, ${rep.headlinesRejected}개 버림(판정 데이터가 바뀌었거나 지문 형식이 다르거나 사실 대조 실패)` : ''}` : '']])}
    <h3 class="sub">검사 방식과 범위</h3>
    ${kv([['검사 방식', r.exploreStop ? '브라우저 탐색으로 관찰을 수집했다.' : rep.coverage.requirements.length ? `주어진 요구사항 ${rep.coverage.requirements.length}개를 먼저 계획하고, 사이트를 탐색해 찾은 다른 기능도 기대 동작을 정해 실제 브라우저로 실행했다.` : '요구사항 없이 사이트를 탐색해 기능을 찾고, 찾은 기능마다 기대 동작을 정해 실제 브라우저로 실행했다.'],
      ['범위', `도메인 ${domains.length}개, 페이지 종류 ${rep.coverage.templates.length}개(${r.endReason === 'completed' ? '발견한 종류를 모두 계획함' : `일부 계획 못 함 — ${r.incompleteReasons.map(esc).join('; ') || '사유 없음'}`}), 시나리오 실행 페이지 ${pagesRun}곳`],
      ['실행 경로', execPages.length ? splitView(execPages.length, 12, '부록 D 실행 경로',
        pageList(execPages, 12), pageList(execPages, execPages.length)) : '실행된 페이지 없음'],
      ['탐색 경로', rep.coverage.exploredUrls?.length ? splitView(rep.coverage.exploredUrls.length, 12, '부록 D 탐색 경로',
        pageList(rep.coverage.exploredUrls, 12), pageList(rep.coverage.exploredUrls, rep.coverage.exploredUrls.length)) : ''],
      ['쓰기 요청', `${esc(r.scope.writes.split(' — ')[0])}${tail(r.scope.writes) ? ` <span class="small">${esc(tail(r.scope.writes))}</span>` : ''}`],
      ['로그인', `${esc(loginShort)} <span class="small">${esc(tail(r.scope.login) || r.scope.login)}</span>`],
      ['화면 크기', viewportText], ['초기화', esc(r.scope.reset)], ['검사하지 않은 것', '터치 전용 동작, iframe과 shadow DOM 안, 앱 설정에 없는 로그인 이후 기능']])}
    <h3 class="sub">실행 수치</h3>
    ${kv([['시나리오', r.scenarios ? `${r.scenarios.planned}개 계획, ${r.scenarios.started}개 시작` : ''], ['행동', actionText(rep.actions)],
      ['검사 항목', `${judgedTotal}개 <span class="small">버그 확정 검사 ${rep.checkItems.confirmed}, 미완료 검사 ${rep.levels.check_incomplete}, 통과 검사 ${rep.levels.passed}</span>`],
      ['통과 내역', `${rep.passed.checks}개 <span class="small">${Object.entries(rep.passed.byClass).map(([k, n]) => `${esc(CLASS_TEXT[k] ?? k)} ${n}`).join(', ')}${rep.passed.records ? `. 뒤 검사의 기준값만 읽는 기록 ${rep.passed.records}개는 판정하지 않아 검사 항목에 넣지 않았다` : ''}</span>`],
      ['판정 집계', `요구사항 ${count(rep.system.requirement)}<br>자율 ${count(rep.system.autonomous)}<br>다른 페이지 실행 ${count(rep.system.variant)}<br>준비 확인 ${count(rep.system.preparation)}`],
      ['현재 규칙으로 다시 판정', `${rep.verdictChanges?.length ?? 0}건 바뀜${changeText ? ` (${changeText})` : ''}`],
      ['증거 수집 실패', `${rep.evidenceGaps.total}건`],
      ['새로 열린 탭', rep.newTabs.map(t => `${esc(t.scenario)} ${esc(t.after)} → ${esc(t.url)}`).join('<br>')],
      ['열지 못한 URL', rep.coverage.failedUrls.map(esc).join(', ')]])}
    <h3 class="sub">버그를 세고 나누는 기준</h3>
    ${kv([['세는 단위', '시나리오 판정과 화면 점검을 고유 발견으로 묶는다. 검사 항목 수는 실행 기록에서 센다.'],
      ['유형', '실행 기록과 점검 규칙으로 기능, 입력 검증, 라우팅, UI를 분류한다.']])}
    ${rep.coverage.requirements.length ? `<h3 class="sub">요구사항</h3><table class="lst"><tr><th>ID</th><th>계획</th><th>결과</th></tr>${rep.coverage.requirements.map(q => `<tr><td>${esc(q.id)}</td><td>${esc(q.plan)}</td><td>${Object.entries(q.classes).map(([k, n]) => `${esc(CLASS_TEXT[k] ?? k)} ${n}`).join(', ')}</td></tr>`).join('')}</table>` : ''}
    ${rep.coverage.unvisitedLinks.length ? `<h3 class="sub">방문하지 않은 링크 <b>${rep.coverage.unvisitedLinks.length}개</b></h3><p class="links">${rep.coverage.unvisitedLinks.map(u => `<span>${esc(host(u))}</span>`).join('')}</p>` : ''}</section>
  <section class="ap"><h2>E 영역별 결과</h2>
    <p class="small screen-only">영역은 본문 링크로 이어진 페이지 묶음이다(헤더, 메뉴, 푸터 링크는 빼고 셈). 개수는 페이지 종류별 시나리오 발견과 화면 점검 결과다.</p>
    ${omitted(rep.coverage.templates.length, 0, '부록 E 영역별 결과 · 페이지별 집계는 표지 3절')}
    <div class="screen-only">${areaTable()}</div>
    <p class="small">페이지별 발견 수는 표지의 3절에 있다.</p></section>
  </body></html>`;
}
/** 쓰기 범위 한 단어(허용·차단) */
const policyWord = (writes: string) => writes.split(' — ')[0];

const PRETENDARD = fileURLToPath(new URL('../assets/fonts/PretendardVariable.woff2', import.meta.url));

/**
 * report.json·report.html을 쓰고 PDF를 만든다. PDF가 실패해도 JSON·HTML은 남기고 실패 사유를 돌려준다(설계 OUT-4).
 * 같은 폴더에서 다시 부르면 저장된 결과로 보고서만 새로 만든다.
 */
export async function writeReport(dir: string, browser: Browser): Promise<{ report: Report; pdf?: string; pdfError?: string }> {
  const report = buildReport(dir);
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2));
  const html = renderHtml(report, dir);
  writeFileSync(join(dir, 'report.html'), html);
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load' });
    // PDF에만 디자인 글꼴(Pretendard, OFL, qa/assets/fonts)을 넣는다. report.html은 가볍게 두고 설치된 글꼴로 보인다. 파일이 없으면 다음 글꼴로 만든다.
    if (existsSync(PRETENDARD)) {
      await page.addStyleTag({ content: `@font-face { font-family: "Pretendard"; font-weight: 45 920; src: url(data:font/woff2;base64,${readFileSync(PRETENDARD).toString('base64')}) format("woff2"); }` });
      await page.evaluate(() => document.fonts.ready);
    }
    await page.pdf({ path: join(dir, 'report.pdf'), format: 'A4', printBackground: true, margin: { top: '18mm', bottom: '20mm', left: '19mm', right: '19mm' },
      displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: `<div style="width:100%;font-size:7px;color:#8c9198;padding:0 19mm;display:flex;justify-content:space-between;font-family:'Pretendard','Noto Sans KR','Malgun Gothic',sans-serif"><span>WebTestPilot | ${esc(report.run.name)}</span><span class="pageNumber"></span></div>` });
    return { report, pdf: join(dir, 'report.pdf') };
  } catch (e) {
    // 새 JSON·HTML과 예전 PDF가 같은 결과처럼 보이지 않게 예전 PDF를 지운다.
    rmSync(join(dir, 'report.pdf'), { force: true });
    return { report, pdfError: (e as Error).message.split('\n')[0] };
  } finally {
    await page.close();
  }
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) { console.error('사용법: node src/report.ts <실행 결과 폴더>'); process.exit(2); }
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const r = await writeReport(dir, browser);
    console.log(`report.json · report.html${r.pdf ? ' · report.pdf' : ` (PDF 실패: ${r.pdfError})`} → ${dir}`);
    const counts = Object.entries(r.report.levels).map(([level, n]) => `${SYSTEM_LEVEL_TEXT[level as SystemLevel]} ${n}`);
    console.log([...counts, `오류 신호 ${r.report.errorSignals.length}`].join(' · '));
  } finally { await browser.close(); }
}
