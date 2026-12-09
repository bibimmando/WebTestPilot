// 탐색 에이전트의 브라우저 도구. 페이지는 Playwright 접근성 snapshot(ref 포함)으로 보여주고,
// 모델이 고른 ref는 값·순서에 의존하지 않는 구조화된 대상 설명(Target)으로 바꿔야만 계획에 쓸 수 있다.
import { createHash } from 'node:crypto';
import type { AuditFrame, AuditPhoto, ScreenBox, createAuditCamera } from './screenshot.ts';
import type { Browser, BrowserContext, BrowserContextOptions, ElementHandle, Page, Locator } from 'playwright';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const LOCAL_SCHEMES = new Set(['data:', 'about:', 'blob:']);
// 다른 origin이어도 화면을 그리는 정적 자원(이미지·글꼴·스타일시트 GET)은 허용한다(2026-10-25 사용자 결정). 막으면 이미지가 깨지고 대체 글꼴로
// 줄바꿈이 달라져 시각 판정이 우리 환경의 결함을 앱 결함으로 본다(Maison 10/25: 외부 이미지·웹 글꼴 718건 차단). 스크립트·fetch·이동·쓰기는 그대로 막는다.
// 이것은 네트워크 권한 확장이다: 앱의 스크립트가 이미지 요청으로 아무 외부 주소에 GET(쿼리 포함)을 보낼 수 있다. 쿠키·SameSite·CORS·리다이렉트는 브라우저가 직접 처리한다(프록시하지 않음).
// shortcut: 외부 origin 허용 목록(assetOrigins)은 없다. 평가 대상이 외부 GET에 부작용을 두는 앱이면 목록 방식으로 좁힌다.
const STATIC_TYPES = new Set(['image', 'font', 'stylesheet']);
const isStatic = (req: { method(): string; resourceType(): string; isNavigationRequest(): boolean }) =>
  req.method() === 'GET' && STATIC_TYPES.has(req.resourceType()) && !req.isNavigationRequest();

/**
 * 정책이 막은 다른 origin 요청을 origin별 건수로 요약한다(경로·쿼리 없음: 모델 입력으로 간다). 금지 주소·WebSocket·허용 origin 안 쓰기는 따로 기록되므로 뺀다.
 * 분류·시각 판정에 넣어, 막힌 스크립트·요청 때문에 덜 그려진 화면을 앱 결함으로 보지 않게 한다.
 */
export function blockedSummary(blocked: string[] | undefined, origins: string[]): string | undefined {
  const n = new Map<string, number>();
  for (const b of blocked ?? []) {
    const [method, url] = b.split(' ');
    if (method === 'DENY' || method === 'WS' || !url) continue;
    let o: string; try { o = new URL(url).origin; } catch { continue; }
    if (!origins.includes(o)) n.set(o, (n.get(o) ?? 0) + 1);
  }
  return n.size ? [...n].map(([o, k]) => `${o} ${k}건`).join(', ') : undefined;
}

/** deny: 요청하지 않을 주소(부분 문자열). 로그아웃처럼 로그인 상태를 끊는 주소를 앱 설정에서 받는다 */
export type Policy = { origins: string[]; allowWrites?: boolean; deny?: string[] };
export type Guarded = { context: BrowserContext; blocked: string[]; violations: string[] };

/** 동일 로그인·뷰포트 조건을 비교한다. 반환한 값은 실행 중 메모리에서만 비교한다. */
export async function screenContext(page: Page): Promise<string | undefined> {
  const url = page.url();
  try {
    const cookies = (await page.context().cookies(url)).map(c => JSON.stringify([c.name, c.value, c.domain, c.path])).sort();
    const local = await page.evaluate(() => {
      const entries = (s: Storage) => Object.keys(s).sort().map(k => [k, s.getItem(k)]);
      return [location.href, innerWidth, innerHeight, scrollX, scrollY, entries(localStorage), entries(sessionStorage)];
    });
    if (url === local[0]) return JSON.stringify([cookies, local]);
  } catch { /* 같은 조건을 확인할 수 없으면 재현을 확정하지 않는다. */ }
}

/**
 * 정책을 강제하는 브라우저 컨텍스트를 연다. 허용 origin 밖 요청(읽기 전용 정적 자원 제외)과 권한 없는 쓰기 요청은 막고(blocked),
 * 막을 수 없는 우회(외부로의 리다이렉트)는 violations에 남긴다. violations가 있으면 그 실행은 신뢰하지 않는다.
 */
/**
 * 기대값 없이 잡히는 오류 신호(설계 5장 4단계). after = 신호가 난 단계('start' 또는 행동 ID).
 * normal = 검사 의도대로일 수 있는 정상 거절(401·403·422)이라 결함 신호로 세지 않는다.
 */
export type Signal = { kind: 'console' | 'pageerror' | 'http' | 'requestfailed'; after: string; url: string; text: string; status?: number; normal?: true };

/** storageState: 로그인으로 만든 브라우저 상태(login.ts). 주면 그 상태로 시작한다 */
export async function openContext(browser: Browser, policy: Policy, violations?: string[], storageState?: BrowserContextOptions['storageState']): Promise<Guarded> {
  const context = await browser.newContext({ serviceWorkers: 'block', ...(storageState ? { storageState } : {}) });
  return { context, ...(await guardContext(context, policy, violations)) };
}

/** 누르려는 요소(또는 그것을 담은 링크)의 주소가 앱 설정의 금지 주소면 그 주소. 누르기 전에 거절하는 데 쓴다. */
export async function deniedLink(loc: Locator, policy: Policy): Promise<string | undefined> {
  if (!policy.deny?.length) return undefined;
  const href = await loc.evaluate(e => (e.closest('a[href]') as HTMLAnchorElement | null)?.href ?? null).catch(() => null);
  return href && policy.deny.some(d => href.includes(d)) ? href : undefined;
}

/** 이미 만든 컨텍스트에 정책을 건다. Playwright 테스트 러너의 컨텍스트(trace 기록 포함)에도 쓴다. 서비스 워커 차단은 컨텍스트 생성 옵션이다. */
/** onWrite: 쓰기를 막은 실행에서 허용 origin 안의 쓰기 요청(POST·PUT 등)을 막을 때마다 부른다. 그 뒤 앱 화면은 우리가 만든 실패일 수 있다 */
export async function guardContext(context: BrowserContext, policy: Policy, violations: string[] = [], onDeny?: (url: string) => void,
  onWrite?: (request: string) => void): Promise<Omit<Guarded, 'context'>> {
  const blocked: string[] = [];
  const allowed = (url: string) => {
    const u = new URL(url);
    return LOCAL_SCHEMES.has(u.protocol) || policy.origins.includes(u.origin);
  };
  const isDenied = (url: string) => !!policy.deny?.some(d => url.includes(d));
  await context.route('**/*', async route => {
    const req = route.request();
    const denied = isDenied(req.url());
    // 금지 주소는 안전장치로 막는다(서버 세션을 지킨다). 링크 클릭은 그 전에 행동 단계가 거절한다(deniedLink): 이동을 막으면 오류 페이지가 남는다.
    const permitted = !denied && ((allowed(req.url()) && (policy.allowWrites || SAFE_METHODS.has(req.method()))) || isStatic(req));
    // 라우트는 리다이렉트의 다음 요청을 보지 못한다. 금지 주소가 있으면 페이지 이동은 리다이렉트를 따라가지 않고 받아 와서
    // 목적지가 금지 주소·허용 밖이면 막는다(허용된 /go가 /logout으로 보내 세션을 끊는 경우).
    if (permitted && policy.deny?.length && req.isNavigationRequest()) {
      const res = await route.fetch({ maxRedirects: 0 }).catch(() => undefined);
      if (!res) return route.abort('failed');
      const loc = res.headers()['location'];
      const next = loc ? new URL(loc, req.url()).href : undefined;
      if (next && (isDenied(next) || !allowed(next))) { blocked.push(`DENY redirect ${req.url()} -> ${next}`); onDeny?.(next); return route.abort('blockedbyclient'); }
      return route.fulfill({ response: res });
    }
    if (permitted) return route.continue();
    if (denied) { blocked.push(`DENY ${req.method()} ${req.url()}`); onDeny?.(req.url()); return route.abort('blockedbyclient'); }
    blocked.push(`${req.method()} ${req.url()}`);
    // 모델 입력으로 가는 기록이라 쿼리·해시·사용자 정보(토큰이 들어 있을 수 있다)는 빼고 origin과 경로만 남긴다.
    if (allowed(req.url()) && !SAFE_METHODS.has(req.method())) { const u = new URL(req.url()); onWrite?.(`${req.method()} ${u.origin}${u.pathname}`); }
    return route.abort('blockedbyclient');
  });
  // route 핸들러는 리다이렉트의 다음 요청을 보지 못하므로 사후에 감지한다(막지 못한다. 위반이 있으면 그 실행은 신뢰하지 않는다).
  // shortcut: 이동이 아닌 요청(이미지·fetch GET)의 리다이렉트가 금지 주소로 가면 막지 못하고 위반으로만 남긴다. 실측에서 보이면 해당 자원을 프록시로 막는다.
  context.on('request', req => {
    if (!req.redirectedFrom()) return;
    if (isDenied(req.url())) violations.push(`redirect to denied ${req.url()}`);
    // 정적 자원(이미지 CDN 등)의 외부 리다이렉트는 허용 범위다. 이동·스크립트 요청의 외부 리다이렉트만 위반이다.
    else if (!allowed(req.url()) && !isStatic(req)) violations.push(`redirect ${req.url()}`);
  });
  // WebSocket 메시지는 읽기·쓰기를 구분할 수 없으므로 쓰기 권한이 있을 때만 허용 origin에 연결한다.
  await context.routeWebSocket('**', ws => {
    if (policy.allowWrites && allowed(ws.url().replace(/^ws/, 'http'))) return ws.connectToServer();
    blocked.push(`WS ${ws.url()}`);
    return ws.close();
  });
  return { blocked, violations };
}

/** 페이지 전체 또는 ref 영역의 접근성 snapshot. ref 번호는 전체·부분 snapshot에서 같다. depth를 주면 그 깊이까지만 보여준다. */
export function snapshot(page: Page, ref?: string, depth?: number): Promise<string> {
  return (ref ? page.getByRef(ref) : page.locator('body')).ariaSnapshot({ mode: 'ai', ...(depth ? { depth } : {}) });
}

// 브라우저 이동 단축키는 페이지가 아니라 브라우저 화면 틀이 처리한다. Playwright 키 입력은 페이지에만 전달돼 실제로 이동하지 않는다(Maison 실측: Alt+ArrowLeft 뒤 URL 그대로).
const HISTORY_KEYS: Record<string, 'back' | 'forward'> = { 'Alt+ArrowLeft': 'back', 'Alt+ArrowRight': 'forward', 'Meta+[': 'back', 'Meta+]': 'forward',
  'Meta+ArrowLeft': 'back', 'Meta+ArrowRight': 'forward', BrowserBack: 'back', BrowserForward: 'forward' };
export const isHistoryKey = (key: string): boolean => Object.hasOwn(HISTORY_KEYS, key);
/** 대상 없이 누르는 키. 브라우저 이동 단축키는 같은 뜻의 이동(goBack·goForward)으로 실행한다. 돌아갈 기록이 없으면 실제 브라우저처럼 아무 일도 없다 */
export async function pressKey(page: Page, key: string, timeout: number): Promise<void> {
  // 계획의 키는 임의 문자열이다. 상속 속성(constructor 등)을 이동 키로 읽지 않는다.
  const h = isHistoryKey(key) ? HISTORY_KEYS[key] : undefined;
  if (!h) return page.keyboard.press(key);
  await (h === 'back' ? page.goBack({ timeout }) : page.goForward({ timeout }));
}

/**
 * 화면이 그려질 때까지 기다린다: 네트워크가 잠잠해지고 접근성 snapshot이 연속 두 번 같으면 준비된 것으로 본다.
 * 기한 안에 멈추지 않으면 false (계속 바뀌는 화면). 결과를 기록해 시작 증거가 준비 전 화면인지 구분하게 한다.
 * shortcut: 오래 멈춰 있는 로딩 표시는 준비로 오인한다. 시작 상태 확인은 선행조건 검사가 맡는다.
 */
