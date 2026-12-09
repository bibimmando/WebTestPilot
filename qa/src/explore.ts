// ① 탐색·계획. 모델은 ref로 페이지를 보고 행동하며, pin으로 대상을 고정한 뒤 submit_plan으로 계획을 낸다.
import { announce, emit, point, watch } from './live.ts';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, BrowserContext, Locator, Page } from 'playwright';
import type Anthropic from '@anthropic-ai/sdk';
import type { StorageState } from './login.ts';
import { ariaText, escapeRegExp, parseSnapshot, shapeChanged, toLocator, type AriaNode, type Target } from './browser.ts';
import { deniedLink, isHistoryKey, openContext, pressKey, snapshot, resolveRef, resolveGroup, resolveText, resolvePosition, settle, stableOnReload, DESKTOP, MOBILE, VIEWPORTS, type Policy, type Viewport } from './browser.ts';
import { autoFix, validate, validatePlan, shapeErrors, combineDraft, scenariosWithErrors, freeze, mergePlans, cloneScenarios, startTargetsElsewhere, READS, COMPARES, type Draft, type Observation, type ObservationBasis, type ObservationKind, type ObservationMeasurement, type ObservationOp, type ObservationStep, type Pinned, type Plan, type Question, type Requirement } from './plan.ts';
import { rulesText } from './rules.ts';
import { crawl, groupTemplates, pathOf, type SiteMap, type Template } from './sitemap.ts';
import { formKey, repeatedFormKeys, siteStructure, type SiteStructure } from './structure.ts';
import { reviewStructure } from './structure-ai.ts';
import { runAgent, type AgentResult, type Budget, type Send, type Tool, type ToolOutcome } from './agent.ts';
import { maskedScreenshot, maskGuidance, PASSWORD_NAME, passwordFields } from './screenshot.ts';
import { observationKind, RESOURCE_TEXT, resourceMonitor, resourceNote, scoredObservation, type ResourceClaim } from './resource-observation.ts';

// 규칙 목록은 대화마다 같으므로 시스템 프롬프트(대화 간 공통 캐시 앞부분)에 둔다. 첫 메시지에 두면 대화마다 캐시 쓰기 가격으로 다시 썼다(집터 11/29: 34개 대화).
export const SYSTEM = `${readFileSync(new URL('../prompts/explore.md', import.meta.url), 'utf8').trimEnd()}

## 일반 규칙 목록 (inferred 근거로 인용할 수 있는 규칙)

${rulesText()}`;
const CONFIRM_SYSTEM = SYSTEM.split('\n').filter(line => !line.includes('read_guide')).join('\n')
  + '\n확인 대화에서는 pin의 as 별칭만 같은 응답의 add_scenarios에서 쓸 수 있습니다. T 번호는 pin 결과를 보고 쓰세요.';
/** 기능 유형별 점검 안내(read_guide). "## 유형" 절마다 하나. 필요한 유형만 대화에 들어가게 시스템 프롬프트에 넣지 않는다 */
export const GUIDES: Record<string, string> = Object.fromEntries(readFileSync(new URL('../prompts/guides.md', import.meta.url), 'utf8')
  .split(/^## /m).slice(1).map(s => [s.slice(0, s.indexOf('\n')).trim(), s.slice(s.indexOf('\n') + 1).trim()]));
const SNAPSHOT_CHARS = 24_000;
// 행동 결과에 붙이는 바뀐 화면의 상한. 넘으면 깊이를 줄여 개요만 붙인다(화면이 통째로 바뀐 이동 등).
const AFTER_CHARS = 8_000;
// Playwright ai 모드 ref. 접두가 붙으면 f1e12 모양이다. e12만 찾으면 같은 화면 접기가 꺼진다(Maison 11/14: 접힌 줄 0).
const REF = String.raw`(?:f\d+)?e\d+`;
const ACTION_TIMEOUT = 5_000;
const ACTION_TARGET_TIMEOUT = 300;
const SETTLE_TIMEOUT = 3_000;
const MAX_QUESTIONS = 5;
const MAX_START_CHECKS = 20;
// 정체 종료(설계 5장 2단계): 화면이 바뀌지 않는 행동이 이어지면 먼저 제출을 재촉하고, 더 이어지면 대화를 끝낸다.
// 비활성 버튼·이미 선택된 탭처럼 변화 없는 행동도 정상 검사라 몇 번은 허용한다. shortcut: 값은 실측 전 임시값이다.
const STALL_WARN = 5;
const STALL_END = 8;

/**
 * conversations: 발견한 모든 템플릿의 상태(계획함 · 계획 없이 끝남 · 시도 안 함과 사유). complete = 모든 템플릿을 계획함.
 * exploredUrls: AI 탐색 중 실제로 머문 URL(사이트 지도에 없던 페이지 포함).
 */
export type ExploreResult = AgentResult & { plan?: Plan; blocked: string[]; violations: string[]; sitemap?: SiteMap; complete: boolean;
  observations: Observation[];
  exploredUrls: string[];
  /** templates: 묶음 대화(--sessions cluster)가 맡은 페이지 종류 전부. 없으면 template 하나 */
  /** confirm: 관찰 확인 대화면 다시 본 관찰 수 */
  conversations: ({ template: string; conversationId?: string; templates?: string[]; cluster?: string; confirm?: number; url: string; stop: AgentResult['stop'] | 'not_attempted'; detail?: string; turns: number; planned: boolean;
    confirmationScenarios?: string[];
    confirmationObservationIds?: string[];
    /** 이 대화에 준 턴 상한과 등급(turnTier) */
    maxTurns?: number; tier?: TurnTier; usage?: AgentResult['usage'] } & Partial<Log>)[] };

/**
 * 대화의 도구 기록(사후 분석용, 판정·계획에 쓰지 않음). tools: "턴:도구"(오류면 끝에 !), rejections: 계획 제출이 거부된 문구(턴, 앞 600자).
 * 턴별 도구 기록이 GUI 이벤트에만 남아 낭비 턴(거부 뒤 다시 제출, pin만 한 턴)을 CLI 실행에서 셀 수 없었다(11/30).
 */
export type Log = { tools: string[]; rejections: string[] };
/**
 * pin을 이어지는 행동과 같은 응답에서 부르게 했으므로(pin만 하는 턴이 19%, Maison 11/28), 같은 응답의 pin이 실패하면 뒤따르는 화면 바꾸는 행동은 하지 않는다.
 * 행동이 먼저 일어나면 고정하지 못한 요소의 화면을 떠나 되돌아가는 행동이 더 든다. 응답 경계는 ctx의 남은 턴 수로 안다(MCP처럼 ctx가 없으면 막지 않는다).
 */
const CHANGES_PAGE: ReadonlySet<string> = new Set<ObservationOp>(['click', 'fill', 'select', 'check', 'press', 'navigate', 'restart', 'viewport']);
const PASSWORD_MASK = '••••';
const NON_TEXT_KEY = /^(?:(?:Alt|Control|ControlOrMeta|Meta|Shift)\+)*(?:Enter|Tab|Escape|Backspace|Delete|Arrow(?:Left|Right|Up|Down)|Home|End|PageUp|PageDown|BrowserBack|BrowserForward)$/;

const indentOf = (line: string) => line.length - line.trimStart().length;
const FIELD_LINE = /^(\s*- ([\w-]+)(?: "((?:\\.|[^"\\])*)")?((?: \[[^\]]*\])*))(?::(.*))?$/;

/** 저장된 트리에도 적용할 수 있도록 이름으로 가리고, 현재 화면에서는 실제 비밀번호 칸의 ref도 사용한다. */
export function maskPasswordLines(lines: string[], refs?: ReadonlySet<string>): string[] {
  const masked: string[] = [];
  let fieldIndent = Infinity;
  for (const line of lines) {
    const indent = indentOf(line);
    if (fieldIndent < indent) continue;
    fieldIndent = Infinity;
    const field = line.match(FIELD_LINE);
    const ref = field?.[4].match(/\[ref=([^\]]+)\]/)?.[1];
    if (field && (field[2] === 'password' || (/^(textbox|searchbox)$/.test(field[2]) && PASSWORD_NAME.test(field[3] ?? '')) || (ref && refs?.has(ref)))) {
      fieldIndent = indent;
      masked.push(field[5]?.trim() ? `${field[1]}: ${PASSWORD_MASK}` : field[1]);
    } else masked.push(line);
  }
  return masked;
}

async function exploreSnapshot(page: Page, ref?: string, depth?: number) {
  const raw = await snapshot(page, ref, depth);
  const lines = raw.split('\n');
  const refs = new Set<string>();
  const privateFields = (await Promise.all(page.frames().map(frame => passwordFields(frame).count()))).some(Boolean);
  // 실제 password 칸도 ARIA 역할이 바뀔 수 있다. 두 번째 snapshot을 찍지 않고 해당 ref의 DOM 속성으로 확인한다.
  const values = await Promise.all(lines.map(async line => {
    const box = line.match(FIELD_LINE);
    if (!box?.[5]?.trim()) return '';
    const fieldRef = box[4].match(/\[ref=([^\]]+)\]/)?.[1];
    const named = (box[2] === 'textbox' || box[2] === 'searchbox') && PASSWORD_NAME.test(box[3] ?? '');
    const secret = named || (privateFields && fieldRef && await page.getByRef(fieldRef).evaluate(el => [
      el instanceof HTMLInputElement ? el.type : '', el.getAttribute('placeholder'), el.getAttribute('title'),
    ], undefined, { timeout: ACTION_TIMEOUT }).then(([type, placeholder, title]) => type === 'password'
      || PASSWORD_NAME.test(placeholder ?? '') || PASSWORD_NAME.test(title ?? ''), () => true));
    if (!secret) return '';
    if (fieldRef) refs.add(fieldRef);
    const value = box[5].trim();
    if (value.startsWith('"')) try { return JSON.parse(value) as string; } catch { /* 인용부호도 입력값의 일부일 수 있다. */ }
    return value;
  }));
  return { raw, lines: maskPasswordLines(lines, refs), values: values.filter(Boolean) };
}

function quoteExcerpt(lines: string[], quote: string, norm: (value: string) => string): string | undefined {
  const at = lines.findIndex(line => norm(line).includes(quote));
  if (at < 0) return undefined;
  const line = norm(lines[at]);
  const original = lines[at].trim();
  // 긴 본문을 잘라도 인용을 담은 요소의 역할과 이름은 남긴다.
  const node = original.match(FIELD_LINE);
  const prefix = node?.[5] && norm(node[5]).includes(quote) && node[1].length + quote.length + 2 <= 400
    ? `${node[1]}: ` : '';
  const body = prefix ? norm(node![5]) : line;
  const room = 400 - prefix.length;
  const start = Math.max(0, body.indexOf(quote) - Math.floor(Math.max(0, room - quote.length) / 2));
  let excerpt = original.length <= 400 ? original : prefix + body.slice(start, start + room);
  let indent = indentOf(lines[at]), parents = 0;
  for (let i = at - 1; i >= 0 && parents < 2; i--) {
    const parent = lines[i].trim();
    if (!parent || indentOf(lines[i]) >= indent) continue;
    if (parent.length + 1 + excerpt.length > 400) break;
    excerpt = `${parent}\n${excerpt}`;
    indent = indentOf(lines[i]);
    parents++;
  }
  return excerpt;
}
/** recent: 이 응답에서 고정한 대상의 결과 첫 줄("T51 = {...}"). 같은 응답의 제출이 ID를 짐작해 거부되면 실제 ID를 알려 주는 데 쓴다. */
const SUBMIT_TOOLS = new Set(['add_scenarios', 'submit_plan', 'report_issue']);
function pinFirst(tools: Tool[], recent: string[], steps: ObservationStep[]): Tool[] {
  // 응답이 바뀌면(남은 턴 수가 달라지면) 실패 표시를 지운다. 턴 연장 뒤 같은 남은 턴 수가 다시 와도 앞 응답의 실패가 남지 않는다.
  let turn: number | undefined, failed = false;
  return tools.map(t => ({ ...t, run: async (input, ctx) => {
    if (ctx && ctx.turnsLeft !== turn) { turn = ctx.turnsLeft; failed = false; recent.length = 0; }
    if (ctx && failed && (CHANGES_PAGE.has(t.def.name) || t.def.name === 'replay_report')) {
      if (CHANGES_PAGE.has(t.def.name)) steps.push({ op: t.def.name as ObservationOp, uncertain: true });
      return { text: '같은 응답의 앞선 pin이 실패해 이 행동은 하지 않았습니다. pin을 고친 뒤 다시 부르세요.', isError: true };
    }
    // 도구 실패는 오류 결과로도, 예외(runTool이 "도구 오류"로 바꿈)로도 온다.
    const r = await t.run(input, ctx).catch(e => { if (ctx && t.def.name === 'pin') failed = true; throw e; });
    if (ctx && t.def.name === 'pin' && r.isError) failed = true;
    else if (ctx && t.def.name === 'pin') recent.push(r.text.split('\n')[0].slice(0, 100));
    return r;
  } }));
}
function logged(log: Log, tools: Tool[]): Tool[] {
  return tools.map(t => ({ ...t, run: async (input, ctx) => {
    const turn = ctx ? ctx.maxTurns - ctx.turnsLeft : 0;
    const r = await t.run(input, ctx).catch(e => { log.tools.push(`${turn}:${t.def.name}!`); throw e; });
    log.tools.push(`${turn}:${t.def.name}${r.isError ? '!' : ''}`);
    if (r.isError && /^(add_scenarios|submit_plan)$/.test(t.def.name)) {
      const at = r.text.indexOf('계획을 고쳐서 다시 제출하세요');
      log.rejections.push(`${turn}:${t.def.name} ${r.text.slice(Math.max(0, at)).slice(0, 600)}`);
    }
    return r;
  } }));
}

export type TurnTier = 'simple' | 'normal' | 'complex';
/**
 * 페이지 종류의 탐색 턴 상한. 모델은 주어진 턴을 끝까지 쓰고 안내가 나오면 정리하므로(집터·Maison 11/16: 첫 제출이 21턴인 대화 15/21·10/11),
 * 상한이 곧 탐색 깊이다. 조작할 것이 거의 없는 화면(약관·소개)은 짧게, 입력칸이 많거나 표와 조작이 함께 있는 화면은 길게 준다
 * (집터 11/16: 발견 8건 중 6건이 16턴 이후에 계획한 시나리오, 폼·링크·버튼 없는 약관·소개 5개에 약 $2.9·발견 0).
 * 크롤 정보가 없거나 수집에 실패한 종류는 기본값이다(0개로 보고 줄이지 않는다). 대표로 방문한 페이지들 중 가장 큰 값을 본다.
 * shortcut: 기준(입력칸 5개, 조작 2개)은 집터·Maison 두 개발 앱에서 정한 값이다. 다른 앱 비교에서 단순 화면의 발견이 빠지면 기준을 고친다.
 */
export function turnTier(map: SiteMap, template: Template, base: number): { tier: TurnTier; maxTurns: number } {
  const infos = template.pages.map(p => map.structure?.[p]).filter((x): x is NonNullable<typeof x> => !!x && !!x.shape && x.controls !== undefined);
  if (!infos.length) return { tier: 'normal', maxTurns: base };
  const fields = Math.max(...infos.map(i => i.forms.filter(f => !f.layout).reduce((n, f) => n + f.fields.length, 0)));
  const forms = Math.max(...infos.map(i => i.forms.filter(f => !f.layout).length));
  const controls = Math.max(...infos.map(i => i.controls ?? 0));
  const table = infos.some(i => /table:1/.test(i.shape));
  const links = Math.max(...infos.map(i => i.links.filter(l => !l.layout).length));
  // 이 페이지만 부르는 데이터 요청(여러 페이지가 함께 부르는 요청 제외)이 있으면 상태를 보여 주는 화면이다. 비어 있는 장바구니·메시지함도
  // 다른 화면에서 상태를 만들어 와 확인해야 하므로 짧게 주지 않는다(Maison 11/16: 비로그인 장바구니·위시리스트가 조작 0으로 보임).
  const all = Object.values(map.structure ?? {});
  const common = (k: string) => all.filter(s => s.api.includes(k)).length >= Math.max(2, all.length * 0.6);
  const ownApi = infos.some(i => i.api.some(k => k.startsWith('GET ') && !common(k)));
  // form 밖 입력이 layout으로 묶여도 화면 골격에 입력칸이 많으면, 여러 페이지에서 반복된 폼만 빼고 다시 센다.
  const large = map.visited.length >= 3 ? infos.filter(i => i.shape.split(' ').includes('field:5+')) : [];
  const repeated = large.length ? repeatedFormKeys(map.structure ?? {}, [...new Set(map.visited)]) : undefined;
  const manyOwnFields = repeated && large.some(i => i.forms.filter(f => !repeated.has(formKey(f))).reduce((n, f) => n + f.fields.length, 0) >= 5);
  // 본문 링크가 하나라도 있으면 줄이지 않는다. 빈 장바구니·위시리스트처럼 안내 링크 하나만 있는 빈 상태 화면은 상태를 만들어 와 확인해야 한다
  // (Maison 11/16: 비로그인 장바구니·위시리스트는 데이터를 브라우저에 두어 전용 요청도 없다).
  if (!manyOwnFields && fields === 0 && controls <= 2 && !table && links === 0 && !ownApi) return { tier: 'simple', maxTurns: Math.min(10, base) };
  if (manyOwnFields || fields >= 5 || forms >= 2 || (table && fields + controls >= 3)) return { tier: 'complex', maxTurns: Math.round(base * 1.2) };
  return { tier: 'normal', maxTurns: base };
}
/** 템플릿별 대화가 함께 쓰는 번호·기록. 도구는 대화마다 새로 만들어 이전 대화의 대상·인용·행동 상태가 새지 않게 한다. */
/** 대화가 계획 제출 없이 끝났을 때 쓸 계획: make = 한 번 더 묻기 때 통과한 계획, partial = 거부된 제출에서 받아 둔 시나리오 */
/** status: 매 턴 도구 결과 뒤에 붙일 진행 현황(받아 둔 시나리오·보고한 이상·시나리오 없는 기능·다음 할 일) */
/** pending: 아직 남은 일(시나리오 없는 기능·적어 둔 다음 할 일) 요약. 없으면 undefined. 턴 연장 여부를 정한다 */
export type Held = { make?: () => Plan; ids?: string[]; partial?: () => Plan | undefined; status?: (ctx: { turnsLeft: number; maxTurns: number }) => string | undefined;
  pending?: () => string | undefined;
  /** 대화별 즉시 보고와 계획에 남긴 관찰. */
  issues?: Observation[];
  observations?: Observation[] };

