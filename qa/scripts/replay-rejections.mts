// 저장된 탐색 대화에서 거부된 계획 제출을 지금 코드의 autoFix·validate로 다시 검사한다(무료, 모델 호출 없음).
// 대상 고정 상태는 저장돼 있지 않으므로 제출이 쓴 대상 ID마다 가짜 고정(시작 페이지, count·items면 group)을 만든다.
// 그래서 대상 고정 오류("was not pinned", "pinned on …")는 여기서 판단하지 않고 따로 센다. 모델이 지금 안내를 따를지는 이 스크립트로 알 수 없다.
// node scripts/replay-rejections.mts <실행 폴더>...
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { autoFix, validate, type Draft, type Pinned } from '../src/plan.ts';

const PIN = /was not pinned|was pinned on|not on the start page/;
const idOf = (line: string) => line.match(/^- (S\d+(?:\.[AC]\d+[a-z]?)?)/)?.[1];

for (const dir of process.argv.slice(2)) {
  const e = JSON.parse(readFileSync(join(dir, 'explore.json'), 'utf8'));
  const tally = { rejected: 0, nowOk: 0, okIfOpenShows: 0, pinOnly: 0, other: 0, outTokens: 0, nowOkTokens: 0 };
  const left = new Map<string, number>();
  for (let i = 0; i < e.turns.length - 1; i++) {
    const t = e.turns[i], next = e.turns[i + 1];
    if (next.request.messages.length === 1) continue;
    const results = (next.request.messages.at(-1)?.content ?? []).filter((b: any) => b.type === 'tool_result');
    for (const u of (t.response?.content ?? []).filter((b: any) => b.type === 'tool_use' && /add_scenarios|submit_plan/.test(b.name))) {
      const r = results.find((b: any) => b.tool_use_id === u.id);
      if (!r?.is_error) continue;
      const text: string = typeof r.content === 'string' ? r.content : JSON.stringify(r.content);
      const at = text.indexOf('계획을 고쳐서 다시 제출하세요');
      if (at < 0) continue;
      const lines = text.slice(at).split('\n').filter(l => l.startsWith('- '));
      tally.rejected++;
      const out = t.response?.usage?.output_tokens ?? 0;
      tally.outTokens += out;
      // 지금 코드로 다시 검사
      const run = (mutate?: (d: Draft) => void) => {
        const d: Draft = JSON.parse(JSON.stringify({ scenarios: u.input.scenarios ?? [], unplanned: [], features: u.input.features ?? [] }));
        mutate?.(d);
        const pins = new Map<string, Pinned>();
        for (const s of d.scenarios) {
          const group = new Set((s.checks ?? []).filter(c => c.read === 'count' || c.read === 'items').map(c => c.target));
          for (const x of [...(s.steps ?? []), ...(s.checks ?? [])]) if (x.target && !pins.has(x.target))
            pins.set(x.target, { target: { role: 'generic', name: `^${x.target}$` }, group: group.has(x.target), url: s.start?.url ?? '' });
        }
        const origins = [...new Set(d.scenarios.map(s => { try { return new URL(s.start.url).origin; } catch { return ''; } }))];
        // 기능(F#)은 같은 대화의 앞 제출에서 선언됐을 수 있어, 이 제출만 다시 검사하면 생기는 기능 오류는 뺀다.
        try { autoFix(d, pins); return validate(d, [], pins, origins).filter(x => !/unknown requirement or feature|neither covered nor unplanned/.test(x)); } catch (err) { return [`(검사 예외) ${(err as Error).message}`]; }
      };
      const now = run();
      const still = (id: string | undefined, errs: string[]) => !id || errs.some(x => x.startsWith(`${id}:`) || x.startsWith(`${id.split('.')[0]}:`) || x.startsWith('(검사 예외)'));
      const nonPin = lines.filter(l => !PIN.test(l));
      // constraint 인용 검사는 실제 대상 이름·탐색 중 본 글자가 있어야 판단한다(가짜 고정으로는 늘 사라짐). 보수적으로 그대로 거부로 센다.
      const UNJUDGED = /constraint quote/;
      const unresolved = nonPin.filter(l => UNJUDGED.test(l) || still(idOf(l), now));
      if (!nonPin.length) { tally.pinOnly++; continue; }
      if (!unresolved.length) { tally.nowOk++; tally.nowOkTokens += out; continue; }
      // 모델이 "열면 보인다"를 action-has-effect 대신 open-shows로 쓴다면
      const opener = (d: Draft) => { for (const s of d.scenarios) for (const c of s.checks ?? []) if (c.source?.rule === 'action-has-effect' && c.read === 'visible' && c.expected === 'true') c.source.rule = 'open-shows'; };
      const withOpen = run(opener);
      if (!nonPin.filter(l => UNJUDGED.test(l) || still(idOf(l), withOpen)).length) { tally.okIfOpenShows++; continue; }
      tally.other++;
      for (const l of unresolved) {
        const k = l.replace(/S\d+(\.[AC]\d+[a-z]?)?/g, 'S#').replace(/"[^"]*"/g, '"…"').replace(/[TF]\d+/g, '#').slice(0, 90);
        left.set(k, (left.get(k) ?? 0) + 1);
      }
    }
  }
  console.log(`== ${dir.replace(/^.*runs[\\/]/, '')}`);
  console.log(`  거부된 제출 ${tally.rejected}: 지금 검증기로 통과 ${tally.nowOk}(그 응답 출력 ${tally.nowOkTokens}토큰), 모델이 open-shows를 쓰면 통과 ${tally.okIfOpenShows}, 대상 고정 오류만(ID 짐작 등, 모델 행동) ${tally.pinOnly}, 여전히 거부 ${tally.other}`);
  for (const [k, n] of [...left].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`    남는 이유 ${n}  ${k}`);
}
