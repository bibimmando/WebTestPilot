import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Frame, Locator, Page } from 'playwright';
import { quiet } from './live.ts';
import { measureGeometry } from './geometry.ts';

const MASK_COLOR = '#FF00FF';
export const PASSWORD_NAME = /비밀\s*번호|password|passcode|passwd/i;
export type ScreenBox = { x: number; y: number; width: number; height: number };

export function passwordFields(page: Page | Frame) {
  const named = page.getByLabel(PASSWORD_NAME).or(page.getByPlaceholder(PASSWORD_NAME)).or(page.getByTitle(PASSWORD_NAME))
    .or(page.getByRole('textbox', { name: PASSWORD_NAME }));
  return page.locator('input[type=password]').or(page.locator('input, textarea, [contenteditable]').and(named));
}

/** 같은 색과 선택자로 촬영한다. 위치를 기록할 때는 이미지와 같은 CSS 픽셀 좌표를 쓴다. */
export async function maskedScreenshot(page: Page, options: { path?: string; locateMasks?: boolean; geometryTarget?: Locator | null;
  clip?: ScreenBox; style?: string; timeout?: number } = {}) {
  return quiet(page, async () => {
    const mask = page.frames().map(passwordFields);
    const viewport = page.viewportSize();
    // boundingBox는 하위 프레임에서도 메인 뷰포트 기준이다. 좌표 읽기가 실패해도 Playwright 가림은 적용한다.
    const locate = () => Promise.all(mask.map(async loc =>
      Promise.all((await loc.all()).map(field => field.boundingBox({ timeout: 1000 }))))).then(groups => groups.flat().flatMap(box => {
      if (!box) return [];
      const x = Math.max(0, Math.floor(box.x));
      const y = Math.max(0, Math.floor(box.y));
      const right = Math.min(viewport?.width ?? Infinity, Math.ceil(box.x + box.width));
      const bottom = Math.min(viewport?.height ?? Infinity, Math.ceil(box.y + box.height));
      return right > x && bottom > y ? [{ x, y, width: right - x, height: bottom - y }] : [];
    })).catch(() => null);
    const measure = () => options.geometryTarget === undefined ? undefined : measureGeometry(page, options.geometryTarget).catch(() => undefined);
    const before = await measure();
    let maskBoxes = options.locateMasks ? await locate() : undefined;
    const image = await page.screenshot({ path: options.path, mask, maskColor: MASK_COLOR, scale: 'css',
      clip: options.clip, style: options.style, timeout: options.timeout });
    if (options.geometryTarget !== undefined && maskBoxes && JSON.stringify(maskBoxes) !== JSON.stringify(await locate())) maskBoxes = null;
    const after = before && await measure();
    // 촬영 앞뒤에 주소·스크롤·내용·기하가 같은 경우만 이미지와 연결한다.
    const geometry = after && JSON.stringify(before) === JSON.stringify(after) ? before : undefined;
    return { image, maskBoxes, geometry };
  });
}

export type AuditFrame = { url: string; size: [number, number]; scroll: [number, number] };
export type AuditPhoto = AuditFrame & { phase: 'detection' | 'recheck'; path?: string; error?: string };
export const AUDIT_PHOTO_LIMIT = 2;
export const AUDIT_PHOTO_TIMEOUT_MS = 650;

/** 최초 점검과 재점검이 페이지별 촬영 예산을 공유한다. 사진 실패는 발견을 바꾸지 않는다. */
export function createAuditCamera(dir: string) {
  let attempts = 0;
  return async (page: Page, frame: AuditFrame, boxes: ScreenBox[], phase: AuditPhoto['phase']): Promise<AuditPhoto> => {
    const photo = { ...frame, phase };
    const [width, height] = frame.size;
    const [target, boundary] = boxes;
    const visible = (b: ScreenBox) => b.x < width && b.x + b.width > 0 && b.y < height && b.y + b.height > 0;
    const anchor = target && visible(target) ? target : boundary && visible(boundary) ? boundary : undefined;
    if (!anchor) return { ...photo, error: '사진 기록 없음 · 화면 안에 촬영할 위치가 없음' };
    if (attempts >= AUDIT_PHOTO_LIMIT) return { ...photo, error: '사진 기록 없음 · 페이지당 대표 위치 촬영 한도' };
    const clipWidth = Math.min(width, 640, Math.ceil(Math.max(200, anchor.width + 64)));
    const clipHeight = Math.min(height, 440, Math.ceil(Math.max(140, anchor.height + 64)));
    const centered = (center: number, length: number, screen: number) => Math.round(Math.max(0, Math.min(screen - length, center - length / 2)));
    const clip = { x: centered(anchor.x + anchor.width / 2, clipWidth, width),
      y: centered(anchor.y + anchor.height / 2, clipHeight, height), width: clipWidth, height: clipHeight };
    // Playwright 촬영 스타일은 사진에만 적용된다. 빨강은 대상, 파랑은 덮개·잘림 경계다.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${boxes.map((b, i) =>
      `<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" fill="none" stroke="${i ? '#0071d1' : '#eb2525'}" stroke-width="3"${i ? ' stroke-dasharray="6 4"' : ''}/>`).reverse().join('')}</svg>`;
    const style = `:root::after { content: "" !important; display: block !important; position: fixed !important; inset: 0 !important;
      z-index: 2147483647 !important; pointer-events: none !important; opacity: 1 !important; background: url("data:image/svg+xml,${encodeURIComponent(svg)}") no-repeat left top !important; }`;
    const stillHere = async () => page.url() === frame.url && await page.locator(':root').evaluate((_, expected) => {
      return innerWidth === expected.size[0] && innerHeight === expected.size[1]
        && scrollX === expected.scroll[0] && scrollY === expected.scroll[1];
    }, frame, { timeout: 120 }).catch(() => false);
    try {
      if (!await stillHere()) return { ...photo, error: '사진 기록 없음 · 측정 후 페이지 또는 화면 위치가 바뀜' };
      attempts++;
      const { image } = await maskedScreenshot(page, { clip, style, timeout: AUDIT_PHOTO_TIMEOUT_MS });
      if (!await stillHere()) return { ...photo, error: '촬영 실패 · 촬영 중 페이지 또는 화면 위치가 바뀜' };
      const path = `evidence/audit-${randomUUID()}.png`;
      mkdirSync(join(dir, 'evidence'), { recursive: true });
      writeFileSync(join(dir, path), image);
      return { ...photo, path };
    } catch (e) {
      return { ...photo, error: /timeout/i.test(String((e as Error)?.name))
        ? '촬영 실패 · 촬영 시간 상한 초과' : '촬영 실패 · 화면을 읽거나 사진을 저장하지 못함' };
    }
  };
}

export function maskGuidance(boxes?: ScreenBox[] | null): string {
  const note = `${MASK_COLOR} 단색 사각형은 하네스가 비밀번호 입력에 씌운 가림 표시일 수 있습니다. 이 표시는 앱의 화면 요소가 아니므로 해당 영역의 가림·겹침·대비를 판정하지 마세요.`;
  if (boxes === undefined || boxes === null) return `${note} 가림 위치 기록 없음.`;
  return `${note} 가림 영역(화면 왼쪽 위 기준 CSS px): ${JSON.stringify(boxes)}. 목록 밖의 같은 색은 색만으로 가림 표시로 간주하지 마세요.`;
}
