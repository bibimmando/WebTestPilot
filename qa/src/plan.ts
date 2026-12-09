// 계획 계약. 모델은 submit_plan으로 Draft를 내고, 하네스가 검증한 뒤 대상(T#)을 실제 Target으로 바꿔 Plan으로 고정한다.
import { hashRoute, VIEWPORTS, type Target, type Viewport } from './browser.ts';
import { RULES, RULE_IDS, ruleOf } from './rules.ts';
import { byUnit } from './values.ts';

export type Requirement = { id: string; text: string };

export type Step = { id: string; op: 'click' | 'fill' | 'select' | 'press'; target?: string; value?: string };
/** visual: 계산할 수 없는 화면 판단(겹침·잘림·읽을 수 있음). 실행은 스크린샷만 남기고, 판정은 시각 판정이 조건별로 한다 */
export type Read = 'text' | 'value' | 'checked' | 'visible' | 'count' | 'url' | 'items' | 'visual';
/** record: 복제 실행(C4) 전용 "기록만" — 항상 통과하고 관측 참조용 값만 남긴다. 모델 계획에는 쓸 수 없다. */
/** satisfies: visual 전용. expected는 번호 붙인 조건 목록이고, 코드가 아니라 시각 판정이 조건마다 확인한다 */
/** all_in_range: 항목마다 숫자 하나(pick으로 뽑은 값, 큰 수 단위 환산)가 expected "최소~최대" 안에 있다(양 끝 포함, 한쪽은 비워도 됨) */
export type Op = 'satisfies' | 'record' | 'equals' | 'not_equals' | 'contains' | 'less' | 'greater' | 'same_number' | 'all_equal' | 'all_contain' | 'any_equal' | 'any_contain' | 'sorted_asc' | 'sorted_desc' | 'all_in_range';
/**
 * 비교 규칙의 근거. requirement = 요구사항 인용, constraint = 화면 안내·HTML 제약 인용(탐색 중 본 텍스트),
 * observed = 탐색 때 본 값(시작 시점의 기준·선행조건에만), inferred = 일반 규칙 목록(rules.ts)의 규칙 ID 인용(quote는 적용 조건 설명).
 */
export type Source = { kind: 'requirement' | 'constraint' | 'observed' | 'inferred'; id?: string; rule?: string; quote?: string };
export type Check = {
  id: string; after: string;
  /** read url에는 없다 */
  target?: string;
  read: Read; op: Op;
  /** 고정 기대값. expected_from과 둘 중 하나만 */
  expected?: string;
  /** 관측 참조: 같은 시나리오에서 앞서 실행된 검사가 기록한 실제 값을 기대값으로 쓴다 (예: 클릭 전 카드 이름 = 상세 제목) */
  expected_from?: string;
  /** 관측 참조에 더할 수 (예: 증가 버튼 1번이면 +1). 참조 값의 첫 숫자에 더한다 */
  offset?: number;
  source: Source;
  /** 선행조건: 실패하면 뒤 행동을 멈추고 "준비 실패"로 남긴다 (결함 아님) */
  precondition?: boolean;
  /** 이 질문의 답에 따라 이 검사만 기대가 달라진다. */
  questionId?: string;
  /** 확인 대화가 만든 검사만 원관찰의 읽기 URL을 계약에 둔다. */
  confirmationUrl?: string;
  confirmationReferenceUrl?: string;
  /** 읽은 글자(items면 항목마다)에서 비교할 부분만 뽑는 정규식. 괄호 묶음이 있으면 첫 묶음, 없으면 맞은 부분 전체.
   * 카드 한 장에 숫자가 여럿일 때(가격·면적·날짜) 그중 하나로 비교한다. 맞지 않는 글자가 있으면 값을 못 읽음이다. */
  pick?: string;
  /** 읽은 글자(items면 항목마다)에서 이 단위의 값 하나를 꺼내 비교한다(values.ts). '㎡'·'평'·'%'·'건' 같은 단위 글자, 금액은 'amount', 날짜는 'date'.
   * 같은 단위 값이 여럿이면 값을 못 읽음이다. pick과 함께 쓰지 않는다. */
  unit?: string;
};
/** covers: 요구사항(R#) 또는 탐색으로 찾은 기능(F#). variantOf: 같은 템플릿의 다른 페이지에서 실행하려고 복제한 원래 시나리오(C4) */
/** viewport: 실행 화면 크기. 없으면 desktop */
export type Scenario = { id: string; title: string; covers: string[]; start: { url: string }; viewport?: Viewport; steps: Step[]; checks: Check[]; variantOf?: string;
  /** 하네스만 붙인다: anon이면 로그인 없이 실행한다(로그인하지 않았을 때만 열리는 페이지 종류의 대화에서 나온 시나리오) */
  auth?: 'anon';
  /** 하네스만 붙인다: visual = 페이지 종류마다 넣는 기본 화면 판정(explore.ts autoVisual). 보고서가 공통 머리말 위반을 한 발견으로 묶는다 */
  auto?: 'visual' };
/** 탐색으로 찾은 기능. 요구사항에 없는 기능도 남긴다(자율 탐색). requirements는 관련 요구사항 ID */
export type Feature = { id: string; name: string; page: string; requirements?: string[] };
/** 탐색 중 ask_user로 남긴 업무 규칙 질문. 답을 기다리지 않는다. 답 받기는 M5·M7 */
export type Question = { id: string; page: string; question: string; options: string[]; feature?: string; overLimit?: boolean };
/** 탐색 중 관찰한 이상. 계획에 담지 못해도 보고서에 검토 대상으로 남긴다 */
/** kind: 탐색 뒤 분류(explore.ts classifyObservations). bug = 기준과 구체적으로 어긋난다는 주장(확인 대화 대상), 나머지는 참고 */
/** evidence: 탐색 AI가 report_issue로 본 순간 남긴 근거(그때 URL, 화면 기록에서 확인한 인용, 스크린샷 경로는 실행 폴더 기준) */
export type Observation = { page: string; note: string; kind?: ObservationKind; resource?: ResourceObservation;
  observationId?: string;
  occurrence?: { conversationId: string; url: string; login: 'authenticated' | 'anonymous'; viewport: { width: number; height: number } };
  confirmation?: { checkId?: string; measurement?: string; reason?: string };
  evidence?: {
  url: string; quote: string; shot?: string; shotError?: string;
  /** 기대·근거·절차가 없는 예전 저장본도 읽는다. */
  expected?: string; basis?: ObservationBasis; steps?: ObservationStep[]; excerpt?: string; ambiguousQuote?: true; measurement?: ObservationMeasurement;
} };
export type ObservationMeasurement = Pick<Check, 'read' | 'op' | 'expected' | 'offset' | 'unit' | 'pick'> & {
  target?: Target;
  reference?: { target: Target; url: string; read: Read; actionIndex: number };
};
export type ResourceObservation = { status: 'unverified' | 'policy-blocked' | 'recovered' | 'repeated-function-failure';
  url?: string; signal?: string; first?: { signal: string; quote: string } };
export type ObservationBasis = { kind: 'requirement' | 'screen' | 'compare' | 'inference'; detail: string; requirementId?: string; quote?: string };
export type ObservationOp = 'navigate' | 'restart' | 'click' | 'fill' | 'select' | 'press' | 'viewport';
export type ObservationStep = { op: ObservationOp; uncertain: true }
  | { op: ObservationOp; uncertain?: false; target?: string; targetRole?: string; ambiguousTarget?: true; value?: string; url: string; note?: string };
export type ObservationKind = 'bug' | 'suspect' | 'env' | 'tool' | 'note';
export type Draft = { features?: Feature[]; scenarios: Scenario[]; unplanned: { requirement: string; reason: string }[]; observations?: Observation[] };

/** 탐색 중 pin 도구로 확정한 대상. group은 count·items 검사용으로 여러 요소를 허용한다. */
/** viewport: pin한 화면 크기. 없으면 desktop. 같은 요소도 화면 크기에 따라 숨거나(메뉴 접힘) 바뀌므로 시나리오와 같은 크기에서 pin해야 한다 */
/** sample: pin할 때 읽은 글자(group이면 항목 JSON 배열). 계획 검사가 추출 규칙을 미리 대 본다. 계획에는 저장하지 않는다 */
export type Pinned = { target: Target; group: boolean; url: string; viewport?: Viewport; sample?: string; pinnedAt?: number };

export type Plan = {
  version: 1;
  /** 텍스트 읽기 규칙. 'name+content' = 이름과 안의 내용(2026-10-16~). 없으면 예전 규칙(이름만) */
  textRead?: 'name+content';
  requirements: Requirement[];
  features: Feature[];
  scenarios: Scenario[];
  unplanned: Draft['unplanned'];
  observations: Observation[];
  /** C4 복제 기록: 원본·페이지·만든 시나리오, 뺀 검사와 사유, 복제하지 않은 사유. 분모에서 숨기지 않기 위해 남긴다 */
  variants?: { from: string; url: string; to?: string; dropped: string[]; skipped?: string }[];
  questions: Question[];
  /** 탐색 때 시작 URL을 새로 열어 있음을 확인한 "대상ID 시작URL" 쌍. 실행 단계의 재검증도 같은 계약을 쓴다 */
  startVerified?: string[];
  targets: Record<string, Pinned>;
};

const NEEDS_VALUE = new Set(['fill', 'select', 'press']);
const OPS = ['click', 'fill', 'select', 'press'];
export const READS: Read[] = ['text', 'value', 'checked', 'visible', 'count', 'url', 'items', 'visual'];
export const COMPARES: Op[] = ['satisfies', 'record', 'equals', 'not_equals', 'contains', 'less', 'greater', 'same_number', 'all_equal', 'all_contain', 'any_equal', 'any_contain', 'sorted_asc', 'sorted_desc', 'all_in_range'];
const KINDS = ['requirement', 'constraint', 'observed', 'inferred'];
// 입력칸의 이름은 라벨이라 그 칸에 든 값과 따로 정해진다.
const FIELD_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton']);
/** 읽기 종류마다 쓸 수 있는 비교 */
const ALLOWED: Record<Read, Op[]> = {
  text: ['equals', 'not_equals', 'contains', 'less', 'greater', 'same_number'],
  value: ['equals', 'not_equals', 'contains', 'less', 'greater', 'same_number'],
  url: ['equals', 'not_equals', 'contains'],
  checked: ['equals', 'not_equals'],
  visible: ['equals', 'not_equals'],
  count: ['equals', 'not_equals', 'less', 'greater', 'same_number'],
  items: ['all_equal', 'all_contain', 'any_equal', 'any_contain', 'sorted_asc', 'sorted_desc', 'all_in_range', 'not_equals'],
  visual: ['satisfies'],
};