export async function settle(page: Page, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  await page.waitForLoadState('networkidle', { timeout: timeoutMs }).catch(() => {});
  // ai 모드로 찍는다. 기본 모드 snapshot은 모델이 받은 ref 표를 지워 getByRef가 요소를 못 찾는다.
  let last = await page.locator('body').ariaSnapshot({ mode: 'ai' }).catch(() => '');
  while (Date.now() < deadline) {
    await page.waitForTimeout(250);
    const now = await page.locator('body').ariaSnapshot({ mode: 'ai' }).catch(() => '');
    if (now && now === last) return true;
    last = now;
  }
  return false;
}

/**
 * count 검사용 그룹 대상. ref와 같은 역할의 요소들을 가장 가까운 이름 있는 상위 요소 안에서 모은다.
 * 만든 locator가 ref 요소를 포함할 때만 성공한다.
 */
export async function resolveGroup(page: Page, ref: string): Promise<Resolved> {
  const nodes = parseSnapshot(await tree(page));
  const node = nodes.get(ref);
  if (!node) return { ok: false, ref, reason: 'unknown_ref' };
  // 목록·표 같은 컨테이너 자체를 고르면 개수 1짜리 그룹이 된다. 자식이 모두 같은 역할이면 그 항목들을 그룹으로 본다.
  if (CONTAINERS.has(node.role) && node.children.length && node.children.every(c => c.role === node.children[0].role)) {
    const item = node.children.find(c => c.ref);
    if (!item) return { ok: false, ref, reason: 'ambiguous' };
    const r = await resolveGroup(page, item.ref!);
    return { ...r, ref };
  }
  // 표의 칸: 같은 줄의 칸끼리가 아니라 같은 열(줄마다 같은 순서의 칸)을 모은다. 정렬·필터 검사는 열 값을 읽는다(집터 11/16: 칸 묶음 고정 실패).
  if (node.role === 'cell' || node.role === 'gridcell') {
    const column = await page.getByRef(ref).evaluate(e => e.parentElement ? [...e.parentElement.children].indexOf(e) + 1 : 0).catch(() => 0);
    let table = node.parent;
    while (table && !['table', 'grid', 'treegrid'].includes(table.role)) table = table.parent;
    for (const within of table && column ? [scopeOf(table), { role: table.role }] : []) {
      if (!within || (await toLocator(page, within).count()) !== 1) continue;
      const t: Target = { role: node.role, column, within };
      if ((await toLocator(page, t).and(page.getByRef(ref)).count()) === 1 && (await toLocator(page, t).count()) >= 2) return { ok: true, ref, target: t };
    }
  }
  let up = node.parent;
  while (up && typeof describe(up) === 'string') up = up.parent;
  const target: Target = up ? { role: node.role, within: describe(up) as Target } : { role: node.role };
  const loc = toLocator(page, target);
  // 중첩 목록·표의 다른 열이 섞이지 않도록, 모은 수가 같은 부모 아래 같은 역할의 형제 수와 같아야 한다.
  const sibs = [...nodes.values()].filter(n => n.parent === node.parent && n.role === node.role);
  if ((!up || (await toLocator(page, target.within!).count()) === 1) && (await loc.and(page.getByRef(ref)).count()) === 1
    && (await loc.count()) === sibs.length) return { ok: true, ref, target };
  // 이름 있는 상위 영역이 없으면 페이지 전체에서 세게 되어 헤더 메뉴 목록 같은 다른 목록이 섞였다(집터 11/16: 목록 묶음 고정 실패 23번).
  // 목록 밖 가까운 고유 라벨(제목 등)을 담은 가장 작은 영역으로 범위를 잡는다. 항목 안의 글자는 바뀌는 값일 수 있어 라벨로 쓰지 않는다.
  for (let area = node.parent?.parent, depth = 0; area && depth < 3; area = area.parent, depth++) {
    for (const label of labelsIn(area, node.parent)) {
      const anchor = `^${label}$`;
      if ((await page.getByText(new RegExp(anchor)).count()) !== 1) continue;
      const t: Target = { role: node.role, anchor };
      let n: number;
      try { n = await toLocator(page, t).count(); } catch { continue; }
      if (n === sibs.length && (await toLocator(page, t).and(page.getByRef(ref)).count()) === 1) return { ok: true, ref, target: t };
    }
  }
  // 이름 있는 상위 영역이 없는 목록 카드(상품 카드 링크가 하나씩 이름 없는 div에 싸여 있음, toolshop 11/10): 자기 주소의 앞부분(마지막 / 까지,
  // `#/product/`)이 같은 링크를 모은다. 모은 링크가 공통 조상 아래 모두 같은 깊이에 있어야 한 목록이다(목록 밖에 따로 놓인 같은 모양 링크가 섞이면 거절).
  if (node.role !== 'link') return { ok: false, ref, reason: 'ambiguous' };
  const own = await page.getByRef(ref).getAttribute('href').catch(() => null);
  const hrefPrefix = own ? own.slice(0, own.lastIndexOf('/') + 1) : '';
  if (hrefPrefix.replace(/^[#!/.]+/, '').length < 2) return { ok: false, ref, reason: 'ambiguous' };
  const byHref: Target = { role: node.role, hrefPrefix };
  const l2 = toLocator(page, byHref);
  if ((await l2.and(page.getByRef(ref)).count()) !== 1) return { ok: false, ref, reason: 'ambiguous' };
  const sameDepth = await l2.evaluateAll(es => {
    if (es.length < 2) return false;
    let lca: Element | null = es[0];
    while (lca && !es.every(e => lca!.contains(e))) lca = lca.parentElement;
    const depth = (e: Element) => { let d = 0; for (let x: Element | null = e; x && x !== lca; x = x.parentElement) d++; return d; };
    return new Set(es.map(depth)).size === 1;
  }).catch(() => false);
  if (!sameDepth) return { ok: false, ref, reason: 'ambiguous' };
  return { ok: true, ref, target: byHref };
}

/**
 * 계획에 저장하는 대상 설명. 문자열 코드가 아니라 데이터이며, 패턴은 정규식 source다. role이 없으면 텍스트로 찾는다.
 * anchor·nth·of는 이름 없는 아이콘 버튼·숫자만 있는 값처럼 스스로 신원이 없는 요소용이다: 페이지에서 유일한 라벨(anchor)을 담은
 * 가장 작은 영역 안에서, 같은 모양 요소 of개 중 nth번째(0부터). 영역 안 개수가 of와 다르면 대상이 바뀐 것으로 본다.
 */
export type Target = { role?: string; name?: string; text?: string; within?: Target; anchor?: string; nth?: number; of?: number; href?: string;
  /** 묶음(group) 링크: href 속성 원문이 이 문자열로 시작하는 것(`#/product/`). 이름 있는 상위 영역이 없는 목록 카드를 메뉴 링크와 가른다 */
  hrefPrefix?: string;
  /** anchor가 페이지 주 제목(문서의 첫 h1)이다. 상품명처럼 페이지마다 바뀌므로 실행 때는 그 글자가 아니라 지금 페이지의 주 제목을 라벨로 쓴다 */
  anchorTitle?: true;
  /** 지금 페이지의 주 제목(문서의 첫 h1) 자체. 카드를 눌러 열린 상세 제목처럼 페이지마다 글자가 바뀌는 값을 글자와 무관하게 읽는다(순서 고정으로만 만든다) */
  mainTitle?: true;
  /** 표의 열(group 전용): 줄(row)마다 이 순서(1부터)의 자식 칸. 정렬·필터 결과처럼 열 값을 읽을 때 쓴다 */
  column?: number };

export type Resolved =
  | { ok: true; ref: string; target: Target }
  | { ok: false; ref: string; reason: Reason };
type Reason = 'unknown_ref' | 'unnamed' | 'value_only' | 'ambiguous' | 'text_not_found';

type Node = { ref?: string; role: string; name?: string; text?: string; ownText: string[]; parent?: Node; children: Node[] };

/**
 * ref를 Target으로 바꾼다. 역할·이름·텍스트에서 값(숫자)을 패턴으로 바꾸고, 유일하지 않으면 가까운 상위 요소로 범위를 좁힌다.
 * 만든 locator가 ref와 같은 요소 하나만 가리킬 때만 성공한다.
 */
export async function resolveRef(page: Page, ref: string, timeout?: number): Promise<Resolved> {
  const node = parseSnapshot(await tree(page, timeout)).get(ref);
  if (!node) return { ok: false, ref, reason: 'unknown_ref' };
  const base = describe(node);
  if (typeof base === 'string') {
    const anchored = await resolveAnchored(page, node.parent, node, page.getByRef(ref),
      [{ role: node.role }, ...(base === 'value_only' ? [{ text: SHORT_TEXT }] : [])]);
    if (anchored) return { ok: true, ref, target: anchored };
    // 이름 있는 링크·버튼 안의 숫자 배지("위시리스트" 링크 안의 "2")는 감싼 요소를 범위로 숫자만 있는 글자로 고정한다.
    // 감싼 요소의 이름은 글자 라벨이 아니라(aria-label 등) 라벨 영역 고정이 찾지 못한다.
    if (base === 'value_only') for (let up = node.parent, depth = 0; up && depth < 3; up = up.parent, depth++) {
      const w = describe(up);
      if (typeof w === 'string' || (await toLocator(page, w).count()) !== 1) continue;
      const t: Target = { text: NUMBER_ONLY, within: w };
      if ((await toLocator(page, t).count()) === 1 && (await toLocator(page, t).and(page.getByRef(ref)).count()) === 1) return { ok: true, ref, target: t };
    }
    // 이름 없는 링크(아이콘 링크·카드 전체 링크)는 이름 대신 주소로 가린다. 이름 있는 링크와 같은 규칙(sameDestination)이다.
    const link = await sameDestination(page, { role: node.role }, page.getByRef(ref));
    return link ? { ok: true, ref, target: link } : { ok: false, ref, reason: base };
  }
  const same = page.getByRef(ref);
  let target: Target = base;
  for (let up = node.parent, tries = 0; ; up = up?.parent) {
    const loc = toLocator(page, target);
    if ((await loc.count()) === 1 && (await loc.and(same).count()) === 1) return { ok: true, ref, target };
    while (up && !scopeOf(up)) up = up.parent;
    if (!up || ++tries > 2) {
      const link = await sameDestination(page, base, same);
      if (link) return { ok: true, ref, target: link };
      // 같은 이름이 여럿이면 이름 없는 요소처럼 가까운 고유 라벨 영역 안에서 고정한다(집터 11/16: "목표 매매가" 위의 "-- 원" 같은 값·라벨 짝).
      const anchored = await resolveAnchored(page, node.parent, node, same, [base]);
      return anchored ? { ok: true, ref, target: anchored } : { ok: false, ref, reason: 'ambiguous' };
    }
    target = { ...base, within: scopeOf(up)! };
  }
}

// 이름이 없어도 페이지에 보통 하나뿐인 영역(머리말·꼬리말·본문 등). 유일하지 않으면 위 반복이 개수로 거른다.
const LANDMARKS = new Set(['banner', 'contentinfo', 'main', 'navigation', 'complementary', 'search']);
/** 범위로 쓸 상위 요소: 이름·텍스트로 식별되는 요소, 또는 이름 없는 랜드마크(역할만) */
const scopeOf = (n: Node): Target | undefined => {
  const d = describe(n);
  return typeof d !== 'string' ? d : LANDMARKS.has(n.role) ? { role: n.role } : undefined;
};

/**
 * 같은 영역 안의 로고와 메뉴처럼 영역으로도 나뉘지 않는데 이름도 주소도 같은 링크는 같은 곳으로 가므로 동등한 대상으로 본다.
 * 주소까지 같은 링크 안에서의 순서로 고정한다. 이름만 같고 주소가 다른 링크는 섞지 않는다.
 * shortcut: 같은 주소의 두 링크가 서로 다른 클릭 동작을 갖거나 재렌더링으로 순서만 바뀌면 다른 링크를 누를 수 있다(개수가 바뀌면 거부). 실측에서 보이면 링크별 고유 속성을 함께 고정한다.
 */
async function sameDestination(page: Page, base: Target, same: Locator): Promise<Target | undefined> {
  if (base.role !== 'link') return undefined;
  const href = await same.getAttribute('href').catch(() => null);
  if (!href) return undefined;
  const t: Target = { ...base, href };
  const n = await toLocator(page, t).count();
  if (n === 1) return t;
  for (let i = 0; i < n && n <= MAX_GROUP; i++) {
    const one: Target = { ...t, nth: i, of: n };
    if ((await toLocator(page, one).and(same).count()) === 1) return one;
  }
  return undefined;
}

/**
 * ref가 붙지 않는 텍스트(그냥 span 안의 가격·개수 등)를, 그 텍스트를 직접 담은 ref 요소를 기준으로 고정한다.
 * 숫자는 패턴으로 바꾸고, 페이지에서 유일하지 않으면 가까운 이름 있는 상위 요소로 범위를 좁힌다.
 */
export async function resolveText(page: Page, ref: string, text: string): Promise<Resolved> {
  const nodes = parseSnapshot(await tree(page));
  const node = nodes.get(ref);
  if (!node) return { ok: false, ref, reason: 'unknown_ref' };
  // 텍스트는 자식 텍스트 조각이나 요소 자신의 text로 나온다.
  if (![node.text ?? '', ...node.ownText].some(t => t.includes(text))) return { ok: false, ref, reason: 'text_not_found' };
  const pattern = valuePattern(text);
  if (!pattern) {
    // 숫자만 있는 텍스트(수량 칸의 "1" 등)는 그 요소를 담은 영역의 라벨을 기준점으로 고정한다.
    const same = page.getByRef(ref).getByText(new RegExp(String.raw`^\s*` + escapeRegExp(text.trim()) + String.raw`\s*$`));
    if ((await same.count()) !== 1) return { ok: false, ref, reason: 'ambiguous' };
    const anchored = await resolveAnchored(page, node, undefined, same, [{ text: SHORT_TEXT }]);
    return anchored ? { ok: true, ref, target: anchored } : { ok: false, ref, reason: 'value_only' };
  }
  const inRef = page.getByRef(ref).getByText(new RegExp(pattern));
  if ((await inRef.count()) !== 1) return { ok: false, ref, reason: 'ambiguous' };
  // 찾은 요소가 ref를 가진 자식(버튼 등)이면 그 자식의 텍스트이지 ref가 직접 담은 텍스트가 아니다.
  for (const child of nodes.values()) {
    if (child.parent === node && child.ref && (await inRef.and(page.getByRef(child.ref)).count()) > 0) {
      return { ok: false, ref, reason: 'ambiguous' };
    }
  }
  let target: Target = { text: pattern };
  for (let up: Node | undefined = node, tries = 0; ; up = up?.parent) {
    const loc = toLocator(page, target);
    if ((await loc.count()) === 1 && (await loc.and(inRef).count()) === 1) return { ok: true, ref, target };
    while (up && typeof describe(up) === 'string') up = up.parent;
    if (!up || ++tries > 2) return { ok: false, ref, reason: 'ambiguous' };
    target = { text: pattern, within: describe(up) as Target };
  }
}

/**
 * 매번 바뀌는 목록(추천·무작위 관련 상품)의 요소를 이름이 아니라 고유한 라벨 영역 안의 순서로 고정한다.
 * "첫 번째 관련 상품을 누르면 그 이름의 상세가 열린다"처럼 관측 참조와 함께 쓴다.
 */
export async function resolvePosition(page: Page, ref: string): Promise<Resolved> {
  const node = parseSnapshot(await tree(page)).get(ref);
  if (!node) return { ok: false, ref, reason: 'unknown_ref' };
  const same = page.getByRef(ref);
  // 페이지 주 제목은 글자 대신 "첫 h1"로 고정한다. 이름으로 고정하면 링크가 맞는 상세를 열었을 때 대상이 사라져 불일치를 못 본다(Maison v4~v6 관련 상품).
  if (node.role === 'heading' && (await page.getByRole('heading', { level: 1 }).first().and(same).count()) === 1) return { ok: true, ref, target: { role: 'heading', mainTitle: true } };
  // 반복 항목(카드·줄) 안의 요소는 항목을 영역 라벨 기준 순서로 고정하고 그 안에서 찾는다. 요소 자체를 라벨 기준으로 찾으면
  // 영역 머리 줄의 같은 모양 요소("View All" 링크)를 담은 가장 안쪽 요소가 범위가 되어 카드가 빠진다.
  let item: Node | undefined = node;
  while (item && !ITEM_ROLES.has(item.role)) item = item.parent;
  if (item?.ref) {
    const it = await resolveAnchored(page, item.parent, item, page.getByRef(item.ref), [{ role: item.role }]);
    if (it && item === node) return { ok: true, ref, target: it };
    if (it) {
      const inner: Target = { role: node.role, within: it };
      const n = await toLocator(page, inner).count();
      for (let i = 0; i < n && n <= MAX_GROUP; i++) {
        const one: Target = n > 1 ? { ...inner, nth: i, of: n } : inner;
        if ((await toLocator(page, one).and(same).count()) === 1) return { ok: true, ref, target: one };
      }
    }
  }
  const t = await resolveAnchored(page, node.parent, node, same, [{ role: node.role }]);
  return t ? { ok: true, ref, target: t } : { ok: false, ref, reason: 'ambiguous' };
}

/**
 * 고정한 대상이 같은 URL을 새로 열어도 있는지 확인한다. 새로고침마다 바뀌는 영역의 요소는 재실행에서 사라진다.
 * shortcut: 한 번만 다시 연다. 우연히 같은 항목이 다시 나오면 놓친다. 오탐이 보이면 횟수를 늘린다.
 */
export async function stableOnReload(page: Page, t: Target, group: boolean, timeoutMs: number, url = page.url(),
  size = page.viewportSize()): Promise<boolean> {
  const fresh = await page.context().newPage();
  try {
    // 화면 크기는 페이지마다 바꿀 수 있어 새 페이지에 넘어가지 않는다. pin한 크기(기본은 지금 크기)에서 다시 확인한다.
    if (size) await fresh.setViewportSize(size);
    await fresh.goto(url, { timeout: timeoutMs * 3 });
    await settle(fresh, timeoutMs);
    const n = await toLocator(fresh, t).count();
    return group ? n > 0 : n === 1 && !(await shapeChanged(fresh, t));
  } finally {
    await fresh.close();
  }
}

/** Target을 Playwright API 호출로 조립한다. 문자열을 코드로 실행하지 않는다. */
// shortcut: Target에 프레임 경로가 없어 iframe 안 요소는 페이지 범위 locator로 찾지 못한다. 필요해지면 Target에 프레임을 추가한다(M2 이후).
export function toLocator(page: Page, t: Target): Locator {
  if (t.mainTitle) return page.getByRole('heading', { level: 1 }).first();
  let scope: Page | Locator = t.within ? toLocator(page, t.within) : page;
  // 라벨을 담고 같은 모양 요소도 담은 상위 요소 중 가장 안쪽(문서 순서상 마지막). 라벨이 유일하므로 후보는 그 조상들뿐이다.
  if (t.anchor !== undefined) scope = scope.locator('*').filter({ has: labelOf(page, t) })
    .filter({ has: shape(page, t) }).last();
  const loc = shape(scope, t);
  return t.nth === undefined ? loc : loc.nth(t.nth);
}

/** anchor 라벨 요소. 주 제목 anchor는 글자가 아니라 지금 페이지의 첫 h1이다(같은 템플릿 다른 페이지에서도 같은 영역, toolshop 11/10). */
function labelOf(page: Page, t: Target): Locator {
  return t.anchorTitle ? page.getByRole('heading', { level: 1 }).first() : page.getByText(new RegExp(t.anchor!));
}

function shape(scope: Page | Locator, t: Target): Locator {
  if (t.role === undefined) return scope.getByText(new RegExp(t.text!));
  if (t.column !== undefined) return scope.getByRole('row').locator(`xpath=./*[${t.column}]`).and(scope.getByRole(t.role as Parameters<Page['getByRole']>[0]));
  const loc = scope.getByRole(t.role as Parameters<Page['getByRole']>[0],
    t.name === undefined ? {} : { name: new RegExp(t.name) });
  const withText = t.text === undefined ? loc : loc.filter({ hasText: new RegExp(t.text) });
  // href 속성 원문과 비교한다. JSON 문자열의 따옴표·역슬래시 이스케이프는 CSS 문자열에서도 같은 뜻이다.
  const exact = t.href === undefined ? withText : withText.and(scope.locator(`[href=${JSON.stringify(t.href)}]`));
  return t.hrefPrefix === undefined ? exact : exact.and(scope.locator(`[href^=${JSON.stringify(t.hrefPrefix)}]`));
}

/**
 * 라벨 영역으로 고정한 대상의 지금 영역 요소. 영역은 "라벨과 같은 모양 요소를 함께 담은 가장 작은 상위 요소"라
 * 대상이 사라지면 더 큰 영역으로 넓어진다. 그래서 대상을 찾았을 때의 영역을 기억해 두고 사라졌는지는 그 영역에서 본다.
 */
export async function areaOf(page: Page, t: Target): Promise<ElementHandle | null> {
  if (t.anchor === undefined) return null;
  return (t.within ? toLocator(page, t.within) : page).locator('*').filter({ has: labelOf(page, t) }).filter({ has: shape(page, t) }).last()
    .elementHandle({ timeout: 1000 }).catch(() => null);
}

/**
 * 기억한 영역에서 대상이 아예 사라졌는가. 영역이 문서에 남아 있고 라벨도 그대로인데 같은 모양 요소가 하나도 없을 때만 참이다.
 * 하나라도 남아 있으면 어느 것이 사라졌는지 모르므로 거짓(대상이 바뀐 것으로 남긴다). "사라졌다"를 읽을 때만 쓴다.
 */
export async function goneFromArea(page: Page, t: Target, area: ElementHandle | null | undefined): Promise<boolean> {
  // 역할만으로 고정한 대상(이름 없는 버튼 등)만 본다. 짧은 글자 모양으로 고정한 값은 내용이 바뀌면 모양에서 벗어날 뿐 요소는 남아 있다.
  if (!area || t.anchor === undefined || t.role === undefined || t.name !== undefined || t.text !== undefined) return false;
  if (!(await area.evaluate(e => e.isConnected).catch(() => false))) return false;
  const inArea = async (loc: Locator) => {
    for (const el of await loc.elementHandles()) if (await area.evaluate((a, x) => a.contains(x), el)) return true;
    return false;
  };
  // 라벨이 그 영역에 그대로 있어야 같은 영역이다(영역 전체가 다시 그려졌으면 판단하지 않는다).
  return await inArea(labelOf(page, t)) && !(await inArea(shape(page, t)));
}

/**
 * 라벨은 하나로 남아 있는데 대상 모양(역할·이름)의 요소가 페이지 어디에도 없으면 그 대상은 없다.
 * 처음부터 닫혀 있던 메뉴·대화상자는 기억한 영역이 없어 goneFromArea로 판단할 수 없다(이메일 사이트 11/3: 시작 조건 "메뉴 닫힘" 3건이 못 읽음).
 * 라벨을 요구해 아직 그려지지 않은 화면을 "없음"으로 읽지 않는다.
 */
/**
 * labelGone: 행동 뒤 검사에서는 라벨까지 사라진 경우도 없음으로 본다. 결과 영역이 통째로 사라지면 라벨도 함께 사라진다
 * (집터 11/17: 대출 금액 0 뒤 "월 상환액" 결과가 없어야 하는데 "영역의 요소 수가 바뀜"으로 못 읽음 10건 중 3건). 같은 모양 요소가
 * 페이지에 하나라도 있으면 라벨 이름만 바뀐 것일 수 있어 거짓이다. 늦게 그려지는 화면은 호출하는 쪽이 일정 시간 계속 없을 때만 통과시킨다.
 */
export async function absentEverywhere(page: Page, t: Target, labelGone = false): Promise<boolean> {
  if (t.anchor === undefined || t.role === undefined) return false;
  const labels = await labelOf(page, t).count();
  const labelOk = labels === 1 ? (await labelOf(page, t).filter({ visible: true }).count()) === 1 : labelGone && labels === 0;
  return labelOk && (await shape(page, t).count()) === 0;
}

/** 순서로 고정한 대상의 영역 안 같은 모양 요소 수가 고정 때와 다르면 순서가 다른 요소를 가리킬 수 있다. */
export async function shapeChanged(page: Page, t: Target): Promise<boolean> {
  // 라벨이 하나 더 생기면 .last()가 다른 영역을 고르므로, 고정할 때 쓴 범위에서 유일한지 본다.
  if (t.within && await shapeChanged(page, t.within)) return true;
  if (t.anchor !== undefined) {
    const label = labelOf(page, t);
    if ((await (t.within ? toLocator(page, t.within).locator('*').and(label) : label).count()) !== 1) return true;
  }
  return t.of !== undefined && (await toLocator(page, { ...t, nth: undefined }).count()) !== t.of;
}

// 숫자 칸은 숫자 모양이 아니라 "영역 안 짧은 텍스트 중 몇 번째"로 고정한다. 값이 NaN·오류 문구로 바뀌어도 같은 칸을 읽어 불일치로 비교한다.
const SHORT_TEXT = String.raw`^\s*\S.{0,39}$`;
const MAX_GROUP = 6;
/** 글자(로마자·그 밖의 문자) 없이 숫자가 든 짧은 글자. 배지·개수 값의 모양이다 */
const NUMBER_ONLY = String.raw`^[^A-Za-zÀ-￿]{0,12}\d[^A-Za-zÀ-￿]{0,12}$`;
/** 같은 모양으로 반복되는 항목의 역할. 라벨이 항목마다 있으면 몇 번째 항목인지로 범위를 정한다 */
const ITEM_ROLES = new Set(['article', 'listitem', 'row']);
const CONTAINERS = new Set(['list', 'listbox', 'table', 'rowgroup', 'grid', 'menu', 'menubar', 'tablist', 'tree', 'feed', 'radiogroup']);
const INTERACTIVE = new Set(['link', 'button', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'option', 'tab', 'menuitem',
  'switch', 'slider', 'spinbutton', 'listbox']);

/**
 * 스스로 신원이 없는 요소(이름 없는 버튼, 숫자만 있는 값)를 가까운 상위 요소 안의 고유한 라벨과 순서로 고정한다.
 * 예: "Quantity" 라벨 옆의 [−] [1] [+] → 라벨 영역 안 버튼 2개 중 두 번째, 영역 안 숫자 텍스트.
 * 작은 그룹(최대 6개)에서만 허용한다. 큰 목록에서 순서로 고르면 값·정렬에 따라 다른 요소가 된다.
 */
async function resolveAnchored(page: Page, from: Node | undefined, except: Node | undefined, same: Locator, bases: Target[]): Promise<Target | undefined> {
  // 반복 항목(주문 카드·목록 줄) 안의 "라벨-값" 짝은 라벨("Total")이 항목마다 있어 페이지에서 유일하지 않다. 그 항목 안에서는 유일하므로 몇 번째 항목인지로 범위를 정한다.
  let item: Target | undefined;
  for (let n = from; n && !item; n = n.parent) if (ITEM_ROLES.has(n.role)) {
    const all = page.getByRole(n.role as Parameters<Page['getByRole']>[0]), count = await all.count();
    for (let i = 0; i < count && count <= MAX_GROUP * 4; i++) if ((await all.nth(i).locator('*').and(same).count()) === 1) { item = { role: n.role, nth: i, of: count }; break; }
  }
  for (let up = from, depth = 0; up && depth < 3; up = up.parent, depth++) {
    for (const label of labelsIn(up, except)) {
      const anchor = `^${label}$`;
      const unique = (await page.getByText(new RegExp(anchor)).count()) === 1;
      if (!unique && item && (await toLocator(page, item).getByText(new RegExp(anchor)).count()) === 1) {
        for (const base of bases) {
          const t: Target = base.text === SHORT_TEXT ? { text: String.raw`^(?!\s*${label}\s*$)\s*\S.{0,39}$`, anchor, within: item } : { ...base, anchor, within: item };
          let n: number;
          try { n = await toLocator(page, t).count(); } catch { continue; }
          for (let i = 0; i < n && n <= MAX_GROUP; i++) {
            const one: Target = n > 1 ? { ...t, nth: i, of: n } : { ...t, of: 1 };
            if ((await toLocator(page, one).and(same).count()) === 1) return one;
          }
        }
      }
      if (!unique) continue;
      // 라벨이 페이지 주 제목(문서의 첫 h1, 관련 상품 같은 h1이 뒤에 더 있을 수 있음)이면 상품명·글 제목처럼 페이지마다 바뀌는 값이다. 글자 대신 "주 제목"으로 고정한다.
      // shortcut: 짧은 글자 값 칸(가격)은 라벨 글자를 모양에서 빼야 해서 제목 고정을 쓰지 않는다. 다른 페이지에서는 대상이 바뀜으로 남는다.
      const h1 = page.getByRole('heading', { level: 1 });
      const [heading] = await h1.first().allTextContents();
      const title = heading && new RegExp(anchor).test(heading.trim()) ? { anchorTitle: true as const } : {};
      for (const base of bases) {
        // 라벨도 짧은 텍스트라, 값 칸의 모양에서 라벨을 빼야 라벨 자신이 아닌 라벨을 담은 영역이 범위가 된다.
        const t: Target = base.text === SHORT_TEXT ? { text: String.raw`^(?!\s*${label}\s*$)\s*\S.{0,39}$`, anchor } : { ...base, anchor, ...title };
        let n: number;
        try { n = await toLocator(page, t).count(); } catch { continue; }
        if (n < 1 || n > MAX_GROUP) continue;
        for (let i = 0; i < n; i++) {
          const one: Target = n > 1 ? { ...t, nth: i, of: n } : { ...t, of: 1 };
          if ((await toLocator(page, one).and(same).count()) === 1) return one;
        }
      }
    }
  }
  return undefined;
}

/** 영역 안에서 기준점이 될 수 있는 값 없는 텍스트(정규식 source). 대상 자신의 하위는 제외한다. */
function labelsIn(area: Node, except?: Node): string[] {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n === except) return;
    // 대상과 같은 역할의 다른 요소(같은 목록의 다른 카드) 안 글자는 영역의 라벨이 아니라 그 항목의 내용이다. 그 글자를 라벨로 삼으면
    // 영역이 목록 전체가 되어 순서가 어긋나면 다른 항목을 누른다(Maison 11/17: 카드 설명을 라벨로 고정해 다른 카드를 누름 2건).
    // 반복 항목(카드)을 고정할 때 다른 카드의 글자(상품명)도 라벨이 아니라 내용이다.
    if (except && n !== area && n.role === except.role && (INTERACTIVE.has(n.role) || ITEM_ROLES.has(n.role))) return;
    // 제목 같은 정적 요소의 이름도 라벨이다. 링크·버튼 이름은 바뀌는 항목 자체일 수 있어 쓰지 않는다.
    const name = n.name !== undefined && !INTERACTIVE.has(n.role) ? n.name : undefined;
    for (const t of [n.text, name, ...n.ownText]) if (t && !/\d/.test(t) && t.trim()) out.push(escapeRegExp(t.trim()));
    n.children.forEach(walk);
  };
  walk(area);
  // 제목·영역 이름을 먼저 쓴다. 문단 글자는 필터·상태에 따라 바뀌기 쉽다(Maison 11/17: "Shop" 문단이 필터 뒤 "Collection"으로 바뀌어 개수 문구를 못 읽음 5건).
  const headings = new Set<string>();
  const mark = (n: Node) => { if (n === except) return; if ((n.role === 'heading' || n.role === 'region' || n.role === 'group') && n.name) headings.add(escapeRegExp(n.name.trim())); n.children.forEach(mark); };
  mark(area);
  const unique = [...new Set(out)];
  return [...unique.filter(l => headings.has(l)), ...unique.filter(l => !headings.has(l))];
}

function describe(n: Node): Target | Reason {
  const label = n.name ?? n.text ?? (n.ownText.length ? n.ownText.join(' ') : undefined);
  if (label === undefined || !label.trim()) return 'unnamed';
  const pattern = valuePattern(label);
  if (!pattern) return 'value_only';
  // 자식이 있는 요소의 텍스트는 일부만 보이므로 부분 일치, 그 외는 전체 일치로 둔다.
  const anchored = n.name !== undefined || n.text !== undefined ? `^${pattern}$` : pattern;
  return n.name !== undefined ? { role: n.role, name: anchored } : { role: n.role, text: anchored };
}

/**
 * 숫자 구간을 임의 값으로 바꾼 정규식 source. 숫자 외의 글자가 없으면 신원이 없으므로 null.
 * 숫자 바로 뒤 단어는 개수에 따라 단·복수가 바뀌므로("1 piece saved"·"2 pieces saved") 본 형태와 그 짝 하나만 허용한다.
 * shortcut: 끝에 s·es를 붙이는 영어 규칙형만 다룬다. 불규칙 복수(child→children)·-y→-ies·다른 언어의 굴절은 그대로 실패한다.
 */
export function valuePattern(label: string): string | null {
  const parts = label.trim().split(/\d[\d,.]*/);
  if (!parts.join('').replace(/[\s\p{P}\p{S}]/gu, '')) return null;
  return parts.map((p, i) => i === 0 ? escapeRegExp(p)
    : escapeRegExp(p).replace(/^(\s+)([A-Za-z]{3,})\b/, (_, sp: string, w: string) => `${sp}(?:${numberForms(w).join('|')})`)).join('.*?');
}

/** 본 단어와 그 단·복수 짝 하나(규칙형만). 없는 철자(piecees·boxs)는 만들지 않는다 */
export function numberForms(w: string): string[] {
  const sibilant = /(s|x|z|ch|sh)$/i;
  // -ss·-us·-is로 끝나면 단수로 본다(class·status·analysis).
  const plural = /s$/i.test(w) && !/(ss|us|is)$/i.test(w);
  const other = plural ? (/es$/i.test(w) && sibilant.test(w.slice(0, -2)) ? w.slice(0, -2) : w.slice(0, -1)) : `${w}${sibilant.test(w) ? 'es' : 's'}`;
  return [w, other];
}

export const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** ariaSnapshotJSON의 노드. 텍스트 조각은 문자열로 온다. 모델에게 보여 주는 YAML snapshot과 같은 트리·ref다. */
export type AriaNode = string | { role: string; name?: string; text?: string; ref?: string; children?: AriaNode[] };

/** 대상 고정용 구조화 snapshot. YAML 문자열을 파싱하지 않아 줄 형식(따옴표·속성) 변화에 영향받지 않는다. */
function tree(page: Page, timeout?: number): Promise<AriaNode[]> {
  return page.locator('body').ariaSnapshotJSON({ mode: 'ai', timeout }) as Promise<AriaNode[]>;
}

/**
 * 품질·사용성 점검(일반 규칙 ③, 설계 5장 6단계). 기대값 없이 브라우저가 계산한 사실로만 찾는다(AI 없음).
 * - unnamed-control: 접근 가능한 이름이 없는 조작 요소(개선 제안)
 * - covered-control: 화면 안 조작 요소의 가운데를 누르면 다른 요소가 눌림(조작을 막으므로 UI 결함)
 * - horizontal-overflow: 페이지가 화면 폭보다 넓어 가로로 넘침(개선 제안)
 * - low-contrast-text: 글자와 배경의 대비가 2:1 미만이라 사실상 읽을 수 없음(UI 결함). WCAG 대비 계산식을 쓰되 기준은 AA(4.5:1)보다 훨씬 낮게 둔다
 * - invisible-control: 링크·버튼이 투명(누적 opacity 0)한데 그 자리를 누르면 그 요소가 눌림. 마우스를 올려 나타나는 것은 뺀다(UI 결함)
 * - clipped-content: 모바일에서 화면 절반 이하 높이의 스크롤 영역(overflow auto·scroll) 아래로 조작 요소가 잘려 안을 스크롤해야 보임(개선 제안)
 * - broken-link: 사이트 지도가 따라간 같은 origin 링크가 404·410·5xx(sitemap.ts가 만든다, 이동 결함)
 * - unrendered-value: 화면 글자·같은 사이트 링크 주소에 undefined·NaN·[object Object]·{{이름}}이 그대로 나옴(UI 결함, 데스크톱에서만 센다)
 */
export type AuditFinding = { kind: 'unnamed-control' | 'covered-control' | 'horizontal-overflow' | 'low-contrast-text' | 'invisible-control' | 'clipped-content' | 'broken-link' | 'misdirected-link' | 'unrendered-value' | 'clipped-text' | 'focus-invisible' | 'invalid-input-sent' | 'login-return' | 'back-state' | 'return-lost'; viewport: 'desktop' | 'mobile';
  level: 'ui_defect' | 'improvement';
  /** 재점검 때 같은 문제인지 가르는 대상 식별(역할·요소). 개수·폭 같은 측정값은 넣지 않는다 */
  target: string;
  pair?: { subject: string | null; blocker: string | null; size: [number, number]; scroll: [number, number]; effect?: 'x' | 'y' | 'xy' };
  repeat?: 'same-screen' | 'single-measurement';
  photo?: AuditPhoto;
  detail: string };
export function auditMatchKey(f: AuditFinding): string | undefined {
  if (f.kind !== 'covered-control' && f.kind !== 'clipped-text' && f.kind !== 'clipped-content') return JSON.stringify([f.kind, f.viewport, f.target]);
  const p = f.pair;
  return p?.subject && p.blocker ? JSON.stringify([f.kind, f.viewport, p.subject, p.blocker, p.size, p.scroll, p.effect]) : undefined;
}
export const MOBILE = { width: 390, height: 844 };
/** 이동 결과가 깨진 페이지인 상태. 권한(401·403)·방식(405) 거절은 로그인 상태나 정책에 따라 정상일 수 있어 세지 않는다 */
export const BROKEN = (s: number) => s === 404 || s === 410 || s >= 500;
/** hash 경로 라우팅(`#/products/1`, `#!/x`)이면 그 hash. 쪽 안 이동(`#top`)은 같은 페이지라 ''. */
export const hashRoute = (url: URL) => /^#!?\//.test(url.hash) ? url.hash : '';
/** Playwright 기본 화면 크기. 탐색·실행 컨텍스트가 따로 정하지 않으므로 데스크톱은 이 크기다 */
export const DESKTOP = { width: 1280, height: 720 };
export type Viewport = 'desktop' | 'mobile';
// shortcut: 화면 크기만 바꾼다. 터치·모바일 UA(isMobile·hasTouch)는 컨텍스트 단위라 켜지 않는다. 터치 전용 동작을 검사해야 하면 모바일 컨텍스트를 따로 연다.
export const VIEWPORTS: Record<Viewport, { width: number; height: number }> = { desktop: DESKTOP, mobile: MOBILE };
const NAMED_ROLES = new Set(['link', 'button', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'switch', 'slider', 'spinbutton', 'tab', 'menuitem']);
/** 접근 가능한 이름을 자기 내용(자식 글자)에서 얻는 역할. 입력칸·콤보박스는 내용이 아니라 라벨로 이름을 얻는다. */
const CONTENT_NAMED = new Set(['link', 'button', 'checkbox', 'radio', 'switch', 'tab', 'menuitem']);

/**
 * 지금 화면(현재 크기)을 점검한다. skipUnnamed: 이미 다른 화면 크기에서 센 이름 없는 요소의 역할(같은 대상을 두 번 세지 않는다).
 * shortcut: 최상위 문서의 일반 DOM만 본다. iframe·shadow DOM 안은 점검하지 않는다(설계 문서에 범위 한계로 적음). 필요해지면 프레임·열린 shadow root를 순회한다.
 */
/**
 * 키보드 포커스 표시: Tab으로 차례로 옮겨 가며, 포커스를 받은 조작 요소의 모양(외곽선·그림자·테두리·배경·글자색·밑줄)이
 * 포커스를 뺐을 때와 하나도 다르지 않은 것을 센다(WCAG 2.4.7). 상태를 바꾸지 않는 키만 누르므로 사이트 지도 수집에서만 쓴다.
 */
export async function focusAudit(page: Page, maxTabs = 15, capture?: AuditCapture): Promise<AuditFinding[]> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()).catch(() => {});
  const url = page.url();
  const missing: string[] = [];
  let checked = 0;
  let photo: AuditPhoto | undefined;
  const finding = (): AuditFinding => ({ kind: 'focus-invisible', viewport: 'desktop', level: 'ui_defect', target: 'focus',
    detail: `Tab으로 포커스한 조작 요소 ${checked}개 중 ${missing.length}개가 포커스를 받아도 모양이 바뀌지 않음, 예: ${missing.slice(0, 3).join(', ')}`,
    ...(photo ? { photo } : {}) });
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press('Tab').catch(() => {});
    // 포커스 이동이 주소를 바꾸면(포커스로 여는 메뉴 등) 멈춘다.
    if (page.url() !== url) break;
    const r = await page.evaluate(captureLocation => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body || !e.matches('a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex], [role=button], [role=link], [role=tab], [role=menuitem]')) return undefined;
      // 한 바퀴 돌아 이미 본 요소로 돌아오면 멈춘다.
      const seen: WeakSet<Element> = ((window as unknown as { __qaFocusSeen?: WeakSet<Element> }).__qaFocusSeen ??= new WeakSet());
      if (seen.has(e)) return { cycle: true as const };
      seen.add(e);
      const b = e.getBoundingClientRect();
      if (b.width < 4 || b.height < 4) return undefined;
      const look = (x: HTMLElement) => { const s = getComputedStyle(x); return [s.outlineStyle !== 'none' ? `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}` : '', s.boxShadow, s.borderColor, s.backgroundColor, s.color, s.textDecorationLine].join('|'); };
      const focused = look(e);
      e.blur();
      const plain = look(e);
      e.focus();
      const same = focused === plain;
      const location = captureLocation && same && document.activeElement === e ? (() => {
        const { x, y, width, height } = e.getBoundingClientRect();
        const frame: AuditFrame = { url: window.location.href, size: [innerWidth, innerHeight], scroll: [scrollX, scrollY] };
        return { frame, box: { x, y, width, height } };
      })() : undefined;
      return { same, location, label: `${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30)}"` };
    }, !!capture && !photo).catch(() => undefined);
    if (!r) continue;
    if ('cycle' in r) break;
    checked++;
    if (r.same && !missing.includes(r.label)) missing.push(r.label);
    // 두 번째 대상에서 판정 기준을 넘긴다. 포커스가 옮겨지기 전에 그 위치를 촬영한다.
    if (r.location && capture && missing.length >= 2 && (!capture.accepts || capture.accepts(finding()))) {
      photo = await capture.camera(page, r.location.frame, [r.location.box], capture.phase);
    }
  }
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); delete (window as unknown as { __qaFocusSeen?: unknown }).__qaFocusSeen; }).catch(() => {});
  // 둘 이상이 표시 없이 포커스를 받을 때만 남긴다(한 요소는 측정 순간의 우연일 수 있다).
  return missing.length >= 2 ? [finding()] : [];
}

