// 실행 폴더의 비용을 단계별로 나눠 본다(토큰 기준 추정, 청구서 아님). node scripts/cost-by-stage.mts <실행 폴더>...
// 탐색·계획 = Opus 호출, 구조 AI·분류·제목 = Sonnet 호출. 단가는 src/agent.ts PRICES와 같다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRICES } from '../src/agent.ts';

for (const dir of process.argv.slice(2)) {
  const calls: { model: string; usage?: { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number }; error?: string }[] =
    JSON.parse(readFileSync(join(dir, 'calls.json'), 'utf8'));
  const by: Record<string, { n: number; usd: number; errors: number }> = {};
  for (const c of calls) {
    const b = by[c.model] ??= { n: 0, usd: 0, errors: 0 };
    b.n++;
    if (!c.usage) { b.errors++; continue; }
    const p = PRICES[c.model], u = c.usage;
    b.usd += (u.input_tokens * p.input + (u.cache_creation_input_tokens ?? 0) * p.input * 1.25 + (u.cache_read_input_tokens ?? 0) * (p.cacheRead ?? p.input * 0.1) + u.output_tokens * p.output) / 1e6;
  }
  const s = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
  console.log(`${dir.replace(/^.*runs[\\/]/, '')}: 총 $${s.spentUsd?.toFixed(2)} (${Math.round((s.timingMs?.total ?? 0) / 60000)}분)`);
  for (const [m, b] of Object.entries(by)) console.log(`  ${m}: 호출 ${b.n}${b.errors ? `(오류 ${b.errors})` : ''}, $${b.usd.toFixed(2)}`);
}
