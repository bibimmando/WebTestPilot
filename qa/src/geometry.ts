import { createHash } from 'node:crypto';
import type { Locator, Page } from 'playwright';
import type { ScreenBox } from './screenshot.ts';

export const LAYOUT_KINDS = ['control-cover', 'text-cover', 'text-clip', 'horizontal-overflow'] as const;
export type GeometryKind = typeof LAYOUT_KINDS[number];
type Point = { x: number; y: number };
type Clip = { element: number; box: ScreenBox; overflowX: string; overflowY: string; scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number };
type ElementGeometry = { key: string | null; label: string; box: ScreenBox; inScope: boolean; lines?: ScreenBox[]; clips?: Clip[];
  hits?: (Point & { top: number | null })[]; paint?: (Point & { top: number })[] };
export type GeometryFinding = { kind: GeometryKind; target?: number; cover?: number; region: ScreenBox };
export type ShotGeometry = { url: string; viewport: { width: number; height: number }; scroll: Point;
  document: { clientWidth: number; scrollWidth: number }; scrollContainers: Clip[];
  elements: ElementGeometry[]; findings: GeometryFinding[]; complete: boolean; scoped: boolean };

export function intersect(a: ScreenBox, b: ScreenBox): ScreenBox | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** 찍을 화면의 주 문서에서만 측정한다. 스크롤하거나 실제 클릭을 보내지 않는다. */
export async function measureGeometry(page: Page, target: Locator | null): Promise<ShotGeometry | undefined> {
  const scope = target ? await target.elementHandle({ timeout: 1000 }) : null;
  try {
    const measured = await page.evaluate((root): ShotGeometry | undefined => {
      if (!document.body || root && (root.ownerDocument !== document || !root.isConnected)) return undefined;
      // 시각 증거 파일의 크기와 한 화면을 읽는 시간을 제한한다. 상한에 닿은 경우 위반이 없다는 증거로 쓰지 않는다.
      const MAX_NODES = 4000, MAX_SUBJECTS = 400, MAX_LINES = 40;
      const viewport = { width: innerWidth, height: innerHeight };
      const screen = { x: 0, y: 0, ...viewport };
      const box = (r: DOMRect): ScreenBox => ({ x: r.x, y: r.y, width: r.width, height: r.height });
      const within = (a: ScreenBox, b: ScreenBox): ScreenBox | null => {
        const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
        const width = Math.min(a.x + a.width, b.x + b.width) - x;
        const height = Math.min(a.y + a.height, b.y + b.height) - y;
        return width > 0 && height > 0 ? { x, y, width, height } : null;
      };
      const nodes = [...document.body.querySelectorAll('*')];
      nodes.unshift(document.body);
      let complete = nodes.length <= MAX_NODES;
      const scan = nodes.slice(0, MAX_NODES);
      const normalize = (s: string) => s.trim().replace(/\s+/g, ' ');
      const privateText = 'input,textarea,[contenteditable]:not([contenteditable=false])';
      const ownText = (e: Element) => e.closest(privateText) ? '' : normalize([...e.childNodes]
        .filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent ?? '').join(' '));
      const label = (e: Element) => {
        const name = e.getAttribute('aria-label') || (e.matches('a,button,summary,[role=button],[role=link]') && !e.querySelector(privateText) ? e.textContent : ownText(e));
        return `${e.localName}${name ? ` "${normalize(name).slice(0, 80)}"` : ''}`;
      };
      // 순번·현재 좌표만으로 요소를 다시 찾지 않는다. 같은 단서가 두 곳이면 모호함을 기록한다.
      const fingerprint = (e: Element) => JSON.stringify([
        label(e), e.id, e.getAttribute('role'), e.getAttribute('name'), e.getAttribute('type'),
        e.getAttribute('class'), e.parentElement?.localName, e.parentElement?.closest('[id]')?.id,
        (e instanceof HTMLAnchorElement || e instanceof HTMLAreaElement) && e.href,
      ]);
      const keys = new Map<Element, string>();
      const counts = new Map<string, number>();
      for (const e of scan) {
        const key = fingerprint(e);
        keys.set(e, key);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const elements: ElementGeometry[] = [];
      const recorded: Element[] = [];
      const ids = new Map<Element, number>();
      const record = (e: Element): number => {
        const previous = ids.get(e);
        if (previous !== undefined) return previous;
        const id = elements.length, key = keys.get(e);
        elements.push({ key: nodes.length <= MAX_NODES && key && counts.get(key) === 1 ? key : null,
          label: label(e), box: box(e.getBoundingClientRect()), inScope: !root || root.contains(e) });
        recorded.push(e);
        ids.set(e, id);
        return id;
      };
      const styles = new Map<Element, CSSStyleDeclaration>();
      const style = (e: Element) => {
        let s = styles.get(e);
        if (!s) { s = getComputedStyle(e); styles.set(e, s); }
        return s;
      };
      const opacity = (e: Element) => {
        let a = 1;
        for (let p: Element | null = e; p && a > 0.01; p = p.parentElement) a *= Number(style(p).opacity);
        return a;
      };
      const boundary = (e: Element): Clip => {
        const { x, y } = e.getBoundingClientRect();
        const { overflowX, overflowY } = style(e);
        return { element: record(e), box: { x: x + e.clientLeft, y: y + e.clientTop, width: e.clientWidth, height: e.clientHeight },
          overflowX, overflowY, scrollWidth: e.scrollWidth, clientWidth: e.clientWidth, scrollHeight: e.scrollHeight, clientHeight: e.clientHeight };
      };
      const boundaries = (e: Element): Clip[] => {
        const clips: Clip[] = [];
        for (let p: Element | null = e; p && p !== document.body; p = p.parentElement) {
          const { overflowX, overflowY } = style(p);
          if (overflowX === 'visible' && overflowY === 'visible') continue;
          clips.push(boundary(p));
        }
        return clips;
      };
      const cropped = (r: ScreenBox, c: Clip) => within(r, {
        x: c.overflowX === 'visible' ? r.x : c.box.x, y: c.overflowY === 'visible' ? r.y : c.box.y,
        width: c.overflowX === 'visible' ? r.width : c.box.width, height: c.overflowY === 'visible' ? r.height : c.box.height,
      });
      const samples = (r: ScreenBox) => [0.15, 0.5, 0.85].flatMap(dx => [0.15, 0.5, 0.85]
        .map(dy => ({ x: r.x + dx * r.width, y: r.y + dy * r.height })));
      const findings: GeometryFinding[] = [];
      const doc = document.documentElement;
      const documentWidth = { clientWidth: doc.clientWidth, scrollWidth: Math.max(doc.scrollWidth, document.scrollingElement?.scrollWidth ?? 0) };
      const scrollContainers = scan.filter(e => e !== document.scrollingElement && e.scrollWidth > e.clientWidth + 1
        && ['auto', 'scroll'].includes(style(e).overflowX) && within(box(e.getBoundingClientRect()), screen)).slice(0, 40).map(boundary);
      const documentEdge = documentWidth.clientWidth - scrollX;
      const edgeBand = { x: documentEdge - 24, y: 0, width: 24, height: innerHeight };
      // 문서 폭으로 넘침을 확인하고, 실제로 그 경계를 넘는 요소가 화면에 보이는 부분에만 근거를 연결한다.
      for (const e of scan) {
        if (e === document.body || root && !root.contains(e)) continue;
        const r = box(e.getBoundingClientRect());
        if (!within(r, edgeBand) || !within(r, screen) || style(e).visibility !== 'visible' || opacity(e) <= 0.01) continue;
        let extent: ScreenBox | null = r;
        for (let p: Element | null = e; p && p !== document.body && extent; p = p.parentElement) {
          const s = style(p);
          if (s.position === 'fixed') { extent = null; break; }
          if (p !== e && (s.overflowX !== 'visible' || s.overflowY !== 'visible')) extent = cropped(extent, boundary(p));
        }
        const onScreen = extent && within(extent, screen);
        const region = onScreen && within(onScreen, edgeBand);
        if (!extent || !region) continue;
        const target = record(e);
        if (documentWidth.scrollWidth > documentWidth.clientWidth + 1 && extent.x + extent.width > documentEdge + 1)
          findings.push({ kind: 'horizontal-overflow', target, region });
      }
      const selector = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=checkbox],[role=radio],[role=switch],[role^=menuitem],[role=option],[tabindex]';
      const subjects = scan.filter(e => (e.matches(selector) || ownText(e)) && within(box(e.getBoundingClientRect()), screen)
        && style(e).visibility === 'visible' && opacity(e) > 0.01);
      if (root) subjects.sort((a, b) => Number(root.contains(b)) - Number(root.contains(a)));
      if (subjects.length > MAX_SUBJECTS) complete = false;
      const text: { e: Element; r: ScreenBox }[] = [];
      for (const e of subjects.slice(0, MAX_SUBJECTS)) {
        const id = record(e), element = elements[id], s = style(e);
        const clips = boundaries(e);
        if (clips.length) element.clips = clips;
        const own = within(element.box, screen)!;
        const clipped = (r: ScreenBox | null, c: Clip) => r && cropped(r, c);
        const clickable = clips.filter(c => c.element !== id).reduce<ScreenBox | null>(clipped, own);
        if (clickable && e.matches(selector) && s.pointerEvents !== 'none' && !(e as HTMLInputElement).disabled && !e.closest('[inert],[aria-disabled=true]')) {
          const covers = new Set<number>();
          const labels = [...((e as HTMLInputElement).labels ?? [])];
          element.hits = samples(clickable).map(p => {
            const hit = document.elementFromPoint(p.x, p.y);
            const top = hit ? record(hit) : null;
            if (hit && top !== null && !e.contains(hit) && !hit.contains(e) && !labels.some(l => l.contains(hit)) && !covers.has(top)) {
              const region = within(clickable, elements[top].box);
              if (region) { covers.add(top); findings.push({ kind: 'control-cover', target: id, cover: top, region }); }
            }
            return { ...p, top };
          });
        }
        if (!ownText(e) || e.closest('script,style,noscript,svg')) continue;
        const lines = [...e.childNodes].filter(n => n.nodeType === Node.TEXT_NODE && /[\p{L}\p{N}]/u.test(n.textContent ?? ''))
          .flatMap(n => { const range = document.createRange(); range.selectNodeContents(n); return [...range.getClientRects()].map(box); });
        if (lines.length > MAX_LINES) complete = false;
        element.lines = lines.slice(0, MAX_LINES);
        const rendered = element.lines.map(line => ({ line, visible: clips.reduce<ScreenBox | null>(clipped, within(line, screen)) }));
        const visibleLine = rendered.find(l => l.visible)?.visible;
        for (const { line, visible } of rendered) {
          // 여러 줄 중 일부만 남은 경우에도 같은 글자 요소의 남은 줄과 잘라 낸 경계를 연결한다.
          const anchor = visible ?? visibleLine;
          if (!anchor) continue;
          for (const c of clips) {
            if (c.box.width <= 2 || c.box.height <= 2) continue;
            const hides = (v: string) => v === 'hidden' || v === 'clip';
            const cs = style(recorded[c.element]);
            const cutsX = hides(c.overflowX) && cs.textOverflow !== 'ellipsis' &&
              (line.x < c.box.x - 2 || line.x + line.width > c.box.x + c.box.width + 2);
            const cutsY = hides(c.overflowY) && !/^\d+$/.test(cs.getPropertyValue('-webkit-line-clamp')) &&
              (line.y < c.box.y - 2 || line.y + line.height > c.box.y + c.box.height + 2);
            if (cutsX || cutsY) findings.push({ kind: 'text-clip', target: id, cover: c.element, region: anchor });
          }
          if (visible) text.push({ e, r: visible });
        }
      }
      // 글자 위에 칠해진 덮개는 클릭을 받을 필요가 없다. 글자 표본에서만 pointer-events를 풀어 쌓임 순서를 읽고 즉시 복구한다.
      const opaque = (e: Element) => {
        const color = style(e).backgroundColor;
        return (/^rgb\(/.test(color) || /^rgba\(.*,\s*1\)$/.test(color)) && opacity(e) >= 0.99;
      };
      const sheets = document.adoptedStyleSheets;
      try {
        const paintOrder = new CSSStyleSheet();
        paintOrder.replaceSync('* { pointer-events: auto !important }');
        document.adoptedStyleSheets = [...sheets, paintOrder];
        for (const { e, r } of text) {
          const id = record(e), element = elements[id], covers = new Set<number>();
          for (const p of samples(r)) {
            const stack = document.elementsFromPoint(p.x, p.y);
            const at = stack.indexOf(e);
            if (at <= 0) continue;
            const hit = stack.slice(0, at).find(el => !el.contains(e) && opaque(el));
            if (!hit) continue;
            const top = record(hit);
            (element.paint ??= []).push({ ...p, top });
            if (covers.has(top)) continue;
            const region = within(r, elements[top].box);
            if (region) { covers.add(top); findings.push({ kind: 'text-cover', target: id, cover: top, region }); }
          }
        }
      } finally { document.adoptedStyleSheets = sheets; }
      return { url: location.href, viewport, scroll: { x: scrollX, y: scrollY }, document: documentWidth, scrollContainers, elements, findings, complete, scoped: !!root };
    }, scope);
    // 링크의 목적지 등 비교용 원본 속성을 증거 파일에 추가로 노출하지 않는다.
    for (const e of measured?.elements ?? []) if (e.key) e.key = createHash('sha256').update(e.key).digest('hex');
    return measured;
  } finally { await scope?.dispose().catch(() => {}); }
}