const PROBE_FIELD = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]):not([type=checkbox]):not([type=radio]):not([type=search]), textarea';
const PROBE_BUTTON = 'button, input[type=submit], [role=button]';
type Probe = { field: number; button: number; kind: string; bad: string; label: string; submit: string; others: { index: number; value: string }[] };

/**
 * 형식이 정해진 입력칸(이메일·전화·숫자·필수 표시)에 형식에 맞지 않는 값을 넣고 제출해, 앱이 화면에서 막는지 본다(사이트와 무관한 입력 규칙).
 * 칸 속성이 밝힌 경계(min·max·minlength), 필수 칸에 공백만, 비밀번호 확인 칸에 다른 값도 넣는다. 모델이 고르지 않아도 매번 같은 값을 본다.
 * 같은 영역의 다른 빈 칸은 정상 값으로 채운다. 쓰기 요청은 send가 아니면 이 점검이 막는다(정책과 무관하게 서버에 닿지 않는다).
 * send(쓰기 허용·초기화가 있는 실행)면 실제로 보내 서버가 받아들였을 때(2xx·3xx)만 결함(ui_defect)으로, 아니면 "막지 않고 보냄"을 개선 제안으로 남긴다.
 * 로그인 폼(입력칸 2개 이하 + 비밀번호)은 서버에서 거절하는 것이 보통이라 보지 않는다. 끝나면 페이지를 다시 연다.
 */
