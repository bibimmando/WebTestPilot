// 탐색 대화의 시작 문맥(시스템 프롬프트·도구 정의·첫 메시지)을 부분별 글자 수로 잰다(무료, 모델 호출 없음).
// node scripts/prompt-size.mts
import { SYSTEM, GUIDES, exploreTools } from '../src/explore.ts';
import { rulesText } from '../src/rules.ts';

const tools = exploreTools({ on() {} } as any,{ startUrl: 'http://x/', requirements: [], policy: { origins: ['http://x'], allowWrites: false } } as any, []);
const parts: [string, string][] = [
  // 11/30부터 규칙 목록은 시스템 프롬프트 안에 있다(대화 간 공통 캐시).
  [`시스템 프롬프트(explore.md + 규칙 목록 ${rulesText().length}자)`, SYSTEM],
  ['폼 안내(GUIDES.form, 폼 페이지만)', GUIDES.form ?? ''],
  ...tools.map(t => [`도구 ${t.def.name}`, JSON.stringify(t.def)] as [string, string]),
];
const total = parts.reduce((a, [, s]) => a + s.length, 0);
for (const [k, s] of parts.sort((a, b) => b[1].length - a[1].length)) console.log(`${String(s.length).padStart(6)}자 ${(s.length / total * 100).toFixed(0).padStart(3)}%  ${k}`);
console.log(`합계 ${total}자`);
