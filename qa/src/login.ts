// M5 계정 로그인(설계 5장 0단계, IN-3). 로그인 절차는 엔진 코드가 아니라 앱 설정(데이터)이다.
// 프로그램이 로그인해 브라우저 상태(쿠키·로컬 저장소)를 만들고, 탐색·실행·재현은 그 상태로 시작한다.
// 비밀값은 환경 변수에서만 읽고 모델 입력·기록·보고서에 넣지 않는다.
import { readFileSync } from 'node:fs';
import type { Browser, BrowserContext, Page } from 'playwright';
import { settle, toLocator, type AuditFinding, type Policy, type Target } from './browser.ts';
import { checkResetSpec, type ResetSpec } from './reset.ts';

/** 앱 설정 파일(--app). 이 앱에서만 필요한 준비 정보를 둔다. 공통 엔진에는 앱별 분기를 넣지 않는다. */
export type AppConfig = {
  login?: LoginSpec;
  /** 요청하지 않을 주소(부분 문자열). 로그아웃처럼 서버 세션을 끊어 뒤 검사 전체를 로그인 없는 상태로 만드는 주소 */
  deny?: string[];
  /** 등록된 초기화: 실행 전·재현 전에 프로그램이 호출하고 확인한다 */
  reset?: ResetSpec;
};
export type LoginSpec = {
  /** 로그인 화면 주소(허용 origin 안) */
  url: string;
  /** 아이디·비밀번호 칸과 제출 버튼. 계획의 대상과 같은 데이터 모양(역할·이름 등) */
  username: Target; password: Target; submit: Target;
  /** 아이디를 넣은 뒤 눌러야 비밀번호 칸이 나오는 2단계 로그인(이메일 먼저 받는 방식)의 '다음' 버튼 */
  next?: Target;
  /** 성공 확인: 로그인 뒤 이 글자가 보이거나, 주소에 이 문자열이 들어 있거나, 이 대상(역할·이름)이 있어야 한다(여럿 주면 모두).
   * target은 로그인 뒤 첫 화면이 홈이라 주소로 가를 수 없고 사용자 이름이 aria-label에만 있을 때 쓴다(Maison 8081: "계정 메뉴 (이름)" 버튼) */
  success: { text?: string; urlIncludes?: string; target?: Target };
  /** 비밀값을 읽을 환경 변수 이름. 값 자체는 설정 파일에 쓰지 않는다 */
  env: { username: string; password: string };
};
export type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;
export type LoginResult = { ok: true; state: StorageState } | { ok: false; reason: string };

/** 앱 설정을 읽고 모양을 검사한다. 비밀값이 설정 파일에 들어 있으면 거부한다. */
export function readAppConfig(path: string): AppConfig {
  // Windows PowerShell 5.1의 utf8 저장은 BOM을 붙이므로 제거한다.
  const c = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, '')) as AppConfig & { login?: Record<string, unknown> };
  if (c.deny !== undefined && !(Array.isArray(c.deny) && c.deny.every(d => typeof d === 'string' && d.trim()))) throw new Error('앱 설정: deny는 비어 있지 않은 문자열 목록이어야 함');
  if (c.reset !== undefined) { const err = checkResetSpec(c.reset); if (err) throw new Error(err); }
  const l = c.login;
  if (l) {
    if ('password' in l && typeof l.password === 'string') throw new Error('앱 설정: 비밀번호 값을 파일에 쓰지 말고 env.password에 환경 변수 이름을 적으세요');
    const target = (t: unknown) => !!t && typeof t === 'object' && ('role' in t || 'text' in t);
    if (typeof l.url !== 'string' || !target(l.username) || !target(l.password) || !target(l.submit)) throw new Error('앱 설정: login에는 url과 username·password·submit 대상이 필요함');
    if (l.next !== undefined && !target(l.next)) throw new Error('앱 설정: login.next는 대상(역할·이름 등)이어야 함');
    const s = l.success as LoginSpec['success'] | undefined;
    if (!s || (!s.text && !s.urlIncludes && !target(s.target))) throw new Error('앱 설정: login.success에 text·urlIncludes·target 중 하나가 필요함');
    const env = l.env as LoginSpec['env'] | undefined;
    if (!env || typeof env.username !== 'string' || typeof env.password !== 'string') throw new Error('앱 설정: login.env에 username·password 환경 변수 이름이 필요함');
  }
  return c;
}

