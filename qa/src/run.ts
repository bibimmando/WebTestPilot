// ③ 실행. 새 실행 폴더에 입력을 고정(복사·해시)하고, plan에서 만든 spec을 playwright test로 돌린 뒤 ledger를 plan과 대조한다.
// 실행 폴더는 덮어쓰지 않는다. AI는 이 단계에 없다.
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Policy } from './browser.ts';
import type { StorageState } from './login.ts';
import { validate, type Plan } from './plan.ts';
import { specs } from './generate.ts';
import { reconcile, type Entry, type Reconciled, type ScenarioResult } from './reconcile.ts';

const SRC = dirname(fileURLToPath(import.meta.url));
const PLAYWRIGHT_CLI = join(dirname(createRequire(import.meta.url).resolve('@playwright/test/package.json')), 'cli.js');

export type RunResult = Reconciled & { runDir: string; exitCode: number | null };

/** runDir는 qa 폴더 안이어야 한다 (spec이 qa의 ESM·TypeScript 설정과 의존성을 쓴다). */
/** only를 주면 그 시나리오만 실행한다 (재현용). 대조는 전체 plan으로 하므로 나머지는 not_run이다. */
/** workers: 동시에 실행할 시나리오 수(기본 1). 시나리오 하나의 단계는 늘 한 워커에서 차례로 돈다. */
/** storageState: 로그인 상태. 실행 폴더가 아니라 임시 폴더에 두고 실행이 끝나면 지운다(세션 쿠키는 비밀값이다). */
/** hideEnv: 실행 프로세스에 넘기지 않을 환경 변수 이름(앱 설정의 계정 비밀값 변수 등). */
export async function runPlan(o: { plan: Plan; policy: Policy; runDir: string; timeoutMs?: number; only?: string[]; workers?: number; storageState?: StorageState; hideEnv?: string[] }): Promise<RunResult> {
  // 실행 프로세스는 실행 폴더에서 돌므로 상대 경로면 폴더 경로가 두 번 붙는다. 처음에 절대 경로로 고정한다.
  o = { ...o, runDir: resolve(o.runDir) };
  if (existsSync(o.runDir)) throw new Error(`실행 폴더가 이미 있음 (덮어쓰지 않음): ${o.runDir}`);
  const errors = validate(o.plan, o.plan.requirements, new Map(Object.entries(o.plan.targets)), o.policy.origins, undefined, new Set(o.plan.startVerified ?? []));
  if (errors.length) throw new Error(`plan이 계약을 통과하지 못함:\n- ${errors.join('\n- ')}`);
  mkdirSync(join(o.runDir, 'specs'), { recursive: true });
  mkdirSync(join(o.runDir, 'src'));

  // 실행과 대조는 모두 이 시점에 직렬화한 사본만 쓴다. 호출자가 나중에 plan을 바꿔도 판정 기준은 바뀌지 않는다.
  const timeoutMs = o.timeoutMs ?? 5000;
  // 쓰기 허용 실행은 시나리오끼리 서버 상태(같은 계정의 글·장바구니)를 공유하므로 동시에 돌리지 않는다.
  const workers = o.policy.allowWrites ? 1 : Math.max(1, o.workers ?? 1);
  const files: Record<string, string> = {
    'plan.json': JSON.stringify(o.plan, null, 2),
    'policy.json': JSON.stringify(o.policy, null, 2),
    'playwright.config.mjs': config(workers),
  };
  // 실행 헬퍼도 복사해서 그 사본을 실행한다. manifest의 해시가 실제로 실행된 코드의 해시가 된다.
  for (const f of RUNTIME_SOURCES) files[`src/${f}`] = readFileSync(join(SRC, f), 'utf8');
  const selected = o.only ? { ...o.plan, scenarios: o.plan.scenarios.filter(s => o.only!.includes(s.id)) } : o.plan;
  for (const [name, code] of Object.entries(specs(selected, '../src/fixture.ts'))) files[`specs/${name}`] = code;
  for (const [name, text] of Object.entries(files)) writeFileSync(join(o.runDir, name), text);
  const frozen: Plan = JSON.parse(files['plan.json']);

  const manifest = {
    files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, sha256(v)])),
    timeoutMs, workers, loggedIn: !!o.storageState, node: process.version,
    playwright: JSON.parse(readFileSync(join(dirname(PLAYWRIGHT_CLI), 'package.json'), 'utf8')).version,
  };
  writeFileSync(join(o.runDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  // 비동기로 실행한다. 같은 프로세스가 대상 서버를 띄운 경우 동기 실행은 그 서버를 막아 교착된다.
  const stateDir = o.storageState ? mkdtempSync(join(tmpdir(), 'qa-state-')) : undefined;
  if (stateDir) writeFileSync(join(stateDir, 'state.json'), JSON.stringify(o.storageState));
  const exitCode = await new Promise<number | null>(resolve => {
    const child = spawn(process.execPath, [PLAYWRIGHT_CLI, 'test', '-c', 'playwright.config.mjs'], {
      cwd: o.runDir, env: { ...childEnv(o.hideEnv), QA_RUN_DIR: o.runDir, QA_TIMEOUT_MS: String(timeoutMs), ...(stateDir ? { QA_STORAGE_STATE: join(stateDir, 'state.json') } : {}) },
    });
    let output = '';
    // GUI 진행 이벤트(live.ts, QA_EVENTS=1일 때만 나옴)는 로그에 넣지 않고(화면 프레임이 크다) 이 프로세스의 표준 출력으로 넘긴다.
    let pending = '';
    child.stdout.on('data', d => {
      pending += d;
      const lines = pending.split('\n'); pending = lines.pop()!;
      for (const l of lines) if (l.startsWith('@qa ')) process.stdout.write(l + '\n'); else output += l + '\n';
    });
    child.stdout.on('end', () => { output += pending; });
    child.stderr.on('data', d => { output += d; });
    child.on('error', e => { output += `\n${e}`; });
    // 실행 전체 시간 한도: 시나리오마다 Playwright 한도(120초)보다 넉넉한 150초를 워커 수로 나눈 만큼 + 120초. 넘으면 멈추고 그때까지의 기록만 대조한다.
    // 한도가 없으면 브라우저 종료·trace 저장 같은 테스트 밖 단계가 멈출 때 실행 전체가 끝나지 않았다(12/1 전체 테스트 중 한 실행이 50분 멈춤).
    const limitMs = (Math.ceil(selected.scenarios.length / workers) * 150 + 120) * 1000;
    const timer = setTimeout(() => { output += `\n실행 시간 한도 ${limitMs / 1000}초를 넘어 Playwright를 멈춤(그때까지의 기록만 대조)\n`; child.kill(); }, limitMs);
    child.on('close', code => { clearTimeout(timer); writeFileSync(join(o.runDir, 'playwright.log'), output); resolve(code); });
  }).finally(() => { if (stateDir) rmSync(stateDir, { recursive: true, force: true }); });

  // 깨진 줄은 건너뛰고 문제로 남긴다. 그 앞뒤의 유효한 기록은 보존한다.
  const ledgerPath = join(o.runDir, 'ledger.jsonl');
  const broken: string[] = [];
  const entries: Entry[] = (existsSync(ledgerPath) ? readFileSync(ledgerPath, 'utf8').split('\n') : []).flatMap((l, i) => {
    if (!l.trim()) return [];
    try { return [JSON.parse(l)]; } catch { broken.push(`ledger ${i + 1}번째 줄을 읽을 수 없음`); return []; }
  });
  const reconciled = reconcile(frozen, entries);
  const result = { ...reconciled, problems: [...broken, ...reconciled.problems], runDir: o.runDir, exitCode };
  writeFileSync(join(o.runDir, 'results.json'), JSON.stringify(result, null, 2));
  return result;
}

/**
 * 시작 조건이 실패한 시나리오를 등록된 초기화 뒤 한 번 다시 돌려, 시작 조건이 맞으면 그 결과로 바꾼다(모델 없음).
 * 쓰기 허용 실행은 시나리오끼리 서버 상태를 공유해 앞 시나리오가 읽음·삭제한 상태로 뒤 시나리오가 시작한다(집터 11/17: 시작 조건 실패 5→10).
 * 다시 돌려도 실패하면 첫 결과를 그대로 둔다. 바꾼 결과의 증거 경로는 다시 돌린 폴더를 가리키게 바꾼다.
 * shortcut: run.requirements(요구사항별 검사 수)는 첫 실행 기준 그대로다. 요구사항을 준 실행에서 다시 돌린 시나리오가 생기면 다시 세야 한다.
 */
export async function retryFailedStart(run: RunResult, o: { plan: Plan; policy: Policy; runDir: string; reset: () => Promise<{ ok: boolean; reason?: string; storageState?: StorageState }>;
  storageState?: StorageState; hideEnv?: string[]; workers?: number }): Promise<{ retried: string[]; recovered: string[]; reason?: string }> {
  const ids = run.scenarios.filter(s => s.precondition === 'failed').map(s => s.id);
  if (!ids.length) return { retried: [], recovered: [] };
  const r = await o.reset();
  if (!r.ok) return { retried: [], recovered: [], reason: `초기화 실패: ${r.reason ?? '?'}` };
  const again = await runPlan({ plan: o.plan, policy: o.policy, runDir: o.runDir, only: ids, workers: o.workers, storageState: r.storageState ?? o.storageState, hideEnv: o.hideEnv });
  const rel = relative(run.runDir, resolve(o.runDir)).split(sep).join('/');
  const moved = (p: string) => `${rel}/${p}`;
  const recovered: string[] = [];
  for (const id of ids) {
    const s = again.scenarios.find(x => x.id === id);
    if (!s || s.precondition === 'failed' || s.start !== 'ok') continue;
    const fixed: ScenarioResult = { ...s, retriedFrom: rel, ...(s.startEvidence ? { startEvidence: s.startEvidence.map(moved) } : {}),
      steps: s.steps.map(x => ({ ...x, ...(x.evidence ? { evidence: x.evidence.map(moved) } : {}), ...(x.before ? { before: x.before.map(moved) } : {}) })),
      checks: s.checks.map(x => ({ ...x, ...(x.evidence ? { evidence: x.evidence.map(moved) } : {}),
        ...(x.visual ? { visual: { ...x.visual, image: moved(x.visual.image), geometry: x.visual.geometry && moved(x.visual.geometry) } } : {}) })) };
    run.scenarios[run.scenarios.findIndex(x => x.id === id)] = fixed;
    recovered.push(id);
  }
  writeFileSync(join(run.runDir, 'results.json'), JSON.stringify(run, null, 2));
  return { retried: ids, recovered };
}

const RUNTIME_SOURCES = ['fixture.ts', 'browser.ts', 'plan.ts', 'rules.ts', 'live.ts', 'values.ts', 'screenshot.ts', 'geometry.ts'];
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** 실행 코드에 키·토큰을 넘기지 않는다. */
export function childEnv(hide: string[] = []): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !hide.includes(k) && !/KEY|TOKEN|SECRET|PASS|PWD|CREDENTIAL|AUTH|COOKIE|SESSION|ANTHROPIC|OPENAI/i.test(k)));
}