/** 검사 깊이 종류. 하네스가 계획 형식에서 기계적으로 센다(사이트 무관) */
const BOUNDARY_RULES = new Set(['required-input', 'invalid-input-feedback', 'quantity-bounds']);
const ELSEWHERE_RULES = new Set(['effect-shown-elsewhere', 'state-persists']);
export const DEPTH = ['정상', '경계·오류', '앞뒤 일치', '다른 화면'] as const;
/** 기능(F#·R#)별로 받아 둔 시나리오에 어떤 깊이의 검사가 있는지 */
export function depthOf(draft: Draft, pinned: Map<string, Pinned>): Map<string, Set<(typeof DEPTH)[number]>> {
  const out = new Map<string, Set<(typeof DEPTH)[number]>>();
  const path = (u: string) => { try { return new URL(u).pathname; } catch { return u; } };
  for (const s of draft.scenarios) {
    const kinds = new Set<(typeof DEPTH)[number]>();
    for (const c of s.checks) {
      const afterAction = c.after !== 'start';
      if (afterAction) kinds.add('정상');
      if (c.source?.rule && BOUNDARY_RULES.has(c.source.rule)) kinds.add('경계·오류');
      if (c.expected_from) kinds.add('앞뒤 일치');
      const at = c.target ? pinned.get(c.target)?.url : undefined;
      if (afterAction && ((c.source?.rule && ELSEWHERE_RULES.has(c.source.rule)) || (at && path(at) !== path(s.start.url)))) kinds.add('다른 화면');
    }
    for (const f of s.covers) out.set(f, new Set([...(out.get(f) ?? []), ...kinds]));
  }
  return out;
}
/** "F3(정상만)"처럼 깊이 검사(경계·앞뒤 일치·다른 화면)가 하나도 없는 기능 */
function shallow(depth: Map<string, Set<string>>, only?: Set<string>): string[] {
  return [...depth].filter(([f, k]) => (!only || only.has(f)) && !['경계·오류', '앞뒤 일치', '다른 화면'].some(x => k.has(x)))
    .map(([f, k]) => `${f}(${k.size ? [...k].join('·') + '만' : '행동 뒤 검사 없음'})`);
}
export type Part = { taken: Set<string>; next: { T: number; Q: number }; questions: Question[]; urls: Set<string> };
/** reviewEarly: 턴의 절반도 쓰지 않고 통과한 계획에 한 번 "더 볼 것"을 묻는다(A/B로 효과를 확인하기 전까지 기본 끔) */
/** storageState: 대화가 시작하는 브라우저 상태(로그인). restart 도구가 이 상태로 되돌린다 */
/** serverReset: 실행 전에 등록된 초기화로 서버 데이터를 처음 상태로 되돌린다(탐색 중 만든 데이터는 실행 때 없다) */
/** outDir: 실행 폴더. report_issue 스크린샷을 explore-shots/에 둔다(없으면 스크린샷 없이 남긴다) */
type Task = { policy: Policy; startUrl: string; requirements: Requirement[]; reviewEarly?: boolean; storageState?: StorageState; serverReset?: boolean; outDir?: string };
/** 템플릿별 대화의 범위: 사이트 지도 요약, 이번 템플릿, 이어 쓸 ID 번호 */
/** retry: 같은 템플릿의 앞선 대화가 턴 한도로 계획 없이 끝났을 때 그 대화의 턴 수 */
/** group: 묶음 대화가 함께 맡은 페이지 종류(첫째가 template)와 각 종류의 구조 요약 줄 */
/** confirm: 관찰 확인 대화 — 다시 볼 관찰과 이 종류에서 이미 계획한 시나리오 제목 */
export type Scope = { map: SiteMap; template: Template; url: string; nextScenario: number; nextFeature: number; retry?: number; group?: { templates: Template[]; lines: string[]; previous?: string[] };
  confirm?: { observations: Observation[]; planned: string[] } };

type Confirmation = NonNullable<Scope['confirm']>;

/** 보고마다 재생 1턴과 pin·검사 추가 및 보완 4턴, 마지막 제출·여유 4턴을 잡고 14~24턴으로 제한한다(12/9 Maison s18·css s14에서 10턴 한도로 끝나 계획을 못 낸 대화가 있었다). */
export function confirmationTurns(notes: number): number {
  return Math.min(24, Math.max(14, 5 * notes + 4));
}

type MeasurementInput = Pick<ObservationMeasurement, 'read' | 'op'> &
  { targetRef?: string | null; position?: boolean; group?: boolean; expected?: string | null; offset?: number | null; pick?: string | null; unit?: string | null;
    reference?: { pin: string; read: ObservationMeasurement['read']; when: 'earlier' | 'same' } | null };
const observationKey = (x: Observation) => x.observationId ?? JSON.stringify([x.page, x.note, x.resource?.url, x.resource?.status]);


/**
 * 사이트 지도를 만든 뒤 템플릿마다 새 대화로 탐색·계획하고, 계획을 하나로 합친다(설계 5장 1·2단계, M3 2차).
 * 대상(T#)·질문(Q#)·정책 위반은 대화 사이에 공유하고 S#·F#는 이어 쓴다(동시 실행이면 대화마다 번호 구간). 템플릿이 하나면 대화 하나다.
 * concurrency: 동시에 여는 템플릿 대화 수(기본 1). 대화끼리 브라우저 상태를 공유하지 않으므로 흐름은 한 대화 안에서 끝난다.
 * shortcut: 템플릿마다 대표 페이지 하나만 탐색한다(기준 실행). 같은 템플릿 다른 페이지 실행(C4)은 팀 확인 뒤.
 */
export async function explore(o: Task & { browser: Browser; send: Send; model: string; budget: Budget; maxTurns: number;
  maxPages?: number; maxTemplates?: number; turnsPerTemplate?: number; pagesPerTemplate?: number; concurrency?: number;
  /** 대화 단위: template = 페이지 종류마다(기본), cluster = 사이트 구조의 묶음마다 */
  sessions?: 'template' | 'cluster';
  /** 이 모델로 사이트 구조 AI 검토(애매한 종류 묶기·중심 노드)를 한다. 없으면 규칙 결과만 쓴다 */
  structureModel?: string;
  /** 이만큼은 분류·재현 몫으로 남기고, 남은 예산이 이보다 적으면 새 대화를 시작하지 않는다 */
  keepUsd?: number;
  /** 이 시각(epoch ms)이 지나면 새 대화를 시작하지 않는다. 진행 중인 대화는 끝까지 둔다 */
  deadline?: number;
  /** 로그인 상태(login.ts). 사이트 지도와 모든 탐색 대화가 이 상태로 시작한다 */
  storageState?: StorageState;
  /** 탐색·계획 대화의 effort(기본은 agent.ts의 medium) */
  effort?: 'low' | 'medium' | 'high';
  /** 페이지 종류마다 같은 턴 상한(turnsPerTemplate)을 준다. 기본은 화면 규모에 따라 나눈다(turnTier). 비교 실행용 */
  fixedTurns?: boolean;
  /** true면 상한에 다다른 대화에 할 일이 남았을 때 한 번 턴을 늘린다(cli 기본 켬) */
  extendTurns?: boolean;
  /** true면 페이지 종류마다 기본 화면 판정(autoVisual)을 넣는다(cli 기본 켬) */
  autoVisual?: boolean;
  /** true면 버그 후보 관찰을 확인하는 대화를 연다(cli 기본 켬) */
  confirmObservations?: boolean;
  /** 탐색·확인 대화를 돌릴 함수. 기본은 API 루프(runAgent). 개발용 구독 CLI는 claude-cli.ts의 cliConversation */
  agent?: typeof runAgent;
  /** 관찰 분류에 쓸 모델(분류 모델). 없으면 관찰 확인을 하지 않는다 */
  observationModel?: string }): Promise<ExploreResult> {
  assertStartAllowed(o);
  // 탐색하는 동안에는 분류·재현 몫을 예약 하한으로 걸어, 진행 중인 대화도 그 몫을 쓰지 못하게 한다.
  const floor = o.budget.floorUsd;
  // 이미 걸린 하한보다 낮게 덮지 않는다(같은 장부를 쓰는 다른 단계의 하한을 지킨다).
  o.budget.floorUsd = Math.max(floor, o.keepUsd ?? 0);
  try { return await exploreSite(o); } finally { o.budget.floorUsd = floor; }
}

async function exploreSite(o: Parameters<typeof explore>[0]): Promise<ExploreResult> {
  // 사이트 지도는 쓰기 허용과 상관없이 읽기 전용으로 모은다. 페이지를 여는 것만으로 스크립트가 쓰기 요청을 보낼 수 있다.
  const reader = await openContext(o.browser, { ...o.policy, allowWrites: false }, undefined, o.storageState);
  let map: SiteMap;
  try {
    const first = await reader.context.newPage();
    await watch(first, 'sitemap');
    map = await crawl(first, o.startUrl, o.policy, { maxPages: o.maxPages ?? 30, perTemplate: 2, timeoutMs: SETTLE_TIMEOUT, audit: true, auditDir: o.outDir });
  } finally {
    await reader.context.close();
  }
  // 구조 AI 검토는 대화 시작 전에 한 번 한다(사이트 지도 요약만 보내고 사이트를 다시 열지 않는다). 실패하면 규칙 결과를 그대로 쓴다.
  if (o.structureModel) map = await reviewStructure({ map, startUrl: new URL(o.startUrl).href, send: o.send, model: o.structureModel, budget: o.budget });
  // 로그인해서 모으면 로그인 화면·가입·비밀번호 찾기처럼 로그인하지 않았을 때만 열리는 페이지를 놓친다(로그인하면 다른 곳으로 보냄).
  // 로그인하지 않은 상태로도 가볍게 모아, 로그인 상태에서 보지 못한 페이지 종류만 더한다. 이 종류는 로그인하지 않은 대화로 탐색하고 실행한다.
  // 구조 검토 뒤에 더해 검토가 로그인 종류와 섞어 묶지 않게 한다.
  if (o.storageState) map = await withAnonPages(o, map);
  const blocked = [...reader.blocked];
  // 앱 API가 형제 하위 도메인(api.example.com)에 있으면 정책이 막아 목록·상세가 비어 보인다. 권한은 넓히지 않고 사람에게 알린다.
  // shortcut: 상위 도메인을 끝 두 조각으로 어림한다(co.kr·github.io 같은 공용 접미사는 구분하지 않아 경고가 더 나올 수 있다).
  const site = (h: string) => h.split('.').slice(-2).join('.');
  const sibling = [...new Set(blocked.map(b => { try { return new URL(b.split(' ')[1]).origin; } catch { return ''; } }))]
    .filter(x => x && !o.policy.origins.includes(x) && site(new URL(x).hostname) === site(new URL(o.startUrl).hostname));
  if (sibling.length) console.warn(`경고: 같은 사이트의 다른 origin 요청을 정책이 막았습니다(${sibling.join(', ')}). 앱 API라면 화면이 비어 보일 수 있습니다. 허용하려면 --origins ${[...o.policy.origins, ...sibling].join(',')}`);
  const violations = reader.violations.map(v => `사이트 지도 수집 중 ${v}`);
  {
    const startKey = map.templates.find(t => t.pages.includes(new URL(o.startUrl).href))?.key;
    const ordered = templateOrder(map, o.startUrl);
    // 묶음 모드: 사이트 구조의 묶음(중심 노드와 그 아래 종류)마다 종류별 대화를 차례로 연다(묶음끼리는 동시에). 맡는 종류 수 합은 maxTemplates 이하.
    const structure = o.sessions === 'cluster' ? siteStructure(map, new URL(o.startUrl).href) : undefined;
    const groups = structure ? clusterGroups(structure, ordered, o.maxTemplates ?? 8) : undefined;
    const templates = groups ? groups.flat() : ordered.slice(0, o.maxTemplates ?? 8);
    const single = groups ? templates.length <= 1 : templates.length <= 1;
    const concurrency = single ? 1 : Math.max(1, o.concurrency ?? 1);
    const part: Part = { taken: new Set(), next: { T: 1, Q: 1 }, questions: [], urls: new Set() };
    /** confirm: 확인 대화가 다시 볼 버그 후보 관찰 메모(이 종류에서 나온 것) */
    type Job = { template: Template; group?: Template[]; retryOf?: number; confirm?: Confirmation };
    type Done = { job: Job; url: string; result: AgentResult; limit?: ReturnType<typeof turnTier>; log?: Log; observations?: Observation[]; issues?: Observation[]; id?: string };
    const done: Done[] = [];
    let stopped: string | undefined;
    let started = 0;
    const converse = async (job: Job, previous: string[] = []): Promise<Done> => {
      const { template } = job;
      const index = started++;
      const id = `D${index + 1}`;
      const url = template.key === startKey ? o.startUrl : map.visited.find(v => template.pages.includes(v)) ?? template.pages[0];
      // 대화마다 새 브라우저 상태(쿠키·저장소 없음)로 시작한다. 실행도 시나리오마다 빈 상태에서 시작하므로,
      // 앞 대화에서 담은 장바구니·위시리스트를 보고 계획하면 실행에서 시작 조건이 맞지 않는다(Maison 실측 2026-10-16).
      // 정책 위반 목록은 모든 대화가 함께 쓴다. 사이트 지도 수집과 지금까지(동시에 도는 대화 포함)의 위반이 계획 제출을 막는다.
      // 로그인하지 않았을 때만 열리는 종류(anon)는 로그인 상태 없이 탐색하고, 그 시나리오도 로그인 없이 실행한다(auth: anon).
      const state = template.anon ? undefined : o.storageState;
      const anonPlan = (p: unknown) => { if (template.anon && p) for (const s of (p as Plan).scenarios) s.auth = 'anon'; };
      const guarded = await openContext(o.browser, o.policy, violations, state);
      // 대화가 어떻게 끝났는지(진행 표시용). 계획 없이 끝나면 비어 있다.
      let outcome: { stop?: string; scenarios?: { id: string; title: string }[] } = {};
      try {
        const page = await guarded.context.newPage();
        resourceMonitor(page);
        emit({ type: 'conversation', id: template.key, url, state: 'start', index, total: jobs.length, retry: job.retryOf !== undefined });
        await watch(page, template.key);
        const steps: ObservationStep[] = [];
        // 행동 기록이 있는 확인 대화에서는 재생이 시작 URL을 연다. 페이지를 두 번 열어 초기화 요청이 중복되는 것을 막는다.
        if (!job.confirm?.observations.some(x => x.evidence?.steps?.length)) {
          try {
            const startViewport = page.viewportSize();
            await page.goto(url);
            steps.push({ op: 'navigate', url: page.url(), ...(url === page.url() ? {} : { requestedUrl: url }), ...(startViewport ? { startViewport } : {}) });
            part.urls.add(page.url());
          } catch {
            steps.push({ op: 'navigate', uncertain: true });
          }
        }
        // 동시에 시작한 대화는 S#·F#를 앞 대화의 제출 전에 정하므로, 대화마다 100개씩 번호 구간을 나눈다.
        // 구간을 넘는 ID는 제출에서 거부한다(완료 순서에 따라 어느 대화가 거부될지 달라지지 않게).
        const next = (prefix: string) => concurrency > 1 ? index * 100 + 1
          : Math.max(0, ...[...part.taken].filter(id => id.startsWith(prefix)).map(id => Number(id.slice(1)))) + 1;
        const held: Held = {};
        const log: Log = { tools: [], rejections: [] };
        const tools = announce(logged(log, exploreTools(page, { ...o, storageState: state }, violations, single ? undefined : part, concurrency > 1 ? [index * 100 + 1, index * 100 + 100] : undefined, held, steps, u => part.urls.add(u),
          { id, confirm: job.confirm, blocked: guarded.blocked })), template.key, page);
        const retry = job.retryOf === undefined ? undefined : done[job.retryOf].result.turns.length;
        const group = job.group && job.group.length > 1 ? { templates: job.group, lines: groupLines(structure!, job.group, map), previous } : undefined;
        const user = taskMessage(o, single ? undefined : { map, template, url, nextScenario: next('S'), nextFeature: next('F'), retry, ...(group ? { group } : {}), ...(job.confirm ? { confirm: job.confirm } : {}) });
        const base = o.turnsPerTemplate ?? 20;
        const limit = job.confirm ? { tier: 'normal' as const, maxTurns: confirmationTurns(job.confirm.observations.length) }
          : single ? { tier: 'normal' as const, maxTurns: o.maxTurns } : o.fixedTurns ? { tier: 'normal' as const, maxTurns: base } : turnTier(map, template, base);
        // 턴 연장: 상한에 다다랐을 때 할 일이 남아 있으면 한 번 상한의 40%를 더 준다. 예산이 분류 몫 + $1보다 적으면 늘리지 않는다.
        const extend = o.extendTurns !== true || job.confirm ? undefined : () => {
          const why = held.pending?.();
          const free = o.budget.remainingUsd - (o.keepUsd ?? 0);
          return why && free >= 1 && !(o.deadline !== undefined && Date.now() > o.deadline) ? { turns: Math.max(4, Math.round(limit.maxTurns * 0.4)), why } : undefined;
        };
        const system = job.confirm ? CONFIRM_SYSTEM : SYSTEM;
        const result = await (o.agent ?? runAgent)({ send: o.send, model: o.model, system, tools, user, budget: o.budget, ...(o.effort ? { effort: o.effort } : {}),
          maxTurns: limit.maxTurns, status: held.status, ...(extend ? { extend } : {}) });
        if (result.stop === 'budget') stopped = '예산 소진';
        const collected = { id, observations: held.observations, issues: held.issues };
        // "한 번 더 묻기" 뒤 다시 제출하지 않고 끝났으면 그때 통과한 계획을 쓴다(이메일 사이트 11/3: 통과한 계획이 버려짐).
        if (!result.result) {
          const kept = held.make?.(), partial = kept ? undefined : held.partial?.();
          const plan = kept ?? partial;
          if (plan) {
            anonPlan(plan);
            for (const id of [...plan.scenarios.map(s => s.id), ...plan.features.map(f => f.id)]) part.taken.add(id);
            // 한 번 더 묻기 뒤 도구 없이 끝내는 것이 확정 방법이다(같은 계획을 다시 보내는 출력·턴을 쓰지 않게, 11/30).
            const confirmed = !!kept && result.stop === 'no_submit';
            return { job, url, limit, log, ...collected, result: { ...result, ...(confirmed ? { stop: 'done' as const } : {}), result: plan, detail: kept ? `${result.stop}: 한 번 더 묻기 뒤 다시 제출하지 않아 앞서 통과한 계획을 씀`
              : `${result.stop}${result.detail ? ` (${result.detail})` : ''}: 계획을 마치지 못해 받아 둔 시나리오 ${plan.scenarios.map(s => s.id).join(', ')}만 씀` } };
          }
        }
        anonPlan(result.result);
        outcome = { stop: result.stop, scenarios: ((result.result as Plan | undefined)?.scenarios ?? []).map(s => ({ id: s.id, title: s.title })) };
        return { job, url, limit, log, result, ...collected };
      } finally {
        emit({ type: 'conversation', id: template.key, url, state: 'end', ...outcome });
        blocked.push(...guarded.blocked);
        await guarded.context.close();
      }
    };
    // 큐를 동시에 concurrency개씩 비운다. 큐 한 칸은 차례로 돌릴 대화 묶음이다(종류 모드는 대화 하나, 묶음 모드는 묶음 안 종류들).
    // 묶음 하나를 대화 하나가 맡게 했더니 대화가 44턴까지 길어져 매 턴 다시 읽는 앞 내용이 커지고, 남은 묶음이 예약 한도로 시작조차 못 했다
    // (Maison A/B 11/13: 묶음 4개 중 2개만 계획). 그래서 묶음 안에서는 종류마다 짧은 대화를 차례로 열고, 묶음 구조와 앞 대화의 시나리오 제목만 넘긴다.
    const drain = async (queue: Job[][]) => {
      const worker = async () => {
        for (let batch = queue.shift(); batch; batch = queue.shift()) {
          const previous: string[] = [];
          for (const job of batch) {
            // 한도에 닿으면 새 대화를 시작하지 않고 남은 템플릿을 미완료로 남긴다(설계 5장 0단계).
            stopped ??= o.deadline !== undefined && Date.now() > o.deadline ? '탐색 시간 한도'
              : o.budget.remainingUsd <= o.budget.floorUsd ? '예산 한도(분류 몫 남김)' : undefined;
            if (stopped) { done.push({ job, url: job.template.pages[0], result: undefined! }); continue; }
            const d = await converse(job, [...previous]);
            done.push(d);
            previous.push(...((d.result.result as Plan | undefined)?.scenarios ?? []).map(s => s.title));
          }
        }
      };
      await Promise.all(Array.from({ length: concurrency }, worker));
    };
    const jobs: Job[] = single ? [{ template: { key: startKey ?? o.startUrl, pages: [o.startUrl] } }]
      : groups ? groups.flatMap(g => g.map(template => ({ template, group: g }))) : templates.map(template => ({ template }));
    emit({ type: 'phase', phase: 'explore', conversations: jobs.length, pages: map?.visited.length, templates: map?.templates.length });
    await drain(single || !groups ? jobs.map(j => [j]) : groups.map(g => jobs.filter(j => j.group === g)));
    // 큐 순환(설계 5장 2단계): 턴 한도로 계획 없이 끝난 템플릿은 첫 순회 뒤 새 대화로 한 번 더 시도한다.
    if (!single) await drain(done.flatMap((d, i) => d.result?.stop === 'max_turns' && !d.result.result ? [[{ ...d.job, retryOf: i }]] : []));
    // 계획 검사와 병합은 완료 순서 대신 큐 순서를 따른다(재시도·확인은 뒤).
    const order = (d: Done) => (d.job.confirm ? 2 * jobs.length : d.job.retryOf === undefined ? 0 : jobs.length) + jobs.findIndex(j => j.template === d.job.template);
    const byQueue = (a: Done, b: Done) => order(a) - order(b);
    // 완료한 대화 단위로 모아 제출 실패와 동일 문구의 별개 출처도 보존한다.
    const originals = done.filter(d => d.result);
    const planOf = (d: Done) => d.result?.result as Plan | undefined;
    const acceptedIds = new Set<string>();
    const acceptPlan = (d: Done): Plan | undefined => {
      const p = planOf(d);
      if (!p) return undefined;
      const errors = validatePlan({ ...p, requirements: o.requirements }, o.policy.origins, single ? undefined : { taken: acceptedIds });
      const targets = Object.keys(p.targets);
      for (const id of targets) if (acceptedIds.has(id)) errors.push(`대상 ${id}: 다른 대화의 계획이 이미 쓰는 ID`);
      if (errors.length) {
        // 실행에서 뺀 대화의 관찰과 이유도 보고서에 남긴다.
        d.observations = [...(d.observations ?? []), ...(p.observations ?? [])];
        d.result = { ...d.result, result: undefined, stop: 'error', detail: `계획 계약 위반으로 대화 계획 제외: ${errors.join(' / ')}` };
        return undefined;
      }
      for (const id of [...targets, ...p.scenarios.map(s => s.id), ...p.features.map(f => f.id)]) acceptedIds.add(id);
      return p;
    };
    for (const d of [...originals].sort(byQueue)) acceptPlan(d);
    const candidatesOf = (d: Done) => {
      const issues = d.issues ?? [];
      const reported = new Set(issues.map(x => JSON.stringify([x.page, x.note])));
      const notes = [...(d.observations ?? []), ...(planOf(d)?.observations ?? [])]
        .filter(x => !reported.has(JSON.stringify([x.page, x.note])));
      return [...new Map([...notes, ...issues].map(x => [observationKey(x), x])).values()];
    };
    const candidates = originals.flatMap(d => candidatesOf(d).filter(o => !o.resource || o.resource.status === 'repeated-function-failure'));
    const disabled = single ? '단일 템플릿 실행' : o.confirmObservations !== true ? '관찰 확인 옵션 꺼짐'
      : stopped ?? (!o.observationModel ? '관찰 분류 모델 미설정' : undefined);
    if (disabled) {
      for (const x of candidates) if (x.kind === 'bug') x.confirmationNote = disabled;
    } else {
      const unclassified = candidates.filter(x => !x.evidence && !x.kind);
      const kinds = unclassified.length ? await classifyObservations(o, unclassified).catch(e => {
        console.warn(`관찰 분류 실패: ${(e as Error).message}`); return undefined;
      }) : undefined;
      if (kinds) unclassified.forEach((x, i) => { if (kinds[i]) x.kind = kinds[i]; });
      const classifiedByKey = new Map(unclassified.map(x => [observationKey(x), x.kind]));
      const confirm = new Map<Template, Confirmation>();
      for (const d of originals) for (const x of candidatesOf(d)) {
        const classified = classifiedByKey.get(observationKey(x));
        if (classified) x.kind = classified;
        if (x.kind !== 'bug') continue;
        const c = confirm.get(d.job.template) ?? { planned: [], observations: [] };
        c.observations.push(x);
        confirm.set(d.job.template, c);
        x.confirmationNote = '관찰 확인 종류·건수 한도';
      }
      for (const [t, c] of confirm) c.planned = originals.filter(d => d.job.template === t).flatMap(d => (planOf(d)?.scenarios ?? []).map(s => s.title));
      // 대화마다 최대 다섯 건과 10~20턴을 준다.
      const picks = [...confirm].sort((a, b) => b[1].observations.length - a[1].observations.length).slice(0, Math.max(1, o.maxTemplates ?? 8));
      if (picks.length) {
        emit({ type: 'phase', phase: 'confirm', conversations: picks.length, candidates: picks.reduce((n, [, c]) => n + Math.min(5, c.observations.length), 0) });
        await drain(picks.map(([template, c]) => [{ template, confirm: { ...c, observations: c.observations.slice(0, 5) } }]));
      }
      // 확인 대화가 만든 검사도 같은 계획 계약을 거친다.
      for (const d of done.filter(d => d.job.confirm).sort(byQueue)) {
        const p = acceptPlan(d);
        for (const x of d.job.confirm!.observations) {
          if (!d.result) x.confirmationNote = stopped ?? '확인 대화를 시작하지 못함';
          else if (d.result.stop === 'budget') x.confirmationNote = '관찰 확인 중 예산 소진';
          else if (!p?.scenarios.length) x.confirmationNote = d.result.detail ?? `확인 대화에서 추가한 검사 없음 (${d.result.stop})`;
          else delete x.confirmationNote;
        }
      }
    }
    done.sort(byQueue);
    const keys = (job: Job) => job.group && job.group.length > 1 ? { cluster: job.group[0].key } : {};
    const conversations: ExploreResult['conversations'] = done.map(({ job, url, result, limit, log, id }) => result
      ? { template: job.template.key, ...(id ? { conversationId: id } : {}), ...keys(job), ...(job.confirm ? {
        confirm: job.confirm.observations.length, confirmationScenarios: ((result.result as Plan | undefined)?.scenarios ?? []).map(s => s.id),
        confirmationObservationIds: job.confirm.observations.flatMap(x => x.observationId ?? []),
      } : {}), url, stop: result.stop, ...(result.detail ? { detail: result.detail } : {}), turns: result.turns.length, planned: !!result.result,
        ...(limit ? { maxTurns: limit.maxTurns, tier: limit.tier } : {}), ...(log ? log : {}), ...(result.usage !== undefined ? { usage: result.usage } : {}) }
      : { template: job.template.key, ...keys(job), url, stop: 'not_attempted', detail: stopped, turns: 0, planned: false });
    const ran = done.filter(d => d.result);
    const plans = ran.flatMap(d => d.result.result ? [d.result.result as Plan] : []);
    const turns = ran.flatMap(d => d.result.turns);
    const last = ran.at(-1)?.result;

    for (const t of ordered.filter(x => !templates.includes(x))) conversations.push({ template: t.key, url: t.pages[0], stop: 'not_attempted', detail: `페이지 종류 수 한도(${templates.length})`, turns: 0, planned: false });
    // 질문은 실패한 대화에서도 보존하되, 기능 연결은 질문을 낸 대화의 확정 계획에서만 가져온다.
    const submitted = new Map(plans.flatMap(p => {
      const features = new Set(p.features.map(f => f.id));
      return p.questions.filter(q => !q.feature || features.has(q.feature)).map(q => [q.id, q] as const);
    }));
    const questions = part.questions.map(q => submitted.get(q.id) ?? (q.feature ? (({ feature: _, ...rest }) => rest)(q) : q));
    const merged = plans.length ? (single ? { ...plans[0], requirements: o.requirements } : { ...mergePlans(plans, o.requirements), questions }) : undefined;
    // 시나리오가 남지 않은 대화의 메모도 모으고, 같은 메모는 본 순간의 근거가 붙은 쪽을 쓴다.
    const byNote = new Map<string, Observation>();
    for (const observation of ran.flatMap(candidatesOf)) {
      const key = observationKey(observation);
      const previous = byNote.get(key);
      if (!previous || (!previous.evidence && observation.evidence)) byNote.set(key, observation);
    }
    for (const d of ran.filter(d => d.job.confirm)) for (const x of d.issues ?? [])
      if (x.kind === 'bug') x.confirmationNote = '확인 대화에서 새로 발생해 후속 확인 대상을 열지 않음';
    const observations = [...byNote.values()];
    if (merged) merged.observations = observations;
    const tainted = !!merged && violations.length > 0;
    const variants = merged ? otherPages(merged, map, o.pagesPerTemplate ?? 3) : {};
    const cloned = tainted ? undefined : merged && cloneScenarios(merged, variants, u => map.heads?.[u]?.heading);
    // 계획한 종류뿐 아니라 사이트 지도의 모든 종류에 기본 화면 판정을 넣는다(종류 수 한도로 대화를 열지 못한 종류도 화면은 본다).
    const final = cloned && o.autoVisual === true ? autoVisual(cloned, single ? [{ key: startKey ?? o.startUrl, pages: [o.startUrl] }] : ordered, map, o.startUrl, startKey) : cloned;
    const errors = final ? validatePlan(final, o.policy.origins) : [];
    const plan = errors.length ? undefined : final;
    // 한도 때문에 대화를 하나도 시작하지 못했으면 한도 사유로 끝난다.
    return { messages: [], ...last, stop: plan ? 'done' : tainted || errors.length ? 'error' : last?.stop ?? 'budget',
      ...(tainted ? { detail: `정책 위반이 있어 계획을 버림: ${violations.join(', ')}` }
        : errors.length ? { detail: `최종 계획 계약 위반: ${errors.join(' / ')}` } : last ? {} : { detail: stopped }),
      turns, plan, observations, blocked, violations, sitemap: map, conversations,
      complete: (single ? [{ key: startKey ?? o.startUrl }] : ordered).every(t => conversations.some(c => covers(c, t.key) && c.planned)), exploredUrls: [...part.urls] };
  }
}

