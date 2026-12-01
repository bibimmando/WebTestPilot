// GUI 연결(gui/electron/qa-agent.cjs): QA_EVENTS=1이면 진행 이벤트를 표준 출력에 "@qa " + JSON 한 줄로 낸다.
// QA_LIVE=1이면 페이지 화면도 JPEG 프레임으로 낸다. 둘 다 없으면 아무 일도 하지 않는다(판정·계획에 영향 없음).
// 페이지 DOM은 건드리지 않는다: page.screencast.showActions는 페이지에 x-pw-glass 요소를 넣어 모델 스크린샷·화면 점검에 커서·동작 글자가 섞였다(11/26).
// 커서는 GUI가 도구 이벤트의 대상 위치(box)로 그린다.
// 데스크톱 앱(desktop/)은 여기에 QA_LIVE_ACTIONS=1을 더 준다: 실행 단계에서도 행동 위치(pointer)·검사 결과 표시(mark)를 내고,
// 보는 사람이 커서를 따라갈 수 있게 행동 직전에 잠깐 기다린다(QA_LIVE_DELAY_MS, 기본 600). 이 값이 없으면 아래 point·mark·quiet는 아무 일도 하지 않는다.
import type { Locator, Page } from 'playwright';
import type { Tool } from './agent.ts';

const events = process.env.QA_EVENTS === '1';
const frames = events && process.env.QA_LIVE === '1';
const actions = frames && process.env.QA_LIVE_ACTIONS === '1';
const DELAY = actions ? Number(process.env.QA_LIVE_DELAY_MS ?? 600) : 0;
/** 화면을 보내고 있는 탭: 프레임의 id와, 화면 보내기를 다시 켜는 함수 */
const watched = new WeakMap<Page, { id: string; start: () => Promise<unknown> }>();
const urlOf = (page: Page) => { try { return page.url(); } catch { return ''; } };
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
/** 행동 표시를 켰을 때 화면 프레임 사이 최소 간격(약 12fps) */
const FRAME_GAP = 80;

export function emit(ev: { type: string } & Record<string, unknown>): void {
  if (events) process.stdout.write('@qa ' + JSON.stringify(ev) + '\n');
}

/** 페이지 화면을 프레임으로 보낸다. 화면이 바뀔 때만 프레임이 나온다. 실패해도 검사는 계속한다. */
export async function watch(page: Page, id: string): Promise<void> {
  if (!frames) return;
  try {
    // shortcut: 프레임마다 base64로 보낸다(프레임당 수십 KB). 동시 화면이 많아지면 fps·품질을 줄인다.
    // url은 프레임이 어느 주소의 화면인지 알린다(앱이 다음 화면으로 넘어갔을 때 앞 화면의 표시를 지우는 데 쓴다).
    // 행동 표시를 켠 앱은 화면을 크게 보여 주므로 화면 크기 그대로 받는다(기본은 줄인 크기).
    const send = (f: { data: Buffer; viewportWidth: number; viewportHeight: number }) =>
      emit({ type: 'frame', id, url: urlOf(page), data: f.data.toString('base64'), w: f.viewportWidth, h: f.viewportHeight });
    // fps 옵션은 프레임 수를 줄이지 않는다(Playwright 1.64 실측: 계속 움직이는 화면에서 초당 60장, 1280×720이면 초당 5MB).
    // 행동 표시를 켠 앱에는 간격(80ms, 초당 약 12장) 안에 온 프레임 중 가장 최근 것 하나만 간격 끝에 보낸다. 마지막 화면은 빠뜨리지 않는다.
    let last = 0, held: (() => void) | undefined, timer: NodeJS.Timeout | undefined;
    const paced = (f: Parameters<typeof send>[0]) => {
      const go = () => { held = undefined; last = Date.now(); send(f); };
      const wait = FRAME_GAP - (Date.now() - last);
      if (wait <= 0 && !timer) return go();
      held = go;
      timer ??= setTimeout(() => { timer = undefined; held?.(); }, Math.max(0, wait)).unref();
    };
    const start = () => { held = undefined; return page.screencast.start({ quality: 75, fps: 12, ...(actions && page.viewportSize() ? { size: page.viewportSize()! } : {}), onFrame: actions ? paced : send }); };
    await start();
    watched.set(page, { id, start });
  } catch (e) { emit({ type: 'note', id, text: `실시간 화면을 켜지 못함: ${(e as Error).message.slice(0, 120)}` }); }
}

/** 화면 속 위치(CSS px). 찾지 못하면 없음. 읽기만 한다. */
async function boxOf(page: Page | undefined, ref: string | undefined) {
  if (!frames || !page || !ref) return undefined;
  const b = await page.getByRef(ref).boundingBox({ timeout: 300 }).catch(() => null);
  return b ? { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) } : undefined;
}

/** 도구 호출을 진행 이벤트로 알린다. 입력값(fill의 글자 등)은 비밀값일 수 있어 보내지 않고 도구 이름·대상 ref·화면 위치만 보낸다. */
export function announce(tools: Tool[], id: string, page?: Page): Tool[] {
  if (!events) return tools;
  return tools.map(t => ({ ...t, run: async (input, ctx) => {
    const ref = typeof input?.ref === 'string' ? input.ref : undefined;
    const titles = Array.isArray(input?.scenarios) ? input.scenarios.map((s: { id?: string; title?: string }) => `${s.id ?? ''} ${s.title ?? ''}`.trim()) : undefined;
    const box = await boxOf(page, ref);
    // 이동 주소·누른 키·화면 크기는 비밀값이 아니라 함께 보낸다(진행 기록에 "…열기"처럼 적는 데 쓴다).
    const extra = Object.fromEntries(['url', 'key', 'size'].filter(k => typeof input?.[k] === 'string').map(k => [k, String(input[k]).slice(0, 300)]));
    emit({ type: 'tool', id, name: t.def.name, ...(ref ? { ref } : {}), ...(box ? { box } : {}), ...(titles?.length ? { scenarios: titles } : {}), ...extra });
    return t.run(input, ctx);
  } }));
}

