// 비용을 토큰 종류별(새 입력·캐시 쓰기·캐시 읽기·출력)과 호출 크기별로 나눈다. node scripts/cost-detail.mts <실행 폴더>...
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRICES } from '../src/agent.ts';
for (const dir of process.argv.slice(2)) {
  const calls: any[] = JSON.parse(readFileSync(join(dir, 'calls.json'), 'utf8'));
  const s = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
  console.log(`== ${dir.replace(/^.*runs[\\/]/, '')}: $${s.spentUsd.toFixed(2)}, 종류 ${s.explore.conversations.length}, 탐색 턴 ${s.explore.turns}`);
  for (const m of [...new Set(calls.map(c => c.model))]) {
    const p = PRICES[m], cs = calls.filter(c => c.model === m && c.usage);
    const t = { in: 0, cw: 0, cr: 0, out: 0 };
    for (const c of cs) { t.in += c.usage.input_tokens; t.cw += c.usage.cache_creation_input_tokens ?? 0; t.cr += c.usage.cache_read_input_tokens ?? 0; t.out += c.usage.output_tokens; }
    const usd = { in: t.in * p.input / 1e6, cw: t.cw * p.input * 1.25 / 1e6, cr: t.cr * (p.cacheRead ?? p.input * 0.1) / 1e6, out: t.out * p.output / 1e6 };
    const tot = usd.in + usd.cw + usd.cr + usd.out;
    const ctx = cs.map(c => c.usage.input_tokens + (c.usage.cache_creation_input_tokens ?? 0) + (c.usage.cache_read_input_tokens ?? 0)).sort((a, b) => a - b);
    console.log(`  ${m}: 호출 ${cs.length}, $${tot.toFixed(2)} | 새 입력 $${usd.in.toFixed(2)}(${(t.in / 1e3).toFixed(0)}k) 캐시쓰기 $${usd.cw.toFixed(2)}(${(t.cw / 1e3).toFixed(0)}k) 캐시읽기 $${usd.cr.toFixed(2)}(${(t.cr / 1e3).toFixed(0)}k) 출력 $${usd.out.toFixed(2)}(${(t.out / 1e3).toFixed(0)}k)`);
    console.log(`    호출당 문맥 중앙 ${(ctx[ctx.length >> 1] / 1e3).toFixed(1)}k, 상위10% ${(ctx[Math.floor(ctx.length * .9)] / 1e3).toFixed(1)}k, 최대 ${(ctx.at(-1) / 1e3).toFixed(1)}k, 호출당 평균 $${(tot / cs.length).toFixed(4)}`);
  }
  const conv = s.explore.conversations;
  console.log(`  대화별 턴: ${conv.map((c: any) => c.turns).join(',')}`);
}
