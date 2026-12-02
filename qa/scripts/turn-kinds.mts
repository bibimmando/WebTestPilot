// 탐색 턴을 종류별로 센다(무료): pin만 한 턴, 계획 제출 턴, 거부된 제출, 한 번 더 묻기 뒤 같은 계획 재제출, 그 출력 토큰.
// node scripts/turn-kinds.mts <실행 폴더>...
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

for (const dir of process.argv.slice(2)) {
  const e = JSON.parse(readFileSync(join(dir, 'explore.json'), 'utf8'));
  const kinds: Record<string, { turns: number; out: number }> = {};
  const add = (k: string, out: number) => { const x = kinds[k] ??= { turns: 0, out: 0 }; x.turns++; x.out += out; };
  let rejected = 0, reviewed = 0, confirmedEmpty = 0, pinThenAct = 0;
  for (let i = 0; i < e.turns.length; i++) {
    const t = e.turns[i];
    const uses = (t.response?.content ?? []).filter((b: any) => b.type === 'tool_use');
    const names: string[] = uses.map((b: any) => b.name);
    const out = t.response?.usage?.output_tokens ?? 0;
    const k = names.some(n => n === 'add_scenarios' || n === 'submit_plan') ? '계획 제출'
      : names.length && names.every(n => n === 'pin') ? 'pin만'
      : names.includes('pin') ? 'pin+행동·보기' : names.length ? '행동·보기' : '도구 없음';
    add(k, out);
    if (names.includes('pin') && names.some(n => ['click', 'fill', 'select', 'press', 'navigate'].includes(n))) pinThenAct++;
    // 다음 턴의 첫 도구 결과로 이 턴 제출의 거부·한 번 더 묻기를 안다.
    const next = e.turns[i + 1];
    if (!next || next.request.messages.length === 1) continue;
    const results = (next.request.messages.at(-1)?.content ?? []).filter((b: any) => b.type === 'tool_result');
    for (const u of uses) if (u.name === 'add_scenarios' || u.name === 'submit_plan') {
      const r = results.find((b: any) => b.tool_use_id === u.id);
      const text = r ? (typeof r.content === 'string' ? r.content : JSON.stringify(r.content)) : '';
      if (r?.is_error) rejected++;
      if (/검사를 통과해 받아 두었습니다/.test(text)) reviewed++;
    }
    if (names.includes('submit_plan') && uses.some((u: any) => u.name === 'submit_plan' && !(u.input?.scenarios ?? []).length)) confirmedEmpty++;
  }
  const total = e.turns.length, outAll = Object.values(kinds).reduce((a, x) => a + x.out, 0);
  console.log(`== ${dir.replace(/^.*runs[\\/]/, '')}: 턴 ${total}, 출력 ${outAll}`);
  for (const [k, x] of Object.entries(kinds)) console.log(`  ${k.padEnd(10)} 턴 ${x.turns} (${Math.round(x.turns / total * 100)}%) 출력 ${x.out} (${Math.round(x.out / outAll * 100)}%)`);
  console.log(`  거부된 제출 ${rejected}, 한 번 더 묻기 ${reviewed}, 시나리오 없는 submit_plan(마지막 제출·재제출 포함) ${confirmedEmpty}, pin과 행동을 한 응답에 ${pinThenAct}`);
}
