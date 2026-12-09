// 두 실행 폴더의 탐색 지표를 나란히 본다. node scripts/compare-runs.mts <기준 폴더> <새 폴더>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRICES } from '../src/agent.ts';
const row = (dir: string) => {
  const J = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const s = J('summary.json'), e = J('explore.json'), r = J('report.json'), calls: any[] = J('calls.json');
  const convs: any[][] = [];
  for (const t of e.turns) { if (t.request.messages.length === 1) convs.push([]); convs.at(-1)!.push(t); }
  let err = 0, pinErr = 0, stale = 0, folded = 0, clickSnap = 0, firstAt: number[] = [], rejected = 0;
  for (const c of convs) {
    const msgs = c.at(-1).request.messages.concat([{ role: 'assistant', content: c.at(-1).response?.content ?? [] }]);
    const results = msgs.flatMap((m: any) => Array.isArray(m.content) ? m.content : []).filter((b: any) => b.type === 'tool_result');
    for (const b of results) {
      const t = typeof b.content === 'string' ? b.content : JSON.stringify(b.content);
      folded += (t.match(/같은 \d+줄, ref 그대로/g) ?? []).length;
      if (!b.is_error) continue;
      err++;
      if (/고정할 수 없/.test(t)) pinErr++;
      if (/does not match any|Invalid frame|지금 화면에 없는 ref/.test(t)) stale++;
    }
    const names = c.map(t => (t.response?.content ?? []).filter((b: any) => b.type === 'tool_use').map((b: any) => b.name));
    names.forEach((n, i) => { if (i && names[i - 1].some((x: string) => ['click', 'fill', 'select', 'press'].includes(x)) && n.includes('snapshot')) clickSnap++; });
    const first = names.findIndex(n => n.includes('submit_plan'));
    if (first >= 0) firstAt.push(first + 1);
    const sub = msgs.flatMap((m: any) => Array.isArray(m.content) ? m.content : []).filter((b: any) => b.type === 'tool_result' && b.is_error && /받아 두었|neither covered|거부/.test(String(b.content)));
    if (sub.length) rejected++;
  }
  const opus = calls.filter(c => /opus/.test(c.model) && c.usage);
  const p = PRICES[opus[0].model], u = { cw: 0, cr: 0, out: 0 };
  for (const c of opus) { u.cw += c.usage.cache_creation_input_tokens ?? 0; u.cr += c.usage.cache_read_input_tokens ?? 0; u.out += c.usage.output_tokens; }
  firstAt.sort((a, b) => a - b);
  const tiers: Record<string, number> = {};
  for (const c of s.explore.conversations) if (c.tier) tiers[c.tier] = (tiers[c.tier] ?? 0) + 1;
  return {
    '비용 $': s.spentUsd.toFixed(2), '시간(분)': Math.round(s.timingMs.total / 60000), '로그인': s.login?.status ?? '-',
    '종류(계획/전체)': `${s.explore.conversations.filter((c: any) => c.planned).length}/${s.explore.conversations.length}`, '등급': JSON.stringify(tiers),
    '탐색 턴': e.turns.length, '첫 제출 턴(중앙)': firstAt[firstAt.length >> 1] ?? '-',
    'Opus 캐시쓰기 $': (u.cw * p.input * 1.25 / 1e6).toFixed(2), 'Opus 캐시읽기 $': (u.cr * (p.cacheRead ?? p.input * 0.1) / 1e6).toFixed(2), 'Opus 출력 $': (u.out * p.output / 1e6).toFixed(2),
    '도구 오류': err, ' 대상 고정 실패': pinErr, ' 옛 ref': stale, '행동 직후 snapshot': clickSnap, '접힌 영역': folded, '제출 거부 있던 대화': rejected,
    '시나리오': J('plan.json').scenarios.length, '버그(시나리오 발견)': r.bugTypes?.total ?? '-', '화면 점검 결함': r.uiDefects?.length ?? '-', '미판정': r.incomplete?.total ?? '-',
  };
};
const [a, b] = process.argv.slice(2).map(row);
for (const k of Object.keys(a)) console.log(`${k.padEnd(18)} ${String((a as any)[k]).padStart(12)}  →  ${(b as any)[k]}`);