export async function inputAudit(page: Page, timeoutMs: number, send = false, maxProbes = 6): Promise<AuditFinding[]> {
  const url = page.url();
  const probes: Probe[] = await page.evaluate(([FIELD, BUTTON, max]) => {
    const vis = (e: Element) => { const r = e.getBoundingClientRect(), st = getComputedStyle(e); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden'; };
    const clip = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const fields = [...document.querySelectorAll(FIELD)].filter(vis) as HTMLInputElement[];
    const buttons = [...document.querySelectorAll(BUTTON)].filter(vis);
    const labelOf = (f: HTMLInputElement) => clip(f.getAttribute('aria-label') || f.labels?.[0]?.textContent || f.placeholder || f.name);
    const num = (v: string | null) => v !== null && v !== '' && !isNaN(+v) ? +v : undefined;
    const bad = (f: HTMLInputElement): [string, string][] => {
      const t = `${labelOf(f)} ${f.name} ${f.id}`;
      if (f.type === 'email' || /e-?mail|이메일/i.test(t)) return [['email', 'not-an-email']];
      if (f.type === 'tel' || /phone|전화|휴대|연락처/i.test(t)) return [['tel', 'abc']];
      const min = num(f.getAttribute('min')), max = num(f.getAttribute('max'));
      if (f.type === 'number' || min !== undefined || /수량|개수|인원|나이|금액|가격|qty|quantity|amount|price/i.test(t))
        return [['number', min !== undefined ? String(min - 1) : '-1'], ...(max !== undefined ? [['number-max', String(max + 1)] as [string, string]] : [])];
      const out: [string, string][] = [];
      // 확인 칸: 같은 영역에 비밀번호 칸이 둘 이상이고 이름이 확인·재입력을 뜻하면 앞 칸과 다른 값.
      if (f.type === 'password' && /확인|재입력|다시|confirm|again|repeat|retype/i.test(t)) out.push(['confirm', 'Passw0rd!99']);
      const minlength = num(f.getAttribute('minlength'));
      if (minlength !== undefined && minlength > 1) out.push(['minlength', 'a1'.repeat(minlength).slice(0, minlength - 1)]);
      if (f.required || f.getAttribute('aria-required') === 'true' || /\*|필수|required/i.test(labelOf(f))) out.push(['required', ''], ...(f.type === 'password' ? [] : [['blank', '   '] as [string, string]]));
      return out;
    };
    const good = (f: HTMLInputElement) => f.type === 'email' || /e-?mail|이메일/i.test(labelOf(f)) ? 'qa@example.com' : f.type === 'tel' ? '01012345678'
      : f.type === 'number' ? (f.getAttribute('min') || '1') : f.type === 'password' ? 'Passw0rd!23' : f.type === 'date' ? '2026-01-15' : f.type === 'url' ? 'https://example.com' : 'QA 점검';
    // 제출 버튼: form이면 그 form의 제출 버튼, 아니면 보이는 버튼이 하나뿐인 가장 가까운 조상의 버튼(여럿이면 어느 것인지 몰라 보지 않는다).
    const boxOf = (f: HTMLInputElement): [Element, Element] | undefined => {
      if (f.form) { const b = f.form.querySelector('button[type=submit], input[type=submit], button:not([type])'); return b && vis(b) ? [f.form, b] : undefined; }
      for (let e = f.parentElement; e && e !== document.body; e = e.parentElement) {
        const b = buttons.filter(x => e!.contains(x));
        if (b.length) return b.length === 1 ? [e, b[0]] : undefined;
      }
    };
    const out: Probe[] = [];
    for (const [i, f] of fields.entries()) {
      const ks = bad(f), box = !f.closest('header, nav, footer, [role=search]') && ks.length ? boxOf(f) : undefined;
      if (!box) continue;
      const mates = fields.filter(x => box[0].contains(x));
      // 로그인 폼(입력칸 2개 이하 + 비밀번호 하나)은 서버에서 거절하는 것이 보통이라 보지 않는다. 비밀번호 칸이 둘이면 설정·재설정 폼이다.
      if (mates.length <= 2 && mates.filter(x => x.type === 'password').length === 1) continue;
      for (const k of ks) {
        if (out.length >= max || out.some(p => p.kind === k[0] && p.button === buttons.indexOf(box[1]))) continue;
        if (k[0] === 'confirm' && mates.filter(x => x.type === 'password').length < 2) continue;
        out.push({ field: i, button: buttons.indexOf(box[1]), kind: k[0], bad: k[1], label: labelOf(f), submit: clip(box[1].textContent || (box[1] as HTMLInputElement).value),
          others: mates.filter(x => x !== f && !x.value).map(x => ({ index: fields.indexOf(x), value: good(x) })) });
      }
    }
    return out;
  }, [PROBE_FIELD, PROBE_BUTTON, maxProbes] as const).catch(() => []);
  const out: AuditFinding[] = [];
  for (const p of probes) {
    const writes: import('playwright').Request[] = [];
    let navigated = false;
    const handler = async (route: import('playwright').Route) => {
      const r = route.request();
      if (r.isNavigationRequest() && p.bad && r.url().includes(encodeURIComponent(p.bad))) navigated = true;
      if (SAFE_METHODS.has(r.method())) return route.fallback();
      writes.push(r);
      return send ? route.fallback() : route.abort('blockedbyclient');
    };
    try {
      await page.goto(url, { timeout: timeoutMs * 3 });
      await settle(page, timeoutMs);
      const fields = page.locator(PROBE_FIELD).filter({ visible: true });
      for (const o of p.others) await fields.nth(o.index).fill(o.value, { timeout: 2000 }).catch(() => {});
      const field = fields.nth(p.field);
      await field.fill(p.bad, { timeout: 2000 });
      await page.route('**/*', handler);
      await page.locator(PROBE_BUTTON).filter({ visible: true }).nth(p.button).click({ timeout: 2000 });
      await page.waitForTimeout(1000);
      if (!writes.length && !navigated) continue;
      // 화면에서 그 칸을 잘못됐다고 표시했으면(브라우저 검사·aria-invalid) 막은 것으로 본다. novalidate·form 밖 칸의 validity는 브라우저가 막지 않으니 보지 않는다.
      if (await field.evaluate(e => { const f = e as HTMLInputElement; return (!f.validity.valid && !!f.form && !f.form.noValidate) || e.getAttribute('aria-invalid') === 'true'; }, undefined, { timeout: 1000 }).catch(() => false)) continue;
      const status = send && writes[0] ? (await writes[0].response().catch(() => null))?.status() : undefined;
      if (send && writes[0] && !(status && status < 400)) continue;
      const value = p.bad === '' ? '빈 값' : p.bad.trim() === '' ? '공백만' : `"${p.bad}"`;
      const why = ({ required: '필수 칸 비움', blank: '필수 칸에 공백만', 'number-max': '최댓값 초과', minlength: '최소 글자 수 미만', confirm: '앞 칸과 다른 확인 값' } as Record<string, string>)[p.kind] ?? p.kind;
      out.push({ kind: 'invalid-input-sent', viewport: 'desktop', level: send ? 'ui_defect' : 'improvement', target: `${p.kind}:${p.label}`,
        detail: `"${p.label}" 칸에 형식에 맞지 않는 값(${why}, ${value})을 넣고 "${p.submit}"을 누르자 화면에서 막지 않고 `
          + (send && writes[0] ? `서버가 받아들임(응답 ${status})` : '서버로 보내려 함(쓰기를 막아 서버가 거절하는지는 확인하지 못함)') });
    } catch { /* 채우거나 누를 수 없는 칸은 건너뛴다 */ }
    finally { await page.unroute('**/*', handler).catch(() => {}); }
  }
  if (probes.length) { await page.goto(url, { timeout: timeoutMs * 3 }).catch(() => {}); await settle(page, timeoutMs); }
  return out;
}

/**
 * 뒤로 가기 상태(이동 점검): 본문의 선택 상자(정렬·필터 등)에서 다른 값을 고르고 본문 링크로 다른 페이지에 갔다가 뒤로 가기를 눌러,
 * 고른 상태의 페이지로 돌아오는지 본다. 돌아온 주소가 다르거나, 주소는 고른 상태(쿼리 등)를 담고 있는데 화면 값이 처음으로 돌아갔으면 결함(ui_defect).
 * 고른 값이 주소에 남지 않는 앱에서 돌아와 처음 값이면 개선 제안이다. 끝나면 페이지를 다시 연다.
 * shortcut: 선택 상자(select) 하나만 본다. 탭·체크·검색칸으로 고르는 필터는 보지 않는다(필요하면 같은 흐름으로 늘린다).
 */
export async function backAudit(page: Page, timeoutMs: number): Promise<AuditFinding[]> {
  const url = page.url();
  const body = ':not(header *):not(nav *):not(footer *):not(form:has(input[type=password]) *)';
  const select = page.locator(`select${body}`).filter({ visible: true }).first();
  if (!await select.count().catch(() => 0)) return [];
  try {
    const pick = await select.evaluate(e => { const s = e as HTMLSelectElement; const o = [...s.options].filter(x => !x.disabled && x.value !== s.value); return o.length ? { value: o[o.length - 1].value, label: (s.getAttribute('aria-label') || s.labels?.[0]?.textContent || s.name || '').trim().slice(0, 30) } : undefined; });
    if (!pick) return [];
    await select.selectOption(pick.value, { timeout: 2000 });
    await settle(page, timeoutMs);
    const chosen = page.url();
    // 같은 origin의 다른 경로로 가는 본문 링크(새 탭 제외).
    const here = new URL(chosen);
    const links = page.locator(`a[href]${body}:not([target=_blank])`).filter({ visible: true });
    let link: Locator | undefined;
    for (let i = 0, n = Math.min(await links.count(), 30); i < n && !link; i++) {
      const href = await links.nth(i).evaluate(a => (a as HTMLAnchorElement).href).catch(() => '');
      try { const u = new URL(href); if (u.origin === here.origin && u.pathname !== here.pathname) link = links.nth(i); } catch { /* 주소가 아닌 링크 */ }
    }
    if (!link) return [];
    await link.click({ timeout: 2000 });
    await page.waitForURL(u => u.href !== chosen, { timeout: timeoutMs }).catch(() => {});
    if (page.url() === chosen) return [];
    await settle(page, timeoutMs);
    await page.goBack({ timeout: timeoutMs * 3 });
    await settle(page, timeoutMs);
    const back = page.url();
    const value = await page.locator(`select${body}`).filter({ visible: true }).first().inputValue({ timeout: 2000 }).catch(() => undefined);
    const inUrl = chosen !== url;
    const route = (u: string) => { const x = new URL(u); return `${x.pathname}${x.search}${x.hash}`; };
    const at = `"${pick.label || '선택 상자'}"에서 다른 값을 고르고 링크로 다른 페이지에 갔다가 뒤로 가기를 누르자 `;
    if (back !== chosen) return [{ kind: 'back-state', viewport: 'desktop', level: 'ui_defect', target: `select:${pick.label}`, detail: `${at}고른 상태의 주소(${route(chosen)})가 아닌 ${route(back)}로 돌아옴` }];
    if (value !== undefined && value !== pick.value)
      return [{ kind: 'back-state', viewport: 'desktop', level: inUrl ? 'ui_defect' : 'improvement', target: `select:${pick.label}`,
        detail: `${at}선택 상자가 처음 값으로 돌아감` + (inUrl ? `(주소 ${route(chosen)}는 고른 상태를 담고 있어 화면과 주소가 다름)` : '(고른 값이 주소에 남지 않음)') }];
    return [];
  } catch { return []; }
  finally { await page.goto(url, { timeout: timeoutMs * 3 }).catch(() => {}); await settle(page, timeoutMs); }
}

export type AuditCapture = { camera: ReturnType<typeof createAuditCamera>; phase: AuditPhoto['phase']; accepts?: (f: AuditFinding) => boolean };

export async function auditPage(page: Page, viewport: AuditFinding['viewport'], skipUnnamed = new Set<string>(), capture?: AuditCapture): Promise<AuditFinding[]> {
  const out: AuditFinding[] = [];
  // 역할별로 묶는다. 목록 카드마다 같은 아이콘 버튼이 있으면 한 줄로 세고 첫 위치만 예로 든다.
  const unnamed = new Map<string, { count: number; first: string; ref?: string }>();
  const where = (n: Node) => { for (let p = n.parent; p; p = p.parent) if (p.name) return `"${p.name.slice(0, 40)}" 안`; return ''; };
  // ai 모드 snapshot은 자식이 같은 이름을 가지면 부모 이름을 생략한다(menuitem 안의 link "Home"). 내용으로 이름을 얻는 역할은 자식 글자·이름이 있으면 이름이 있다.
  const fromContent = (n: Node): boolean => n.children.some(c => !!(c.name?.trim() || c.text?.trim() || c.ownText.some(t => t.trim())) || fromContent(c));
  for (const n of parseSnapshot(await tree(page).catch(() => [])).values()) {
    if (!NAMED_ROLES.has(n.role) || n.name?.trim() || skipUnnamed.has(n.role) || (CONTENT_NAMED.has(n.role) && fromContent(n))) continue;
    const u = unnamed.get(n.role) ?? { count: 0, first: where(n), ref: n.ref };
    u.count++;
    unnamed.set(n.role, u);
  }
  for (const [role, u] of unnamed)
    out.push({ kind: 'unnamed-control', viewport, level: 'improvement', target: role,
      detail: `${role}${u.count > 1 ? ` ${u.count}개` : ''}${u.first ? ` (${u.count > 1 ? '예: ' : ''}${u.first})` : ''}` });
  const measured = await page.evaluate(captureLocations => {
    const frame: AuditFrame = { url: location.href, size: [innerWidth, innerHeight], scroll: [scrollX, scrollY] };
    const boxes = (...nodes: Element[]): ScreenBox[] => captureLocations ? nodes.map(n => {
      const { x, y, width, height } = n.getBoundingClientRect();
      return { x, y, width, height };
    }) : [];
    const label = (e: Element) => `${e.tagName.toLowerCase()}${e.getAttribute('role') ? `[role=${e.getAttribute('role')}]` : ''} "${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
    const identity = (e: Element) => JSON.stringify([label(e), e.id, e.getAttribute('name'), e.getAttribute('type'),
      e.getAttribute('class'), e.parentElement?.localName, e.parentElement?.closest('[id]')?.id,
      (e instanceof HTMLAnchorElement || e instanceof HTMLAreaElement) && e.href]);
    let identities: Map<string, number> | undefined;
    const unique = (e: Element) => {
      if (!identities) {
        identities = new Map();
        for (const n of document.body.querySelectorAll('*')) {
          const key = identity(n);
          identities.set(key, (identities.get(key) ?? 0) + 1);
        }
      }
      const key = identity(e);
      return identities.get(key) === 1 ? key : null;
    };
    const pair = (e: Element, blocker: Element, effect?: NonNullable<AuditFinding['pair']>['effect']): NonNullable<AuditFinding['pair']> =>
      ({ subject: unique(e), blocker: unique(blocker), size: [innerWidth, innerHeight], scroll: [scrollX, scrollY], effect });
    type PairedFinding = { target: string; detail: string; pair: ReturnType<typeof pair>; boxes: ScreenBox[] };
    const shown = (e: Element) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; };
    // 실제로 열린 모달이 있으면 그 뒤는 가려지는 것이 정상이라 모달 안만 본다(모달의 닫기·확인 버튼이 가려진 것은 찾는다).
    const modal = [...document.querySelectorAll('[aria-modal="true"], dialog[open]')].find(shown);
    // ARIA 없이 만든 모달: 화면을 거의 다 덮는 고정 위치의 보이는 배경 덮개. 그 아래 깔린 요소가 가려지는 것은 의도다.
    // 투명한 전체 덮개는 넣지 않는다(닫은 뒤 남은 덮개처럼 조작을 막는 진짜 결함일 수 있다).
    const fixed = [...document.body.querySelectorAll('*')].filter(b => getComputedStyle(b).position === 'fixed' && shown(b) && getComputedStyle(b).opacity !== '0');
    const full = (b: Element) => { const r = b.getBoundingClientRect(); return r.width * r.height >= innerWidth * innerHeight * 0.9; };
    // 덮개 위에 실제로 떠 있는 창이 있어야 모달이다. 창 없이 남은 덮개는 조작을 막는 결함일 수 있어 그대로 찾는다.
    const above = (w: Element, b: Element) => { const r = w.getBoundingClientRect(); const st = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2); const i = st.findIndex(x => w.contains(x)); return i >= 0 && i < st.indexOf(b); };
    const backdrops = fixed.filter(b => {
      const s = getComputedStyle(b);
      const visibleFill = !/rgba\(.*,\s*0\)|transparent/.test(s.backgroundColor) || s.backdropFilter !== 'none' && !!s.backdropFilter;
      // 창은 덮개와 따로 떠 있는 고정 요소이거나 덮개 안의 작은 내용 상자다.
      const hasWindow = fixed.some(w => w !== b && !full(w) && !b.contains(w) && above(w, b))
        || [...b.querySelectorAll('*')].some(w => shown(w) && !full(w) && (w.textContent ?? '').trim() !== '');
      return visibleFill && full(b) && hasWindow;
    });
    // 고정 위치 창 안의 조작 요소(모달 자신의 버튼)는 덮개 아래에 깔려도 결함이다(z-index 오류).
    const inFixedWindow = (e: Element) => fixed.some(w => !backdrops.includes(w) && w.contains(e));
    const covered: PairedFinding[] = [];
    // 열린 팝업(WAI-ARIA): 대화상자·메뉴·목록·말풍선, 펼친 버튼(aria-expanded=true)과 그 버튼이 aria-controls로 가리키는 영역.
    // 행동으로 연 메뉴·추천 목록이 바깥 내용을 덮는 것은 일부러 위에 띄운 층이라 결함이 아니다(집터 11/17: 메뉴 열기·검색 추천). 팝업 안끼리 겹치는 것은 계속 찾는다.
    const opened = [...document.querySelectorAll('[aria-expanded=true][aria-controls]')]
      .flatMap(t => (t.getAttribute('aria-controls') ?? '').split(/\s+/).map(id => id && document.getElementById(id))).filter((x): x is HTMLElement => !!x);
    const popupOf = (n: Element) => n.closest('dialog, [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [role=tooltip], [aria-modal=true], [aria-expanded=true]') ?? opened.find(o => o.contains(n));
    for (const e of (modal ?? document).querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=checkbox], [role=radio], [role=switch], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option]')) {
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      // 투명한 요소(꾸민 체크박스 뒤의 실제 input 등)는 사람이 누르는 대상이 아니라 뺀다.
      if (r.width < 4 || r.height < 4 || s.visibility === 'hidden' || s.display === 'none' || s.pointerEvents === 'none' || s.opacity === '0' || (e as HTMLInputElement).disabled) continue;
      if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) continue;
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      // 조상이 잘라 내 보이지 않는 요소(캐러셀의 넘어간 슬라이드 등)는 가려진 것이 아니라 숨긴 것이다.
      let clipped = false;
      for (let a = e.parentElement; a && !clipped; a = a.parentElement) {
        const st = getComputedStyle(a);
        if (st.overflowX === 'visible' && st.overflowY === 'visible') continue;
        const ar = a.getBoundingClientRect();
        clipped = x < ar.left || x > ar.right || y < ar.top || y > ar.bottom;
      }
      if (clipped) continue;
      // elementFromPoint는 pointer-events:none인 요소를 건너뛴다. 그래서 나온 요소가 실제로 클릭을 받는 요소다.
      const hit = document.elementFromPoint(x, y);
      if (!hit || e.contains(hit) || hit.contains(e)) continue;
      // 자기 라벨이 눌리면 같은 조작이다(라벨 클릭은 그 입력을 조작한다).
      if ([...((e as HTMLInputElement).labels ?? [])].some(l => l.contains(hit))) continue;
      // 고정·스티키 요소(머리 띠, 화면 아래 채팅 버튼)에 가린 요소는 스크롤해서 그 요소와 겹치지 않는 위치로 옮길 수 있으면 사용자가 누를 수 있다
      // (자동화가 입력칸을 화면 맨 위로 스크롤해 생김, 이메일 11/4; 화면 아래 고정 채팅 버튼, toolshop 11/8). 어떤 스크롤 위치에서도 겹치면 진짜 결함이다.
      let bar: Element | null = hit;
      while (bar && !['fixed', 'sticky'].includes(getComputedStyle(bar).position)) bar = bar.parentElement;
      if (bar && !bar.contains(e)) {
        const b = bar.getBoundingClientRect(), h = r.height;
        const lo = r.top - (document.documentElement.scrollHeight - innerHeight - scrollY), hi = r.top + scrollY; // 스크롤로 갈 수 있는 화면 안 위치 범위
        const fits = (y: number) => y >= Math.max(0, lo) && y <= Math.min(innerHeight - h, hi) && (y + h <= b.top || y >= b.bottom);
        if ([b.bottom, b.top - h, 0, innerHeight - h, lo, hi].some(fits)) continue;
      }
      // 배경 덮개보다 아래에 깔린 요소는 모달 뒤의 내용이다. 덮개 위에 있는 모달 자신의 버튼이 가려진 것은 계속 찾는다.
      if (backdrops.length && !inFixedWindow(e)) {
        const stack = document.elementsFromPoint(x, y);
        const at = stack.findIndex(s => s === e || e.contains(s));
        if (backdrops.some(b => { const i = stack.indexOf(b); return i >= 0 && (at < 0 || i < at); })) continue;
      }
      const popup = popupOf(hit);
      if (popup && !popup.contains(e)) continue;
      // 재확인은 가려진 요소와 실제 클릭을 받은 요소로 한다. 보고서가 같은 덮개로 묶을 때는 표시 이름을 쓴다.
      const by = label(bar && !bar.contains(e) ? bar : hit);
      covered.push({ target: `${by} 아래`, detail: `${label(e)} 를 ${label(hit)} 가 가림`, pair: pair(e, hit), boxes: boxes(e, hit) });
    }
    // 글자 대비: 자기 글자가 있는 보이는 요소의 글자색과 실제 배경색(위로 올라가며 처음 만나는 불투명 배경). 배경 이미지·투명도가 끼면 계산할 수 없어 뺀다.
    // shortcut: 2:1 미만(사실상 읽을 수 없음)만 찾는다. AA 4.5:1 기준 개선 제안은 결과가 넘쳐 넣지 않았다.
    const rgb = (s: string) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { c: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 }; };
    const lum = (c: number[]) => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    // 배경은 화면상 그 글자 아래에 실제로 쌓인 요소에서 찾는다(절대 위치로 뒤에 깐 사진·덮개도 본다). 아래에 이미지·영상·배경 이미지가 있으면 계산할 수 없어 뺀다.
    const MEDIA = new Set(['IMG', 'PICTURE', 'VIDEO', 'CANVAS', 'SVG', 'svg', 'IFRAME']);
    const bgOf = (e: Element, x: number, y: number): number[] | null => {
      const stack = document.elementsFromPoint(x, y);
      const from = stack.findIndex(s => s === e || e.contains(s));
      for (const a of from < 0 ? [] : stack.slice(from)) {
        if (a !== e && e.contains(a)) continue;
        const s = getComputedStyle(a);
        if (MEDIA.has(a.tagName) || s.backgroundImage !== 'none' || Number(s.opacity) < 1) return null;
        const b = rgb(s.backgroundColor);
        if (b && b.a >= 0.95) return b.c;
        if (b && b.a > 0.05) return null;
      }
      return from < 0 ? null : [255, 255, 255];
    };
    const low: string[] = [];
    let lowBoxes: ScreenBox[] = [];
    let scanned = 0;
    for (const e of document.body.querySelectorAll('*')) {
      if (scanned > 600) break;
      // 글자·숫자가 있는 자기 글자만 본다(경로 구분자 "/"처럼 일부러 흐리게 둔 기호는 뺀다).
      if (![...e.childNodes].some(n => n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.textContent ?? ''))) continue;
      const r = e.getBoundingClientRect();
      if (!shown(e) || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      scanned++;
      const fg = rgb(getComputedStyle(e).color), bg = bgOf(e, r.left + Math.min(r.width, 40) / 2, r.top + r.height / 2);
      if (!fg || fg.a < 0.95 || !bg) continue;
      const [l1, l2] = [lum(fg.c), lum(bg)].sort((x, y) => y - x);
      const ratio = (l1 + 0.05) / (l2 + 0.05);
      if (ratio < 2) {
        if (!low.length) lowBoxes = boxes(e);
        low.push(`${label(e)} ${ratio.toFixed(1)}:1`);
      }
    }
    // 투명한 링크·버튼: 조상까지 곱한 opacity가 0인데 가운데를 누르면 그 요소가 눌린다. 입력(꾸민 체크박스 뒤의 실제 input)은 라벨이 대신 보이므로 뺀다.
    const invisible: { target: string; detail: string; x: number; y: number; boxes: ScreenBox[] }[] = [];
    for (const e of document.querySelectorAll('a[href], button, summary, [role=button], [role=link], [role=tab], [role=menuitem]')) {
      const r = e.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth || invisible.length >= 5) continue;
      let op = 1;
      for (let a: Element | null = e; a; a = a.parentElement) op *= Number(getComputedStyle(a).opacity);
      if (op > 0.05 || getComputedStyle(e).visibility === 'hidden') continue;
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      if (hit && (e === hit || e.contains(hit))) invisible.push({ target: label(e), detail: `${label(e)} 가 투명(opacity 0)한데 눌림`, x, y, boxes: boxes(e) });
    }
    // 작은 세로 스크롤 영역 아래로 잘린 조작 요소: 터치 화면에서는 스크롤 막대가 보이지 않아 있는지 모르기 쉽다. 안쪽 영역만 세고 바깥 영역은 건너뛴다.
    // shortcut: 세로만 본다. 가로로 넘기는 칩·캐러셀은 의도한 것이 많아 넣지 않았다.
    const cut: PairedFinding[] = [];
    let cutContainers = 0;
    for (const c of document.body.querySelectorAll('*')) {
      if (cutContainers >= 3 || !/auto|scroll/.test(getComputedStyle(c).overflowY) || c.scrollHeight <= c.clientHeight + 4) continue;
      const cr = c.getBoundingClientRect();
      if (cr.height < 40 || cr.height > innerHeight * 0.5 || cr.top >= innerHeight || cr.bottom <= 0) continue;
      const hidden = [...c.querySelectorAll('a[href], button, summary, [role=button], [role=link], [role=tab], [role=menuitem]')].filter(e => {
        const r = e.getBoundingClientRect();
        // 절반 넘게 영역 아래로 나간 것(마지막 항목이 반쯤 걸친 것 포함, email 모바일 라벨 11/5)
        return r.width > 0 && r.height > 0 && r.bottom - cr.bottom > r.height / 2 && getComputedStyle(e).visibility !== 'hidden';
      });
      if (!hidden.length) continue;
      cutContainers++;
      for (const e of hidden) cut.push({ target: label(c), detail: `${label(c)} 아래로 ${label(e)} 가 잘려 안을 스크롤해야 보임`, pair: pair(e, c, 'y'), boxes: boxes(e, c) });
    }
    // 채워지지 않은 값: 화면 글자나 같은 사이트 링크 주소에 프로그램 값이 그대로 찍힌 것(undefined, NaN, [object Object], 템플릿 {{이름}}).
    // 링크 주소는 경로·쿼리 조각이 통째로 그 값일 때만 본다(null 포함). 코드·입력칸 안의 글자는 사용자 내용일 수 있어 뺀다.
    const raw: string[] = [];
    let rawBoxes: ScreenBox[] = [];
    const textBad = /(^|[^\w])undefined(?!\w)|(^|[^\w])NaN(?!\w)|\[object Object\]|\{\{\s*[\w.$]+\s*\}\}/i;
    const skip = 'script,style,noscript,code,pre,textarea,[contenteditable=""],[contenteditable=true]';
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t && raw.length < 5; t = walker.nextNode()) {
      const el = t.parentElement, m = (t.textContent ?? '').match(textBad);
      // 긴 글 속 낱말("undefined behavior")은 값이 아니다. 값이 들어갈 짧은 글자 조각(라벨·가격·이름)만 본다.
      if (!m || !el || (t.textContent ?? '').trim().length > 40 || el.closest(skip) || !shown(el)) continue;
      // NaN은 대소문자를 가린다(사람 이름 Nan 등).
      if (/^nan$/i.test(m[0].replace(/^[^\w]/, '')) && !/NaN/.test(m[0])) continue;
      if (!raw.length) rawBoxes = boxes(el);
      raw.push(`${label(el)} 글자에 "${m[0].replace(/^[^\w[{]/, '')}"`);
    }
    for (const a of document.querySelectorAll('a[href]')) {
      if (raw.length >= 5) break;
      const href = a.getAttribute('href') ?? '';
      let u: URL; try { u = new URL(href, location.href); } catch { continue; }
      // 링크는 닫힌 메뉴 안에 있어도 열면 누를 수 있어 보임 여부를 따지지 않는다.
      if (u.origin !== location.origin) continue;
      const parts = decodeURIComponent(u.pathname + u.search + u.hash).split(/[\/?&=#]/);
      if (parts.some(p => /^(undefined|null|NaN|\[object Object\])$/.test(p))) {
        if (!raw.length) rawBoxes = boxes(a);
        raw.push(`${label(a)} 주소 ${href}`);
      }
    }
    // 잘린 글자: 자기 글자가 있는 요소가 overflow hidden·clip인데 내용이 상자보다 커서 말줄임(…)·줄 수 제한 표시 없이 잘림.
    // 화면 읽기 전용 숨김(1px 상자)은 뺀다. shortcut: 조상 상자에 잘린 경우는 캐러셀 등 의도한 것이 많아 보지 않는다.
    const clippedText: PairedFinding[] = [];
    for (const e of document.body.querySelectorAll('*')) {
      if (clippedText.length >= 5) break;
      if (![...e.childNodes].some(n => n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.textContent ?? ''))) continue;
      const s = getComputedStyle(e), r = e.getBoundingClientRect();
      if (!shown(e) || r.width <= 2 || r.height <= 2 || r.bottom < 0 || r.top > innerHeight) continue;
      const hides = (v: string) => v === 'hidden' || v === 'clip';
      // 상자 크기가 아니라 요소에 직접 든 글자 줄이 상자 밖으로 나갔는지 본다. 마우스를 올리면 밀려 올라오는 숨김 사본(자식 요소) 때문에
      // 상자보다 내용이 커진 버튼을 잘림으로 세지 않는다(Maison 수집 시험: "Sign In" 등 8곳 오탐).
      const box = e.getBoundingClientRect();
      const lines = [...e.childNodes].filter(n => n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.textContent ?? '')).flatMap(n => { const g = document.createRange(); g.selectNodeContents(n); return [...g.getClientRects()]; });
      const wide = hides(s.overflowX) && s.textOverflow !== 'ellipsis' && lines.some(l => l.right > box.right + 2 || l.left < box.left - 2);
      const tall = hides(s.overflowY) && (s as CSSStyleDeclaration & { webkitLineClamp?: string }).webkitLineClamp === 'none' && lines.some(l => l.bottom > box.bottom + 2 || l.top < box.top - 2);
      if (wide || tall) clippedText.push({ target: 'text', detail: `${label(e)} 글자가 말줄임 표시 없이 잘림 (${wide && tall ? '가로·세로' : wide ? '가로' : '세로'})`,
        pair: pair(e, e, wide && tall ? 'xy' : wide ? 'x' : 'y'), boxes: boxes(e) });
    }
    const sw = document.documentElement.scrollWidth;
    let widest = '';
    let overflowBoxes: ScreenBox[] = [];
    if (sw > innerWidth + 1) {
      let max = innerWidth;
      for (const e of document.body.querySelectorAll('*')) { const r = e.getBoundingClientRect(); if (r.right > max + 1 && r.width > 0) { max = r.right; widest = label(e); overflowBoxes = boxes(e); } }
    }
    return { frame, covered, low, lowBoxes, invisible, cut, raw, rawBoxes, clippedText, overflowBoxes, overflow: sw > innerWidth + 1 ? `페이지 폭 ${sw}px > 화면 ${innerWidth}px${widest ? `, 가장 넓게 나간 요소 ${widest}` : ''}` : '' };
  }, !!capture).catch(() => undefined);
  if (!measured) return out;
  const candidates = new Map<AuditFinding, ScreenBox[]>();
  const finding = (f: AuditFinding, boxes: ScreenBox[]) => { out.push(f); candidates.set(f, boxes); };
  const paired = (kind: AuditFinding['kind'], level: AuditFinding['level'], items: typeof measured.covered) => {
    for (const { boxes, ...data } of items) finding({ kind, viewport, level, ...data }, boxes);
  };
  const photographed = new Set<AuditFinding['kind']>();
  const take = async (f: AuditFinding, boxes: ScreenBox[]) => {
    if (!capture || capture.accepts && !capture.accepts(f)) return;
    if (photographed.has(f.kind)) {
      f.photo = { ...measured.frame, phase: capture.phase, error: '사진 기록 없음 · 같은 종류의 대표 위치를 촬영함' };
      return;
    }
    f.photo = await capture.camera(page, measured.frame, boxes, capture.phase);
    if (f.photo.path) photographed.add(f.kind);
  };
  // 재식별 비교에만 쓰는 원본 속성은 화면 점검 기록에 남기지 않는다.
  for (const { pair } of [...measured.covered, ...measured.cut, ...measured.clippedText]) {
    if (pair.subject) pair.subject = createHash('sha256').update(pair.subject).digest('hex');
    if (pair.blocker) pair.blocker = createHash('sha256').update(pair.blocker).digest('hex');
  }
  const start = out.length;
  paired('clipped-text', 'ui_defect', measured.clippedText);
  // 같은 글자가 모바일에서 또 나오므로 데스크톱에서만 센다.
  if (viewport === 'desktop' && measured.raw.length) finding({ kind: 'unrendered-value', viewport, level: 'ui_defect', target: 'text',
    detail: `채워지지 않은 값 ${measured.raw.length}곳, 예: ${measured.raw.slice(0, 3).join(', ')}` }, measured.rawBoxes);
  if (viewport === 'mobile') paired('clipped-content', 'improvement', measured.cut);
  const beforeHover = out.length;
  paired('covered-control', 'ui_defect', measured.covered);
  if (measured.overflow) finding({ kind: 'horizontal-overflow', viewport, level: 'improvement', target: 'page', detail: measured.overflow }, measured.overflowBoxes);
  if (measured.low.length) finding({ kind: 'low-contrast-text', viewport, level: 'ui_defect', target: 'text',
    detail: `글자 ${measured.low.length}곳이 배경과 거의 구분되지 않음(대비 2:1 미만), 예: ${measured.low.slice(0, 3).join(', ')}` }, measured.lowBoxes);
  // 좌표는 한 측정에서 얻는다. 마우스를 옮겨 상태를 바꾸기 전에 가림·잘림 대표 위치를 먼저 촬영한다.
  if (capture) {
    const priority: AuditFinding['kind'][] = ['covered-control', 'clipped-text', 'clipped-content', 'low-contrast-text', 'unrendered-value', 'horizontal-overflow'];
    for (const kind of priority) for (const [f, boxes] of candidates) if (f.kind === kind) await take(f, boxes);
    for (const f of out.slice(0, start)) {
      if (capture.accepts && !capture.accepts(f)) continue;
      const ref = unnamed.get(f.target)?.ref;
      const box = ref ? await page.getByRef(ref).boundingBox({ timeout: 120 }).catch(() => null) : null;
      await take(f, box ? [box] : []);
    }
  }
  const afterHover = out.splice(beforeHover);
  // 마우스를 올리면 나타나는 조작(목록 줄의 아이콘 버튼 등)은 의도한 것이라 올려 보고 여전히 투명한 것만 남긴다.
  for (const v of measured.invisible) {
    await page.mouse.move(v.x, v.y).catch(() => {});
    await page.waitForTimeout(250);
    const still = await page.evaluate(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      let op = 1;
      for (let a: Element | null = hit; a; a = a.parentElement) op *= Number(getComputedStyle(a).opacity);
      return op <= 0.05;
    }, [v.x, v.y] as const).catch(() => false);
    if (still) {
      const f: AuditFinding = { kind: 'invisible-control', viewport, level: 'ui_defect', target: v.target, detail: v.detail };
      if (capture) await take(f, v.boxes);
      out.push(f);
    }
  }
  if (measured.invisible.length) await page.mouse.move(0, 0).catch(() => {});
  out.push(...afterHover);
  return out;
}

/** 구조화 snapshot을 ref → Node 맵으로 읽는다. 텍스트 조각은 부모의 ownText가 된다. */
export function parseSnapshot(nodes: AriaNode[]): Map<string, Node> {
  const byRef = new Map<string, Node>();
  const walk = (list: AriaNode[], parent?: Node) => {
    for (const n of list) {
      if (typeof n === 'string' || n.role === 'text') {
        const t = typeof n === 'string' ? n : n.text;
        if (parent && t) parent.ownText.push(t);
        continue;
      }
      const node: Node = { ref: n.ref, role: n.role, name: n.name, text: n.text, ownText: [], parent, children: [] };
      parent?.children.push(node);
      if (n.ref) byRef.set(n.ref, node);
      walk(n.children ?? [], node);
    }
  };
  walk(nodes);
  return byRef;
}

/**
 * 모델이 snapshot(ai 모드)에서 본 것과 같은 기준의 텍스트. 숨긴 요소는 빠지고 CSS 대소문자 변환은 적용되지 않는다.
 * 이름이 있는 요소는 이름과 안의 내용 텍스트를(내용이 이름과 같으면 이름만), 이름이 없는 요소는 자기 텍스트나 자손 텍스트를 읽는다.
 */
export function ariaText(nodes: AriaNode[], inside = false): string {
  // 이름 있는 요소 안의 이미지 대체 텍스트는 이름의 일부일 뿐 내용이 아니다(예: "View cart" 링크 안의 "Bag" 아이콘).
  return clean(nodes.map(n => typeof n === 'string' ? n : inside && n.role === 'img' ? '' : n.name !== undefined ? named(n)
    : `${n.text ?? ''} ${ariaText(n.children ?? [], inside)}`).join(' '));
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * 읽기 규칙 1(M1~M3 2차): 이름 있는 요소는 이름만, 이름 없는 요소는 text 또는 자손 텍스트.
 * 이 규칙으로 기대값을 만든 예전 계획(plan.textRead 없음)은 이 규칙으로 읽어 기대값을 바꾸지 않고 재실행한다.
 */
export function ariaTextV1(nodes: AriaNode[]): string {
  return clean(nodes.map(n => typeof n === 'string' ? n : n.name ?? n.text ?? (n.children?.length ? ariaTextV1(n.children) : '')).join(' '));
}

/**
 * 이름 있는 요소는 이름과 안의 내용 텍스트를 함께 읽는다. 내용이 이름과 같거나 이름에 들어 있으면 이름만 읽는다.
 * 이름만 읽으면 내용을 담은 요소의 실제 값을 놓친다(Maison 실측 2026-10-16: FAQ 영역은 질문 문장만, 위시리스트 링크는 배지 숫자 없이 읽힘).
 */
function named(n: Exclude<AriaNode, string>): string {
  const name = n.name!;
  // 자식 텍스트가 하나뿐이면 snapshot은 그것을 children이 아니라 text 속성으로 준다.
  const inner = [n.text ?? '', ariaText(n.children ?? [], true)].join(' ').replace(/\s+/g, ' ').trim();
  // 이름 말고 남는 것이 기호뿐이면(숨긴 아이콘 글자 "+" 등) 장식으로 보고 이름만 읽는다.
  if (!inner || name.includes(inner) || !inner.replace(name, '').replace(/[\s\p{P}\p{S}]/gu, '')) return name;
  return inner.includes(name) ? inner : `${name} ${inner}`;
}

/**
 * 행동 불가 사유: 오류 첫 줄 + Playwright 호출 기록 중 왜 누르지 못했는지 말하는 줄(가로챈 요소·안 보임·비활성·불안정·화면 밖·DOM에서 빠짐).
 * 첫 줄(시간 초과)만으로는 앱과 자동화를 가를 수 없다. 가로챈 요소가 고정 헤더 같은 앱 요소면 사람도 누를 수 없는 화면 결함의 근거다.
 */
export const whyNot = (e: unknown) => {
  // 호출 기록에는 터미널 색 코드가 섞여 있다. 요소 HTML이 길면 사유("… intercepts pointer events")가 줄 끝에 오므로 앞뒤를 남기고 가운데를 줄인다.
  const [first, ...rest] = String((e as Error)?.message ?? e).replace(/\x1b\[[0-9;]*m/g, '').split('\n');
  // 요소 HTML의 속성 값(data-token·value 등에 비밀값이 있을 수 있다)은 지우고 태그 모양만 남긴다. 이 글은 분류 모델 입력으로 간다.
  const log = rest.map(l => l.replace(/^\s*-\s*/, '').replace(/="[^"]*"/g, '=…').trim()).filter(l => l && l !== 'Call log:');
  const known = [...new Set(log.filter(l => /intercepts pointer events|is not (visible|enabled|stable|editable)|outside of the viewport|detached/.test(l)))].slice(0, 3);
  // 아는 문구가 없으면(Playwright 버전마다 표현이 다를 수 있다) 호출 기록의 마지막 줄을 남긴다. 사유가 조용히 사라지지 않게 한다.
  const why = known.length ? known : log.slice(-1);
  return [first, ...why.map(l => l.length > 300 ? `${l.slice(0, 160)} … ${l.slice(-120)}` : l)].join('\n');
};
