import type { Frame, Page } from 'playwright';
import { quiet } from './live.ts';

const MASK_COLOR = '#FF00FF';
export const PASSWORD_NAME = /비밀\s*번호|password|passcode|passwd/i;
export type ScreenBox = { x: number; y: number; width: number; height: number };

export function passwordFields(page: Page | Frame) {
  const named = page.getByLabel(PASSWORD_NAME).or(page.getByPlaceholder(PASSWORD_NAME)).or(page.getByTitle(PASSWORD_NAME))
    .or(page.getByRole('textbox', { name: PASSWORD_NAME }));
  return page.locator('input[type=password]').or(page.locator('input, textarea, [contenteditable]').and(named));
}

/** 같은 색과 선택자로 촬영한다. 위치를 기록할 때는 이미지와 같은 CSS 픽셀 좌표를 쓴다. */
export async function maskedScreenshot(page: Page, options: { path?: string; locateMasks?: boolean } = {}) {
  return quiet(page, async () => {
    const mask = page.frames().map(passwordFields);
    const viewport = page.viewportSize();
    // boundingBox는 하위 프레임에서도 메인 뷰포트 기준이다. 좌표 읽기가 실패해도 Playwright 가림은 적용한다.
    const maskBoxes = options.locateMasks ? await Promise.all(mask.map(async loc =>
      Promise.all((await loc.all()).map(field => field.boundingBox({ timeout: 1000 }))))).then(groups => groups.flat().flatMap(box => {
      if (!box) return [];
      const x = Math.max(0, Math.floor(box.x));
      const y = Math.max(0, Math.floor(box.y));
      const right = Math.min(viewport?.width ?? Infinity, Math.ceil(box.x + box.width));
      const bottom = Math.min(viewport?.height ?? Infinity, Math.ceil(box.y + box.height));
      return right > x && bottom > y ? [{ x, y, width: right - x, height: bottom - y }] : [];
    })).catch(() => null) : undefined;
    const image = await page.screenshot({ path: options.path, mask, maskColor: MASK_COLOR, scale: 'css' });
    return { image, maskBoxes };
  });
}

export function maskGuidance(boxes?: ScreenBox[] | null): string {
  const note = `${MASK_COLOR} 단색 사각형은 하네스가 비밀번호 입력에 씌운 가림 표시일 수 있습니다. 이 표시는 앱의 화면 요소가 아니므로 해당 영역의 가림·겹침·대비를 판정하지 마세요.`;
  if (boxes === undefined || boxes === null) return `${note} 가림 위치 기록 없음.`;
  return `${note} 가림 영역(화면 왼쪽 위 기준 CSS px): ${JSON.stringify(boxes)}. 목록 밖의 같은 색은 색만으로 가림 표시로 간주하지 마세요.`;
}