/**
 * 로그인해 브라우저 상태를 돌려준다. 로그인 제출은 쓰기 요청이라, 이 절차만 허용 origin 안의 쓰기를 허용한 별도 컨텍스트에서 한다.
 * 실패 사유에는 비밀값을 넣지 않는다. 실패하면 호출자는 로그인 없이 계속하고 "로그인 이후 기능 미검사"로 남긴다.
 */
export async function login(browser: Browser, policy: Policy, spec: LoginSpec, env: NodeJS.ProcessEnv = process.env, timeoutMs = 10000): Promise<LoginResult> {
  const username = env[spec.env.username], password = env[spec.env.password];
  if (!username || !password) return { ok: false, reason: `환경 변수 ${!username ? spec.env.username : spec.env.password}가 비어 있음` };
  if (!policy.origins.includes(new URL(spec.url).origin)) return { ok: false, reason: `로그인 주소가 허용 origin 밖: ${spec.url}` };
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    // 허용 origin 밖으로는 로그인 중에도 나가지 않는다(외부 인증은 지원하지 않음).
    await context.route('**/*', r => policy.origins.includes(new URL(r.request().url()).origin) || /^(data|blob|about):/.test(r.request().url()) ? r.continue() : r.abort('blockedbyclient'));
    const page = await context.newPage();
    await page.goto(spec.url, { timeout: timeoutMs });
    await settle(page, timeoutMs);
    const failed = await signIn(page, spec, username, password, timeoutMs);
    if (failed) return { ok: false, reason: failed };
    const landing = page.url();
    if (!policy.origins.includes(new URL(landing).origin)) return { ok: false, reason: `로그인 뒤 허용 origin 밖으로 이동함: ${new URL(landing).origin}` };
    const state = await context.storageState({ indexedDB: true });
    // 쿠키·저장소에 담기지 않는 로그인(메모리 토큰 등)은 새 컨텍스트에서 풀린다. 그러면 로그인 상태로 검사했다고 쓸 수 없다.
    const check = await browser.newContext({ serviceWorkers: 'block', storageState: state });
    try {
      const p = await check.newPage();
      await p.goto(landing, { timeout: timeoutMs });
      await settle(p, timeoutMs);
      const kept = await succeeded(p, spec.success);
      if (!kept) return { ok: false, reason: '저장한 로그인 상태로 다시 열면 로그인 상태가 아님(쿠키·저장소에 남지 않는 로그인)' };
    } finally { await check.close(); }
    return { ok: true, state };
  } catch (e) {
    // 오류 문구에 입력값이 섞일 수 있어 첫 줄만, 비밀값은 지운다.
    return { ok: false, reason: `로그인 중 오류: ${String((e as Error).message).split('\n')[0].split(password).join('***')}` };
  } finally {
    await context.close();
  }
}

/** 지금 열린 로그인 화면에서 아이디·비밀번호를 넣고 제출해 성공 조건을 기다린다. 실패 사유(비밀값 없음)를 돌려준다. */
async function signIn(page: Page, spec: LoginSpec, username: string, password: string, timeoutMs: number): Promise<string | undefined> {
  const one = async (list: [string, Target][]) => {
    for (const [name, t] of list) {
      const n = await toLocator(page, t).count();
      if (n !== 1) return `${name}를 하나로 찾지 못함(${n}개)`;
    }
  };
  const last: [string, Target][] = [['비밀번호 칸', spec.password], ['제출 버튼', spec.submit]];
  const first = await one(spec.next ? [['아이디 칸', spec.username], ['다음 버튼', spec.next]] : [['아이디 칸', spec.username], ...last]);
  if (first) return first;
  await toLocator(page, spec.username).fill(username, { timeout: timeoutMs });
  if (spec.next) {
    await toLocator(page, spec.next).click({ timeout: timeoutMs });
    if (!await toLocator(page, spec.password).waitFor({ state: 'visible', timeout: timeoutMs }).then(() => true, () => false)) return '다음 버튼을 누른 뒤 비밀번호 칸이 나타나지 않음';
    const second = await one(last);
    if (second) return second;
  }
  await toLocator(page, spec.password).fill(password, { timeout: timeoutMs });
  await toLocator(page, spec.submit).click({ timeout: timeoutMs });
  await page.waitForLoadState('load', { timeout: timeoutMs }).catch(() => {});
  await settle(page, timeoutMs);
  const deadline = Date.now() + timeoutMs;
  const ok = () => succeeded(page, spec.success);
  while (!(await ok())) {
    if (Date.now() > deadline) return `성공 확인 조건을 만족하지 않음(현재 주소 ${new URL(page.url()).pathname})`;
    await page.waitForTimeout(200);
  }
}

