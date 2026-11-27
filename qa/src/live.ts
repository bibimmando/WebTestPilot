// GUI 연결(gui/electron/qa-agent.cjs): QA_EVENTS=1이면 진행 이벤트를 표준 출력에 "@qa " + JSON 한 줄로 낸다.
// QA_LIVE=1이면 페이지 화면도 JPEG 프레임으로 낸다. 둘 다 없으면 아무 일도 하지 않는다(판정·계획에 영향 없음).
// 페이지 DOM은 건드리지 않는다: page.screencast.showActions는 페이지에 x-pw-glass 요소를 넣어 모델 스크린샷·화면 점검에 커서·동작 글자가 섞였다(11/26).
// 커서는 GUI가 도구 이벤트의 대상 위치(box)로 그린다.
import type { Page } from 'playwright';
import type { Tool } from './agent.ts';

const events = process.env.QA_EVENTS === '1';
const frames = events && process.env.QA_LIVE === '1';

export function emit(ev: { type: string } & Record<string, unknown>): void {
  if (events) process.stdout.write('@qa ' + JSON.stringify(ev) + '\n');
}

/** 페이지 화면을 프레임으로 보낸다. 화면이 바뀔 때만 프레임이 나온다. 실패해도 검사는 계속한다. */
export async function watch(page: Page, id: string): Promise<void> {
  if (!frames) return;
  try {
    // shortcut: 프레임마다 base64로 보낸다(프레임당 수십 KB). 동시 화면이 많아지면 fps·품질을 줄인다.
    await page.screencast.start({ quality: 75, fps: 12,
      onFrame: f => emit({ type: 'frame', id, data: f.data.toString('base64'), w: f.viewportWidth, h: f.viewportHeight }) });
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
    emit({ type: 'tool', id, name: t.def.name, ...(ref ? { ref } : {}), ...(box ? { box } : {}), ...(titles?.length ? { scenarios: titles } : {}) });
    return t.run(input, ctx);
  } }));
}
