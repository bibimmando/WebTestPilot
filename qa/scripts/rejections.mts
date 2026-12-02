// 저장된 탐색 대화(explore.json turns)에서 계획 제출 거부 문구를 모아 종류별로 센다(무료). node scripts/rejections.mts <실행 폴더>...
// 같은 대화의 마지막 요청에 앞 턴이 모두 들어 있으므로, 대화의 마지막 턴만 읽는다(첫 메시지 하나짜리 요청이 새 대화의 시작).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

for (const dir of process.argv.slice(2)) {
  const e = JSON.parse(readFileSync(join(dir, 'explore.json'), 'utf8'));
  const convs: any[][] = [];
  for (const t of e.turns) { if (t.request.messages.length === 1) convs.push([]); convs.at(-1)!.push(t); }
  const kinds = new Map<string, { n: number; eg: string }>();
  let calls = 0, rejected = 0, outTok = 0, rejOutTok = 0;
  for (const c of convs) {
    const last = c.at(-1);
    const msgs = [...last.request.messages, { role: 'assistant', content: last.response?.content ?? [] }];
    const names = new Map<string, string>();
    for (const m of msgs) if (m.role === 'assistant' && Array.isArray(m.content)) for (const b of m.content) if (b.type === 'tool_use') names.set(b.id, b.name);
    for (const m of msgs) if (m.role === 'user' && Array.isArray(m.content)) for (const b of m.content) {
      if (b.type !== 'tool_result' || !/add_scenarios|submit_plan/.test(names.get(b.tool_use_id) ?? '')) continue;
      calls++;
      if (!b.is_error) continue;
      rejected++;
      const text = typeof b.content === 'string' ? b.content : JSON.stringify(b.content);
      for (const line of text.split('\n').filter((l: string) => l.startsWith('- '))) {
        // ID·인용·숫자를 지워 같은 종류끼리 묶는다.
        const key = line.replace(/S\d+(\.[AC]\d+)?/g, 'S#').replace(/[TFRQ]\d+/g, '#').replace(/"[^"]*"/g, '"…"').replace(/\d+/g, 'N').slice(0, 110);
        const k = kinds.get(key) ?? { n: 0, eg: line.slice(0, 220) };
        k.n++; kinds.set(key, k);
      }
    }
    // 제출 턴의 출력 토큰(거부된 제출을 낸 응답 포함)
    for (const t of c) {
      const uses = (t.response?.content ?? []).filter((b: any) => b.type === 'tool_use').map((b: any) => b.name);
      const o = t.response?.usage?.output_tokens ?? 0;
      outTok += o;
      if (uses.some((n: string) => /add_scenarios|submit_plan/.test(n))) rejOutTok += o;
    }
  }
  console.log(`== ${dir.replace(/^.*runs[\\/]/, '')}: 대화 ${convs.length}, 제출 ${calls}, 거부 ${rejected}, 제출 응답 출력 ${rejOutTok}/${outTok} 토큰`);
  for (const [k, v] of [...kinds].sort((a, b) => b[1].n - a[1].n).slice(0, 25)) console.log(`${String(v.n).padStart(4)}  ${k}\n        예: ${v.eg}`);
}