/** 기본 화면 판정의 조건. 첫 조건은 여러 페이지가 함께 쓰는 머리말이라 보고서가 페이지를 넘어 한 발견으로 묶는다(report.ts findingKey). */
export const AUTO_VISUAL_CRITERIA = [
  '머리말(로고·메뉴·링크·버튼)의 요소들이 서로 겹치거나 잘리지 않고 모두 읽을 수 있다',
  '본문의 제목·글자·버튼·입력칸이 다른 요소에 덮이거나 상자 밖으로 잘리지 않는다',
  '내용이 화면 가로 폭을 넘어 잘리거나 옆으로 밀려나지 않는다',
];
/**
 * 페이지 종류마다 데스크톱·모바일로 연 직후 화면을 시각 판정한다(일반 규칙 content-readable, 행동 없음).
 * 시각 검사는 모델이 고를 때만 생겨 실행마다 들쭉날쭉했다(집터 11/16: 시나리오 117개 중 6개가 머리말 겹침을 찾음, 11/28: 0개).
 * 겹침은 계산 점검(가려진 조작 요소)이 가운데 점만 보므로 놓친다. 종류 수 한도로 대화를 열지 못한 종류도 넣는다(이미지 판정만 든다).
 * shortcut: 종류마다 대표 페이지 하나, 처음 보이는 영역만 본다. 스크롤 아래 결함은 모델 계획 몫이다.
 */
export function autoVisual(plan: Plan, templates: Template[], map: SiteMap, startUrl: string, startKey?: string): Plan {
  if (!templates.length) return plan;
  const num = (xs: string[]) => Math.max(0, ...xs.map(x => Number(x.slice(1))).filter(n => Number.isFinite(n)));
  let next = num(plan.scenarios.map(s => s.id)) + 1;
  const feature = `F${num(plan.features.map(f => f.id)) + 1}`;
  const expected = AUTO_VISUAL_CRITERIA.map((c, i) => `${i + 1}. ${c}`).join('\n');
  const scenarios: Plan['scenarios'] = [];
  for (const t of templates.slice(0, 30)) {
    const url = t.key === startKey ? startUrl : map.visited.find(v => t.pages.includes(v)) ?? t.pages[0];
    if (!url) continue;
    // 모바일 첫 화면은 판정하지 않는다: 좁은 화면 결과가 결함이 아닌 발견을 만들었다(12/9 사용자 판단). 예전 plan의 모바일 시나리오는 그대로 읽는다.
    {
      const id = `S${next++}`;
      scenarios.push({ id, title: `${(u => u.pathname + u.search + u.hash)(new URL(url))} 첫 화면 표시(데스크톱)`, covers: [feature], start: { url },
        steps: [], checks: [{ id: `${id}.C1`, after: 'start', read: 'visual', op: 'satisfies', expected,
          source: { kind: 'inferred', rule: 'content-readable', quote: '페이지를 연 직후 보이는 머리말·본문 배치가 겹치거나 잘리지 않는지 본다(하네스 기본 점검)' } }],
        auto: 'visual', ...(t.anon ? { auth: 'anon' as const } : {}) });
    }
  }
  return { ...plan, features: [...plan.features, { id: feature, name: '첫 화면 표시(하네스 기본 점검)', page: startUrl }], scenarios: [...plan.scenarios, ...scenarios] };
}

/**
 * C4: 경로만 다른 페이지로 묶인 템플릿(`/product/:x`)에서 계획을 실행할 페이지 집합을 템플릿마다 정한다.
 * 대표(원래 시나리오의 시작 페이지)를 포함해 total개가 되도록 다른 페이지를 고르고(방문한 페이지 먼저), 그 템플릿의 모든 시나리오가 같은 페이지들을 쓴다.
 * 쿼리만 다른 페이지(정렬·필터)는 같은 화면의 다른 상태라 고르지 않는다.
 */
export function otherPages(plan: Plan, map: SiteMap, total: number): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const t of map.templates.filter(x => x.key.includes('/:x'))) {
    const at = (u: string) => pathOf(u, map.scheme);
    const scenarios = plan.scenarios.filter(s => !s.variantOf && t.pages.some(p => at(p) === at(s.start.url)));
    if (!scenarios.length) continue;
    const used = new Set(scenarios.map(s => at(s.start.url)));
    const picks: string[] = [];
    for (const p of [...t.pages.filter(p => map.visited.includes(p)), ...t.pages.filter(p => !map.visited.includes(p))]) {
      if (used.size + picks.length >= total) break;
      if (used.has(at(p)) || picks.some(x => at(x) === at(p))) continue;
      picks.push(p);
    }
    if (picks.length) for (const s of scenarios) out[s.id] = picks;
  }
  return out;
}

/** 대화가 그 페이지 종류를 맡았는가(묶음 대화는 여러 종류를 맡는다). 보고서도 같은 기준으로 센다. */
export const covers = (c: { template: string; templates?: string[] }, key: string) => c.template === key || !!c.templates?.includes(key);

/**
 * 묶음 모드의 대화 단위. 묶음 순서는 그 묶음에 든 종류 중 가장 앞선 탐색 순서(시작 → 폼 → 발견 순)를 따른다.
 * 맡는 종류 수 합이 max를 넘으면 묶음을 거기서 자르고 나머지 종류는 미완료로 남긴다.
 */
export function clusterGroups(st: SiteStructure, ordered: Template[], max: number): Template[][] {
  const byKey = new Map(ordered.map(t => [t.key, t]));
  const rank = (k: string) => ordered.findIndex(t => t.key === k);
  const groups = st.clusters.map(c => c.templates.filter(k => byKey.has(k)).sort((a, b) => (a === c.hub ? -1 : b === c.hub ? 1 : rank(a) - rank(b))))
    .filter(g => g.length).sort((a, b) => Math.min(...a.map(rank)) - Math.min(...b.map(rank)));
  // 구조 요약에 없는 종류(구조 정보가 없을 때)는 하나씩 대화로 둔다.
  const seen = new Set(groups.flat());
  for (const t of ordered) if (!seen.has(t.key)) groups.push([t.key]);
  const out: Template[][] = [];
  let left = max;
  for (const g of groups) { if (left <= 0) break; out.push(g.slice(0, left).map(k => byKey.get(k)!)); left -= Math.min(g.length, left); }
  return out;
}

/** 묶음 대화에 주는 종류별 구조 요약: 대표 URL, 이 종류만의 폼, 본문 링크로 이어지는 종류. */
function groupLines(st: SiteStructure, group: Template[], map: SiteMap): string[] {
  return group.map(t => {
    const x = st.templates.find(i => i.key === t.key);
    const url = map.visited.find(v => t.pages.includes(v)) ?? t.pages[0];
    const forms = x?.forms.map(f => `폼(${f.fields.map(y => y.name || y.type).join(', ')}${f.submit ? ` → "${f.submit}"` : ''})`) ?? [];
    const out = x?.out.map(o => `${o.to}${o.list ? '(목록)' : ''}`) ?? [];
    return `- ${t.key}: 대표 ${url}${forms.length ? `; ${forms.join('; ')}` : ''}${out.length ? `; 본문 링크 → ${out.join(', ')}` : ''}${x?.search ? '; 검색' : ''}`;
  });
}

const OBS_SYSTEM = `웹 QA 도구의 탐색 AI가 남긴 관찰 메모를 분류한다. 메모는 실행·검증되지 않은 한 줄 글이다. 각 메모를 하나로 분류한다.
- bug: 화면·동작이 스스로 밝힌 기준(안내 문구, 라벨, 다른 화면의 같은 값, 사용자가 방금 한 행동, 일반 상식적 규칙)과 구체적으로 어긋난다고 주장한다.
- suspect: 이상해 보이지만 기준이 불분명하거나 "확인 필요"처럼 아직 주장하지 않는다.
- env: 테스트 계정·서버 상태·탐색 중 바꾼 데이터·실행 환경에 관한 메모. 앱 결함 주장이 아니다.
- tool: QA 도구 자신의 한계(고정하지 못함, 자동 검증 못 함, 시간 부족)만 말한다.
- note: 정상 동작 기록이나 접근성·디자인 개선 의견처럼 결함 주장이 아닌 것.
판단은 메모 글만으로 하고 사이트를 추측해 보태지 않는다.`;
const OBS_TOOL: Anthropic.Tool = { name: 'classify', strict: true, description: '관찰 분류 결과를 한 번에 낸다.', input_schema: {
  type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: {
    type: 'object', additionalProperties: false, required: ['n', 'kind'], properties: { n: { type: 'integer' }, kind: { enum: ['bug', 'suspect', 'env', 'tool', 'note'] } } } } } } };
