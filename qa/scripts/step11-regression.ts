// 지정된 실행 복사본으로 보고서를 재생성한다. 브라우저나 모델은 사용하지 않는다.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildReport, renderHtml, type Report } from '../src/report.ts';
import { systemVerdict, type Verdict } from '../src/triage.ts';
import type { Plan } from '../src/plan.ts';
import type { RunResult } from '../src/run.ts';

const dir = process.argv[2] && resolve(process.argv[2]);
if (!dir) throw new Error('사용법: node qa/scripts/step11-regression.ts <저장 실행 복사본 부모 폴더>');
const json = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8'));
const headings = ['실행', '수정할 버그', '이상 징후 검토', '같은 조건에서 재검사', '업무 규칙 확인', '검사 미완료', '통과', '자동 승격'];
const row = (values: unknown[]) => `| ${values.map(x => String(x ?? '').replaceAll('|', String.fromCharCode(92) + '|').replace(/[\r\n]+/g, ' ')).join(' | ')} |`;
const summary = [row(headings), row(headings.map(() => '---'))];
for (const entry of readdirSync(dir, { withFileTypes: true })) {
  if (!entry.isDirectory() || !existsSync(join(dir, entry.name, 'plan.json'))) continue;
  const run = join(dir, entry.name);
  const report = buildReport(run);
  const originalPath = join(run, 'report.json');
  const baseline = join(run, 'report.before-step11.json');
  if (existsSync(originalPath) && !existsSync(baseline)) writeFileSync(baseline, readFileSync(originalPath));
  const oldReport = json<Partial<Report>>(baseline);
  const plan = json<Plan>(join(run, 'plan.json'));
  const results = new Map(json<RunResult>(join(run, 'run', 'results.json')).scenarios.map(s => [s.id, s]));
  const verdicts = json<{ verdicts: Verdict[] }>(join(run, 'run', report.run.verdicts.file)).verdicts;
  const items = new Map([...report.bugs, ...report.hold, ...report.incomplete.items, ...report.visual].map(x => [x.id, x]));
  const lines = [row(['ID', '이전 등급', '새 등급', '사유', '증거']), row(['---', '---', '---', '---', '---'])];
  for (const v of verdicts) {
    if (plan.scenarios.find(s => s.id === v.scenario)?.checks.some(c => c.id === v.id && c.op === 'record')) continue;
    const item = items.get(v.id);
    const next = item ?? (v.system ? systemVerdict(plan, v, results.get(v.scenario)) : { level: 'check_incomplete', reason: '판정 없음' });
    const evidence = [...item?.evidence ?? [], ...item?.reproduction?.evidence ?? []];
    lines.push(row([v.id, v.system?.level ?? '판정 없음', next.level, next.reason, evidence.join(', ')]));
  }
  for (const x of report.bugs.filter(b => b.audit)) lines.push(row([x.id, oldReport.uiDefects?.some(a => a.kind === x.audit!.kind &&
    a.target === x.audit!.target && a.page === x.page && a.viewport === x.audit!.viewport) ? '확정 화면 점검' : '저장된 점검 기록',
    x.level, x.reason, x.page]));
  for (const x of report.observations.filter(o => o.held || o.outcome)) lines.push(row([x.observationId ?? x.page, '탐색 후보',
    x.outcome?.level, `${x.note} · ${x.outcome?.reason}`, x.evidence?.shot ?? x.evidence?.quote]));
  const promoted = report.observations.filter(o => o.outcome?.level === 'confirmed_bug').length;
  if (promoted) throw new Error(`${entry.name}: 11단계 이전 저장본에서 관찰 ${promoted}건이 자동 승격됨`);
  writeFileSync(join(run, 'report.json'), JSON.stringify(report, null, 2));
  writeFileSync(join(run, 'report.html'), renderHtml(report, run));
  writeFileSync(join(run, 'step11-transitions.md'), lines.join('\n') + '\n');
  summary.push(row([entry.name, ...Object.values(report.levels), promoted]));
}
writeFileSync(join(dir, 'step11-summary.md'), summary.join('\n') + '\n');
console.log(summary.join('\n'));
