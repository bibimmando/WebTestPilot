// 범위 미리 보기(AI 없음, 무료). 탐색 전에 사이트 지도만 모아 페이지 종류 수와 탐색 순서를 알린다.
// 데스크톱 앱이 "종류 N개 · 예상 비용·시간"을 보여 주고 계획할 종류 수를 고르게 하는 데 쓴다. 판정·계획에는 쓰지 않는다.
// 읽기만 한다(쓰기 차단, 화면 점검 없음, 링크 가벼운 확인 없음). 로그인하지 않으므로 로그인해야 보이는 종류는 세지 못한다.
//   node src/survey.ts --url <시작 URL> [--max-pages 30]   → 표준 출력 마지막 줄 "@survey {json}"
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { openContext } from './browser.ts';
import { crawl } from './sitemap.ts';
import { templateOrder } from './explore.ts';

const { values: a } = parseArgs({ options: { url: { type: 'string' }, 'max-pages': { type: 'string', default: '30' } } });
if (!a.url || !(Number(a['max-pages']) >= 1)) { console.error('사용법: node src/survey.ts --url <시작 URL> [--max-pages 30]'); process.exit(2); }
const startUrl = new URL(a.url).href;
const policy = { origins: [new URL(startUrl).origin], allowWrites: false };
const browser = await chromium.launch(process.env.QA_CHROMIUM ? { executablePath: process.env.QA_CHROMIUM } : {});
try {
  const { context } = await openContext(browser, policy);
  // 탐색과 같은 수집 한도(explore.ts exploreSite)로 모아야 종류 수가 같다.
  const map = await crawl(await context.newPage(), startUrl, policy, { maxPages: Number(a['max-pages']), perTemplate: 2, timeoutMs: 3000, lightMax: 0 });
  const ordered = templateOrder(map, startUrl);
  console.log('@survey ' + JSON.stringify({ pages: map.visited.length, templates: ordered.map(t => ({ key: t.key, pages: t.pages.length })), unvisited: map.unvisited.length }));
} finally {
  await browser.close();
}