/**
 * 관찰 메모를 분류 모델로 한 번에 가른다(사이트 무관 기준, 정답표 없음). 실험(runs/obs-filter.mts, 11/17)에서 명세 결함이 든 관찰은 모두 bug로 갔다.
 * 돌려주는 배열은 관찰 순서와 같고, 답이 없는 칸은 undefined다.
 */
export async function classifyObservations(o: { send: Send; budget: Budget; observationModel?: string }, obs: Observation[]): Promise<(ObservationKind | undefined)[]> {
  let got: { n: number; kind: ObservationKind }[] | undefined;
  const tool: Tool = { def: OBS_TOOL, run: async (x: { items: { n: number; kind: ObservationKind }[] }) => { got = x.items; return { text: '받았습니다.', done: true }; } };
  const text = obs.map((x, i) => `${i + 1}. [${(() => { try { return new URL(x.page).pathname; } catch { return x.page; } })()}] ${x.note}`).join('\n');
  const r = await runAgent({ send: o.send, model: o.observationModel!, system: OBS_SYSTEM, tools: [tool], budget: o.budget, maxTurns: 2, maxTokens: 8000, nudge: true,
    user: `관찰 ${obs.length}건을 모두 분류해 classify 도구로 한 번에 내세요:\n${text}` });
  if (!got) throw new Error(`분류 미완료: ${r.stop}`);
  return obs.map((_, i) => got!.find(x => x.n === i + 1)?.kind);
}

/** 시작 URL도 navigate와 같은 origin 정책을 따른다. */
export function assertStartAllowed(o: Task): void {
  if (!o.policy.origins.includes(new URL(o.startUrl).origin)) throw new Error(`시작 URL이 허용 origin 밖: ${o.startUrl}`);
}

/** 첫 사용자 메시지: 시작 URL, 권한, 요구사항. 템플릿별 대화면 사이트 지도 요약과 이번 대화의 범위를 함께 준다. */
export function taskMessage(o: Task, scope?: Scope): string {
  if (scope?.confirm) {
    return [
      `시작 URL: ${scope.url}`,
      '이 대화는 관찰 확인 대화입니다. 아래 보고를 정식 검사로 만드세요.',
      `ID는 이어서 씁니다: 시나리오 S${scope.nextScenario}부터, 기능 F${scope.nextFeature}부터.`,
      ...scope.confirm.observations.map(observation => {
        const { page, observationId, occurrence, note, evidence } = observation;
        const steps = evidence?.steps ?? [];
        const start = steps[0];
        return `- ${JSON.stringify({ observationId, start: start && !start.uncertain ? start.requestedUrl ?? start.url : page, occurrence, note,
          quote: evidence?.quote, expected: evidence?.expected, basis: evidence?.basis, excerpt: evidence?.excerpt,
          measurement: evidence?.measurement, steps })}`;
      }),
      '보고마다 replay_report에 관찰 ID를 넣어 원래 시작 URL·로그인·화면 크기로 이동하세요. 재생 결과의 ref로 결과를 읽을 요소를 값과 별개로 pin하고, 같은 응답에서 add_scenarios까지 부르세요. pin에 새 as 별칭(P1 등)을 주고 계획의 target에 그 별칭을 쓰세요. 재생 결과에 나온 행동의 replay:N도 pin할 수 있습니다.',
      '입력 검증은 독립된 입력 제약과 오류 안내·진행 여부, 계산은 요구사항이나 앞서 읽은 값과 연산 규칙을 근거로 비교하세요.',
      '이동·반영은 출발 상태와 도착 URL·결과를 비교하세요. 재생은 화면을 맞추는 기능입니다. 중단됐거나 기준이 부족하면 재생만으로 결함으로 판단하지 마세요.',
      ...(scope.confirm.planned.length ? [`이미 계획한 검사: ${scope.confirm.planned.slice(0, 40).join(' / ')}`] : []),
      '재생 기록이 없으면 화면을 직접 확인하세요. 검사를 만들 수 없으면 이유를 observations에 적고 submit_plan으로 마치세요.',
      `허용 origin: ${o.policy.origins.join(', ')} (쓰기 요청 ${o.policy.allowWrites ? '허용' : '차단'})`,
      ...o.requirements.map(r => `- ${r.id}: ${r.text}`),
    ].join('\n');
  }
  return [
    `시작 URL: ${scope?.url ?? o.startUrl}`,
    '정상 입력으로 출력을 읽고, 한 조건만 바꿔 같은 출력을 다시 읽으세요. 기대와 어긋나면 그 자리에서 report_issue(expected·basis 포함)로 보고한 뒤, 검사로 쓸 수 있는 것만 골라 pin하고 add_scenarios로 추가하세요.',
    ...(scope ? [
      '사이트 지도 (페이지 종류별, 같은 종류는 대표 URL 하나로 다룸):',
      ...scope.map.templates.map(t => `- ${t.key} (발견 ${t.pages.length}개)${t.key === scope.template.key ? '  ← 이번 대화' : ''}`),
      '(페이지 종류는 URL 모양으로 묶은 잠정 분류입니다. 같은 종류로 묶였는데 기능이 다르면 observations에 적으세요.)',
      ...(scope.template.anon ? ['이 페이지 종류는 로그인하지 않았을 때만 열리는 페이지라 로그인하지 않은 상태로 엽니다. 시나리오도 로그인 없이 실행됩니다. 계정 비밀번호는 주어지지 않으므로 로그인에 성공하는 흐름은 계획하지 말고, 잘못된 입력·안내·이동처럼 로그인 없이 확인할 수 있는 것을 검사하세요.'] : []),
      `이번 대화의 범위: 페이지 종류 ${scope.template.key}. 이 종류에서 시작하는 기능을 써 보세요. 행동의 결과가 다른 페이지에 나타나면(목록·모음·내 정보 화면 등) 그 페이지에서 이어서 확인하고, 시나리오로 남길 때는 그 이동까지 포함하세요. 다른 종류에서 시작하는 기능은 다른 대화에서 다룹니다. 이 종류와 관련 없는 요구사항은 계획하지도 unplanned에 적지도 마세요.`,
      ...(scope.group ? [`이 종류는 본문 링크로 이어진 묶음(${scope.group.templates.length}개 종류)에 속합니다. 묶음의 구조:`, ...scope.group.lines,
        '묶음 안 다른 종류는 각자 대화에서 다룹니다. 이 종류에서 묶음 안 다른 종류로 이어지는 흐름(목록 → 상세, 담기 → 장바구니, 폼 제출 → 결과)을 먼저 써 보세요.',
        ...(scope.group.previous?.length ? ['이 묶음의 앞 대화가 이미 계획한 시나리오(겹치게 계획하지 마세요):', ...scope.group.previous.map(t => `- ${t}`)] : [])] : []),
      // 공통 메뉴·푸터 링크 검사에 행동을 쓰느라 페이지 고유 기능을 못 봤다(Maison·집터 11/17 미계획 이유 대부분). 하네스가 수집 때 이미 본다.
      '머리말·메뉴·꼬리말·펼침 메뉴의 공통 링크는 하네스가 사이트를 모을 때 열어 응답 상태(깨진 링크)와 링크 이름-도착 페이지 제목을 따로 점검했습니다. 공통 링크를 하나씩 눌러 보는 이동 검사에 행동을 쓰지 말고, 이 페이지 고유의 기능과 행동 뒤 결과(값·상태가 바뀌는 동작)에 행동을 쓰세요. 본문의 카드·목록 링크(누르면 그 항목 상세가 열리는지)는 계속 검사합니다.',
      // 머리말 검색·꼬리말 구독처럼 링크가 아닌 공통 기능은 어느 대화의 "고유 기능"도 아니라 매번 미계획이거나 여러 대화가 겹쳐 계획했다(Maison v4: 검색 미계획, 구독 3번).
      scope.template.pages.includes(o.startUrl) || scope.template.key === o.startUrl
        ? '머리말·꼬리말에 있는 링크가 아닌 공통 기능(검색창·구독 폼·언어·테마 전환 등)은 이 대화(시작 페이지)가 맡습니다. 다른 대화에서는 다루지 않으니 여기서 계획하세요.'
        : '머리말·꼬리말에 있는 링크가 아닌 공통 기능(검색창·구독 폼 등)은 시작 페이지 대화가 맡습니다. 이 대화에서는 계획하지도 unplanned에 적지도 마세요.',
      // 안내는 모델이 골라 읽는데, 폼 페이지 대화가 읽지 않고 잘못된 값만 넣고 끝낸 일이 있다(Maison v4 비밀번호 찾기). 본문 폼이 있으면 처음부터 준다.
      ...(scope.template.pages.some(p => scope.map.structure?.[p]?.forms.some(f => !f.layout)) ? ['이 페이지 종류에는 본문 입력 폼이 있습니다. 입력 폼 점검 안내(read_guide form과 같은 내용이니 다시 읽지 않아도 됩니다):', GUIDES.form] : []),
      `ID는 이어서 씁니다: 시나리오 S${scope.nextScenario}부터, 기능 F${scope.nextFeature}부터.`,
      ...(scope.retry === undefined ? [] : [`이 페이지 종류의 앞선 대화는 턴 ${scope.retry}개를 쓰고 계획 없이 끝났습니다. 핵심 기능부터 대조하고, 확인을 마친 기능 중 검사로 쓸 수 있는 것을 add_scenarios로 추가하세요.`]),
    ] : []),
    `허용 origin: ${o.policy.origins.join(', ')} (쓰기 요청 ${o.policy.allowWrites ? '허용' : '차단'})`,
    // 탐색 중 만든 서버 데이터를 전제로 계획하면 실행 때 시작 조건이 깨진다(집터 11/28: 저장된 예산을 전제로 한 시나리오가 선행조건에서 멈춤).
    ...(o.policy.allowWrites ? [o.serverReset
      ? '서버 데이터: 이 탐색은 등록된 초기화 직후의 서버 상태에서 시작했고, 실행 직전에도 다시 초기화합니다. 탐색 중 저장·등록·담기·설정으로 서버에 만든 데이터는 실행 때 없습니다. 그런 데이터가 필요한 시나리오는 그 데이터를 만드는 행동을 steps에 넣고, 탐색 중 만든 데이터가 있다고 가정하는 시작 조건(precondition)이나 시작 URL을 쓰지 마세요.'
      : '서버 데이터: 탐색 중 저장·등록·담기로 서버에 만든 데이터는 실행 때 남아 있을 수도, 다른 시나리오가 바꿨을 수도 있습니다. 그런 데이터가 필요한 시나리오는 그 데이터를 만드는 행동을 steps에 넣고, 이미 있다고 가정하지 마세요.'] : []),
    ...(o.requirements.length
      ? ['요구사항 (해당 기능부터 써 보고, 요구사항마다 시나리오 또는 unplanned 사유를 남기세요):', ...o.requirements.map(r => `- ${r.id}: ${r.text}`)]
      : ['요구사항: 없음. 사이트를 탐색해 기능을 찾고 검사하세요.']),
  ].join('\n');
}

/** 탐색 도구 전체. API 루프(explore)와 개발용 MCP 서버(mcp.ts)가 같은 도구를 쓴다. 계획이 통과하면 done에 Plan이 담긴다. */
/** idRange: 동시 실행에서 이 대화가 쓸 S#·F# 번호 구간 [처음, 끝]. */
/**
 * held: "한 번 더 묻기" 때 통과한 계획. 대화가 다시 제출하지 않고 끝나도 버리지 않는다(호출한 쪽이 make()로 확정).
 * 끝날 때 만들어 그 사이 남긴 질문도 담는다. 이후 제출이 그 계획의 시나리오를 빼거나 바꾸면 모델의 뜻이 바뀐 것이므로 버린다.
 */