// ───────── 행동 표시(QA_LIVE_ACTIONS=1): 화면을 보내는 탭에서만 동작한다. 페이지는 읽기만 하고, 판정에 쓰는 기록(ledger·증거)은 바꾸지 않는다.

/**
 * 증거 스크린샷은 비밀번호 칸을 가림막으로 덮고 찍는다. 그 가림막이 중계 화면에 비치지 않도록 찍는 동안 앱이 화면 갱신을 멈추게 알리고(hold),
 * 끝나면 화면 보내기를 껐다 켜서 지금 화면을 새로 보낸다(찍는 동안 바뀐 화면이나 가림막이 앱에 남지 않게). 스크린샷 자체는 그대로다.
 */
export async function quiet<T>(page: Page, shoot: () => Promise<T>): Promise<T> {
  const cast = actions ? watched.get(page) : undefined;
  if (!cast) return shoot();
  emit({ type: 'hold', id: cast.id, on: true });
  try { return await shoot(); } finally {
    await page.screencast.stop().catch(() => {});
    emit({ type: 'hold', id: cast.id, on: false });
    await cast.start().catch(() => {});
  }
}

type Box = { x: number; y: number; width: number; height: number };

/**
 * 곧 할 행동의 대상 위치를 알리고 잠깐 기다린다(커서가 그 위치로 움직이는 것을 보여 주기 위해). 행동 자체는 호출한 쪽이 한다.
 * 비밀번호 칸의 입력값은 보내지 않는다.
 */
export async function point(page: Page, loc: Locator | undefined, op: string, value?: string): Promise<void> {
  const id = actions ? watched.get(page)?.id : undefined;
  if (!id) return;
  try {
    let box: Box | null = null, label = '', secret = false;
    if (loc) {
      await loc.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {});
      box = await loc.boundingBox({ timeout: 1500 }).catch(() => null);
      const info = await loc.evaluate(el => {
        const e = el as HTMLInputElement;
        // textContent를 쓴다(innerText는 CSS 대문자 변환이 적용된 글자를 준다).
        const text = e.getAttribute('aria-label') || e.placeholder || e.labels?.[0]?.textContent || e.textContent || e.getAttribute('title') || e.getAttribute('name') || e.tagName.toLowerCase();
        return { label: String(text).trim().replace(/\s+/g, ' ').slice(0, 60), secret: e.type === 'password' };
      }, undefined, { timeout: 1500 }).catch(() => undefined);
      label = info?.label ?? '';
      secret = info?.secret ?? false;
    }
    const vp = page.viewportSize();
    emit({ type: 'pointer', id, url: urlOf(page), op, box, vw: vp?.width, vh: vp?.height, label, secret,
      ...(value !== undefined ? { value: secret ? '••••••••' : value.slice(0, 80) } : {}) });
    if (!loc) { await sleep(DELAY); return; }
    // 위치를 잰 뒤에 화면이 바뀔 수 있다(늦게 뜨는 안내가 입력칸을 밀어냄 등). 앱이 강조를 띄우기 직전에 한 번 더 재서, 달라졌으면 고쳐 알린다.
    await sleep(DELAY * 0.6);
    box = await again(id, loc, box);
    await sleep(DELAY * 0.4);
    // 행동한 뒤에도 강조가 잠깐 남아 있다. 행동의 결과로 대상이 움직이거나 사라졌으면(다음 화면으로 넘어감) 알린다. 기다리지 않는다.
    const from = box;
    setTimeout(() => { void again(id, loc, from).catch(() => {}); }, 350).unref();
  } catch { /* 중계 실패는 검사와 상관없다 */ }
}
/** 대상 위치를 다시 잰다. 전과 다르면(2px 넘게 움직였거나 사라짐) 앱에 알린다. 읽기만 한다. */
async function again(id: string, loc: Locator, before: Box | null): Promise<Box | null> {
  const now = await loc.boundingBox({ timeout: 250 }).catch(() => null);
  const moved = !now !== !before || (now && before && (Math.abs(now.x - before.x) > 2 || Math.abs(now.y - before.y) > 2 || Math.abs(now.width - before.width) > 2 || Math.abs(now.height - before.height) > 2));
  if (moved) emit({ type: 'pointer-box', id, box: now });
  return now;
}

/** 검사 결과를 대상 위치에 표시한다(통과·불일치). 스크롤하지 않고 지금 위치만 읽는다. */
export async function mark(page: Page, loc: Locator | undefined, status: 'pass' | 'fail', text: string): Promise<void> {
  const id = actions ? watched.get(page)?.id : undefined;
  if (!id) return;
  try {
    const box = loc ? await loc.first().boundingBox({ timeout: 500 }).catch(() => null) : null;
    const vp = page.viewportSize();
    emit({ type: 'mark', id, url: urlOf(page), status, text: text.slice(0, 140), box, vw: vp?.width, vh: vp?.height });
    // 불일치 표시는 다음 행동으로 화면이 바뀌기 전에 잠깐 보이게 한다.
    if (status === 'fail') await sleep(DELAY);
  } catch { /* 중계 실패는 검사와 상관없다 */ }
}
