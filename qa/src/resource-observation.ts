import type { Page, Request } from 'playwright';
import { screenContext } from './browser.ts';
import type { Observation, ObservationKind, ObservationStep, ResourceObservation } from './plan.ts';

export type ResourceClaim = { url: string; state: 'failed' | 'recovered' };
export const RESOURCE_TEXT: Record<ResourceObservation['status'], string> = {
  unverified: '자원 로드 실패 관찰 · 동일 조건 재시도에서 기능 실패 미확인',
  'policy-blocked': '정책 차단 관련 · 기능 실패와의 인과 미확인',
  recovered: '동일 조건 재시도에서 기능 복구',
  'repeated-function-failure': '동일 조건 재시도에서 기대 기능 실패 반복',
};

// 예전 저장 메모와 구조화 자원 정보가 없는 제출은 보수적으로 관찰에 둔다.
export function resourceNote(text: string): ResourceObservation | undefined {
  const resource = /자원|리소스|이미지|지도|스크립트|스타일시트|웹\s*글꼴|\b(?:assets?|resources?|images?|maps?|scripts?|sdk|fonts?|stylesheets?)\b/i;
  const load = /로[드딩]|불러오|불러올|가져오|load|fetch/i;
  const failure = /실패|오류|못|깨짐|비어|표시되지|안 \S+|fail|error|broken|missing/i;
  return resource.test(text) && load.test(text) && failure.test(text) ? { status: 'unverified' } : undefined;
}

export function observationKind(resource: ResourceObservation): ObservationKind {
  if (resource.status === 'policy-blocked') return 'env';
  return resource.status === 'repeated-function-failure' ? 'bug' : 'note';
}

export function scoredObservation(o: Observation): Observation {
  const resource = o.resource ?? resourceNote(`${o.note} ${o.evidence?.quote ?? ''}`);
  return resource ? { ...o, resource, kind: observationKind(resource) } : o;
}

type Signal = { url: string; document: number; state: 'ok' | 'failed' | 'blocked'; signal: string };
type First = { seen: Signal; context: string; procedure: string; quote: string; used?: boolean };
const monitors = new WeakMap<Page, ReturnType<typeof start>>();
const publicUrl = (url: URL) => url.origin + url.pathname;

export function resourceMonitor(page: Page) {
  const monitor = monitors.get(page) ?? start(page);
  monitors.set(page, monitor);
  return monitor;
}

function start(page: Page) {
  let document = 0;
  const requests = new WeakMap<Request, number>();
  const finished = new Map<string, Signal>();
  const first = new Map<string, First>();
  page.on('request', r => {
    // 프레임·서비스 워커의 요청을 현재 주 문서의 기능 실패와 연결하지 않는다.
    try { if (r.frame() !== page.mainFrame()) return; } catch { return; }
    if (r.isNavigationRequest()) { document++; return; }
    if (r.method() === 'GET' && /^https?:/.test(r.url())) requests.set(r, document);
  });
  const remember = (r: Request, state: Signal['state'], signal: string) => {
    const epoch = requests.get(r);
    if (epoch !== document) return;
    finished.delete(r.url());
    finished.set(r.url(), { url: r.url(), document, state, signal });
    if (finished.size > 160) finished.delete(finished.keys().next().value!);
  };
  page.on('response', r => {
    if (r.status() >= 400) remember(r.request(), 'failed', `HTTP ${r.status()}`);
  });
  page.on('requestfinished', async r => {
    if (!requests.has(r)) return;
    const status = (await r.response().catch(() => null))?.status();
    if (status !== undefined && (status >= 200 && status < 300 || status === 304)) remember(r, 'ok', `HTTP ${status}`);
  });
  page.on('requestfailed', r => {
    const error = r.failure()?.errorText ?? '';
    if (error && error !== 'net::ERR_ABORTED') remember(r, error.startsWith('net::ERR_BLOCKED_BY_CLIENT') ? 'blocked' : 'failed', error);
  });

  const current = () => [...finished.values()].filter(s => s.document === document);
  return {
    guidance() {
      const failed = current().filter(s => s.state !== 'ok').slice(-4);
      return failed.length ? `\n현재 문서의 자원 로드 신호: ${failed.map(s => `${publicUrl(new URL(s.url))} (${s.state === 'blocked' ? '정책 차단 관련' : s.signal})`).join(', ')}. 화면 기능과 연결되는 경우에만 report_issue의 resource로 기록하세요.` : '';
    },
    async assess(claim: ResourceClaim, steps: ObservationStep[], expected: string, quote: string, screen: string): Promise<ResourceObservation> {
      let url: URL;
      try { url = new URL(claim.url, page.url()); } catch { return { status: 'unverified' }; }
      if (!/^https?:$/.test(url.protocol)) return { status: 'unverified' };
      const shown = publicUrl(url);
      const matching = current().filter(s => publicUrl(new URL(s.url)) === shown);
      const seen = url.search ? matching.find(s => s.url === url.href) : matching.length === 1 ? matching[0] : undefined;
      const observation: ResourceObservation = { status: 'unverified', url: shown, ...(seen ? { signal: seen.signal } : {}) };
      if (!seen) return observation;
      if (seen.state === 'blocked') return { ...observation, status: 'policy-blocked' };
      const nav = steps.findLastIndex(s => !s.uncertain && (s.op === 'navigate' || s.op === 'restart'));
      if (nav < 0) return observation;
      const actions = steps.slice(nav + 1);
      if (actions.some(s => s.uncertain || 'value' in s && s.value?.includes('••••'))) return observation;
      const context = await screenContext(page);
      if (!context || seen.document !== document) return observation;
      const procedure = JSON.stringify(['url' in steps[nav] && steps[nav].url, actions]);
      const key = JSON.stringify([seen.url, page.url(), expected]);
      const previous = first.get(key);
      if (!previous) {
        if (seen.state === 'failed' && claim.state === 'failed' && first.size < 50) first.set(key, { seen, context, procedure, quote });
        return observation;
      }
      const earlier = { signal: previous.seen.signal, quote: previous.quote };
      if (previous.used) return { ...observation, first: earlier };
      if (previous.seen.document === seen.document || previous.context !== context || previous.procedure !== procedure) return observation;
      previous.used = true;
      if (seen.state === 'ok' && claim.state === 'recovered' && !screen.includes(previous.quote)) return { ...observation, status: 'recovered', first: earlier };
      if (seen.state === 'failed' && claim.state === 'failed' && previous.quote === quote) return { ...observation, status: 'repeated-function-failure', first: earlier };
      return { ...observation, first: earlier };
    },
  };
}