/** held.partial: 대화가 계획 없이 끝났을 때(턴·예산) 받아 둔 시나리오로 만든 계획. 끝내지 못한 기능·요구사항은 미계획에 이유와 함께 둔다. */
export function exploreTools(page: Page, o: Task, violations: string[], part?: Part, idRange?: [number, number], held: Held = {},
  steps: ObservationStep[] = [], onUrl = (url: string) => { part?.urls.add(url); },
  context?: { id: string; confirm?: Confirmation; blocked?: string[] }): Tool[] {
  const resources = resourceMonitor(page);
  const pinned = new Map<string, Pinned>();
  // 탐색 중 본 snapshot 텍스트. constraint(화면 안내) 인용이 실제로 화면에 있었는지 확인한다.
  const seen: string[] = [];
  const questions: Question[] = [];
  // 거부된 제출에서 받아 둔 부분 계획(오류 없는 시나리오와 기능·미계획·관찰).
  let accepted: Draft | undefined;
  // 시작 URL을 새로 열어 확인한 "대상ID 시작URL". 제출 사이에 유지한다.
  const verified = new Set<string>();
  // 일찍 통과한 계획에 "더 볼 것" 안내를 이미 했는지(대화당 한 번).
  let reviewed = false;
  // 거부된 채 대화가 끝나도 받아 둔 시나리오는 버리지 않는다(이메일 사이트 11/4: 예산 중단으로 받아 둔 S2·S6·S7까지 사라짐).
  // 같은 검사(validate)를 통과한 시나리오만 쓰고, 다루지 못한 기능·요구사항은 미계획으로 남겨 분모에서 숨기지 않는다.
  held.partial = () => {
    if (!accepted?.scenarios.length) return undefined;
    const known = new Set([...(accepted.features ?? []).map(f => f.id), ...o.requirements.map(r => r.id)]);
    const ids = [...(accepted.features ?? []).map(f => f.id), ...(part ? [] : o.requirements.map(r => r.id))];
    let scenarios = accepted.scenarios;
    for (let i = 0; i < 3 && scenarios.length; i++) {
      const covered = new Set(scenarios.flatMap(s => s.covers));
      const given = accepted.unplanned.filter(u => known.has(u.requirement) && !covered.has(u.requirement));
      const unplanned = [...given, ...ids.filter(id => !covered.has(id) && !given.some(u => u.requirement === id))
        .map(id => ({ requirement: id, reason: '대화가 끝나 이 항목의 계획을 마치지 못함(받아 둔 시나리오만 실행)' }))];
      const draft: Draft = { ...accepted, scenarios, unplanned };
      const errors = validate(draft, o.requirements, pinned, o.policy.origins, seen.join('\n'), verified, part);
      if (!errors.length) {
        const used = new Set(startTargetsElsewhere(draft, pinned).map(x => `${x.id} ${x.url}`));
        const declared = new Set((draft.features ?? []).map(f => f.id));
        return freeze(draft, o.requirements, pinned, questions.map(q => !q.feature || declared.has(q.feature) ? q : (({ feature: _, ...rest }) => rest)(q)), [...verified].filter(v => used.has(v)));
      }
      const bad = scenariosWithErrors(errors);
      if (!bad.size) return undefined;
      scenarios = scenarios.filter(s => !bad.has(s.id));
    }
    return undefined;
  };
  // 기능별 "다음에 확인할 것"(add_scenarios의 next). 진행 현황과 마지막 제출 안내에 보여 준다.
  const nexts = new Map<string, string[]>();
  let nudged = false;
  // part의 보고는 여러 대화가 공유하므로 진행 현황에는 이번 대화에서 받아들인 보고만 센다.
  let reportedIssues = 0;
  const cap = (xs: string[], n = 6) => xs.length > n ? `${xs.slice(0, n).join(', ')} 외 ${xs.length - n}개` : xs.join(', ');
  // 매 턴 붙이는 진행 현황. 남은 횟수를 마지막에만 알면 계획을 끝에 몰아 쓴다(집터 11/16: 21개 대화 모두 20~24번째 행동에서 첫 제출).
  const openFeatures = () => {
    const sc = accepted?.scenarios ?? [];
    const covered = new Set(sc.flatMap(s => s.covers)), parked = new Set((accepted?.unplanned ?? []).map(u => u.requirement));
    return (accepted?.features ?? []).map(f => f.id).filter(f => !covered.has(f) && !parked.has(f));
  };
  held.pending = () => {
    const open = openFeatures();
    const parts = [...(open.length ? [`시나리오 없는 기능 ${cap(open)}`] : []), ...(nexts.size ? [`적어 둔 다음 할 일 ${nexts.size}개`] : [])];
    return parts.length ? parts.join(', ') : undefined;
  };
  held.status = ({ turnsLeft, maxTurns }) => {
    const used = maxTurns - turnsLeft, sc = accepted?.scenarios ?? [];
    const open = openFeatures();
    const todo = [...nexts].map(([f, t]) => `${f} ${t.join('; ')}`);
    const line = [`[진행] 행동 ${used}/${maxTurns}`, `받아 둔 시나리오 ${sc.length}개`, `보고한 이상 ${reportedIssues}건`, ...(open.length ? [`시나리오 없는 기능 ${cap(open)}`] : []), ...(todo.length ? [`다음 할 일 ${cap(todo, 4)}`] : [])].join(' · ');
    if (sc.length || reportedIssues || nudged || used * 3 < maxTurns) return line;
    nudged = true;
    return `${line}\n아직 받아 둔 시나리오가 없습니다. 확인을 마친 기능 중 검사로 쓸 수 있는 것을 add_scenarios로 추가하세요.`;
  };
  const nextTarget =() => part ? `T${part.next.T++}` : `T${pinned.size + 1}`;
  const recentPins: string[] = [];
  const aliases = new Map<string, string | undefined>();
  const confirm = context?.confirm;
  // 마감 때 제출 보장: 남은 턴이 2 이하인데 받아 둔 시나리오도 통과한 계획도 없으면 탐색 도구를 실행하지 않고 제출을 요구한다.
  // 마감 안내를 받고도 pin·click만 하다 턴 한도로 끝나 계획이 0개인 대화가 있었다(Maison 12/9 s18: 탐색 2개·확인 1개). ctx는 API·claude-cli·codex-cli가 모두 넘긴다.
  const submitAtDeadline = (tools: Tool[]): Tool[] => tools.map(t => SUBMIT_TOOLS.has(t.def.name) ? t : { ...t, run: async (input, ctx) =>
    ctx && ctx.turnsLeft <= 2 && !held.make && !accepted?.scenarios.length
      ? { text: '마감입니다. 지금까지 확인한 것으로 add_scenarios 또는 submit_plan을 제출하세요. 검사로 쓸 것이 없으면 submit_plan에 unplanned와 이유를 적어 제출하세요.', isError: true }
      : t.run(input, ctx) });
  return submitAtDeadline(pinFirst([...browserTools(page, o.policy, pinned, violations, seen, nextTarget, onUrl, steps, o.storageState,
    confirm && { observations: confirm.observations, aliases, blocked: context?.blocked }), ...(!confirm ? [{
    def: { name: 'read_guide', strict: true, description: `기능 유형별 점검 안내(무엇을 시도하고 어떤 규칙·형식으로 검사할지)를 읽는다. 그 유형의 기능을 처음 만났을 때 한 번 읽는다. form 입력 폼, list 목록·필터·정렬·페이지 넘김, navigation 이동·링크, dialog 메뉴·모달·탭, flow 여러 화면에 걸친 결과, calc 조건·입력에 따라 계산되는 결과(요금·한도·할인)`,
      input_schema: { type: 'object', additionalProperties: false, required: ['kind'], properties: { kind: { enum: Object.keys(GUIDES) } } } },
    run: async ({ kind }: { kind: string }) => GUIDES[kind] ? { text: GUIDES[kind] } : { text: `알 수 없는 유형: ${kind}`, isError: true },
  } satisfies Tool] : []), {
    def: { name: 'ask_user', strict: true, description: '정답이 업무 규칙에 달려 있고 화면만으로 알 수 없을 때 사용자에게 질문을 남긴다. 답을 기다리지 말고 다른 기능을 계속 탐색한다.',
      input_schema: { type: 'object', additionalProperties: false, required: ['question', 'options'], properties: {
        question: { type: 'string' }, options: { type: 'array', items: { type: 'string' }, description: '선택지 2개 이상' },
        feature: { type: 'string', description: '이 질문에 걸린 기능 ID (F#). 계획의 features에 같은 ID로 적는다' } } } },
    run: async ({ question, options, feature }: { question: string; options: string[]; feature?: string }) => {
      if (!question.trim() || options.length < 2) return { text: '질문과 선택지 2개 이상이 필요합니다.', isError: true };
      const id = part ? `Q${part.next.Q++}` : `Q${questions.length + 1}`;
      // 상한을 넘은 질문도 버리지 않고 "규칙 미확인"으로 남긴다. 사용자에게 보내는 질문은 실행 전체에서 상한까지만이다.
      const overLimit = (part ? part.questions : questions).filter(q => !q.overLimit).length >= MAX_QUESTIONS;
      const q: Question = { id, page: page.url(), question, options, ...(feature ? { feature } : {}), ...(overLimit ? { overLimit } : {}) };
      questions.push(q);
      part?.questions.push(q);
      return { text: `${id}로 남겼습니다${overLimit ? ` (질문 한도 ${MAX_QUESTIONS}개를 넘어 사용자에게 묻지 않고 "규칙 미확인"으로 기록)` : ''}. 답은 이번 실행 중에 오지 않습니다. 이 규칙에 의존하는 기대값은 쓰지 말고 다른 기능을 계속 탐색하세요.` };
    },
  }, {
    // 관찰 메모는 나중에 글자만 제출돼 근거가 사라지고 부록에 묻혔다(Agora 12/5: 버그 후보 13건 중 9건이 검사가 되지 못함). 본 순간 근거를 남긴다.
    def: { name: 'report_issue', strict: true, description: '화면에서 기대와 분명히 어긋난 동작을 본 그 자리에서 보고한다. 현재 화면에 실제로 있는 글자를 quote에 그대로 인용한다. URL·접근성 트리 발췌·스크린샷을 남긴다. 자원 로드 문제는 resource에 표시하고, 정책이 허용하는 동일 조건에서 한 번만 다시 확인한다. 기대 기능의 실패가 반복될 때만 결함 후보가 된다.',
      input_schema: { type: 'object', additionalProperties: false, required: ['note', 'quote', 'expected', 'basis', 'resource', 'measurement'], properties: {
        note: { type: 'string', description: '무엇을 했고 실제로 무엇이 보였는지 한두 문장' },
        quote: { type: 'string', description: '어긋남을 보여 주는 현재 화면 글자(값·문구·카운터 등)' },
        expected: { type: 'string', description: '기대 동작 한 줄' },
        measurement: { description: '원관찰에서 읽는 대상과 비교 조건을 확정할 수 있으면 작성. 근거가 부족한 관찰은 null.',
          anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false,
            required: ['targetRef', 'position', 'group', 'read', 'op', 'expected', 'offset', 'pick', 'unit', 'reference'],
            properties: {
              targetRef: { type: ['string', 'null'], description: '실제 결과를 읽을 현재 ref. read=url만 null' },
              position: { type: 'boolean', description: '자기 값 대신 라벨 영역·순서로 식별' }, group: { type: 'boolean' },
              read: { enum: READS.filter(r => r !== 'visual') }, op: { enum: COMPARES.filter(op => op !== 'record' && op !== 'satisfies') },
              expected: { type: ['string', 'null'], description: '확정한 기대값. reference와 하나만' }, offset: { type: ['integer', 'null'] },
              pick: { type: ['string', 'null'] }, unit: { type: ['string', 'null'] },
              reference: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: ['pin', 'read', 'when'],
                properties: { pin: { type: 'string', description: '비교의 다른 읽기에 쓰는 기존 T#' }, read: { enum: READS.filter(r => r !== 'visual') },
                  when: { enum: ['earlier', 'same'] } } }] },
            } }] },
        resource: { description: '연결된 자원 로드 신호의 주소와 현재 기능 상태. 일반 UI·기능 문제는 null. 복구는 정상 기능 결과를 인용한다.',
          anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: ['url', 'state'],
            properties: { url: { type: 'string' }, state: { enum: ['failed', 'recovered'] } } }] },
        basis: { type: 'object', additionalProperties: false, required: ['kind', 'detail', 'requirementId', 'quote'], properties: {
          requirementId: { type: ['string', 'null'], description: 'requirement이면 요구사항 ID, 기타는 null' },
          quote: { type: ['string', 'null'], description: 'requirement의 요구사항 원문 또는 screen의 독립 안내 원문, 기타는 null' },
          kind: { enum: ['requirement', 'screen', 'compare', 'inference'] satisfies ObservationBasis['kind'][] },
          detail: { type: 'string', description: '요구사항 ID(requirement), 화면 안내 인용(screen), 비교한 두 입력과 각각의 출력(compare), 왜 그 기대가 상식적인지(inference)' },
        } } } } },
    run: async ({ note, quote, expected, basis, resource, measurement }: { note: string; quote: string; expected: string; basis: ObservationBasis; resource?: ResourceClaim | null; measurement?: MeasurementInput | null }) => {
      const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
      if (typeof note !== 'string' || !note.trim() || typeof quote !== 'string' || norm(quote).length < 2)
        return { text: 'note와 2자 이상의 quote가 필요합니다.', isError: true };
      if (typeof expected !== 'string' || !expected.trim() || !basis || !['requirement', 'screen', 'compare', 'inference'].includes(basis.kind)
        || typeof basis.detail !== 'string' || !basis.detail.trim())
        return { text: 'expected 한 줄과 basis의 근거 종류·상세가 필요합니다.', isError: true };
      const url = page.url();
      const screen = await exploreSnapshot(page).catch(() => undefined);
      const currentQuote = norm(quote);
      const values = [...new Set(screen?.values.map(norm))].filter(Boolean).sort((a, b) => b.length - a.length);
      const redact = (text: string) => values.reduce((result, value) => result.replaceAll(value, PASSWORD_MASK), text);
      const visible = screen?.lines.map(redact) ?? [];
      const excerpt = screen && page.url() === url && !currentQuote.includes(PASSWORD_MASK) && redact(currentQuote) === currentQuote
        ? quoteExcerpt(visible, currentQuote, norm) : undefined;
      if (!excerpt) return { text: '지금 화면에 없는 글자입니다. 변경 전 값·사라진 요소·도구 안내는 인용할 수 없습니다. 필요하면 snapshot으로 현재 화면을 보고 인용하세요', isError: true };
      // 여럿에서 같은 문구를 봤으면 발췌의 첫 줄만으로 원래 요소를 식별할 수 없다.
      const ambiguousQuote = visible.filter(line => norm(line).includes(currentQuote)).length > 1;
      const viewport = page.viewportSize();
      const requirementId = basis.kind === 'requirement' ? basis.requirementId ?? basis.detail.match(/\bR\d+\b/)?.[0] : undefined;
      const requirement = o.requirements.find(r => r.id === requirementId);
      const notice = norm(basis.quote ?? (basis.kind === 'screen' ? basis.detail : ''));
      const basisQuote = notice && !notice.includes(PASSWORD_MASK) && redact(notice) === notice &&
        (basis.kind === 'requirement' ? norm(requirement?.text ?? '').includes(notice)
          : basis.kind === 'screen' && notice !== currentQuote && !!quoteExcerpt(visible, notice, norm)) ? notice : undefined;
      const list = held.issues ??= [];
      const observationId = `O-${randomUUID()}`;
      const history = [...steps];
      let measured: ObservationMeasurement | undefined;
      if (measurement && READS.includes(measurement.read) && measurement.read !== 'visual' &&
          COMPARES.includes(measurement.op) && !['record', 'satisfies'].includes(measurement.op) &&
          !(measurement.position && measurement.group)) {
        const { targetRef, position, group, read, op, expected: value, offset, pick, unit, reference } = measurement;
        const referencePin = reference && pinned.get(reference.pin);
        const resolved = typeof targetRef === 'string' && await (position ? resolvePosition(page, targetRef)
          : group ? resolveGroup(page, targetRef) : resolveRef(page, targetRef)).catch(() => undefined);
        const target = resolved && resolved.ok ? resolved.target : undefined;
        const start = history.findLastIndex(st => !st.uncertain && (st.op === 'navigate' || st.op === 'restart'));
        const at = referencePin?.pinnedAt;
        const index = at !== undefined && at > start && start !== -1
          ? history.slice(start + 1, at).filter(st => st.op !== 'viewport').length : undefined;
        const current = history.slice(start + 1).filter(st => st.op !== 'viewport').length;
        const independent = reference && referencePin && index !== undefined && READS.includes(reference.read) &&
            reference.when === (index === current ? 'same' : 'earlier')
          ? { target: referencePin.target, url: referencePin.url, read: reference.read, actionIndex: index } : undefined;
        if (page.url() === url && (read === 'url' ? !targetRef : target) &&
            (independent ? value == null : !reference && typeof value === 'string' && redact(value) === value)) {
          // 인용 줄이 실제로 고정한 요소의 접근성 트리 안에 있었는지 같은 snapshot에서 확인한다.
          const at = typeof targetRef === 'string' ? visible.findIndex(line => line.includes(`[ref=${targetRef}]`)) : -1;
          const end = at < 0 ? -1 : visible.findIndex((line, i) => i > at && indentOf(line) <= indentOf(visible[at]));
          const quoteInTarget = at < 0 ? undefined : visible.slice(at, end < 0 ? undefined : end).some(line => norm(line).includes(currentQuote));
          measured = { read, op, ...(target ? { target, quoteInTarget } : {}), ...(independent ? { reference: independent } : { expected: value! }),
            ...(typeof offset === 'number' && Number.isSafeInteger(offset) ? { offset } : {}),
            ...(typeof pick === 'string' && redact(pick) === pick ? { pick } : {}), ...(typeof unit === 'string' && redact(unit) === unit ? { unit } : {}) };
        }
      }
      const load = resource && typeof resource.url === 'string' && ['failed', 'recovered'].includes(resource.state)
        ? await resources.assess(resource, history, redact(norm(expected)), currentQuote, norm(visible.join(' ')))
        : resource ? { status: 'unverified' as const } : resourceNote(`${note} ${currentQuote}`);
      if (load?.url) load.url = redact(load.url);
      let shot: string | undefined;
      let shotError: string | undefined;
      let shotNote: string | undefined;
      if (o.outDir) try {
        const name = `issue-${randomUUID()}.png`;
        mkdirSync(join(o.outDir, 'explore-shots'), { recursive: true });
        const { image, maskBoxes } = await maskedScreenshot(page, { locateMasks: true });
        if (page.url() !== url) throw new Error('촬영 중 페이지 주소가 바뀜');
        writeFileSync(join(o.outDir, 'explore-shots', name), image);
        shot = `explore-shots/${name}`;
        shotNote = maskGuidance(maskBoxes);
      } catch (e) {
        shotError = (e as Error).message.split('\n')[0] || '스크린샷 오류';
      } else shotError = '스크린샷 저장 폴더가 지정되지 않음';
      list.push({ page: url, observationId, occurrence: { conversationId: context?.id ?? 'D1', url, login: o.storageState ? 'authenticated' : 'anonymous', viewport: viewport ?? DESKTOP }, note: redact(note.trim()), kind: load ? observationKind(load) : 'bug', ...(load ? { resource: load } : {}), evidence: {
        url, quote: currentQuote, excerpt, expected: redact(norm(expected)), basis: { kind: basis.kind, detail: redact(basis.detail.trim()), ...(requirementId ? { requirementId } : {}), ...(basisQuote ? { quote: basisQuote } : {}) }, steps: history,
        ...(ambiguousQuote ? { ambiguousQuote: true } : {}),
        ...(shot ? { shot } : { shotError }), ...(measured ? { measurement: measured } : {}),
      } });
      reportedIssues++;
      const next = load
        ? `${RESOURCE_TEXT[load.status]}.${load.status === 'unverified' && !load.first ? ' 정책이 허용하고 같은 로그인·화면·선행 행동을 복원할 수 있으면 한 번만 다시 시도하고, 그때의 기대 기능 결과를 다시 인용하세요.' : ''}`
        : '검사로 쓸 수 있으면 시나리오로도 만들고, 계속 탐색하세요.';
      return { text: [`보고했습니다(${reportedIssues}건째). 관찰 ID: ${observationId}. ${next}`, measurement && !measured ? '측정 계약을 고정하지 못해 보고 증거만 남겼습니다.' : '', shotNote].filter(Boolean).join('\n') };
    },
  }, {
    def: { name: 'add_scenarios', description: '기능을 써 보고 분명한 어긋남을 먼저 보고한 뒤, 검사로 쓸 수 있는 시나리오를 골라 그 자리에서 추가한다. 바로 검사해 통과한 시나리오는 받아 두고 오류는 돌려준다. 대화는 끝나지 않는다. 새로 찾은 기능은 features에, 이어서 확인할 것이 있으면 next에 적는다.', input_schema: ADD_SCHEMA },
    run: (input: AddInput, ctx?: { turnsLeft: number; maxTurns: number }) => submit(input, 'add', ctx),
  }, {
    def: { name: 'submit_plan', description: '탐색을 마칠 때 마지막으로 제출한다. add_scenarios로 받아 둔 시나리오는 다시 보내지 않는다. 남은 시나리오, unplanned 전체(시나리오가 없는 기능마다 이유), 새 관찰을 보낸다. 통과하면 대화가 끝난다. 오류가 있으면 오류 목록이 돌아온다(features·observations는 보낸 것이 앞의 것에 더해진다).', input_schema: DRAFT_SCHEMA },
    run: (input: AddInput, ctx?: { turnsLeft: number; maxTurns: number }) => submit(input, 'finish', ctx),
  }], recentPins, steps));

  /** add: 받아 두고 대화를 이어 간다. finish: 마지막 제출(통과하면 대화 끝). 검사(validate)는 같고, add는 계획 전체의 완결성(모든 기능 계획·질문 기능 선언)만 보지 않는다. */
  async function submit({ withdraw = [], next, ...submitted }: AddInput, mode: 'add' | 'finish', ctx?: { turnsLeft: number; maxTurns: number }): Promise<ToolOutcome> {
      // 계획 검증에서 일찍 거부돼도 제출에 담긴 관찰 메모는 별도로 보존한다.
      if (Array.isArray(submitted.observations)) for (const observation of submitted.observations) {
        if (typeof observation?.page === 'string' && observation.page.trim() && typeof observation.note === 'string' && observation.note.trim()) {
          (held.observations ??= []).push(scoredObservation({ page: observation.page, note: observation.note }));
        }
      }
      if (violations.length) return { text: `정책 위반이 있어 계획을 받을 수 없다: ${violations.join(', ')}`, isError: true };
      if (mode === 'add') {
        if (!submitted.scenarios?.length) return { text: 'add_scenarios에는 시나리오를 하나 이상 넣으세요. 시나리오 없이 마치려면 submit_plan을 쓰세요.', isError: true };
        submitted.unplanned = accepted?.unplanned ?? [];
        // 이번에 다룬 기능의 예전 "다음 할 일"은 지우고 새로 적은 것만 남긴다.
        for (const f of submitted.scenarios.flatMap(s => s.covers ?? [])) nexts.delete(f);
        for (const n of next ?? []) if (n.todo?.trim()) nexts.set(n.feature, [...(nexts.get(n.feature) ?? []), n.todo.trim()]);
      }
      if (idRange) {
        const out = [...(submitted.scenarios ?? []).map(s => s.id), ...(submitted.features ?? []).map(f => f.id)]
          .filter(id => { const n = Number(String(id).slice(1)); return !(n >= idRange[0] && n <= idRange[1]); });
        if (out.length) return { text: `ID는 S${idRange[0]}~S${idRange[1]}, F${idRange[0]}~F${idRange[1]} 안에서 쓰세요: ${out.join(', ')}`, isError: true };
      }
      // 복제·기본 점검·로그인 모드 표식은 하네스만 붙인다.
      if ((submitted.scenarios ?? []).some(x => (x as { variantOf?: unknown; auto?: unknown }).variantOf !== undefined || x.auto !== undefined || x.auth !== undefined)) return { text: 'variantOf·auto·auth는 계획에 쓸 수 없다', isError: true };
      // 형식이 깨진 제출은 합치지 않는다(합친 뒤에는 어느 제출의 형식 오류인지 가를 수 없다).
      const shape = shapeErrors(submitted);
      if (shape.length) return { text: `계획을 고쳐서 다시 제출하세요:\n- ${shape.join('\n- ')}`, isError: true };
      if (confirm) {
        submitted.scenarios = structuredClone(submitted.scenarios);
        for (const s of submitted.scenarios) {
          for (const x of [...s.steps, ...s.checks]) {
            if (!x.target || !/^P\d+$/.test(x.target)) continue;
            const id = aliases.get(x.target);
            if (!id) return { text: `${x.target} 대상의 pin이 완료되지 않았습니다.`, isError: true };
            x.target = id;
          }
        }
      }
      if (submitted.observations) submitted.observations = submitted.observations.map(({ page, note }) => scoredObservation({ page, note }));
      if (held.make && (withdraw.some(id => held.ids?.includes(id)) || (submitted.scenarios ?? []).some(s => held.ids?.includes(s.id)))) { held.make = undefined; held.ids = undefined; }
      const unknown = withdraw.filter(id => !accepted?.scenarios.some(s => s.id === id));
      if (unknown.length) return { text: `withdraw는 받아 둔 시나리오 ID만 쓸 수 있다: ${unknown.join(', ')}`, isError: true };
      // 나눠 내므로 기능·관찰은 앞의 것에 더한다(같은 기능 ID는 새 것으로 바꾼다).
      if (accepted?.features && submitted.features) submitted.features = [...accepted.features.filter(f => !submitted.features!.some(x => x.id === f.id)), ...submitted.features];
      if (accepted?.observations && submitted.observations) submitted.observations = [...accepted.observations, ...submitted.observations.filter(x => !accepted!.observations!.some(y => y.page === x.page && y.note === x.note))];
      const draft = accepted ? combineDraft(accepted, submitted, withdraw) : submitted;
      // 앞서 미계획으로 둔 기능을 이번에 시나리오로 다루면 미계획에서 뺀다.
      if (mode === 'add') draft.unplanned = draft.unplanned.filter(u => !draft.scenarios.some(s => s.covers.includes(u.requirement)));
      let errors: string[];
      const fixed = autoFix(draft, pinned);
      // 앞선 제출에서 시작 URL을 새로 열어 확인한 대상도 쓴다(받아 둔 시나리오를 다시 열지 않는다).
      const check = (onStart: Set<string>) => validate(draft, o.requirements, pinned, o.policy.origins, seen.join('\n'), onStart, part);
      try { errors = check(verified); } catch (e) {
        return { text: `계획 형식 오류: ${(e as Error).message}`, isError: true };
      }
      // 다른 페이지에서 pin한 시작 상태 대상은 시작 URL을 새로 열어 실제로 있는지 확인한다(같은 템플릿의 다른 쿼리 등).
      // 다른 오류가 없을 때만 연다. 그룹은 다른 목록과 섞여도 "하나 이상"으로 통과하므로 제외해 시작 페이지 pin을 요구한다.
      if (errors.length && errors.every(e => e.includes('not on the start page'))) {
        for (const { id, url } of startTargetsElsewhere(draft, pinned).slice(0, MAX_START_CHECKS)) {
          const p = pinned.get(id)!;
          const ok = !p.group && o.policy.origins.includes(new URL(url).origin)
            && await stableOnReload(page, p.target, false, SETTLE_TIMEOUT, url, VIEWPORTS[p.viewport ?? 'desktop']).catch(() => false);
          if (violations.length) return { text: `시작 페이지 확인 중 정책 위반: ${violations.join(', ')}`, isError: true };
          if (ok) verified.add(`${id} ${url}`);
        }
        errors = check(verified);
      }
      const starts = errors.filter(e => e.includes('not on the start page'));
      if (starts.length) { const moved = autoFix(draft, pinned, starts); if (moved.length) { fixed.push(...moved); errors = check(verified); } }
      const declared = new Set((draft.features ?? []).map(f => f.id));
      for (const s of draft.scenarios) for (const c of s.checks) if (c.questionId) {
        const q = questions.find(q => q.id === c.questionId);
        if (!q || c.precondition || c.op === 'record' || (q.feature && !s.covers.includes(q.feature)))
          errors.push(`${c.id}: questionId는 이 검사의 기대에 적용되는 업무 규칙 질문이어야 합니다`);
      }
      for (const q of questions) if (q.feature && !declared.has(q.feature)) errors.push(`question ${q.id}: feature ${q.feature} is not in features`);
      // 중간 추가는 아직 다루지 않은 기능·질문의 기능 선언을 따지지 않는다(마지막 제출에서 본다).
      if (mode === 'add') errors = errors.filter(e => !/is neither covered nor unplanned$/.test(e) && !/^question Q\d+: feature /.test(e));
      if (errors.length) {
        // 오류가 가리키지 않는 시나리오는 받아 둔다. 다음 제출은 고칠 부분만 보내면 되므로 계획 전체를 다시 쓰지 않는다(비용, 2026-10-28).
        // 형식이 틀린 ID(S#가 아님)는 오류가 어느 시나리오인지 가리키지 못하므로 받지 않는다. 기능도 F# 형식만 받는다.
        const bad = scenariosWithErrors(errors);
        accepted = { ...draft, scenarios: draft.scenarios.filter(s => /^S\d+$/.test(s.id) && !bad.has(s.id)),
          features: (draft.features ?? []).filter(f => /^F\d+$/.test(f.id)) };
        const kept = accepted.scenarios.map(s => s.id);
        return { text: [...fixed,
          ...(kept.length ? [`오류 없는 시나리오는 받아 두었습니다: ${kept.join(', ')}. 다시 보내지 않아도 됩니다(같은 ID로 보내면 새 내용으로 바뀌고, withdraw에 ID를 적으면 뺍니다).`,
            mode === 'add' ? '고친 시나리오만 add_scenarios로 다시 보내세요.'
              : '다음 제출에는 고친 시나리오와 unplanned 전체를 보내세요. features·observations는 새로 더할 것만 보내고, 생략하면 이전 것을 씁니다.'] : []),
          `계획을 고쳐서 다시 제출하세요:\n- ${errors.join('\n- ')}`,
          // 같은 응답에서 pin한 대상의 ID를 결과 전에 짐작해 쓴 거부가 가장 많았다(집터 12/1: 거부된 제출 60번 중 22번). 실제 ID를 보여 준다.
          ...(recentPins.length && errors.some(e => e.includes('was not pinned')) ? [`이 응답에서 고정한 대상: ${recentPins.join(' / ')}. 대상 ID는 pin 결과를 본 뒤에 쓰세요.`] : [])].join('\n'), isError: true };
      }
      if (mode === 'add') {
        accepted = draft;
        // 한 번 더 묻기 때 통과한 계획보다 지금 받아 둔 것이 더 크다. 대화가 끝나면 partial로 확정한다.
        held.make = undefined; held.ids = undefined;
        const touched = new Set(submitted.scenarios.flatMap(s => s.covers));
        const thin = shallow(depthOf(draft, pinned), touched);
        return { text: [...fixed, `받아 두었습니다: ${submitted.scenarios.map(s => s.id).join(', ')} (받아 둔 시나리오 모두 ${draft.scenarios.length}개). 대화는 계속됩니다.`,
          ...(thin.length ? [`깊이 검사(경계·오류, 앞서 읽은 값과 비교, 다른 화면 반영)가 아직 없는 기능: ${thin.join(', ')}. 아직 해 보지 않은 대조가 있으면 실제로 확인하세요.`] : []),
          '다음 기능도 먼저 써 보고, 기대와 어긋나면 report_issue로 보고하세요. 검사로 쓸 수 있는 것만 골라 add_scenarios로 추가하고, 끝낼 때 submit_plan으로 unplanned와 관찰을 냅니다.'].join('\n') };
      }
      // 턴의 절반도 쓰지 않고 통과하면 한 번만 더 볼 것이 있는지 묻는다. 계획은 받아 두므로 그대로 다시 내면 확정된다.
      // 일찍 끝내 계획이 작아지는 경우(Sonnet 10/30: 대화 8개 중 4개가 2~3턴에 제출, 시나리오 41→11)를 범위 축소 없이 줄이려는 안내다. 거부가 아니다.
      // 입력칸에 값을 넣는 시나리오는 있는데 형식이 틀린 값 검사(invalid-input-feedback)가 없으면 한 번 묻는다. 거부가 아니다.
      // 빈 값만 계획하면 형식 검증 결함(이메일 칸에 not-an-email 허용 등)을 놓친다(email_page 11/3 A, dogfood만 찾음). 형식 없는 칸이면 그대로 내면 된다.
      const formatGap = draft.scenarios.some(s => s.steps.some(st => st.op === 'fill' && st.value?.trim()))
        && !draft.scenarios.some(s => s.checks.some(c => c.source?.rule === 'invalid-input-feedback'));
      const early = !!o.reviewEarly && !!ctx && ctx.turnsLeft * 2 >= ctx.maxTurns;
      // 작은 시나리오만 내고 일찍 끝내지 않도록: 적어 둔 다음 할 일이나 깊이 검사가 없는 기능이 있으면 한 번 보여 준다(거부 아님).
      const pending = [...nexts].map(([f, t]) => `${f}: ${t.join('; ')}`);
      const thin = shallow(depthOf(draft, pinned));
      const deep = !!o.reviewEarly && (pending.length > 0 || thin.length > 0);
      if (!confirm && !reviewed && ctx && ctx.turnsLeft >= 3 && (early || formatGap || deep)) {
        reviewed = true;
        accepted = draft;
        const used = new Set(startTargetsElsewhere(draft, pinned).map(x => `${x.id} ${x.url}`));
        const passed = draft, startVerified = [...verified].filter(v => used.has(v));
        held.make = () => {
          // 통과한 뒤 남긴 질문도 담는다. 계획에 없는 기능을 가리키는 질문은 기능 연결만 뺀다.
          const declared = new Set((passed.features ?? []).map(f => f.id));
          return freeze(passed, o.requirements, pinned, questions.map(q => !q.feature || declared.has(q.feature) ? q : (({ feature: _, ...rest }) => rest)(q)), startVerified);
        };
        held.ids = [...draft.scenarios.map(s => s.id), ...(draft.features ?? []).map(f => f.id)];
        return { text: [`계획이 검사를 통과해 받아 두었습니다(시나리오 ${draft.scenarios.map(s => s.id).join(', ')}). 아직 남은 턴이 ${ctx.turnsLeft}번 있습니다.`,
          ...(early ? ['이 페이지 종류에서 아직 써 보지 않은 기능이 있는지 확인하세요: 입력 폼(잘못된 입력 포함), 목록의 필터·정렬·페이지 넘김·개수, 메뉴·모달·탭, 다른 화면에 결과가 반영되는 흐름, 모바일 화면, 겹침·잘림 같은 화면 상태.'] : []),
          ...(formatGap ? ['형식이 틀린 값을 넣는 검사(invalid-input-feedback)가 없습니다. 이메일·숫자·날짜처럼 형식이 있는 칸을 아직 대조하지 않았다면 정상 입력의 출력과 형식만 바꾼 뒤의 출력을 읽고, 제출이 막히는지와 안내가 나오는지 확인하세요. 이미 대조했거나 형식이 없는 칸이면 그대로 확정하면 됩니다.'] : []),
          ...(deep && pending.length ? [`적어 둔 다음 할 일이 남아 있습니다: ${pending.join(' / ')}. 실제로 확인하고, 확인할 수 없으면 unplanned·관찰에 이유를 적으세요.`] : []),
          ...(deep && thin.length ? [`깊이 검사가 없는 기능: ${thin.join(', ')}. 잘못된 입력, 앞서 읽은 값과의 비교, 다른 화면 반영 중 아직 해 보지 않은 대조가 있으면 실제로 확인하세요.`] : []),
          // 확정에 같은 계획(unplanned 전체)을 다시 보내게 하면 그 출력과 턴이 대화마다 들었다(Maison 11/28: 대화 8개 중 5개가 같은 계획을 두 번 제출). 도구 없이 끝내면 held로 확정된다.
          '더 볼 것이 있으면 먼저 써 보고 한 조건을 바꿔 같은 출력을 다시 읽으세요. 분명한 이상은 report_issue로 바로 보고하고, 계획에 추가할 검사가 있을 때만 add_scenarios로 추가한 뒤 submit_plan을 다시 내세요. 계획에 더 넣을 것이 없으면 도구를 부르지 말고 설명 없이 "확정" 한 단어만 답하세요. 받아 둔 계획이 그대로 확정됩니다(다시 보내지 않아도 되고, 요약은 읽히지 않습니다).'].join('\n') };
      }
      // 템플릿별 대화면 이 계획의 ID를 다음 대화가 다시 쓰지 못하게 남긴다.
      for (const id of [...draft.scenarios.map(s => s.id), ...(draft.features ?? []).map(f => f.id)]) part?.taken.add(id);
      const used = new Set(startTargetsElsewhere(draft, pinned).map(x => `${x.id} ${x.url}`));
      return { text: '계획을 받았습니다.', done: freeze(draft, o.requirements, pinned, questions, [...verified].filter(v => used.has(v))) };
  }
}

