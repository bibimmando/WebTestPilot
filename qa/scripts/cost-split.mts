// 실행 폴더의 calls.json을 모델별 비용으로 나눈다(엔진의 가격표 그대로).
import { readFileSync } from 'node:fs';
import { Budget } from '../src/agent.ts';
for (const d of process.argv.slice(2)) {
  const a = JSON.parse(readFileSync(`${d}/calls.json`, 'utf8'));
  const calls = Array.isArray(a) ? a : a.calls;
  const by: Record<string, number> = {};
  for (const c of calls.filter((c: any) => c.usage)) by[c.model] = (by[c.model] ?? 0) + new Budget(100).charge(c.model, c.usage);
  console.log(d.slice(-30), Object.entries(by).map(([m, v]) => `${m} $${v.toFixed(2)}`).join(' · '));
}