/** 시각 검사의 조건 목록. 한 줄이면 그 줄이 조건 하나다. 여러 줄이면 모든 줄이 "1." "2)"처럼 1부터 빠짐없이 번호가 붙어야 한다.
 * 번호 없는 줄이 섞이거나 번호가 건너뛰면 조건을 조용히 버리게 되므로 undefined(계획 거부). */
export function criteriaOf(expected: string): string[] | undefined {
  const rows = expected.split('\n').map(l => l.trim()).filter(Boolean);
  if (rows.length === 1 && !/^\d+[.)]/.test(rows[0])) return rows;
  const parsed = rows.map(l => l.match(/^(\d+)[.)]\s*(.+)$/));
  if (!rows.length || parsed.some((m, k) => !m || Number(m[1]) !== k + 1)) return undefined;
  return parsed.map(m => m![2].trim());
}
export const MAX_CRITERIA = 6;

/** 문자열 안의 첫 숫자 (쉼표 제거). "$1,450" → 1450, "장바구니 (2)" → 2. 없으면 NaN. */
export function numberIn(s: string): number {
  const m = s.match(/-?\d[\d,]*(?:\.\d+)?/);
  return m ? Number(m[0].replace(/,/g, '')) : NaN;
}

/** 관측 참조를 기대값으로 푼다. offset이 있으면 참조 값의 첫 숫자에 더한다. 풀 수 없으면 undefined. */
export function expectedFrom(c: Check, ref: string | undefined): string | undefined {
  if (ref === undefined || c.offset === undefined) return ref;
  const n = numberIn(ref);
  // 참조 문구 안의 숫자만 바꾼다: "장바구니 (0)" + 1 → "장바구니 (1)". shortcut: 천 단위 쉼표는 다시 붙이지 않는다.
  return Number.isNaN(n) ? undefined : ref.replace(/-?\d[\d,]*(?:\.\d+)?/, String(n + c.offset));
}

/** 정렬 검사의 expected: 무엇을 기준으로 정렬됐는지. 항목에 글자와 숫자가 함께 있으면(제목 · 조회 120) 데이터만으로 기준을 알 수 없다. */
export const SORT_BY = ['number', 'text'] as const;

/**
 * 정렬을 확인할 기준 값. text: 항목 글자 전체. number: 항목마다 서로 다른 숫자가 하나뿐이면 그 숫자, 여러 개면 통화 기호가 붙은 숫자가 한 값뿐일 때 그 값
 * (상품 카드: 이름의 "20V"와 같은 가격 "$125.23"이 두 번, toolshop 11/10).
 * 기준을 특정할 수 없거나(숫자가 없거나 여러 개, 모르는 기준), 항목이 2개 미만이거나, 기준 값이 모두 같으면 undefined(정렬을 확인한 것이 아니다 → 실행은 "값 못 읽음"으로 남긴다).
 * shortcut: 글자 비교는 실행 환경의 기본 로캘을 따른다. 앱의 정렬 정책(로캘·대소문자)이 다르면 오판할 수 있다.
 */
const NUM = /-?\d[\d,]*(?:\.\d+)?/g;
const MONEY = /[$€£¥₩]\s?(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s?(?:원|円|€|USD|KRW|EUR)/g;
/**
 * 큰 수 단위(조·억·만)로 쓴 금액 하나를 숫자로. 단위 없는 마지막 숫자는 바로 아래 단위로 본다("97억 3,000" = 97억 3,000만, 표기 관례).
 * 단위가 커지거나 같은 단위가 다시 나오면 금액이 둘 이상이라 undefined("34억 3,000 1억 3,406"처럼 가격과 평당가가 함께 있는 칸).
 */
const UNITS: [string, number][] = [['조', 1e12], ['억', 1e8], ['만', 1e4]];
export function unitAmount(text: string): number | undefined {
  // 큰 단위 없이 "원"을 붙인 숫자 하나는 그대로 원 단위다("0원"). 단위도 원도 없는 숫자만 있는 칸은 어느 단위인지 모른다.
  const won = text.match(/^\D*(\d[\d,]*)\s*원\D*$/);
  if (won && !/조|억|만/.test(text)) return Number(won[1].replace(/,/g, ''));
  let total = 0, prev = -1, unit = false;
  for (const m of text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(조|억|만)?/g)) {
    // 단위 없는 숫자는 앞 단위의 한 단계 아래(앞이 만이면 1). 앞에 단위가 없으면 금액이 아니다.
    const i = m[2] ? UNITS.findIndex(u => u[0] === m[2]) : prev + 1;
    if (i <= prev || (!m[2] && prev < 0)) return undefined;
    total += Number(m[1].replace(/,/g, '')) * (UNITS[i]?.[1] ?? 1);
    unit ||= !!m[2];
    prev = i;
  }
  return unit ? total : undefined;
}
function numberKeys(text: string[]): number[] | undefined {
  // 한 항목이라도 큰 수 단위가 있으면 모두 단위로 환산해 비교한다("120억"을 120으로, "97억 3,000"을 환산값으로 섞지 않게, 집터 11/17 가격순 못 읽음).
  if (text.some(t => /\d\s*(조|억|만)/.test(t))) {
    const keys = text.map(unitAmount);
    return keys.every(k => k !== undefined) ? keys as number[] : undefined;
  }
  const keys = text.map(t => {
    const one = (xs: string[]) => { const v = new Set(xs.map(x => Number(x.replace(/,/g, '')))); return v.size === 1 ? [...v][0] : undefined; };
    return one(t.match(NUM) ?? []) ?? one([...t.matchAll(MONEY)].map(m => m[1] ?? m[2]));
  });
  return keys.every(k => k !== undefined) ? keys as number[] : undefined;
}

export function sortKeys(actual: string, by: string): number[] | string[] | undefined {
  let items: unknown;
  try { items = JSON.parse(actual); } catch { return undefined; }
  if (!Array.isArray(items) || items.length < 2) return undefined;
  const text = items.map(String);
  const keys = by === 'text' ? text
    : by === 'number' ? numberKeys(text) : undefined;
  // 기준 값이 모두 같으면 오름·내림차순이 둘 다 참이라 정렬을 확인한 것이 아니다.
  return keys && new Set<number | string>(keys).size > 1 ? keys : undefined;
}

/** pick 정규식으로 글자에서 비교할 부분을 뽑는다. 맞지 않으면 undefined. 잘못된 정규식은 계획 검사(validate)가 막는다. */
export function pickFrom(pick: string, text: string): string | undefined {
  const m = text.match(new RegExp(pick));
  return m ? (m[1] ?? m[0]).trim() : undefined;
}
/** 읽은 실제 값에 pick을 적용한다. items(JSON 배열)는 항목마다. 하나라도 맞지 않으면 undefined(값을 못 읽음). */
export function applyPick(pick: string | undefined, actual: string, items: boolean): string | undefined {
  if (!pick) return actual;
  if (!items) return pickFrom(pick, actual);
  let xs: unknown;
  try { xs = JSON.parse(actual); } catch { return undefined; }
  if (!Array.isArray(xs)) return undefined;
  const out = xs.map(x => pickFrom(pick, String(x)));
  return out.every(x => x !== undefined) ? JSON.stringify(out) : undefined;
}
/** 값 하나의 숫자: 큰 수 단위(억·만) 금액이면 환산값, 아니면 서로 다른 숫자가 하나뿐일 때 그 숫자. 특정할 수 없으면 undefined. */
export function amountOf(text: string): number | undefined {
  if (/\d\s*(조|억|만)/.test(text)) return unitAmount(text);
  const v = new Set((text.match(NUM) ?? []).map(x => Number(x.replace(/,/g, ''))));
  return v.size === 1 ? [...v][0] : undefined;
}
/**
 * 검사의 추출 규칙(unit 또는 pick)을 글자 하나(items면 JSON 배열의 항목마다)에 적용한다. 규칙이 없으면 그대로.
 * 실제 값과 관측 참조 기대값이 모두 이 함수를 거쳐야 같은 형태로 비교된다. 꺼내지 못하면 why(값을 못 읽음, 결함 아님).
 */
export function extract(c: Pick<Check, 'pick' | 'unit'>, text: string, items: boolean): { value?: string; why?: string } {
  if (!c.pick && !c.unit) return { value: text };
  const one = (t: string): { value?: string; why?: string } => {
    if (c.unit) { const r = byUnit(t, c.unit); return r.value === undefined ? { why: r.why } : { value: String(r.value) }; }
    const v = pickFrom(c.pick!, t);
    return v === undefined ? { why: `pick ${JSON.stringify(c.pick)}이 읽은 글자에 맞지 않음: ${JSON.stringify(t.slice(0, 120))}` } : { value: v };
  };
  if (!items) return one(text);
  let xs: unknown;
  try { xs = JSON.parse(text); } catch { return { why: '항목 목록을 읽지 못함' }; }
  if (!Array.isArray(xs)) return { why: '항목 목록을 읽지 못함' };
  const out = xs.map(x => one(String(x)));
  const bad = out.findIndex(x => x.why);
  return bad >= 0 ? { why: `${bad + 1}번째 항목: ${out[bad].why}` } : { value: JSON.stringify(out.map(x => x.value)) };
}
/** unit이 있으면 고정 기대값도 같은 단위 값으로 바꿔 비교한다(정렬 기준·범위 표기는 그대로). */
const LITERAL_EXPECTED: Op[] = ['equals', 'not_equals', 'less', 'greater', 'same_number', 'all_equal', 'any_equal'];
/**
 * 비교할 기대값. 관측 참조는 양쪽을 같은 형태로 맞춘 뒤 offset을 더한다:
 * - 참조 검사가 규칙 없이 원문을 읽었으면(raw 없음) 그 원문에 이 검사의 unit·pick을 적용한다("최대 대출 2억 4,000" → "2억 4,000").
 * - 참조 검사가 자기 규칙으로 이미 꺼냈으면(raw 있음) 그 값을 쓴다. 두 곳의 표기가 달라 규칙도 다른 경우다(카드 "전용 85 평"과 상세 "85㎡").
 *   이 검사가 unit이면 그 값을 같은 단위 숫자로만 맞춘다.
 * 이 검사에 추출 규칙이 없으면 참조 검사의 실제 값을 그대로 쓴다(예전 동작). 풀 수 없으면 undefined.
 */