/**
 * 탐색할 페이지 종류 순서: 시작 페이지, 그다음 폼 페이지(시작 페이지의 공통 레이아웃보다 입력칸이 많은 페이지), 나머지는 발견 순서.
 * 메뉴 안에서 늦게 발견된 로그인·회원가입·계정 폼이 예산에 밀려 대화를 열지 못했다(Maison 8081 11/11: /login·/signup·/forgot-password·/account 모두 not_attempted).
 * 입력 검증·쓰기 검사는 폼 페이지에서만 할 수 있고, 다른 페이지의 기능 일부는 공통 레이아웃이라 앞선 대화에서도 보인다.
 */
/**
 * 로그인하지 않은 상태로 사이트를 가볍게 모아(화면 점검·가벼운 확인 없음), 로그인 상태의 지도에 없는 경로의 페이지만 anon 종류로 더한다.
 * 로그인 여부로 내용만 달라지는 같은 경로는 더하지 않는다(로그인 상태로 한 번만 탐색). 모으지 못하면 원래 지도를 그대로 쓴다.
 */
async function withAnonPages(o: Parameters<typeof explore>[0], map: SiteMap): Promise<SiteMap> {
  const anon = await openContext(o.browser, { ...o.policy, allowWrites: false });
  try {
    const m = await crawl(await anon.context.newPage(), o.startUrl, o.policy, { maxPages: Math.min(15, o.maxPages ?? 30), perTemplate: 1, timeoutMs: SETTLE_TIMEOUT, lightMax: 0 });
    const known = new Set(map.templates.flatMap(t => t.pages).map(p => pathOf(p, map.scheme)));
    const only = m.visited.filter(u => !known.has(pathOf(u, map.scheme)));
    if (!only.length) return map;
    const extra = groupTemplates(only, map.scheme).map(t => ({ ...t, anon: true as const }));
    return { ...map, templates: [...map.templates, ...extra], visited: [...map.visited, ...only],
      structure: { ...map.structure, ...Object.fromEntries(only.flatMap(u => m.structure?.[u] ? [[u, m.structure[u]]] : [])) },
      fields: { ...map.fields, ...Object.fromEntries(only.map(u => [u, m.fields?.[u] ?? 0])) } };
  } catch { return map; }
  finally { await anon.context.close(); }
}

export function templateOrder(map: SiteMap, startUrl: string): Template[] {
  const startKey = map.templates.find(t => t.pages.includes(new URL(startUrl).href))?.key;
  const base = map.fields?.[map.visited[0]] ?? 0;
  const isForm = (t: Template) => Math.max(0, ...t.pages.map(p => map.fields?.[p] ?? 0)) - base >= 1;
  const rank = (t: Template) => t.key === startKey ? 0 : isForm(t) ? 1 : 2;
  return [...map.templates].sort((a, b) => rank(a) - rank(b));
}

/**
 * 행동 전후 snapshot에서 바뀐 요소만 고른다. 요소는 ref로 맞추고, ref 없는 자식 줄(- text:, /url)은 그 요소의 내용으로 함께 비교한다.
 * + 새로 생긴 요소(하위 트리째, 위치를 알 수 있게 이름 있는 상위 요소를 붙인다), ~ 내용이 바뀐 요소(전 → 후), - 사라진 요소.
 * 행동마다 페이지 전체(접은 상태)를 붙였더니 바뀌지 않은 본문까지 다시 실려 비용이 늘었다(Maison·집터 11/16: +14%·+27%, 턴 수는 같음).
 * 바뀐 요소가 너무 많으면(화면 대부분이 다시 그려짐) undefined를 돌려 호출자가 전체를 보낸다.
 */
export function screenDiff(before: string, after: string, maxShare = 0.5): string | undefined {
  type El = { ref: string; head: string; body: string; indent: number; parent?: El; line: number };
  const parse = (text: string) => {
    const lines = text.split('\n'), out = new Map<string, El>(), stack: El[] = [];
    const indent = (l: string) => l.length - l.trimStart().length;
    lines.forEach((l, i) => {
      const ref = l.match(new RegExp(String.raw`\[ref=(${REF})\]`))?.[1];
      while (stack.length && stack.at(-1)!.indent >= indent(l)) stack.pop();
      if (!ref) { if (stack.length) stack.at(-1)!.body += `\n${l.trim().replace(/^- /, '')}`; return; }
      const el: El = { ref, head: l.trim().replace(/^- /, ''), body: '', indent: indent(l), parent: stack.at(-1), line: i };
      out.set(ref, el);
      stack.push(el);
    });
    return { lines, els: out };
  };
  const a = parse(before), b = parse(after);
  const content = (e: El) => `${e.head}${e.body}`;
  const added = [...b.els.values()].filter(e => !a.els.has(e.ref));
  const removed = [...a.els.values()].filter(e => !b.els.has(e.ref));
  const changed = [...b.els.values()].filter(e => a.els.has(e.ref) && content(a.els.get(e.ref)!) !== content(e));
  if (!added.length && !removed.length && !changed.length) return '';
  if (added.length + removed.length + changed.length > Math.max(8, b.els.size * maxShare)) return undefined;
  const where = (e: El) => {
    for (let p = e.parent; p; p = p.parent) if (/"[^"]+"/.test(p.head)) return ` (${p.head.replace(/\s*\[ref=[^\]]+\]/g, '').replace(/:$/, '')} 안)`;
    return '';
  };
  const out: string[] = [];
  const addedSet = new Set(added.map(e => e.ref));
  for (const e of added) {
    if (e.parent && addedSet.has(e.parent.ref)) continue;
    // 새 하위 트리는 원래 줄을 그대로(들여쓰기 상대값) 보여 준다.
    let j = e.line + 1;
    while (j < b.lines.length && b.lines[j].length - b.lines[j].trimStart().length > e.indent) j++;
    out.push(`+ 새로 생김${where(e)}:`, ...b.lines.slice(e.line, j).map(l => `  ${l.slice(e.indent)}`));
  }
  for (const e of changed) out.push(`~ 바뀜: ${content(a.els.get(e.ref)!).replace(/\n/g, ' ')}\n  → ${content(e).replace(/\n/g, ' ')}`);
  const removedTop = removed.filter(e => !(e.parent && removed.some(x => x.ref === e.parent!.ref)));
  for (const e of removedTop.slice(0, 15)) out.push(`- 사라짐: ${e.head}${where(e)}`);
  if (removedTop.length > 15) out.push(`- 사라짐: 그 밖에 ${removedTop.length - 15}개 영역이 사라짐`);
  return out.join('\n');
}

/**
 * 페이지 전체 snapshot에서 이 대화에 이미 보낸 것과 글자·ref까지 똑같은 하위 트리(minLines줄 이상)를 한 줄로 접는다.
 * 메뉴·헤더·푸터·필터처럼 행동 뒤에도 그대로인 영역을 매번 다시 보내 대화가 길어지고 그만큼 캐시 쓰기·읽기 비용이 늘었다
 * (toolshop 11/10: 탐색 비용의 43%가 새로 붙은 내용 쓰기, 64%가 쓰기+다시 읽기). ref까지 같아야 접으므로 접힌 영역의 ref는 앞서 받은 그대로 쓸 수 있다.
 * sent에는 지금 보낸(펼친) 하위 트리를 더한다. 깊이 차이는 무시한다(들여쓰기를 상대값으로 비교).
 */
export function collapseSeen(text: string, sent: Set<string>, minLines = 6, unchanged?: Set<string>): string {
  const lines = text.split('\n');
  const indent = (l: string) => l.length - l.trimStart().length;
  const endOf = (i: number) => { let j = i + 1; while (j < lines.length && indent(lines[j]) > indent(lines[i])) j++; return j; };
  const key = (i: number, j: number) => lines.slice(i, j).map(l => l.slice(indent(lines[i]))).join('\n');
  const out: string[] = [];
  const shownKeys: string[] = [];
  const walk = (from: number, to: number) => {
    for (let i = from; i < to;) {
      const j = endOf(i), k = key(i, j), ref = lines[i].match(new RegExp(String.raw`\[ref=(${REF})\]`))?.[1];
      // 맨 위 요소는 접지 않는다. 화면 전체가 한 줄로 접히면 모델이 다시 펼치느라 한 턴을 더 쓴다(행동 결과로 본 화면을 곧바로 snapshot할 때).
      if (j - i >= minLines && ref && indent(lines[i]) > indent(lines[0]) && (sent.has(k) || unchanged?.has(k))) {
        out.push(`${lines[i].replace(/:\s*$/, '')} (${sent.has(k) ? '이 대화에서 이미 본 것과' : '행동 전과'} 같은 ${j - i}줄, ref 그대로 사용 가능. 펼치려면 snapshot ref=${ref})`);
      } else {
        if (j - i >= minLines) shownKeys.push(k);
        out.push(lines[i]);
        walk(i + 1, j);
      }
      i = j;
    }
  };
  walk(0, lines.length);
  for (const k of shownKeys) sent.add(k);
  return out.join('\n');
}

