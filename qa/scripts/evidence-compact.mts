// 저장된 분류 요청(run/triage/*.json)의 증거 파일을 compactEvidence로 줄였을 때 글자가 얼마나 주는지 잰다(무료, 모델 호출 없음).
// 이전에 모델이 인용한 문장이 줄인 글자에도 보이는지(보이지 않으면 앞 파일에서 인용 가능한지)도 센다. node scripts/evidence-compact.mts <실행 폴더>
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compactEvidence } from '../src/triage.ts';

const dir = join(process.argv[2], 'run', 'triage');
let before = 0, after = 0, items = 0, quotes = 0, visible = 0;
for (const f of readdirSync(dir)) {
  const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const m = j.turns[0].request.messages[0];
  const text: string = typeof m.content === 'string' ? m.content : m.content.find((x: any) => x.type === 'text').text;
  const at = text.indexOf('\n--- ');
  if (at < 0) continue;
  const files = new Map<string, string>();
  for (const part of text.slice(at + 1).split(/\n(?=--- \S+\n)/)) {
    const nl = part.indexOf('\n');
    files.set(part.slice(4, nl), part.slice(nl + 1));
  }
  items++;
  const shown = compactEvidence(files);
  for (const [k, v] of files) { before += v.length; after += shown.get(k)!.length; }
  // 이전 분류가 인용한 문장이 줄인 글자의 어느 파일에든 그대로 보이는지
  for (const t of j.turns) for (const b of t.response?.content ?? []) if (b.type === 'tool_use') for (const q of b.input?.quotes ?? []) {
    quotes++;
    if ([...shown.values()].some(s => s.includes(q.text))) visible++;
  }
}
console.log(`증거가 있는 항목 ${items}, 증거 글자 ${before} → ${after} (${Math.round((1 - after / before) * 100)}% 줄어듦), 이전 인용 ${quotes}개 중 줄인 글자에 보이는 것 ${visible}개`);