export function expectedOf(c: Check, ref?: { actual?: string; raw?: string; items: boolean }): string | undefined {
  if (c.expected_from === undefined) {
    if (c.expected === undefined || !c.unit || !LITERAL_EXPECTED.includes(c.op)) return c.expected;
    const v = byUnit(c.expected, c.unit).value;
    return v === undefined ? c.expected : String(v);
  }
  if (ref?.actual === undefined) return undefined;
  if ((!c.pick && !c.unit) || (ref.raw !== undefined && !c.unit)) return expectedFrom(c, ref.actual);
  // 참조가 이미 비교할 값만 읽은 짧은 글자("구미시", "10년")라 이 검사의 pick이 맞지 않으면 그 글자 그대로다(예전 동작).
  // unit은 단위 없는 숫자 하나도 받으므로 맞지 않으면 정말 그 단위 값이 없다.
  const v = extract(c, ref.actual, ref.items).value ?? (c.unit ? undefined : ref.actual);
  return v === undefined ? undefined : expectedFrom(c, v);
}
/** all_in_range의 expected "최소~최대"(한쪽은 비워도 됨). 형식이 틀리면 undefined. */
export function rangeOf(expected: string): { min?: number; max?: number } | undefined {
  const m = expected.trim().match(/^(.*?)~(.*)$/);
  if (!m) return undefined;
  const side = (x: string) => x.trim() ? amountOf(x) ?? NaN : undefined;
  const min = side(m[1]), max = side(m[2]);
  if (Number.isNaN(min) || Number.isNaN(max) || (min === undefined && max === undefined)) return undefined;
  return { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
}
/** 범위 비교할 항목 숫자들. 항목이 없거나 숫자를 특정할 수 없는 항목이 있으면 undefined(값을 못 읽음). */
export function rangeKeys(actual: string): number[] | undefined {
  let items: unknown;
  try { items = JSON.parse(actual); } catch { return undefined; }
  if (!Array.isArray(items) || !items.length) return undefined;
  const keys = items.map(x => amountOf(String(x)));
  return keys.every(k => k !== undefined) ? keys as number[] : undefined;
}
/** 결함이 아니라 값을 못 읽은 비교인지(실행과 대조가 같은 기준). 사유를 돌려준다. */
export function unreadable(op: Op, actual: string, expected: string): string | undefined {
  if ((op === 'sorted_asc' || op === 'sorted_desc') && !sortKeys(actual, expected)) return '정렬 기준 값을 특정할 수 없음(항목 2개 미만, 기준 숫자가 없거나 여러 개, 모르는 기준)';
  if (op === 'all_in_range' && !rangeKeys(actual)) return '범위를 비교할 숫자를 항목마다 하나로 특정할 수 없음(항목 없음, 숫자가 없거나 여러 개)';
  return undefined;
}

/** 실행(fixture)과 대조(reconcile)가 같은 규칙으로 비교하도록 한 곳에 둔다. items의 실제 값은 JSON 배열 문자열이다. */
export function compareValues(op: Op, actual: string, expected: string): boolean {
  // 빈 기대값의 포함 비교는 항상 참이다. 관측 참조가 빈 값으로 풀려도 통과시키지 않는다.
  if (op.includes('contain') && !expected.trim()) return false;
  if (op === 'sorted_asc' || op === 'sorted_desc') {
    const keys = sortKeys(actual, expected);
    if (!keys) return false;
    const cmp = (a: number | string, b: number | string) => typeof a === 'number' ? a - (b as number) : a.localeCompare(b as string);
    return keys.every((k, i) => i === 0 || (op === 'sorted_asc' ? cmp(keys[i - 1], k) <= 0 : cmp(keys[i - 1], k) >= 0));
  }
  if (op === 'all_in_range') {
    const keys = rangeKeys(actual), r = rangeOf(expected);
    return !!keys && !!r && keys.every(k => (r.min === undefined || k >= r.min) && (r.max === undefined || k <= r.max));
  }
  if (op.startsWith('all_') || op.startsWith('any_')) {
    let items: unknown;
    try { items = JSON.parse(actual); } catch { return false; }
    // 빈 목록은 "모두 만족"으로 통과시키지 않는다.
    if (!Array.isArray(items) || !items.length) return false;
    const one = (x: unknown) => op.endsWith('_equal') ? String(x) === expected : String(x).includes(expected);
    return op.startsWith('all_') ? items.every(one) : items.some(one);
  }
  if (op === 'record') return true;
  // 시각 조건은 코드가 비교하지 않는다(시각 판정 몫).
  if (op === 'satisfies') return false;
  if (op === 'equals') return actual === expected;
  if (op === 'not_equals') return actual !== expected;
  if (op === 'contains') return actual.includes(expected);
  const a = numberIn(actual), e = numberIn(expected);
  if (Number.isNaN(a) || Number.isNaN(e)) return false;
  // same_number: 문구 안의 숫자끼리 비교한다 ("7개 상품"과 목록 개수 7).
  return op === 'less' ? a < e : op === 'greater' ? a > e : a === e;
}

/**
 * 모델 입력은 타입 표기를 믿을 수 없으므로 런타임에 모양을 먼저 검사한다.
 * MCP 경로는 API의 strict 검증을 거치지 않으므로 이 검사가 유일한 입구다.
 */
export function shapeErrors(d: any): string[] {
  const e: string[] = [];
  const str = (v: unknown, where: string) => typeof v === 'string' || e.push(`${where} must be a string`);
  const optStr = (v: unknown, where: string) => v === undefined || str(v, where);
  const oneOf = (v: unknown, allowed: string[], where: string) => allowed.includes(v as string) || e.push(`${where} must be one of ${allowed.join('|')}`);
  if (!d || !Array.isArray(d.scenarios) || !Array.isArray(d.unplanned)) return ['plan must have scenarios[] and unplanned[]'];
  d.scenarios.forEach((s: any, i: number) => {
    const w = `scenarios[${i}]`;
    if (!s || typeof s !== 'object') return e.push(`${w} must be an object`);
    str(s.id, `${w}.id`); str(s.title, `${w}.title`); str(s.start?.url, `${w}.start.url`);
    if (s.viewport !== undefined) oneOf(s.viewport, ['desktop', 'mobile'], `${w}.viewport`);
    if (!Array.isArray(s.covers) || !s.covers.every((c: unknown) => typeof c === 'string')) e.push(`${w}.covers must be string[]`);
    if (!Array.isArray(s.steps) || !Array.isArray(s.checks)) return e.push(`${w} needs steps[] and checks[]`);
    s.steps.forEach((st: any, j: number) => {
      str(st?.id, `${w}.steps[${j}].id`); oneOf(st?.op, OPS, `${w}.steps[${j}].op`);
      for (const k of ['target', 'value']) optStr(st?.[k], `${w}.steps[${j}].${k}`);
    });
    s.checks.forEach((c: any, j: number) => {
      const cw = `${w}.checks[${j}]`;
      str(c?.id, `${cw}.id`); str(c?.after, `${cw}.after`);
      for (const k of ['target', 'expected', 'expected_from', 'pick', 'unit', 'questionId']) optStr(c?.[k], `${cw}.${k}`);
      oneOf(c?.read, READS, `${cw}.read`); oneOf(c?.op, COMPARES, `${cw}.op`); oneOf(c?.source?.kind, KINDS, `${cw}.source.kind`);
      for (const k of ['id', 'rule', 'quote']) optStr(c?.source?.[k], `${cw}.source.${k}`);
      if (c?.precondition !== undefined && typeof c.precondition !== 'boolean') e.push(`${cw}.precondition must be a boolean`);
      if (c?.offset !== undefined && !Number.isInteger(c.offset)) e.push(`${cw}.offset must be an integer`);
    });
  });
  if (d.features !== undefined) {
    if (!Array.isArray(d.features)) e.push('features must be an array');
    else d.features.forEach((f: any, i: number) => {
      str(f?.id, `features[${i}].id`); str(f?.name, `features[${i}].name`); str(f?.page, `features[${i}].page`);
      if (f?.requirements !== undefined && !(Array.isArray(f.requirements) && f.requirements.every((r: unknown) => typeof r === 'string'))) e.push(`features[${i}].requirements must be string[]`);
    });
  }
  d.unplanned.forEach((u: any, i: number) => { str(u?.requirement, `unplanned[${i}].requirement`); str(u?.reason, `unplanned[${i}].reason`); });
  if (d.observations !== undefined) {
    if (!Array.isArray(d.observations)) e.push('observations must be an array');
    else d.observations.forEach((o: any, i: number) => { str(o?.page, `observations[${i}].page`); str(o?.note, `observations[${i}].note`); });
  }
  return e;
}

/**
 * Draft를 검사해 오류 목록을 돌려준다. 오류가 없으면 계획으로 고정할 수 있다.
 * seenText를 주면(탐색 중 본 snapshot 텍스트) constraint 인용이 실제로 화면에 있었는지 확인한다.
 */
/**
 * onStart: 다른 페이지에서 pin했지만 시작 URL을 새로 열어 그 대상이 있음을 확인한 "대상ID 시작URL" 쌍. 시작 페이지 pin 규칙을 대신한다.
 */
/**
 * part: 템플릿별 대화의 부분 계획을 검사할 때. taken = 앞선 대화에서 이미 쓴 S#·F# ID, partial = 요구사항 분모는 합친 계획에서 따진다.
 */
export function validate(draft: Draft, requirements: Requirement[], pinned: Map<string, Pinned>, origins: string[], seenText?: string, onStart?: Set<string>,
  part?: { taken: Set<string> }): string[] {
  const shape = shapeErrors(draft);
  if (shape.length) return shape;
  const errors: string[] = [];
  const reqs = new Map(requirements.map(r => [r.id, r]));
  const seen = new Set<string>();
  const unique = (id: string, pattern: RegExp, where: string) => {
    if (!pattern.test(id)) errors.push(`${where}: id "${id}" must match ${pattern}`);
    if (seen.has(id)) errors.push(`${where}: duplicate id "${id}"`);
    seen.add(id);
    if (part?.taken.has(id)) errors.push(`${where}: id "${id}" is already used in another page type's plan`);
  };
  const covered = new Set<string>();
  const features = new Set<string>();
  for (const f of draft.features ?? []) {
    unique(f.id, /^F\d+$/, 'feature');
    features.add(f.id);
    for (const r of f.requirements ?? []) if (!reqs.has(r)) errors.push(`${f.id}: unknown requirement "${r}"`);
  }

  for (const s of draft.scenarios) {
    unique(s.id, /^S\d+$/, 'scenario');
    // 복제 표식은 하네스만 붙인다. 원본이 같은 계획에 있어야 한다(위조로 시작 페이지 검증을 피하지 못하게).
    if (s.variantOf !== undefined && !draft.scenarios.some(x => x.id === s.variantOf && x.variantOf === undefined)) errors.push(`${s.id}: variantOf "${s.variantOf}" must name an original scenario of this plan`);
    if (!s.covers.length) errors.push(`${s.id}: covers must list at least one requirement (R#) or feature (F#)`);
    // 기능 하나에 시나리오 하나: 여러 기능이 검사 하나에 편승하지 못하게 한다.
    if (s.covers.filter(r => features.has(r)).length > 1) errors.push(`${s.id}: a scenario covers at most one feature (F#); split it`);
    for (const r of s.covers) {
      if (!reqs.has(r) && !features.has(r)) errors.push(`${s.id}: unknown requirement or feature "${r}"`);
      covered.add(r);
    }
    if (!sameOrigin(s.start.url, origins)) errors.push(`${s.id}: start.url "${s.start.url}" is outside the allowed origins`);
    if (!s.checks.length) errors.push(`${s.id}: needs at least one check`);

    const stepIds = new Set<string>();
    s.steps.forEach((st, i) => {
      unique(st.id, new RegExp(`^${s.id}\\.A\\d+$`), s.id);
      stepIds.add(st.id);
      if (st.op !== 'press' && !st.target) errors.push(`${st.id}: ${st.op} needs a target`);
      // 복제 시나리오는 다른 페이지에서 시작한다. 대상이 그 페이지에 있는지는 실행이 확인하고 없으면 "적용 불가"로 남긴다.
      if (st.target) requireTarget(st.id, st.target, false, i === 0 && !s.variantOf ? s.start.url : undefined);
      if (NEEDS_VALUE.has(st.op) && st.value === undefined) errors.push(`${st.id}: ${st.op} needs a value`);
    });
    // 관측 참조는 실행 순서상 앞선 검사만 가리킬 수 있다 (자기 자신·순환 참조 불가). 순서는 generate.sequence와 같다:
    // 시작 뒤 검사 → 행동마다 그 뒤 검사, 같은 시점은 checks 순서. 실행 사본(run/src)에 generate.ts가 없어 여기서 계산한다.
    const points = ['start', ...s.steps.map(st => st.id)];
    const order = points.flatMap(p => s.checks.filter(c => c.after === p).map(c => c.id));
    for (const c of s.checks) {
      unique(c.id, new RegExp(`^${s.id}\\.C\\d+$`), s.id);
      if (c.after !== 'start' && !stepIds.has(c.after)) errors.push(`${c.id}: after must be "start" or a step of ${s.id}`);
      // 선행조건 실패는 결함 후보에서 빠지므로, 기능 검사(행동 뒤·요구사항 근거)를 선행조건으로 표시해 숨기지 못하게 한다.
      if (c.precondition && (c.after !== 'start' || c.source.kind === 'requirement')) {
        errors.push(`${c.id}: precondition is only for start-state checks (after "start") whose basis is not a requirement`);
      }
      checkRead(c, s);
      checkExpectation(c, s, order);
      checkSource(c, s);
    }
    // covers는 "검사했다"는 주장이므로 각 요구사항을 실제로 인용한 검사가 있어야 한다.
    for (const r of s.covers) {
      if (reqs.has(r) && !s.checks.some(c => c.source.kind === 'requirement' && c.source.id === r)) errors.push(`${s.id}: covers ${r} but no check cites ${r} as its source`);
    }
    // 기능을 다루는 시나리오는 그 기능을 규칙 근거로 검사해야 한다. 관찰값·선행조건·요구사항 인용 검사로 대신하지 않는다.
    if (s.covers.some(r => features.has(r)) && !s.checks.some(c => !c.precondition && (c.source.kind === 'inferred' || c.source.kind === 'constraint'))) {
      errors.push(`${s.id}: covers a feature but has no non-precondition check with an inferred rule or constraint basis`);
    }
    // 화면 크기가 다르면 같은 대상이 숨거나 다른 요소가 된다(접힌 메뉴 등). 시나리오와 같은 크기에서 pin한 대상만 쓴다.
    const vp = s.viewport ?? 'desktop';
    for (const id of new Set([...s.steps, ...s.checks].map(x => x.target).filter((t): t is string => !!t))) {
      const at = pinned.get(id)?.viewport ?? 'desktop';
      if (pinned.has(id) && at !== vp) errors.push(`${s.id}: target "${id}" was pinned at ${at} size but the scenario runs at ${vp}; switch with the viewport tool and pin it again`);
    }
  }

  for (const u of draft.unplanned) {
    if (!reqs.has(u.requirement) && !features.has(u.requirement)) errors.push(`unplanned: unknown requirement or feature "${u.requirement}"`);
    if (covered.has(u.requirement)) errors.push(`unplanned: "${u.requirement}" is also covered by a scenario`);
    if (!u.reason.trim()) errors.push(`unplanned: "${u.requirement}" needs a reason`);
    covered.add(u.requirement);
  }
  if (!part) for (const r of requirements) if (!covered.has(r.id)) errors.push(`requirement ${r.id} is neither covered nor unplanned`);
  // 찾았다고 적은 기능은 검사하거나 미계획 사유를 남긴다(분모 보존).
  for (const f of features) if (!covered.has(f)) errors.push(`feature ${f} is neither covered nor unplanned`);
  return errors;

  /** startUrl을 주면, 시나리오 시작 상태에서 쓰는 대상이므로 그 URL에서 pin했어야 한다. */
  function requireTarget(owner: string, id: string, group: boolean, startUrl?: string) {
    const p = pinned.get(id);
    if (!p) return errors.push(`${owner}: target "${id}" was not pinned`);
    if (p.group !== group) errors.push(`${owner}: target "${id}" ${group ? 'must be pinned as a group for count/items' : 'is a group; pin a single element'}`);
    if (startUrl && page(p.url) !== page(startUrl) && !onStart?.has(`${id} ${startUrl}`)) errors.push(`${owner}: target "${id}" was pinned on ${p.url}, not on the start page ${startUrl}`);
  }

  function checkRead(c: Check, s: Scenario) {
    if (c.op === 'record') {
      // 원본 시나리오에서는 뒤 검사가 비교 기준으로 쓰는 읽기(autoFix가 바꾼 것)만 기록으로 둔다.
      if (!s.variantOf && !s.checks.some(x => x.expected_from === c.id)) errors.push(`${c.id}: op record only reads a value that a later check of this scenario uses as expected_from; no check references it`);
    } else if (!ALLOWED[c.read].includes(c.op)) errors.push(`${c.id}: read ${c.read} allows op ${ALLOWED[c.read].join('|')}`);
    if (c.read === 'url') {
      if (c.target !== undefined) errors.push(`${c.id}: read url takes no target`);
    } else if (c.read === 'visual' && !c.target) {
      // 대상 없는 시각 검사는 화면 전체를 본다.
    } else if (!c.target) errors.push(`${c.id}: read ${c.read} needs a target`);
    else requireTarget(c.id, c.target, c.read === 'count' || c.read === 'items', c.after === 'start' && !s.variantOf ? s.start.url : undefined);
    if (c.op.startsWith('sorted_') && !(SORT_BY as readonly unknown[]).includes(c.expected)) errors.push(`${c.id}: ${c.op} needs expected ${SORT_BY.join('|')} (the sort key)`);
    if (c.op === 'all_in_range' && (c.expected === undefined || !rangeOf(c.expected))) errors.push(`${c.id}: all_in_range needs expected "min~max" (numbers, one side may be empty, e.g. "~60" or "10억~")`);
    if (c.pick !== undefined) {
      // read url에도 쓴다: 주소의 일부(쿼리 값 next=…)를 앞서 읽은 주소와 비교한다(집터 12/1: 돌아갈 주소(next)를 잃는 결함 관찰 5건이 형식이 없어 검사가 되지 못함).
      if (!['text', 'value', 'items', 'url'].includes(c.read)) errors.push(`${c.id}: pick is only for read text|value|items|url`);
      let ok = c.pick.length > 0 && c.pick.length <= 200;
      try { new RegExp(c.pick); } catch { ok = false; }
      if (!ok) errors.push(`${c.id}: pick must be a valid regular expression (1-200 chars); the first capture group (or the whole match) is compared`);
    }
    if (c.unit !== undefined) {
      if (!['text', 'value', 'items'].includes(c.read)) errors.push(`${c.id}: unit is only for read text|value|items`);
      if (c.pick !== undefined) errors.push(`${c.id}: give unit or pick, not both`);
      if (!c.unit.trim() || c.unit.length > 12) errors.push(`${c.id}: unit must be a unit text like "㎡", "%", "건", or "amount" / "date"`);
      // 꺼낸 값은 숫자다. 글자 포함 비교는 단위 글자를 다시 찾게 돼 항상 실패하거나 의미가 없다.
      if (c.op.includes('contain')) errors.push(`${c.id}: unit extracts a number; use equals|not_equals|less|greater|same_number|all_equal|any_equal|sorted_*|all_in_range, not ${c.op}`);
      else if (c.expected !== undefined && LITERAL_EXPECTED.includes(c.op) && byUnit(c.expected, c.unit).value === undefined) errors.push(`${c.id}: expected ${JSON.stringify(c.expected)} has no single ${c.unit} value to compare`);
    }
    dryRun(c);
  }

  /**
   * 계획할 때 미리 읽어 보기: 시작 시점 검사의 대상을 pin할 때 본 글자에 추출 규칙을 적용해 본다.
   * 표기와 맞지 않는 규칙(pick 형식 불일치, 단위 없음·여럿)과, 꺼낸 값에는 들어갈 수 없는 포함 기대값(숫자만 뽑고 "㎡ 포함")을 탐색 중에 되돌려 준다.
   */
  function dryRun(c: Check) {
    if (c.after !== 'start' || !c.target || (!c.pick && !c.unit)) return;
    const sample = pinned.get(c.target)?.sample;
    if (sample === undefined) return;
    const r = extract(c, sample, c.read === 'items');
    if (r.why) return errors.push(`${c.id}: on the text seen when ${c.target} was pinned, ${r.why}. Fix pick/unit to match that text`);
    if (c.expected !== undefined && c.op.includes('contain') && sample.includes(c.expected) && !r.value!.includes(c.expected))
      errors.push(`${c.id}: expected ${JSON.stringify(c.expected)} is in the read text but outside what ${c.pick ? 'pick' : 'unit'} extracts (${JSON.stringify(r.value!.slice(0, 80))}), so it can never match`);
  }

  function checkExpectation(c: Check, s: Scenario, order: string[]) {
    // record는 뒤 검사의 비교 기준으로 값만 읽고 판정하지 않는다. 기대값 형식 검사를 하지 않는다(autoFix가 expected를 ""로 맞춘다).
    // 기대값을 요구해 모델이 쓴 record가 "give exactly one"·"visible expects true/false"로 거부되던 것(집터 11/29 약 20줄, 12/1 9줄).
    if (c.op === 'record') {
      if (c.expected_from !== undefined || c.offset !== undefined) errors.push(`${c.id}: op record only reads a value for a later check's expected_from; give no expected_from or offset`);
      return;
    }
    if ((c.expected === undefined) === (c.expected_from === undefined)) return errors.push(`${c.id}: give exactly one of expected or expected_from`);
    if (c.offset !== undefined && c.expected_from === undefined) errors.push(`${c.id}: offset is only for expected_from`);
    if (c.read === 'visual' && c.expected_from !== undefined) return errors.push(`${c.id}: visual compares with written criteria, not expected_from`);
    if (c.expected_from !== undefined) {
      const at = order.indexOf(c.expected_from);
      if (at < 0 || at >= order.indexOf(c.id)) errors.push(`${c.id}: expected_from must name a check of the same scenario that runs before it`);
      // 같은 시점에 같은 대상을 같은 방식으로 다시 읽어 비교하면 항상 통과한다.
      const ref = s.checks.find(x => x.id === c.expected_from);
      // 같은 요소를 다른 ID로 두 번 고정한 별칭도 같은 대상으로 본다.
      const sameTarget = ref?.target === c.target || (!!ref?.target && !!c.target && JSON.stringify(pinned.get(ref.target)?.target) === JSON.stringify(pinned.get(c.target)?.target));
      if (ref && ref.after === c.after && sameTarget && ref.read === c.read) errors.push(`${c.id}: expected_from re-reads the same value at the same point and always passes`);
      // 종류가 다른 값끼리 비교하면 결과가 앱 동작과 무관하게 정해진다(Adminator 10/26: 링크 글자 "Calendar"를 열린 주소와 equals → 링크가 맞아도 늘 불일치).
      // 주소는 주소끼리, 보임·선택 여부는 같은 종류끼리. 글자·값·개수·목록은 서로 비교할 수 있다(same_number, any_contain 등).
      const kind = (r: Read) => r === 'url' || r === 'checked' || r === 'visible' ? r : 'value';
      if (ref && kind(ref.read) !== kind(c.read)) errors.push(`${c.id}: expected_from reads ${ref.read} but this check reads ${c.read}; compare the same kind of value (a URL with a URL; a link or card name with the opened page's title or name text)`);
      // 단위가 다른 값을 숫자로만 비교하면(㎡와 평) 앱과 무관하게 어긋난다.
      if (ref?.unit && c.unit && ref.unit.replace(/\s/g, '').toLowerCase() !== c.unit.replace(/\s/g, '').toLowerCase()) errors.push(`${c.id}: expected_from extracts unit ${ref.unit} but this check extracts ${c.unit}; compare values of the same unit`);
      // 관측 참조는 비교할 값의 출처일 뿐이다. 비교 규칙의 근거는 따로 있어야 한다.
      if (c.source.kind === 'observed') errors.push(`${c.id}: expected_from needs a rule basis (requirement, constraint or inferred), not observed`);
      return;
    }
    const e = c.expected!;
    if (c.read === 'visual') {
      const n = criteriaOf(e)?.length ?? 0;
      if (!n || n > MAX_CRITERIA) errors.push(`${c.id}: visual expects 1-${MAX_CRITERIA} criteria describing what must be visible on screen; with several lines, number every line 1., 2., ... in order`);
      // 지금 화면이 보이는 대로 정답을 적으면 결함 화면을 정답으로 고정한다. 규칙·요구사항·화면 안내 근거만 쓴다.
      if (c.source.kind === 'observed') errors.push(`${c.id}: visual checks need a requirement, constraint or inferred rule basis, not observed`);
      if (c.precondition) errors.push(`${c.id}: a visual check cannot be a precondition`);
      return;
    }
    if (c.read === 'count' && !/^\d+$/.test(e)) errors.push(`${c.id}: count expects a whole-number`);
    if ((c.read === 'checked' || c.read === 'visible') && !['true', 'false'].includes(e)) errors.push(`${c.id}: ${c.read} expects "true" or "false"`);
    if ((c.op === 'less' || c.op === 'greater' || c.op === 'same_number') && Number.isNaN(numberIn(e))) errors.push(`${c.id}: ${c.op} needs a number in expected`);
    if (c.op.includes('contain') && !e.trim()) errors.push(`${c.id}: contains with an empty expected always passes`);
    // 탐색은 결함이 있을 수 있는 앱을 보고 하므로, 행동 뒤 결과를 지금 본 값으로 기대하면 결함을 정답으로 고정한다.
    if (c.source.kind === 'observed' && c.after !== 'start') {
      errors.push(`${c.id}: a check after an action cannot use an observed value as its expectation; cite a requirement or constraint, use inferred (general web behavior), or compare with expected_from`);
    }
  }

  function checkSource(c: Check, s: Scenario) {
    const q = c.source.quote ?? '';
    const len = q.replace(/\s/g, '').length;
    if (c.source.kind === 'inferred') {
      // 일반 규칙은 고정된 목록에서만 고르고, 규칙마다 정한 비교 형태를 지켜야 한다. 관찰한 값을 규칙 ID만 붙여 정답으로 쓰는 우회를 막는다.
      const rule = ruleOf(c.source.rule);
      if (!rule) return errors.push(`${c.id}: inferred needs source.rule from the general rule list (${[...RULE_IDS].join(', ')})`);
      if (len < 10) errors.push(`${c.id}: inferred needs source.quote explaining why rule ${rule.id} applies here (10+ characters)`);
      // action-has-effect에 "행동 뒤 이 값"을 고정값으로 쓰는 거부가 가장 많았다(저장 실행 5개, 125회). 대신 쓸 형태를 오류에 함께 보여 준다.
      if (rule.form === 'relation' && c.expected_from === undefined) errors.push(`${c.id}: rule ${rule.id} compares with a value read earlier; use expected_from${rule.id === 'action-has-effect'
        ? '. action-has-effect only checks that something changed (op not_equals vs the same target read before the action). To expect a specific result, cite the on-screen notice as source constraint, or compare with another value read earlier (link-target, effect-shown-elsewhere, values-agree, state-persists); if neither exists, do not plan that expectation'
        : ''}`);
      if (rule.offset && !c.offset) errors.push(`${c.id}: rule ${rule.id} needs offset (how many steps up or down from the value read earlier)`);
      if (rule.form === 'bound' && c.op !== 'less' && c.op !== 'greater') errors.push(`${c.id}: rule ${rule.id} is a bound; use op less or greater`);
      // 칸 하나에 결과가 나오는 경우(single)는 그 칸을 자기 글자가 아닌 라벨·영역으로 고정했을 때만 받는다. 이름으로 고정하면 결과가 없을 때 불일치 대신 대상이 사라진다.
      const one = !!rule.single && (c.read === 'text' || c.read === 'value');
      const t = c.target ? pinned.get(c.target)?.target : undefined;
      if (one && t && !(t.anchor || !(t.name || t.text) || FIELD_ROLES.has(t.role ?? ''))) errors.push(`${c.id}: rule ${rule.id} on one element needs it pinned by its label or area (anchor), not by its own name or text (a missing result would make the target vanish instead of mismatch); otherwise read the result list as items`);
      if ((rule.form === 'items' || rule.read === 'items') && c.read !== 'items' && !one) errors.push(`${c.id}: rule ${rule.id} checks every item; use read items${rule.single ? ` (or, when the result is one field, read text|value of that field pinned by its label)` : ''}`);
      if (rule.form === 'hidden') {
        if (!(c.read === 'visible' && c.expected === 'false')) errors.push(`${c.id}: rule ${rule.id} checks that the closed element is not visible; use read visible, op equals, expected "false"`);
        // 닫기 행동 뒤이고, 같은 대상이 그보다 앞선 시점에 열려 있었음을 읽어 둔 검사가 있어야 한다. 처음부터 없던 요소를 "닫힘"으로 세지 않는다.
        if (!visibilityBasis(s, c, id => pinned.get(id)?.target)) {
          errors.push(`${c.id}: rule ${rule.id} needs an earlier check of the same target showing it was open (read visible with expected "true", or not_equals with expected_from), and must run after an action`);
        }
      }
      if (rule.form === 'shown') {
        if (!(c.read === 'visible' && c.expected === 'true')) errors.push(`${c.id}: rule ${rule.id} checks that the opened element is visible; use read visible, op equals, expected "true"`);
        // 처음부터 보이던 요소를 "열림"으로 세지 않도록, 행동 전에 같은 대상이 보이지 않았다는 검사가 있어야 한다(autoFix가 시작 시점 선행조건을 넣는다).
        if (!visibilityBasis(s, c, id => pinned.get(id)?.target)) {
          errors.push(`${c.id}: rule ${rule.id} needs an earlier check of the same target showing it was not visible (read visible, expected "false", e.g. a start precondition), and must run after an action`);
        }
      }
      if ((rule.form === 'visual') !== (c.read === 'visual')) errors.push(`${c.id}: ${rule.form === 'visual' ? `rule ${rule.id} is judged from a screenshot; use read visual` : `read visual needs a visual rule (${RULES.filter(r => r.form === 'visual').map(r => r.id).join(', ')})`}`);
      // 규칙마다 허용한 비교 연산만 쓴다. 다른 연산으로 바꿔 결함 상태를 통과시키는 우회를 막는다(예: 정렬 규칙에 any_equal).
      const ops = one ? rule.single : rule.ops;
      if (ops && !ops.includes(c.op)) errors.push(`${c.id}: rule ${rule.id} allows op ${ops.join('|')}${one ? ` when reading one field` : ''}`);
      return;
    }
    if (c.source.kind === 'constraint') {
      if (len < 3) errors.push(`${c.id}: constraint needs source.quote of the on-screen text or HTML constraint (3+ characters)`);
      else if (seenText !== undefined && !seenText.includes(q)) errors.push(`${c.id}: constraint quote was not seen during exploration: ${JSON.stringify(q)}`);
      // 화면 제약은 안내·규칙 문구(한도·조건·결과 안내)여야 한다. 검사 대상 자신의 이름·라벨이나 기대값을 인용하면
      // "그 요소가 있다"는 관찰일 뿐 규칙이 아니다(Maison 실측 2026-10-16: 상품명을 제약으로 인용해 확신 높음 판정).
      else if (isOwnLabel(q, c, s, pinned)) errors.push(`${c.id}: constraint quote ${JSON.stringify(q)} is the checked element's own name or value, not a rule or notice; cite a notice/limit text, or use inferred or expected_from`);
      return;
    }
    if (c.source.kind !== 'requirement') return;
    const r = c.source.id ? reqs.get(c.source.id) : undefined;
    if (!r) return errors.push(`${c.id}: source.kind requirement needs a known source.id`);
    if (!s.covers.includes(r.id)) errors.push(`${c.id}: source requirement ${r.id} is not in ${s.id}.covers`);
    if (len < 2 || !r.text.includes(q)) errors.push(`${c.id}: source.quote must be an exact excerpt (2+ characters) of ${r.id}`);
  }
}

const observationText = (value: string) => value.replace(/\s+/g, ' ').trim();
const maskedObservationValue = '••••';
const targetMatches = (pattern: string, value: string): boolean => {
  try { return new RegExp(`^(?:${pattern})$`).test(value); } catch { return false; }
};
const sameObservationTarget = (a?: Target, b?: Target): boolean => a === b || (!!a && !!b &&
  Object.entries(a).filter(([k]) => k !== 'within').every(([k, v]) => b[k as keyof Target] === v) &&
  Object.keys(a).filter(k => k !== 'within').length === Object.keys(b).filter(k => k !== 'within').length &&
  sameObservationTarget(a.within, b.within));

/** 열림·닫힘 규칙의 선행 읽기는 계약 검증과 확인 검사 보존에서 같이 사용한다. */
function visibilityBasis(s: Scenario, c: Check, targetOf: (id: string) => Target | undefined): Check | undefined {
  const form = c.source.kind === 'inferred' ? ruleOf(c.source.rule)?.form : undefined;
  if ((form !== 'hidden' && form !== 'shown') || c.after === 'start') return undefined;
  const points = ['start', ...s.steps.map(st => st.id)];
  return s.checks.find(x => x.read === 'visible' && points.indexOf(x.after) < points.indexOf(c.after) &&
    (x.target === c.target || (!!x.target && !!c.target && sameObservationTarget(targetOf(x.target), targetOf(c.target)))) &&
    (form === 'shown' ? x.expected === 'false' : x.expected === 'true' || (x.op === 'not_equals' && x.expected_from !== undefined)));
}

/** 연결한 검사와 계획 검증·실행에 필요한 선행 읽기를 원래 순서로 남긴다. */
export function confirmationChecks(s: Scenario, linked: ReadonlySet<string>, targets: Plan['targets']): Check[] {
  const keep = new Set(s.checks.filter(c => linked.has(c.id) || c.precondition).map(c => c.id));
  const byId = new Map(s.checks.map(c => [c.id, c]));
  for (const id of keep) {
    const c = byId.get(id)!;
    if (c.expected_from && byId.has(c.expected_from)) keep.add(c.expected_from);
    const prerequisite = visibilityBasis(s, c, target => targets[target]?.target);
    if (prerequisite) keep.add(prerequisite.id);
  }
  return s.checks.filter(c => keep.has(c.id));
}

/** 발췌의 마지막 줄이 인용이고 앞 줄은 그 상위 요소다. 구조로 고정한 pin은 읽어 둔 내용으로도 확인한다. */
function matchesObservationExcerpt(output: Pinned, excerpt: string, quote: string): boolean {
  const lines = excerpt.trim().split('\n').map(line => observationText(line));
  if (!lines.at(-1)?.includes(quote)) return false;
  const path = lines.map(line => {
    const node = /^- ([\w-]+)(?: ("(?:\\.|[^"\\])*"))?((?: \[[^\]]*\])*)(?::\s*(.*))?$/.exec(line);
    if (!node) return undefined;
    try {
      return { role: node[1], name: node[2] ? observationText(JSON.parse(node[2])) : '', attrs: node[3], text: node[4] ?? '' };
    } catch { return undefined; }
  });
  const owner = path.at(-1);
  if (!owner || !observationText(`${owner.name} ${owner.text}`).includes(quote)) return false;
  const sampleHasQuote = observationText(output.sample ?? '').includes(quote);
  const matches = (t: Target, at: number): boolean => {
    const n = path[at];
    if (!n || (t.role && t.role !== n.role) || (t.name && !targetMatches(t.name, n.name)) ||
        (t.text && !targetMatches(t.text, n.text)) || (t.mainTitle && !n.attrs.includes('[level=1]'))) return false;
    if ((!t.name && !t.text || t.anchor || t.nth !== undefined || t.column !== undefined || t.href || t.hrefPrefix) && !sampleHasQuote)
      return false;
    return !t.within || path.slice(0, at).some((_, i) => matches(t.within!, i));
  };
  return path.filter((_, i) => matches(output.target, i)).length === 1;
}

/** 검증을 통과해 받아 둔 검사만 받는다. 보고 때 계약을 고정하지 않았다면 인용과 검사 대상부터 대조한다. */
export function observationLinkError(observation: Observation, s: Scenario, c: Check, targets: Plan['targets'],
  login: NonNullable<Observation['occurrence']>['login']): string | undefined {
  const { occurrence, evidence } = observation;
  if (!occurrence?.url || !occurrence.viewport) return 'a (시작 조건) 관찰 출처가 없습니다. URL·로그인·화면 크기를 가진 원관찰 ID를 쓰세요.';
  if (observation.kind !== 'bug' || s.variantOf || c.precondition || c.questionId || c.op === 'record' || c.read === 'visual' || c.source.kind === 'observed')
    return 'e (검사 유형) 기대를 독립적으로 비교하는 원본 기능 검사를 추가하고 그 검사 ID를 쓰세요.';
  const viewport = s.viewport ?? 'desktop';
  const size = VIEWPORTS[viewport];
  const output = c.target ? targets[c.target] : undefined;
  const history = evidence?.steps ?? [];
  const start = history.findLastIndex(st => !st.uncertain && (st.op === 'navigate' || st.op === 'restart'));
  const from = history[start];
  if (occurrence.login !== login || occurrence.viewport.width !== size.width || occurrence.viewport.height !== size.height ||
      page(output?.url ?? s.start.url) !== page(occurrence.url) || !from || from.uncertain || page(from.url) !== page(s.start.url))
    return 'a (시작 조건) 관찰과 같은 페이지·로그인·화면 크기에서 시작하고, 보고한 URL에서 결과를 읽도록 고치세요.';
  const quote = observationText(evidence?.quote ?? '');
  const excerpt = evidence?.excerpt;
  if (!evidence || !excerpt || !quote || excerpt.includes(maskedObservationValue) || !observationText(excerpt).includes(quote))
    return 'b (대상) 원관찰에서 확인할 수 있는 인용 발췌가 필요합니다. 인용이 나온 원관찰 ID를 쓰세요.';
  const m = evidence.measurement;
  if (!m && evidence.ambiguousQuote)
    return 'b (대상) 같은 문구가 여러 요소에 있습니다. 인용으로 요소를 구분할 수 있는 원관찰 ID를 쓰세요.';
  const pinned = new Map(Object.entries(targets));
  const checkedTarget = { ...s, steps: [], checks: [c] };
  if (m ? !sameObservationTarget(m.target, output?.target)
    : !output || !matchesObservationExcerpt(output, excerpt, quote) ||
      isOwnLabel(quote, { ...c, expected: undefined }, checkedTarget, pinned))
    return 'b (대상) 원래 인용이 있는 요소나 그 상위 영역을 값과 독립적으로 pin하세요. 고정 계약이 있으면 같은 대상을 쓰세요.';
  if (history.slice(start + 1).some(st => st.uncertain || st.value?.includes(maskedObservationValue)))
    return 'c (행동) 원관찰에 실행이 불명확하거나 마스킹된 행동이 있습니다. 성공한 행동과 입력을 확인할 수 있는 관찰을 쓰세요.';
  const actions = history.slice(start + 1).filter(st => st.op !== 'viewport');
  const checkpoint = (check: Check) => check.after === 'start' ? 0 : s.steps.findIndex(st => st.id === check.after) + 1;
  const end = checkpoint(c);
  const ref = s.checks.find(x => x.id === c.expected_from);
  const reference = ref?.target ? targets[ref.target] : undefined;
  const matchesAction = (step: Step, observed: ObservationStep) => {
    if (observed.uncertain || step.op !== observed.op || step.value !== observed.value) return false;
    if (step.op === 'press' && !step.target && !observed.target) return true;
    const target = step.target ? targets[step.target]?.target : undefined;
    return !observed.ambiguousTarget && !!target?.name && !!observed.target &&
      (!observed.targetRole || observed.targetRole === target.role) &&
      (observed.targetRole || !(target.within || target.anchor || target.nth !== undefined || target.href || target.hrefPrefix || target.text)) &&
      observed.target !== target.role && targetMatches(target.name, observationText(observed.target));
  };
  // 계획의 읽기 시점을 원기록에 대응시킨다. 읽기가 없는 탐색 행동은 사이에 있어도 된다.
  const readsOn = (at: number, url: string) => (at !== end || page(url) === page(occurrence.url)) &&
    (!ref || at !== checkpoint(ref) || !reference || page(url) === page(reference.url));
  const matched = [0];
  for (const [i, step] of s.steps.entries()) {
    const next = actions.findIndex((st, j) => j >= matched[i] && !st.uncertain && matchesAction(step, st) && readsOn(i + 1, st.url));
    if (next === -1) break;
    matched.push(next + 1);
  }
  if (!readsOn(0, from.url) || matched.length !== s.steps.length + 1 || (end === 0 && c.after !== 'start'))
    return 'c (행동) 마지막 이동 뒤 성공한 행동과 대상·값·순서를 맞추고, 원래 읽기 URL에서 확인하세요.';
  const basis = evidence.basis;
  if (!basis?.detail || !evidence.expected || evidence.expected.includes(maskedObservationValue))
    return 'd (기대 근거) 원관찰에 검증할 기대와 독립 근거를 기록하세요.';
  if (m && (m.read !== c.read || m.op !== c.op || m.expected !== c.expected ||
      m.offset !== c.offset || m.pick !== c.pick || m.unit !== c.unit))
    return 'd (기대 근거) 관찰 시 고정한 읽기·기대값·연산과 같은 검사를 쓰세요.';
  const sourceQuote = observationText(c.source.quote ?? '');
  const basisQuote = observationText(basis.quote ?? '');
  if (basis.kind === 'requirement' && (c.source.kind !== 'requirement' || !basis.requirementId ||
      c.source.id !== basis.requirementId || !basisQuote || !sourceQuote.includes(basisQuote)))
    return 'd (기대 근거) 관찰 시 고정한 요구사항 ID와 원문을 사용하세요.';
  if (basis.kind === 'screen' && (c.source.kind !== 'constraint' || !basisQuote || sourceQuote !== basisQuote ||
      basisQuote === quote || isOwnLabel(basisQuote, c, s, pinned)))
    return 'd (기대 근거) 결과 문구와 독립적인 원래 화면 안내 원문을 사용하세요.';
  const rule = c.source.kind === 'inferred' ? ruleOf(c.source.rule) : undefined;
  if ((basis.kind === 'inference' || c.source.kind === 'inferred') &&
      (!rule || sourceQuote.replace(/\s/g, '').length < 10))
    return 'd (기대 근거) 등록된 일반 규칙과 이번 화면에서의 적용 조건을 source에 적으세요.';
  if (c.expected && output && isOwnLabel(c.expected, { ...c, expected: undefined }, checkedTarget, pinned))
    return 'b (대상) 기대값으로 고정한 대상은 값이 달라지면 읽을 수 없습니다. 값과 독립적으로 pin하세요.';
  if (c.expected_from || m?.reference || basis.kind === 'compare' || rule?.form === 'relation') {
    const pinnedReference = m?.reference;
    if (ref && ref.after === c.after && (!output || sameObservationTarget(output.target, reference?.target)))
      return 'd (기대 근거) 다른 요소나 다른 시점의 읽기를 쓰세요. 같은 시점의 같은 요소 별칭은 독립된 비교 근거가 될 수 없습니다.';
    const ops = rule?.single && (c.read === 'text' || c.read === 'value') ? rule.single : rule?.ops;
    if (!ref || !reference || ref.read === 'visual' || !ALLOWED[c.read].includes(c.op) || (ops && !ops.includes(c.op)))
      return 'd (기대 근거) 허용된 연산과 expected_from으로 별도 읽기를 비교하세요.';
    if (m && (!pinnedReference || !sameObservationTarget(pinnedReference.target, reference.target) ||
          page(pinnedReference.url) !== page(reference.url) || pinnedReference.read !== ref.read ||
          pinnedReference.actionIndex !== matched[checkpoint(ref)]))
      return 'd (기대 근거) 관찰 시 고정한 비교 기준의 대상·URL·읽기·행동 시점을 그대로 쓰세요.';
  }
}

/** 탐색에서 넘기는 계획과 실행이 받는 계획에 같은 계약을 적용한다. */
export function validatePlan(plan: Plan, origins: string[], part?: { taken: Set<string> }): string[] {
  return validate(plan, plan.requirements, new Map(Object.entries(plan.targets)), origins, undefined, new Set(plan.startVerified ?? []), part);
}

/**
 * 템플릿별 대화의 계획을 하나로 합친다. ID(S#·F#·T#·Q#)는 대화 사이에 겹치지 않게 만들어졌다.
 * 어느 대화에서도 계획하지 않은 요구사항은 미계획으로 남겨 분모에서 숨기지 않는다. 한 대화에서 미계획이어도 다른 대화가 다뤘으면 지운다.
 */
export function mergePlans(plans: Plan[], requirements: Requirement[]): Plan {
  const covered = new Set(plans.flatMap(p => p.scenarios.flatMap(s => s.covers)));
  const unplanned: Draft['unplanned'] = [];
  for (const u of plans.flatMap(p => p.unplanned)) {
    if (!covered.has(u.requirement) && !unplanned.some(x => x.requirement === u.requirement)) unplanned.push(u);
  }
  for (const r of requirements) {
    if (!covered.has(r.id) && !unplanned.some(u => u.requirement === r.id)) unplanned.push({ requirement: r.id, reason: '어느 페이지 종류의 대화에서도 계획하지 않음' });
  }
  const questions = new Map(plans.flatMap(p => p.questions).map(q => [q.id, q]));
  return { version: 1, ...(plans.every(p => p.textRead === 'name+content') ? { textRead: 'name+content' as const } : {}), requirements, features: plans.flatMap(p => p.features), scenarios: plans.flatMap(p => p.scenarios), unplanned,
    observations: plans.flatMap(p => p.observations), questions: [...questions.values()],
    ...(plans.some(p => p.startVerified?.length) ? { startVerified: plans.flatMap(p => p.startVerified ?? []) } : {}),
    targets: Object.assign({}, ...plans.map(p => p.targets)) };
}

/**
 * 같은 템플릿의 다른 페이지에서 같은 계획을 실행하도록 시나리오를 복제한다(C4). pages: 시나리오 ID → 추가로 실행할 시작 URL들.
 * 대표 페이지에서 정한 고정값은 다른 페이지에서 맞는다는 근거가 없다.
 * - 관찰값 고정 검사(visible·checked 제외)는 "기록만"(record)으로 바꾼다. 관측 참조는 그 페이지에서 새로 읽은 값을 쓴다.
 * - 요구사항·화면 제약 근거의 고정값 검사는 페이지마다 다를 수 있어 뺀다(관측 참조가 가리키면 기록만으로 바꾼다). 뺀 검사는 사유와 함께 남긴다.
 * 규칙 근거 검사가 남지 않거나 복제본이 계약을 어기면 복제하지 않고 사유를 남긴다.
 * titleOf: 페이지의 주 제목(h1). 대표 페이지의 주 제목(상품명·글 제목)으로 고정한 대상은 다른 페이지에 없으므로 복제하지 않는다.
 */
export function cloneScenarios(plan: Plan, pages: Record<string, string[]>, titleOf: (url: string) => string | undefined = () => undefined): Plan {
  let next = Math.max(0, ...plan.scenarios.map(s => Number(s.id.slice(1)))) + 1;
  const pinned = new Map(Object.entries(plan.targets));
  const clones: Scenario[] = [];
  const variants: NonNullable<Plan['variants']> = [];
  for (const s of plan.scenarios) for (const url of pages[s.id] ?? []) {
    const title = titleOf(s.start.url)?.trim();
    // 패턴을 제목에 맞춰 보지 않는다(짧은 글자 와일드카드는 아무 제목에나 맞는다). 제목 글자를 그대로 담은 패턴만 그 페이지의 이름이다.
    const lit = title?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const named = (t?: Target) => !!t && !!title && [t.name, t.text, t.anchorTitle ? undefined : t.anchor].some(x => !!x && (x.includes(title) || x.includes(lit!)));
    const id = `S${next}`;
    const ren = (x: string) => x.startsWith(`${s.id}.`) ? id + x.slice(s.id.length) : x;
    const referenced = new Set(s.checks.map(c => c.expected_from).filter(Boolean));
    const dropped: string[] = [];
    const checks = s.checks.flatMap((c): Check[] => {
      const base: Check = { ...c, id: ren(c.id), after: ren(c.after), ...(c.expected_from ? { expected_from: ren(c.expected_from) } : {}) };
      const record: Check = { ...base, op: 'record', expected: '', source: { kind: 'observed' }, precondition: undefined };
      if (c.expected === undefined) return [base];
      if (c.source.kind === 'requirement' || c.source.kind === 'constraint') {
        if (referenced.has(c.id)) return [record];
        dropped.push(`${c.id}: 페이지마다 다를 수 있는 ${c.source.kind === 'requirement' ? '요구사항' : '화면 제약'} 고정값`);
        return [];
      }
      return c.source.kind === 'observed' && c.read !== 'visible' && c.read !== 'checked' ? [record] : [base];
    });
    const clone: Scenario = { ...structuredClone(s), id, variantOf: s.id, title: `${s.title} (같은 템플릿 다른 페이지)`, start: { url },
      steps: s.steps.map(st => ({ ...st, id: ren(st.id) })), checks };
    // 복제본에 남는 행동·검사만 본다(빼는 고정값 검사의 대상은 상관없다).
    const own = title ? [...new Set([...s.steps, ...checks].map(x => x.target).filter((x): x is string => !!x))].filter(x => named(plan.targets[x]?.target)) : [];
    if (own.length) {
      variants.push({ from: s.id, url, dropped, skipped: `대표 페이지의 주 제목("${title}")으로 고정한 대상(${own.join(', ')})은 다른 페이지에 없음` });
      continue;
    }
    if (!checks.some(c => c.op !== 'record' && c.source.kind !== 'observed')) {
      variants.push({ from: s.id, url, dropped, skipped: '규칙 근거 검사가 남지 않음' });
      continue;
    }
    const errors = validate({ features: plan.features, scenarios: [s, clone], unplanned: [] }, plan.requirements, pinned, [new URL(url).origin],
      undefined, new Set(plan.startVerified ?? []), { taken: new Set() }).filter(e => e.startsWith(`${id}`));
    if (errors.length) {
      variants.push({ from: s.id, url, dropped, skipped: `계약 위반: ${errors.join('; ')}` });
      continue;
    }
    next++;
    clones.push(clone);
    variants.push({ from: s.id, url, to: id, dropped });
  }
  return { ...plan, scenarios: [...plan.scenarios, ...clones], variants: [...(plan.variants ?? []), ...variants] };
}

/** 오류가 가리키는 시나리오 ID. "S3: …", "S3.C2: …", 'id "S3"'처럼 시나리오나 그 안의 행동·검사를 가리킨 오류만 센다. 나머지(기능·미계획·요구사항 누락)는 계획 전체의 오류다. */
export function scenariosWithErrors(errors: string[]): Set<string> {
  return new Set(errors.flatMap(e => [e.match(/^(S\d+)[:.]/)?.[1], e.match(/id "(S\d+)"/)?.[1]].filter((x): x is string => !!x)));
}

/**
 * 앞서 받아 둔 계획(accepted)에 새 제출을 합친다. 제출이 거부돼도 오류 없는 시나리오는 받아 두므로, 다음 제출에는 고칠 시나리오만 와도 된다.
 * - 시나리오: 같은 ID는 새 제출이 제자리에서 바꾸고, 새 ID는 뒤에 붙인다. withdraw의 ID는 뺀다.
 * - unplanned는 늘 새 제출의 것이다(필수 항목). features·observations는 보내면 새 목록, 생략하면 받아 둔 목록이다.
 *   합치지 않고 통째로 바꾸므로 지우기도 되고, 남은 항목의 일관성은 같은 validate가 다시 본다.
 */
export function combineDraft(accepted: Draft, draft: Draft, withdraw: string[] = []): Draft {
  const kept = accepted.scenarios.filter(s => !withdraw.includes(s.id));
  const scenarios = [...kept.map(s => draft.scenarios.find(x => x.id === s.id) ?? s), ...draft.scenarios.filter(x => !kept.some(s => s.id === x.id))];
  const features = draft.features ?? accepted.features;
  const observations = draft.observations ?? accepted.observations;
  return { ...(features ? { features } : {}), scenarios, unplanned: draft.unplanned, ...(observations ? { observations } : {}) };
}

/** 검증된 Draft를 실행 가능한 Plan으로 고정한다. 대화 기록과 객체를 공유하지 않도록 복사하고, 쓰이지 않은 pin은 버린다. */
export function freeze(draft: Draft, requirements: Requirement[], pinned: Map<string, Pinned>, questions: Question[] = [], startVerified: string[] = []): Plan {
  const used = new Set(draft.scenarios.flatMap(s => [...s.steps.map(st => st.target), ...s.checks.map(c => c.target)]));
  const targets = Object.fromEntries([...pinned].filter(([id]) => used.has(id)).map(([id, { sample: _, pinnedAt: _pinnedAt, ...p }]) => [id, p]));
  return structuredClone({ version: 1 as const, textRead: 'name+content' as const, requirements, features: draft.features ?? [], scenarios: draft.scenarios, unplanned: draft.unplanned,
    observations: draft.observations ?? [], questions, ...(startVerified.length ? { startVerified } : {}), targets });
}

function sameOrigin(url: string, origins: string[]): boolean {
  try { return origins.includes(new URL(url).origin); } catch { return false; }
}

/** 시작 상태에서 쓰는 대상 중 시작 URL이 아닌 페이지에서 pin한 것: 시작 URL을 새로 열어 확인할 후보. */
export function startTargetsElsewhere(draft: Draft, pinned: Map<string, Pinned>): { id: string; url: string }[] {
  const out = new Map<string, { id: string; url: string }>();
  for (const s of draft.scenarios ?? []) {
    const ids = [s.steps?.[0]?.target, ...(s.checks ?? []).filter(c => c.after === 'start').map(c => c.target)];
    for (const id of ids) {
      const p = id ? pinned.get(id) : undefined;
      if (id && p && page(p.url) !== page(s.start?.url ?? '')) out.set(`${id} ${s.start.url}`, { id, url: s.start.url });
    }
  }
  return [...out.values()];
}

/**
 * 인용이 고정 기대값이거나, 이 시나리오에서 쓰는 대상(및 그 범위)의 이름·텍스트와 겹치는가.
 * 패턴(정규식 source)은 값 자리와 이스케이프를 걷어 글자만 남기고, 대소문자·공백을 맞춰 "인용이 라벨의 일부인가"로 비교한다.
 * 반대 방향(인용이 라벨을 포함)은 막지 않는다: "Arc Pendant Light을 담았습니다" 같은 결과 안내는 이름을 포함한 정당한 안내다.
 * 글자가 3자 미만으로 남는 넓은 패턴은 비교하지 않는다(모든 안내 문구를 거부하지 않도록).
 */
function isOwnLabel(quote: string, c: Check, s: Scenario, pinned: Map<string, Pinned>): boolean {
  const norm = (x: string) => x.toLowerCase().replace(/\s+/g, ' ').trim();
  const q = norm(quote);
  if (c.expected !== undefined && norm(c.expected) === q) return true;
  const ids = new Set([...s.steps.map(st => st.target), ...s.checks.map(x => x.target)].filter((x): x is string => !!x));
  const labels: string[] = [];
  for (const id of ids) for (let t = pinned.get(id)?.target; t; t = t.within) labels.push(...[t.name, t.text].filter((x): x is string => !!x));
  return labels.some(p => {
    const literal = norm(p.replace(/\.\*\?|\\s[+*]?/g, ' ').replace(/[\^$]/g, '').replace(/\\(.)/g, '$1'));
    return literal.replace(/\s/g, '').length >= 3 && literal.includes(q);
  });
}

/** 같은 페이지인지 비교하기 위한 URL (쪽 안 hash 제외, hash 라우팅은 포함). */
function page(url: string): string {
  try { const u = new URL(url); return u.origin + u.pathname + u.search + hashRoute(u); } catch { return url; }
}

/**
 * 모델이 다시 쓰느라 행동을 쓰던 두 거부를 하네스가 뜻이 바뀌지 않는 범위에서 고친다(Maison v5: 탐색 중 22번 거부).
 * - 행동 뒤나 요구사항 근거 검사에 붙인 precondition 표시는 뺀다. 선행조건으로 숨기지 못하게 하려는 거부라 빼는 쪽이 같은 뜻이다.
 * - 첫 행동의 대상을 시작 URL이 아닌 페이지에서 고정했고, 시작 시점 검사도 모두 그 페이지에서 고정했으며 URL을 읽지 않으면 그 페이지에서 시작한다.
 * startErrors: 시작 URL을 새로 열어 확인한 뒤에도 남은 "not on the start page" 오류. 고친 내용을 모델에게 알릴 문장으로 돌려준다.
 */
export function autoFix(draft: Draft, pinned: Map<string, Pinned>, startErrors: string[] = []): string[] {
  const notes: string[] = [];
  for (const s of draft.scenarios) {
    for (const c of s.checks) if (c.precondition && (c.after !== 'start' || c.source.kind === 'requirement')) {
      delete c.precondition;
      notes.push(`${c.id}: 시작 시점 검사가 아니라 precondition 표시를 뺐습니다(일반 검사로 실행).`);
    }
    // 모델이 직접 쓴 record는 판정하지 않는 읽기다. 기대값·근거·선행조건 표시는 쓰지 않으므로 내부 형태(expected "", observed)로 맞춘다.
    for (const c of s.checks) if (c.op === 'record' && (c.expected !== '' || c.source?.kind !== 'observed' || c.precondition)) {
      Object.assign(c, { expected: '', source: { kind: 'observed' } });
      delete c.precondition;
    }
    // 행동 뒤에 지금 본 값을 기대로 적은 읽기라도, 뒤 검사가 그 값을 비교 기준(expected_from)으로 쓰면 기준값 기록으로 바꾼다. 판정에는 뒤 검사만 쓴다.
    for (const c of s.checks) if (c.source.kind === 'observed' && c.after !== 'start' && c.op !== 'record' && c.expected !== undefined && s.checks.some(x => x.expected_from === c.id)) {
      notes.push(`${c.id}: 행동 뒤 관찰값은 기대가 될 수 없어, 뒤 검사의 비교 기준으로만 읽도록 op record로 바꿨습니다(기대 ${JSON.stringify(c.expected)}는 쓰지 않음).`);
      Object.assign(c, { op: 'record', expected: '' });
    }
    // open-shows에 "행동 전에 안 보였음" 검사가 없으면, 대상을 시작 페이지에서 고정했을 때 시작 시점 선행조건(visible false)을 넣는다.
    // 열림 검사 하나만 쓰는 것이 자연스러운 형태라 거부 대신 채운다. 시작 때 이미 보이면 선행조건 실패(결함 아님)로 남는다.
    for (const c of [...s.checks]) if (!s.variantOf && c.source.kind === 'inferred' && c.source.rule === 'open-shows' && c.read === 'visible' && c.expected === 'true' && c.after !== 'start' && c.target
      && !s.checks.some(x => x.target === c.target && x.read === 'visible' && x.expected === 'false')
      && page(pinned.get(c.target)?.url ?? '') === page(s.start.url)) {
      const id = `${s.id}.C${Math.max(0, ...s.checks.map(x => Number(x.id.match(/\.C(\d+)$/)?.[1] ?? 0))) + 1}`;
      s.checks.unshift({ id, after: 'start', target: c.target, read: 'visible', op: 'equals', expected: 'false', source: { kind: 'observed' }, precondition: true });
      notes.push(`${c.id}: 열림 검사(open-shows)의 비교 기준으로, 시작 때 ${c.target}이 보이지 않는지 확인하는 선행조건 ${id}를 넣었습니다.`);
    }
    if (s.variantOf || !startErrors.some(e => e.startsWith(`${s.id}.`))) continue;
    const first = s.steps[0]?.target ? pinned.get(s.steps[0].target) : undefined;
    if (!first) continue;
    const at = s.checks.filter(c => c.after === 'start');
    if (at.some(c => c.read === 'url') || at.some(c => c.target && page(pinned.get(c.target)?.url ?? '') !== page(first.url))) continue;
    notes.push(`${s.id}: 첫 행동의 대상을 고정한 ${first.url}에서 시작하도록 start.url을 바꿨습니다(${s.start.url}에서 그 페이지로 가는 단계가 필요하면 steps에 넣어 다시 보내세요).`);
    s.start = { ...s.start, url: first.url };
  }
  return notes;
}