type RecordedStep = Extract<ObservationStep, { url: string }>;
type ActionDetails = Pick<RecordedStep, 'target' | 'targetRole' | 'targetSpec' | 'ambiguousTarget' | 'value'>;
const TARGET_ACTIONS = ['click', 'fill', 'select', 'check'] as const;
type TargetAction = typeof TARGET_ACTIONS[number];
const hasTarget = (op: ObservationOp): op is TargetAction => TARGET_ACTIONS.some(action => action === op);
const actionTarget = (step: RecordedStep): Target =>
  step.targetSpec ?? { role: step.targetRole!, name: `^${escapeRegExp(step.target!)}$` };
const targetUnknown = (step: RecordedStep) => step.ambiguousTarget ||
  (step.targetSpec === undefined ? !step.target?.trim() || !step.targetRole?.trim() : !(step.targetSpec?.role || step.targetSpec?.text));

// 실제 입력값이 이름이나 인접 라벨로 노출되어도 locator 데이터에는 넣지 않는다.
function usesInputValue(target: Target, value: string): boolean {
  return [target.name, target.text, target.href, target.anchor].some(part => part?.includes(escapeRegExp(value)) || part?.includes(value))
    || !!(target.within && usesInputValue(target.within, value));
}

/** 현재 화면을 열기 전에 기록 자체에서 단정할 수 있는 재생 중단 사유다. */
export function replayActionProblem(step: ObservationStep): string | undefined {
  if (!step || step.uncertain || !CHANGES_PAGE.has(step.op) || typeof step.url !== 'string' || !step.url)
    return '실행 여부 또는 행동이 불명확한 기록';
  if ([step.value, step.target, step.targetRole, step.requestedUrl].some(x => x !== undefined && typeof x !== 'string'))
    return '행동에 필요한 값이 불명확한 기록';
  if ([step.value, step.target, step.url, step.requestedUrl].some(x => x?.includes(PASSWORD_MASK))) return '마스크된 값이 있는 기록';
  if (hasTarget(step.op) && targetUnknown(step)) return '원래 대상이 불명확한 기록';
  if (((step.op === 'fill' || step.op === 'select') && typeof step.value !== 'string') ||
      (step.op === 'press' && !step.value?.trim()) ||
      (step.op === 'viewport' && step.value !== 'desktop' && step.value !== 'mobile')) return '행동에 필요한 값이 불명확한 기록';
  if (step.op === 'press') {
    if (isHistoryKey(step.value!)) return '원래 탭의 브라우저 방문 기록을 확인할 수 없음';
    if (targetUnknown(step)) return '원래 키 입력의 포커스가 불명확한 기록';
  }
}

function browserTools(page: Page, policy: Policy, pinned: Map<string, Pinned>, violations: string[], seen: string[],
  nextTarget: () => string, onUrl: (url: string) => void, steps: ObservationStep[], initial?: StorageState,
  confirm?: { observations: Observation[]; aliases: Map<string, string | undefined>; blocked?: string[] }): Tool[] {
  // 이 대화에서 모델에게 보낸 snapshot 하위 트리(collapseSeen).
  const sent = new Set<string>();
  // 우리 정책이 막은 앱 자신의 요청(금지 주소·쓰기 차단). 알리지 않으면 앱이 띄운 "실패" 알림을 앱 결함으로 읽는다
  // (Maison 11/11: deny가 막은 로그아웃을 "로그아웃 실패" 결함으로 관찰하고, 로그인 상태에서 못 빠져나와 폼을 계획하지 못함).
  const ours: string[] = [];
  page.on('requestfailed', r => {
    // route.abort('blockedbyclient')는 Chromium에서 "net::ERR_BLOCKED_BY_CLIENT.Inspector"로 온다.
    if (!r.failure()?.errorText.startsWith('net::ERR_BLOCKED_BY_CLIENT')) return;
    let u: URL; try { u = new URL(r.url()); } catch { return; }
    if (!policy.origins.includes(u.origin)) return;
    const why = policy.deny?.some(d => r.url().includes(d)) ? '앱 설정의 금지 주소' : ['GET', 'HEAD', 'OPTIONS'].includes(r.method()) ? '금지 주소로 가는 리다이렉트' : '쓰기 차단';
    ours.push(`${r.method()} ${u.pathname} (${why})`);
  });
  const allowedUrl = (url: string) => {
    const href = new URL(url, page.url()).href;
    if (!policy.origins.includes(new URL(href).origin)) throw new Error(`허용되지 않은 origin: ${url}`);
    if (policy.deny?.some(d => href.includes(d))) throw new Error(`앱 설정에서 금지한 주소라 열지 않음(로그인 상태를 끊는 주소): ${url}`);
    return href;
  };
  // 마지막 이동 뒤 행동이 없으면 지금 화면은 URL만으로 다시 만들 수 있으므로, pin한 대상이 새로 열어도 있는지 확인한다.
  let acted = false;
  let replaying = false;
  const actionPins = new Map<string, Pinned>();
  // 화면 상태: URL, 포커스된 요소, ai 모드 접근성 트리. settle도 같은 모드로 찍으므로 모델이 받은 ref 표를 바꾸지 않는다.
  type State = { key: string; tree: string; url: string };
  const read = async (ref?: string, depth?: number) => (await exploreSnapshot(page, ref, depth)).lines.join('\n');
  const state = async (): Promise<State> => {
    const screen = await exploreSnapshot(page).catch(() => undefined);
    const tree = screen?.lines.join('\n') ?? '';
    // 입력값만 바뀌어도 정체로 세지 않는다. 원문 비교 키는 대화나 보고서로 보내지 않는다.
    return { tree, url: page.url(), key: `${page.url()}\n${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200) ?? '').catch(() => '')}\n${screen?.raw ?? ''}` };
  };
  const beforeAction = () => replaying ? undefined : state();
  // constraint 인용은 모델에게 실제로 보여 준 텍스트로만 확인하므로 보여 준 snapshot을 seen에 남긴다.
  const shown = (text: string) => { seen.push(text); return text; };
  /** 상한 안으로 줄인 snapshot. 페이지 전체는 같은 화면 접기를 거친다(unchanged: 행동 전과 같은 하위 트리도 접는다). 영역 snapshot은 접지 않는다(펼치기 포함). */
  const fit = async (ref: string | undefined, limit: number, unchanged?: Set<string>) => {
    const full = ref ? await read(ref) : collapseSeen(await read(), sent, 6, unchanged);
    if (full.length <= limit) return full;
    for (let depth = 8; depth >= 2; depth--) {
      const part = await read(ref, depth);
      if (part.length <= limit) return `${part}\n(깊이 ${depth}까지만 표시. 자세히 볼 영역의 ref로 다시 snapshot하세요.)`;
    }
    return `${(await read(ref, 1)).slice(0, limit)}\n(너무 커서 일부만 표시. 영역 ref로 다시 snapshot하세요.)`;
  };
  let still = 0;
  // 행동 뒤에는 바뀐 화면을 함께 돌려준다. "클릭함"만 주면 모델은 바뀐 화면을 보려고 한 턴을 더 쓰고(Maison 11/14: 클릭 직후 snapshot 770번),
  // 그사이 다시 그려진 요소의 옛 ref를 써서 실패했다(집터 11/16: 옛 ref 오류 61번). 행동 전과 같은 영역은 접어 크기를 줄인다.
  const after = async (what: string, before: State | undefined, step: Omit<RecordedStep, 'url'>): Promise<ToolOutcome> => {
    const ready = await settle(page, SETTLE_TIMEOUT);
    onUrl(page.url());
    const mine = [...new Set(ours.splice(0))];
    if (!before) {
      const reason = mine.length ? `테스트 정책이 막은 앱 요청: ${mine.slice(0, 5).join(', ')}`
        : !ready ? '다음 행동에 필요한 화면 준비 상태를 확인하지 못함' : undefined;
      steps.push(reason ? { op: step.op, uncertain: true } : { ...step, url: page.url() });
      return reason ? { text: reason, isError: true } : { text: '' };
    }
    const now = await state();
    still = now.key === before.key ? still + 1 : 0;
    let screen = '';
    if (!still) {
      // 같은 화면 안의 변화는 바뀐 요소만 보낸다. 다른 페이지로 갔거나 화면 대부분이 다시 그려졌으면 전체(접은 상태)를 보낸다.
      const path = (u: string) => { try { const x = new URL(u); return x.pathname + x.hash; } catch { return u; } };
      const diff = path(now.url) === path(before.url) ? screenDiff(before.tree, now.tree) : undefined;
      if (diff !== undefined && diff.length <= AFTER_CHARS) {
        screen = diff ? `\n바뀐 부분(행동 전과 비교, 나머지는 그대로. 전체가 필요하면 snapshot):\n${shown(diff)}` : '\n(화면 요소는 그대로, 포커스·주소만 바뀜)';
      } else {
        const unchanged = new Set<string>();
        collapseSeen(before.tree, unchanged);
        screen = `\n바뀐 화면:\n${shown(await fit(undefined, AFTER_CHARS, unchanged).catch(() => '(화면을 읽지 못함. snapshot을 다시 받으세요)'))}`;
      }
    }
    const text = `${what}${still ? ` (화면 변화 없음, ${still}번 연속)` : ''}. 현재 URL: ${page.url()}${violations.length ? `\n정책 위반: ${violations.join(', ')}` : ''}`
      + (mine.length ? `\n테스트 정책이 막은 앱 요청(앱 결함 아님): ${mine.slice(0, 5).join(', ')}. 이 요청 뒤 화면의 실패 알림·변화 없음은 앱 결함으로 적지 마세요. 이 요청이 필요한 행동은 실행에서도 막힙니다. 처음 상태로 돌아가려면 restart를 쓰세요.` : '')
      + screen + resourceMonitor(page).guidance();
    steps.push({ ...step, url: now.url });
    if (still >= STALL_END) return { text, stall: `화면이 바뀌지 않는 행동 ${still}번 연속` };
    if (still >= STALL_WARN) return { text: `${text}\n화면이 바뀌지 않는 행동이 이어집니다. 지금까지 찾은 기능으로 계획을 제출하거나 다른 기능을 보세요. ${STALL_END}번 연속이면 이 대화를 끝냅니다.` };
    return { text };
  };
  const ref = { type: 'string', description: 'snapshot의 ref (예: e12)' } as const;
  const viewportNow = (): Viewport => page.viewportSize()?.width === MOBILE.width ? 'mobile' : 'desktop';
  // 행동 전에 pin과 같은 해석을 한 번 시도한다. 느리거나 실패한 해석 때문에 원래 행동을 막지 않는다.
  const describeAction = async (loc: Locator, ref?: string, value?: string): Promise<ActionDetails> => {
    const [nodes, element] = await Promise.all([
      loc.ariaSnapshotJSON({ mode: 'ai', depth: 1, timeout: ACTION_TARGET_TIMEOUT }).catch(() => []) as Promise<AriaNode[]>,
      loc.evaluate((el, pattern) => {
        const input = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
        const editable = el instanceof HTMLElement && el.isContentEditable;
        const named = [el.getAttribute('placeholder'), el.getAttribute('title')].some(s => s && new RegExp(pattern, 'i').test(s));
        const secret = (el instanceof HTMLInputElement && el.type === 'password') || ((input || editable) && named);
        return { secret, field: input || editable, mainFrame: el.ownerDocument.defaultView === el.ownerDocument.defaultView?.top,
          frame: el.matches('iframe, frame'), input: secret ? '' : input ? el.value : editable ? el.textContent ?? '' : '' };
      }, PASSWORD_NAME.source, { timeout: ACTION_TARGET_TIMEOUT }).catch(() => undefined),
    ]);
    const byRef = parseSnapshot(nodes);
    const node = ref ? byRef.get(ref) : byRef.size === 1 ? byRef.values().next().value : undefined;
    if (!element || element.secret || node?.role === 'password' || (element.field && PASSWORD_NAME.test(node?.name ?? '')) ||
        (value !== undefined && (!node || element.frame))) {
      return { target: PASSWORD_MASK, ...(value === undefined ? {} : { value: PASSWORD_MASK }) };
    }
    const target = node?.name || node?.role;
    const targetRole = node?.role;
    const details = { target, targetRole, ...(value === undefined ? {} : { value }) };
    const actionRef = node?.ref;
    if (element.mainFrame && actionRef) {
      const timer = new AbortController();
      try {
        const result = await Promise.race([
          resolveRef(page, actionRef, ACTION_TARGET_TIMEOUT),
          delay(ACTION_TARGET_TIMEOUT, undefined, { signal: timer.signal }),
        ]);
        const input = element.input.replace(/\s+/g, ' ').trim();
        if (result?.ok && (!input || (!target?.includes(input) && !usesInputValue(result.target, input)))) {
          return { ...details, targetSpec: result.target };
        }
      } catch { /* 실패한 ref 해석은 기록만 생략한다. */ }
      finally { timer.abort(); }
    }
    return { ...details, ambiguousTarget: true };
  };
  const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[],
    run: (input: any) => Promise<string | ToolOutcome>): Tool => ({
    def: { name, description, strict: true, input_schema: { type: 'object', properties, required, additionalProperties: false } },
    run: async input => {
      try {
        const r = await run(input);
        return typeof r === 'string' ? { text: r } : r;
      } catch (e) {
        if (CHANGES_PAGE.has(name)) steps.push({ op: name as ObservationOp, uncertain: true });
        // 화면이 다시 그려지면 ref가 바뀐다. Playwright 원문 오류만 주면 모델이 다른 옛 ref로 거듭 실패했다(집터 11/16: 61번). 지금 화면을 함께 준다.
        if (input?.ref && /does not match any element|Invalid frame in aria-ref/.test(String((e as Error).message))) {
          return { text: `${input.ref}는 지금 화면에 없는 ref입니다(행동·이동 뒤 화면이 다시 그려져 ref가 바뀜). 아래 지금 화면의 ref를 쓰세요.\n${shown(await fit(undefined, AFTER_CHARS).catch(() => ''))}`, isError: true };
        }
        throw e;
      }
    },
  });

  async function navigate(url: string, restart = false) {
    const href = allowedUrl(url);
    const before = await beforeAction();
    if (restart) {
      // setStorageState는 쿠키·로컬 저장소·IndexedDB를 지우고 다시 넣는다. sessionStorage는 현재 origin 것을 지운다.
      await page.evaluate(() => sessionStorage.clear()).catch(() => {});
      await page.context().setStorageState((initial ?? { cookies: [], origins: [] }) as Parameters<BrowserContext['setStorageState']>[0]);
    }
    await page.goto(href);
    acted = false;
    return after(restart ? '처음 상태로 되돌리고 이동함' : '이동함', before, { op: restart ? 'restart' : 'navigate',
      ...(href === page.url() ? {} : { requestedUrl: href }),
      ...(restart ? { note: '브라우저 상태만 되돌립니다. 서버 상태 초기화는 별도입니다.' } : {}) });
  }

  async function act(op: TargetAction, loc: Locator, ref?: string, value?: string, recorded?: RecordedStep) {
    if (op === 'click' || op === 'check') {
      const denied = await deniedLink(loc, policy);
      if (denied) throw new Error(`앱 설정에서 금지한 주소라 누르지 않음(로그인 상태를 끊는 주소): ${denied}. 이 행동은 계획에도 넣지 마세요`);
    }
    acted = true;
    const before = await beforeAction();
    const target = recorded ? { target: recorded.target, targetRole: recorded.targetRole, targetSpec: recorded.targetSpec, value }
      : await describeAction(loc, ref, value);
    await point(page, loc, op, target.value);
    if (op === 'click') await loc.click({ timeout: ACTION_TIMEOUT });
    else if (op === 'fill') await loc.fill(value!, { timeout: ACTION_TIMEOUT });
    else if (op === 'check') await loc.check({ timeout: ACTION_TIMEOUT });
    else await loc.selectOption({ label: value }, { timeout: ACTION_TIMEOUT });
    const what = { click: `${ref} 클릭함`, fill: `${ref}에 입력함`, select: `${ref}에서 선택함`, check: `${ref} 체크함` }[op];
    return after(what, before, { op, ...target });
  }

  async function press(key: string, recorded?: RecordedStep, loc?: Locator) {
    const focus = page.locator(':focus');
    if (loc && await focus.and(loc).count() !== 1)
      return { text: '현재 키 입력의 포커스가 원래 기록과 다름', isError: true };
    const textKey = !NON_TEXT_KEY.test(key) && !isHistoryKey(key);
    if (replaying && textKey && await focus.and(passwordFields(page)).count().then(n => n > 0, () => true))
      return { text: '현재 비밀번호 칸에 문자 키를 입력하지 않음', isError: true };
    acted = true;
    const before = await beforeAction();
    const target: ActionDetails = recorded ? { target: recorded.target, targetRole: recorded.targetRole, targetSpec: recorded.targetSpec }
      : !isHistoryKey(key) ? await describeAction(focus, undefined, textKey ? key : undefined) : {};
    const value = target.value ?? key;
    await point(page, undefined, 'press', value);
    if (loc) await loc.press(key, { timeout: ACTION_TIMEOUT });
    else await pressKey(page, key, ACTION_TIMEOUT);
    return after(`${value} 누름`, before, { op: 'press', ...target, value });
  }

  async function viewport(size: Viewport) {
    const before = await beforeAction();
    await page.setViewportSize(VIEWPORTS[size]);
    return after(`화면 크기 ${size}`, before, { op: 'viewport', value: size });
  }

  async function replayReport(observationId: string): Promise<ToolOutcome> {
    actionPins.clear();
    const report = confirm?.observations.find(o => o.observationId === observationId);
    if (!observationId || !report) return { text: '이 확인 대화에 배정된 관찰 ID를 쓰세요.', isError: true };
    const history = report.evidence?.steps ?? [];
    const first = history[0];
    if (!first || first.uncertain || !['navigate', 'restart'].includes(first.op) || !report.occurrence?.viewport)
      return { text: '재생 0단계: 원래 시작 URL·로그인·화면 크기의 기록이 없습니다.', isError: true };
    if (report.occurrence.login !== (initial ? 'authenticated' : 'anonymous'))
      return { text: '재생 0단계: 원래 대화와 로그인 조건이 다릅니다.', isError: true };

    ours.length = 0;
    still = 0;
    let completed = 0;
    let reason: string | undefined;
    replaying = true;
    try {
      await page.setViewportSize(first.startViewport ?? DESKTOP);
      for (let i = 0; i < history.length; i++) {
        const step = history[i];
        reason = replayActionProblem(step);
        if (reason || step.uncertain) break;
        const beforeSteps = steps.length;
        const beforeViolations = violations.length;
        const beforeBlocked = confirm?.blocked?.length ?? 0;
        let out: ToolOutcome;
        let pin: Pinned | undefined;
        try {
          if (step.op === 'navigate' || step.op === 'restart') {
            const url = step.requestedUrl ?? step.url;
            out = await navigate(url, i === 0 || step.op === 'restart');
          } else if (step.op === 'viewport') out = await viewport(step.value as Viewport);
          else if (step.op === 'press' || hasTarget(step.op)) {
            const target = actionTarget(step);
            const loc = toLocator(page, target);
            const count = await loc.count();
            if (count !== 1) {
              reason = `현재 화면에서 ${step.op === 'press' ? '포커스 ' : ''}대상이 ${count}개`; break;
            }
            if (step.targetSpec && await shapeChanged(page, target)) { reason = '원래 대상의 영역 구조가 바뀜'; break; }
            if ((step.op === 'fill' || step.op === 'select') && await loc.and(passwordFields(page)).count()) {
              reason = '현재 대상이 비밀번호 칸이라 값을 입력하지 않음'; break;
            }
            if (step.op === 'select' && await loc.evaluate((el, label) => el instanceof HTMLSelectElement
              ? Array.from(el.options).filter(option => option.label === label).length : 0, step.value, { timeout: ACTION_TIMEOUT }) !== 1) {
              reason = '현재 화면에서 선택 옵션을 유일하게 찾지 못함'; break;
            }
            if (step.op === 'press') out = await press(step.value!, step, loc);
            else {
              pin = { target, group: false, url: page.url(), viewport: viewportNow(), pinnedAt: steps.length };
              out = await act(step.op, loc, undefined, step.value, step);
            }
          } else { reason = '지원하지 않는 행동'; break; }
        } catch (e) {
          const blocked = ours.splice(0);
          reason = blocked.length ? `테스트 정책이 막은 앱 요청: ${blocked.slice(0, 5).join(', ')}`
            : /금지한 주소|허용되지 않은 origin/.test(String((e as Error).message)) ? '테스트 정책이 막은 주소'
            : '행동을 끝냈는지 확인하지 못함';
          steps.push({ op: step.op, uncertain: true });
          break;
        }
        const blockedSocket = confirm?.blocked?.slice(beforeBlocked).some(entry => entry.startsWith('WS ') &&
          policy.origins.includes(new URL(entry.slice(3).replace(/^ws/, 'http')).origin));
        reason = blockedSocket ? '테스트 정책이 막은 앱 요청: WebSocket (쓰기 차단)'
          : out.isError ? out.text : violations.length > beforeViolations ? '이동 중 정책 위반'
          : page.url() !== step.url ? '기록과 다른 URL에 도착함' : undefined;
        if (reason) {
          if (steps.length > beforeSteps) steps[steps.length - 1] = { op: step.op, uncertain: true };
          break;
        }
        if (pin) actionPins.set(`replay:${i + 1}`, pin);
        completed++;
      }
    } catch { reason = '원래 화면 크기를 설정하지 못함'; }
    finally { replaying = false; }
    const size = page.viewportSize();
    if (!reason && page.url() !== report.occurrence.url) reason = '원래 보고와 다른 URL에 도착함';
    if (!reason && (size?.width !== report.occurrence.viewport.width || size?.height !== report.occurrence.viewport.height))
      reason = '기록과 다른 화면 크기';
    sent.clear();
    const screen = await fit(undefined, SNAPSHOT_CHARS).then(shown, () => '(현재 화면을 읽지 못함)');
    return { text: [`재생 ${completed}/${history.length}단계 성공`,
      ...(reason ? [`중단(${Math.min(completed + 1, history.length)}번): ${reason}`] : []),
      ...(actionPins.size ? [`pin할 수 있는 행동 대상: ${[...actionPins].map(([ref, p]) => `${ref} ${JSON.stringify(p.target)}`).join(', ')}`] : []),
      `현재 화면 snapshot:\n${screen}`].join('\n'), ...(reason ? { isError: true } : {}) };
  }

  return [
    tool('snapshot', '현재 페이지(또는 ref 영역)의 접근성 트리를 ref와 함께 읽는다.', { ref: { ...ref, description: '생략하면 페이지 전체' } }, [],
      async ({ ref }) => {
        return shown(await fit(ref, SNAPSHOT_CHARS)) + resourceMonitor(page).guidance();
      }),
    tool('navigate', '허용 origin 안의 URL로 이동한다.', { url: { type: 'string' } }, ['url'], ({ url }) => navigate(url)),
    // 탐색 중 로그인·가입·담기로 바뀐 브라우저 상태는 되돌릴 길이 없었다(로그아웃은 금지 주소일 수 있다). 실행의 시나리오 시작 상태와 같은 상태로 돌린다.
    tool('restart', '브라우저 상태(쿠키·저장소·로그인 여부)를 이 대화를 시작할 때로 되돌리고 URL을 연다. 실행 시나리오도 이 상태에서 시작한다. '
      + '로그인·가입·담기처럼 상태를 바꾼 뒤 처음 상태의 화면(로그인 폼, 빈 장바구니 등)을 다시 보고 pin할 때 쓴다. 서버에 저장된 데이터는 되돌리지 않는다.',
      { url: { type: 'string' } }, ['url'], ({ url }) => navigate(url, true)),
    tool('click', '요소를 클릭한다.', { ref }, ['ref'],
      ({ ref }) => act('click', page.getByRef(ref), ref)),
    tool('fill', '입력칸에 값을 채운다.', { ref, value: { type: 'string' } }, ['ref', 'value'],
      ({ ref, value }) => act('fill', page.getByRef(ref), ref, value)),
    tool('select', '선택 상자에서 옵션을 고른다.', { ref, value: { type: 'string', description: '옵션 라벨' } }, ['ref', 'value'],
      ({ ref, value }) => act('select', page.getByRef(ref), ref, value)),
    tool('check', '체크박스나 라디오 버튼을 체크한다.', { ref }, ['ref'],
      ({ ref }) => act('check', page.getByRef(ref), ref)),
    tool('press', '키를 누른다 (예: Enter, Escape, Tab). 브라우저 뒤로·앞으로 가기는 대상 없이 Alt+ArrowLeft·Alt+ArrowRight.', { key: { type: 'string' } }, ['key'],
      ({ key }) => press(key)),
    // 접근성 트리로는 겹침·잘림이 보이지 않는다. 시각 검사(read visual)를 계획할 근거를 보려고 지금 보이는 영역만 찍는다.
    tool('screenshot', '지금 보이는 화면을 이미지로 본다. 겹침·잘림처럼 접근성 트리로 알 수 없는 화면 상태를 확인할 때만 쓴다(이미지는 비용이 크다).', {}, [],
      async () => {
        const { image, maskBoxes } = await maskedScreenshot(page, { locateMasks: true });
        return { text: `현재 URL: ${page.url()}, 화면 크기 ${JSON.stringify(page.viewportSize())}\n${maskGuidance(maskBoxes)}`, image: image.toString('base64') };
      }),
    ...(confirm ? [tool('replay_report', '관찰 ID의 원래 시작 상태를 열고 기록된 행동을 순서대로 재생한다. 현재 화면 snapshot, 성공한 단계, 중단 사유를 돌려준다. 화면과 상태를 맞추는 용도다.',
      { observationId: { type: 'string' } }, ['observationId'], ({ observationId }) => replayReport(observationId))] : []),
    tool('pin', '계획에 쓸 요소를 고정하고 대상 ID(T1 등)를 받는다. pin만 하는 응답을 따로 쓰지 말고 다른 pin·이어서 할 행동(click·fill 등)과 같은 응답에서 행동보다 먼저 부른다(적은 순서대로 실행되고, pin이 실패하면 뒤 행동은 하지 않는다). 받은 대상 ID는 결과를 본 뒤에 계획에 쓴다(같은 응답의 add_scenarios에서 짐작해 쓰지 않는다).개수를 세거나 항목들을 읽을 요소는 group=true. '
      + 'ref가 없는 텍스트(예: "- text: 합계 100원")는 그 줄을 담은 요소의 ref와 text로 고정한다. '
      + '새로고침마다 바뀌는 목록(추천 등)의 요소는 position=true로 이름 대신 순서로 고정한다. '
      + '카드·링크를 눌러 연 페이지의 주 제목(h1)처럼 열린 페이지마다 글자가 바뀌는 제목도 position=true로 고정하면 글자와 무관하게 "페이지 주 제목"을 읽는다.'
      + (confirm ? ' 확인 대화에서는 as에 새 P번호를 정하고, 같은 응답의 add_scenarios target에 이 별칭을 쓸 수 있다. 가장 최근 재생 결과에 표시된 replay:N은 개별 행동 대상으로 고정할 수 있다.' : ''),
      { ref, group: { type: 'boolean' }, text: { type: 'string', description: 'ref 요소 안의 텍스트 (선택)' },
        position: { type: 'boolean', description: '이름 대신 라벨 영역 안 순서로 고정 (선택)' },
        ...(confirm ? { as: { type: 'string', description: '이 대화에서 처음 쓰는 별칭 (예: P1)' } } : {}) }, ['ref', 'group'],
      async ({ ref, group, text, position, as }) => {
        if ([text !== undefined, group, position].filter(Boolean).length > 1) throw new Error('text·group·position은 함께 쓸 수 없음');
        const aliases = confirm?.aliases;
        if (aliases && as !== undefined) {
          if (typeof as !== 'string' || !/^P\d+$/.test(as)) throw new Error('as는 P 뒤에 숫자를 쓰세요');
          const used = aliases.has(as);
          aliases.set(as, undefined);
          if (used) throw new Error(`${as}는 이미 썼습니다. 새 별칭으로 고정하세요.`);
        }
        if (confirm && typeof ref === 'string' && ref.startsWith('replay:')) {
          const pin = actionPins.get(ref);
          if (!pin || group || text !== undefined || position) throw new Error('가장 최근 재생에 성공한 개별 행동의 ref만 고정할 수 있음');
          const id = nextTarget();
          pinned.set(id, pin);
          if (as !== undefined) confirm.aliases.set(as, id);
          return `${id} = ${JSON.stringify(pin.target)}${as !== undefined ? ` (${as})` : ''}`;
        }
        const r = text !== undefined ? await resolveText(page, ref, text) : group ? await resolveGroup(page, ref)
          : position ? await resolvePosition(page, ref) : await resolveRef(page, ref);
        if (!r.ok) throw new Error(`${ref}를 고정할 수 없음: ${REASONS[r.reason]}`);
        if (!acted && !(await stableOnReload(page, r.target, group, SETTLE_TIMEOUT))) {
          throw new Error(`${ref}는 같은 페이지를 새로 열면 사라지는 요소라 재실행할 수 없음. `
            + '바뀌는 목록이면 position=true로 순서로 고정하고, 기대값은 클릭 전에 읽은 값(expected_from)으로 비교하세요.');
        }
        const id = nextTarget();
        const vp = viewportNow();
        // 실행기와 같은 규칙으로 지금 글자를 읽어 둔다. 계획 검사가 unit·pick을 이 글자에 미리 대 본다(plan.ts dryRun).
        const sample = await (async () => {
          const loc = toLocator(page, r.target);
          const one = async (l: typeof loc) => ariaText(await l.ariaSnapshotJSON({ mode: 'ai' }) as AriaNode[]);
          return group ? JSON.stringify(await Promise.all((await loc.all()).map(one))) : (await loc.count()) === 1 ? await one(loc) : undefined;
        })().catch(() => undefined);
        pinned.set(id, { target: r.target, group, url: page.url(), pinnedAt: steps.length, ...(vp === 'mobile' ? { viewport: vp } : {}), ...(sample === undefined ? {} : { sample }) });
        if (aliases && as !== undefined) aliases.set(as, id);
        return `${id} = ${JSON.stringify(r.target)}${aliases && as !== undefined ? ` (${as})` : ''}`;
      }),
  ];
}