/** 로그인 성공 조건(주어진 것 모두). */
async function succeeded(page: Page, s: LoginSpec['success']): Promise<boolean> {
  return (!s.urlIncludes || page.url().includes(s.urlIncludes))
    && (!s.text || (await page.getByText(s.text).count()) > 0)
    && (!s.target || (await toLocator(page, s.target).count()) > 0);
}

/**
 * 로그인 뒤 복귀(이동 점검): 로그인해야 열리는 페이지를 로그인 없이 열어 로그인 화면(설정의 아이디 칸)이 나오면, 그 자리에서 로그인해 원래 페이지로 돌아오는지 본다.
 * 로그인 화면 주소가 원래 경로를 돌아갈 주소로 담고 있으면(?next=/orders 등) 앱이 복귀를 약속한 것이라 다른 곳으로 가면 결함(ui_defect), 아니면 개선 제안이다.
 * 후보를 차례로 열어 로그인 화면이 나온 페이지를 max개까지만 본다(공유 서버에 로그인을 여러 번 하지 않게). 비밀값은 결과에 넣지 않는다.
 */
export async function loginReturn(browser: Browser, policy: Policy, spec: LoginSpec, candidates: string[], env: NodeJS.ProcessEnv = process.env, timeoutMs = 10000, max = 2, errors: string[] = []): Promise<{ url: string; findings: (AuditFinding & { confirmed: boolean })[] }[]> {
  const username = env[spec.env.username], password = env[spec.env.password];
  if (!username || !password) return [];
  const out: { url: string; findings: (AuditFinding & { confirmed: boolean })[] }[] = [];
  let walls = 0;
  for (const url of candidates) {
    if (walls >= max) break;
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
      await context.route('**/*', r => policy.origins.includes(new URL(r.request().url()).origin) || /^(data|blob|about):/.test(r.request().url()) ? r.continue() : r.abort('blockedbyclient'));
      const page = await context.newPage();
      await page.goto(url, { timeout: timeoutMs });
      await settle(page, timeoutMs);
      // 로그인 칸이 없으면 본문(머리말·메뉴·꼬리말 밖)에 로그인 화면으로 가는 링크("로그인하면 볼 수 있어요 · 로그인하기")가 있는지 보고 따라간다.
      if (await toLocator(page, spec.username).count() !== 1) {
        const wallPath = new URL(spec.url).pathname;
        const cta = await page.locator('a[href]:not(header *):not(nav *):not(footer *)').evaluateAll((as, w) => as.map(a => (a as HTMLAnchorElement).href)
          .find(h => { try { return new URL(h).pathname === w; } catch { return false; } }), wallPath).catch(() => undefined);
        if (!cta) continue;
        await page.goto(cta, { timeout: timeoutMs });
        await settle(page, timeoutMs);
        if (await toLocator(page, spec.username).count() !== 1) continue;
      }
      walls++;
      const want = new URL(url), wall = new URL(page.url());
      const promised = want.pathname !== '/' && [...wall.searchParams.values()].some(v => { try { return decodeURIComponent(v).includes(want.pathname); } catch { return v.includes(want.pathname); } });
      // 로그인 실패를 조용히 넘기면 "돌아옴"과 구분되지 않는다(Maison v6: 탐색이 계정 비밀번호를 바꿔 점검이 0건). 점검하지 못한 페이지로 남긴다.
      const failed = await signIn(page, spec, username, password, timeoutMs);
      if (failed) { errors.push(`${url}: 로그인 뒤 복귀 점검의 로그인 실패(${failed})`); continue; }
      const got = new URL(page.url());
      if (got.pathname === want.pathname) continue;
      const route = (u: URL) => `${u.pathname}${u.search}`;
      out.push({ url, findings: [{ kind: 'login-return', viewport: 'desktop', level: promised ? 'ui_defect' : 'improvement', target: want.pathname,
        detail: `로그인하지 않고 ${route(want)}을 열어 로그인 화면(${route(wall)})에서 로그인하면 ${route(got)}로 가 원래 페이지로 돌아오지 않음`
          + (promised ? '(로그인 화면 주소가 돌아갈 주소로 원래 페이지를 담고 있음)' : ''), confirmed: true }] });
    } catch { /* 열 수 없는 후보는 건너뛴다 */ }
    finally { await context.close(); }
  }
  return out;
}
