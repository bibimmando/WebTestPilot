// Opus 탐색 호출 비용을 구성 요소로 나눈다: 캐시 읽기(이전 대화 재읽기), 캐시 쓰기(새로 붙은 내용), 캐시 안 된 입력, 출력(생각 포함).
import { readFileSync } from 'node:fs';
import { PRICES } from '../src/agent.ts';
for (const d of process.argv.slice(2)) {
  const a = JSON.parse(readFileSync(`${d}/calls.json`, 'utf8'));
  const calls = (Array.isArray(a) ? a : a.calls).filter((c: any) => c.usage && c.model.startsWith('claude-opus'));
  const p: any = PRICES['claude-opus-5-5'];
  const inp = (p.input ?? p.tiers?.[0]?.input) / 1e6, out = (p.output ?? p.tiers?.[0]?.output) / 1e6;
  let read = 0, w5 = 0, w1h = 0, raw = 0, o = 0;
  const writes: number[] = [];
  for (const c of calls) {
    const u = c.usage, cc = u.cache_creation ?? {};
    read += u.cache_read_input_tokens ?? 0; raw += u.input_tokens ?? 0; o += u.output_tokens ?? 0;
    w5 += cc.ephemeral_5m_input_tokens ?? 0; w1h += cc.ephemeral_1h_input_tokens ?? 0;
    writes.push(u.cache_creation_input_tokens ?? 0);
  }
  const parts = { '캐시 읽기(재읽기)': read * p.cacheRead / 1e6, '캐시 쓰기 5분': w5 * inp * 1.25, '캐시 쓰기 1시간': w1h * inp * 2, '캐시 안 된 입력': raw * inp, '출력(생각 포함)': o * out };
  const total = Object.values(parts).reduce((x, y) => x + y, 0);
  console.log(d.slice(-24), `호출 ${calls.length}, 합계 $${total.toFixed(2)}`);
  for (const [k, v] of Object.entries(parts)) console.log(`  ${k}: $${v.toFixed(2)} (${Math.round(v / total * 100)}%)`);
  writes.sort((x, y) => y - x);
  console.log(`  호출당 새로 쓴 토큰: 중앙값 ${writes[Math.floor(writes.length / 2)]}, 상위 10%: ${writes[Math.floor(writes.length / 10)]}, 최대 ${writes[0]}; 출력 평균 ${Math.round(o / calls.length)}`);
}