const REASONS: Record<string, string> = {
  unknown_ref: '현재 snapshot에 없는 ref (페이지가 바뀌었으면 다시 snapshot)',
  unnamed: '이름·텍스트가 없고, 가까운 영역에 기준이 될 고유한 라벨도 없어 식별할 수 없음',
  value_only: '숫자 값만 있고, 가까운 영역에 기준이 될 고유한 라벨도 없어 값이 바뀌면 식별할 수 없음',
  // 같은 이름 항목이 둘 있는 목록에서 그 항목만 거부된 뒤 기능 전체를 포기하는 일이 있었다(email 11/8: 내게 보낸 메일이 받은·보낸 두 줄). 다른 길을 알려 준다.
  // group: true로 다시 해도 같은 이유로 실패하던 안내였다(집터 11/16: 고정 실패 105번 중 묶음 77번). 실제로 되는 방법만 적는다.
  ambiguous: '같은 모양의 요소와 구분되지 않고, 가까운 고유 라벨(제목 등)로도 범위를 정하지 못함. '
    + '목록·표 전체를 읽으려면 목록 컨테이너가 아니라 항목 하나(listitem·row, 표의 열은 그 열의 칸 하나)를 group: true로 pin하세요. '
    + '하나만 쓸 거면 이름이 겹치지 않는 요소나 그 요소를 담은 이름 있는 영역 안의 요소를 고르세요. 같은 ref로 다시 시도하지 마세요',
  text_not_found: '그 ref 요소가 직접 담은 텍스트가 아님 (- text: 줄의 바로 위 요소 ref를 쓰세요)',
};

const source = {
  type: 'object', additionalProperties: false, required: ['kind'],
  properties: { kind: { enum: ['requirement', 'constraint', 'observed', 'inferred'] }, id: { type: 'string', description: 'requirement의 요구사항 ID' },
    rule: { type: 'string', description: 'inferred: 일반 규칙 목록의 규칙 ID' },
    quote: { type: 'string', description: 'requirement: 요구사항 원문 인용 / constraint: 화면 안내·제약 원문 인용 / inferred: 이 검사에 규칙이 적용되는 이유' } },
};
const DRAFT_SCHEMA: Anthropic.Tool.InputSchema = {
  type: 'object', additionalProperties: false, required: ['scenarios', 'unplanned'],
  properties: {
    features: { type: 'array', description: '탐색으로 찾은 기능. 요구사항에 없는 기능도 적는다', items: {
      type: 'object', additionalProperties: false, required: ['id', 'name', 'page'],
      properties: { id: { type: 'string', description: 'F1, F2 ...' }, name: { type: 'string' }, page: { type: 'string', description: '기능이 있는 페이지 URL' },
        requirements: { type: 'array', items: { type: 'string' }, description: '관련 요구사항 ID (있으면)' } } } },
    scenarios: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['id', 'title', 'covers', 'start', 'steps', 'checks'],
      properties: {
        id: { type: 'string', description: 'S1, S2 ...' }, title: { type: 'string' },
        covers: { type: 'array', items: { type: 'string' }, description: '요구사항(R#) 또는 기능(F#) ID' },
        start: { type: 'object', additionalProperties: false, required: ['url'], properties: { url: { type: 'string' } } },
        steps: { type: 'array', items: {
          type: 'object', additionalProperties: false, required: ['id', 'op'],
          properties: { id: { type: 'string', description: 'S1.A1 ...' }, op: { enum: ['click', 'fill', 'select', 'press'] },
            target: { type: 'string', description: 'pin으로 받은 대상 ID' }, value: { type: 'string', description: 'fill/select 값, press 키' } } } },
        checks: { type: 'array', items: {
          type: 'object', additionalProperties: false, required: ['id', 'after', 'read', 'op', 'source'],
          properties: { id: { type: 'string', description: 'S1.C1 ...' }, after: { type: 'string', description: '"start" 또는 이 시나리오의 단계 ID' },
            target: { type: 'string', description: 'read url이면 생략' },
            read: { enum: READS },
            // record: 판정하지 않고 값만 읽어 뒤 검사의 expected_from 기준으로 쓴다. 모델이 자동 고침 안내에서 보고 쓰는데 형식이 없어 거부되던 것을 정식으로 받는다(12/1).
            op: { enum: COMPARES, description: 'record는 판정 없이 값만 읽어 둔다(뒤 검사의 expected_from 기준용, expected·근거 없이 source observed)' },
            expected: { type: 'string', description: '고정 기대값. expected_from과 둘 중 하나' },
            questionId: { type: 'string', description: '답에 따라 이 검사의 기대가 바뀌는 경우에만 ask_user 질문 ID' },
            expected_from: { type: 'string', description: '같은 시나리오의 앞선 검사 ID. 그 검사가 읽은 실제 값을 기대값으로 쓴다' },
            offset: { type: 'integer', description: 'expected_from 값의 첫 숫자에 더할 수 (예: 증가 버튼 1번 = 1)' },
            pick: { type: 'string', description: '읽은 글자(items면 항목마다, url이면 주소)에서 비교할 부분만 뽑는 정규식. 첫 괄호 묶음, 없으면 맞은 부분 전체. unit으로 고를 수 없을 때만' },
            unit: { type: 'string', description: '읽은 글자에서 이 단위의 숫자 하나를 꺼내 비교(㎡·평·%·건 등 화면 단위 글자, 금액 amount, 날짜 date). 기대값·관측 참조에도 같은 규칙' },
            source,
            precondition: { type: 'boolean', description: 'true면 시작 조건 확인. 실패하면 뒤 행동을 하지 않고 준비 실패로 남긴다' } } } },
      } } },
    unplanned: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['requirement', 'reason'],
      properties: { requirement: { type: 'string', description: '계획하지 못한 요구사항(R#) 또는 기능(F#) ID' }, reason: { type: 'string' } } } },
    observations: { type: 'array', description: '탐색 중 본 이상하거나 요구사항과 어긋나 보이는 점 (계획에 담지 못한 것 포함)', items: {
      type: 'object', additionalProperties: false, required: ['page', 'note'],
      properties: { page: { type: 'string' }, note: { type: 'string' } } } },
    withdraw: { type: 'array', items: { type: 'string' }, description: '앞선 제출에서 받아 둔 시나리오 중 뺄 ID (다시 제출할 때만)' },
  },
};
type AddInput = Draft & { withdraw?: string[]; next?: { feature: string; todo: string }[] };
const { unplanned: _unplanned, ...ADD_PROPS } = (DRAFT_SCHEMA as { properties: Record<string, unknown> }).properties;
/** add_scenarios: 마지막 제출과 같은 형식에서 unplanned를 빼고 next(이 기능에서 다음에 확인할 것)를 더한다 */
const ADD_SCHEMA: Anthropic.Tool.InputSchema = {
  type: 'object', additionalProperties: false, required: ['scenarios'],
  properties: { ...ADD_PROPS, next: { type: 'array', description: '이번에 다룬 기능에서 아직 확인하지 않은 것(예: 잘못된 값 입력, 다른 화면에 반영되는지). 진행 현황에 보이고, 그 기능의 시나리오를 다시 추가하면 지워진다', items: {
    type: 'object', additionalProperties: false, required: ['feature', 'todo'], properties: { feature: { type: 'string', description: '기능 ID (F#)' }, todo: { type: 'string' } } } } },
};