// 시나리오(spec 파일)마다 워커 하나, 재시도 없이. trace·screenshot은 항상 남긴다 (실패 분류의 증거).
const config = (workers: number) => `export default {
  testDir: 'specs',
  outputDir: 'artifacts',
  workers: ${workers},
  retries: 0,
  timeout: 120000,
  reporter: [['json', { outputFile: 'report.json' }]],
  // 로그인 상태는 실행마다 임시 파일로 받는다(설정 파일 자체는 같아 실행 코드 해시가 바뀌지 않는다).
  // 로그인 실행에서는 trace·자동 스크린샷을 끈다. 인증된 화면의 DOM·요청(쿠키 헤더)이 가리지 않은 채 남기 때문이다. 증거는 fixture가 가려서 찍는다.
  use: { trace: process.env.QA_STORAGE_STATE ? 'off' : 'on', screenshot: process.env.QA_STORAGE_STATE ? 'off' : 'on', serviceWorkers: 'block', headless: true, storageState: process.env.QA_STORAGE_STATE || undefined,
    // QA_CHROMIUM: 브라우저 실행 파일을 직접 지정한다(데스크톱 앱에 함께 넣은 Chromium). 없으면 Playwright가 설치한 것을 쓴다.
    launchOptions: process.env.QA_CHROMIUM ? { executablePath: process.env.QA_CHROMIUM } : {} },
};
`;
