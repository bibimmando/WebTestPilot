// 실행마다 탐색→실행→판정→보고 단계별로 무엇이 새는지 센다(비용 0). node scripts/funnel.mts <폴더>...
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
for (const dir of process.argv.slice(2)) {
  if (!existsSync(join(dir, 'summary.json'))) continue;
  const s = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
  const r = existsSync(join(dir, 'report.json')) ? JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')) : {};
  const v = s.verdicts ?? [];
  const cls: Record<string, number> = {};
  for (const x of v) cls[x.class] = (cls[x.class] ?? 0) + 1;
  const mism = v.filter((x: any) => x.observed === 'mismatch');
  const mcls: Record<string, number> = {};
  for (const x of mism) mcls[`${x.class}/${x.system?.level}`] = (mcls[`${x.class}/${x.system?.level}`] ?? 0) + 1;
  const reasons: Record<string, number> = {};
  if (existsSync(join(dir, 'run', 'ledger.jsonl'))) for (const l of readFileSync(join(dir, 'run', 'ledger.jsonl'), 'utf8').trim().split('\n')) {
    const x = JSON.parse(l);
    if (x.status === 'unresolved' || x.status === 'not_executed') { const k = String(x.reason ?? '').replace(/[0-9]+/g, '#').slice(0, 40); reasons[k] = (reasons[k] ?? 0) + 1; }
  }
  const sc = s.run?.scenarios ?? [];
  console.log(`== ${dir.replace(/^.*runs[\\/]/, '')}  $${s.spentUsd?.toFixed(2)} 로그인 ${s.login?.status ?? '-'}`);
  console.log(`  탐색 대화 ${s.explore?.conversations?.length} 행동 ${s.explore?.turns} | 시나리오 ${sc.length} 검사 ${v.length} | 관찰 ${r.observations?.length ?? '-'} 미계획 ${s.features?.filter((f: any) => f.plan === 'unplanned').length}`);
  console.log(`  검사 분류 ${JSON.stringify(cls)}`);
  console.log(`  불일치 ${mism.length} → ${JSON.stringify(mcls)}`);
  console.log(`  보고 버그 ${r.bugs?.length ?? '-'} 화면 ${r.visual?.length ?? '-'} 보류 ${r.hold?.length ?? '-'}`);
  console.log(`  못 읽음·미실행 이유 ${JSON.stringify(reasons)}`);
}
