// ① 탐색·계획(계획 모델) → ②③ spec 생성·실행·대조 → ④ 분류(분류 모델) → ⑤ 재현.
// API 호출은 하나의 비용 장부(--budget)를 공유하고, 구독 CLI 호출은 API 비용 0으로 기록한다.
//
//   node src/cli.ts --url <시작 URL> [--requirements <요구사항.json>] [--app <앱 설정.json>] [--budget 10] [--name maison]
import { siteStructure } from './structure.ts';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { chromium } from 'playwright';
import { explore } from './explore.ts';
import { retryFailedStart, runPlan } from './run.ts';
import { judge } from './triage.ts';
import { writeReport } from './report.ts';
import { writeHeadlines } from './headline.ts';
import { login, loginReturn, readAppConfig, type StorageState } from './login.ts';
import { resetApp, type ResetResult } from './reset.ts';
import { Budget, cliTokens, subscriptionUsage, summarizeSubscriptionUsage, type Send } from './agent.ts';
import { openaiSend } from './openai.ts';
import { cliConversation, cliSend, confirmCliSubscription } from './claude-cli.ts';
import { codexConversation, codexSend, confirmCodexSubscription } from './codex-cli.ts';
import type { Requirement } from './plan.ts';
import { emit } from './live.ts';

const QA = fileURLToPath(new URL('..', import.meta.url));
const { values: a } = parseArgs({ options: {
  // 기본 한도(설계 5장 0단계): 예산 $10 중 30%는 분류·재현 몫으로 남기고, 탐색은 40분이 지나면 새 대화를 시작하지 않는다.
  url: { type: 'string' }, requirements: { type: 'string' }, budget: { type: 'string', default: '10' }, 'explore-minutes': { type: 'string', default: '40' },
  name: { type: 'string', default: 'live' }, origins: { type: 'string' },
  // 앱 설정: 로그인 절차(비밀값은 환경 변수 이름만)와 요청하지 않을 주소
  app: { type: 'string' },
  // 모델 제공자: anthropic(기본), openai, 개발용 구독 CLI(claude-cli·codex-cli). 모델을 따로 주면 그 모델을 쓴다.
  provider: { type: 'string', default: 'anthropic' },
  'plan-model': { type: 'string' }, 'triage-model': { type: 'string' },
  'max-turns': { type: 'string', default: '40' }, 'allow-writes': { type: 'boolean', default: false },
  // 마지막 제출 전 한 번 더 보기(explore.ts reviewEarly): 일찍 끝냄, 적어 둔 다음 할 일, 깊이 검사 없는 기능. 끄려면 --no-review-early
  'review-early': { type: 'boolean', default: true },
  // 탐색·계획 effort(low·medium·high). 생략하면 medium
  'plan-effort': { type: 'string' },
  // 여러 페이지 종류가 있는 사이트: 사이트 지도 방문 한도, 탐색할 페이지 종류 수, 종류마다 대화 턴 수
  'max-pages': { type: 'string', default: '30' }, 'max-templates': { type: 'string', default: '8' }, 'turns-per-template': { type: 'string', default: '20' },
  // 같은 템플릿에서 계획을 실행할 페이지 수(대표 포함, C4)
  'pages-per-template': { type: 'string', default: '3' },
  // 동시에 여는 탐색·분류 대화 수와 동시에 실행할 시나리오 수. 순차와 판정이 같은지 확인하기 전까지 기본 1
  concurrency: { type: 'string', default: '1' }, workers: { type: 'string', default: '1' },
  // 탐색 대화 단위: template(페이지 종류마다, 기본) 또는 cluster(사이트 구조의 묶음마다, A/B 확인 전)
  sessions: { type: 'string', default: 'template' },
  // 사이트 구조 AI 검토(--triage-model로): 애매한 페이지 종류 묶기·중심 노드를 AI가 한 번 판정. A/B 확인 전까지 기본 끔
  'ai-structure': { type: 'boolean', default: false },
  // 페이지 종류마다 같은 턴 상한(--turns-per-template). 기본은 화면 규모로 나눈다(단순 10, 보통 기본값, 복잡 1.2배(기본 24)). 비교 실행용
  'fixed-turns': { type: 'boolean', default: false },
  // 저장된 결과 폴더의 계획으로 실행·판정·보고서만 다시 한다(탐색·계획 모델 호출 없음). 실행 단계가 하네스 문제로 깨졌을 때 쓴다
  resume: { type: 'string' },
  // 할 일이 남은 탐색 대화의 턴 연장, 페이지 종류마다 기본 화면 판정, 버그 후보 관찰 확인 대화. 비교 실행에서 끄려면 --no-…
  'extend-turns': { type: 'boolean', default: true }, 'auto-visual': { type: 'boolean', default: true }, 'confirm-observations': { type: 'boolean', default: true },
}, allowNegative: true });
if (!['template', 'cluster'].includes(a.sessions!)) { console.error(`--sessions는 template·cluster 중 하나: ${a.sessions}`); process.exit(2); }
if (a['plan-effort'] !== undefined && !['low', 'medium', 'high'].includes(a['plan-effort'])) {
  console.error(`--plan-effort는 low·medium·high 중 하나: ${a['plan-effort']}`);
  process.exit(2);
}
const resumed = a.resume ? resolve(a.resume) : undefined;
const prior = resumed ? JSON.parse(readFileSync(join(resumed, 'summary.json'), 'utf8')) : undefined;
if (prior) a.url ??= prior.startUrl;
if (!a.url || !(Number(a.budget) > 0)) {
  console.error('사용법: node src/cli.ts --url <시작 URL> [--requirements <요구사항.json>] [--budget <USD, 기본 10>] [--name 이름]');
  process.exit(2);
}

if (!['anthropic', 'openai', 'claude-cli', 'codex-cli'].includes(a.provider!)) { console.error(`--provider는 anthropic·openai·claude-cli·codex-cli 중 하나: ${a.provider}`); process.exit(2); }
const openai = a.provider === 'openai';
const codex = a.provider === 'codex-cli';
const agent = codex ? codexConversation : a.provider === 'claude-cli' ? cliConversation : undefined;
const subscription = !!agent;
// 같은 역할의 모델로 바꾼다: 탐색·계획(Opus ↔ GPT-6.2 Astra), 분류·재현·제목(Sonnet ↔ GPT-6.2 Sol).
a['plan-model'] ??= codex ? 'gpt-6.2-sol' : openai ? 'gpt-6.2-astra' : 'claude-opus-5-5';
a['triage-model'] ??= openai || codex ? 'gpt-6.2-sol' : 'claude-sonnet-5-5';
// 숫자 옵션은 양의 정수여야 한다(NaN이면 한도가 작동하지 않는다).
for (const k of ['max-turns', 'max-pages', 'max-templates', 'turns-per-template', 'pages-per-template', 'concurrency', 'workers', 'explore-minutes'] as const) {
  if (!Number.isInteger(Number(a[k])) || Number(a[k]) < 1) { console.error(`--${k}는 1 이상의 정수여야 한다: ${a[k]}`); process.exit(2); }
}
const create = codex ? codexSend(Number(a.concurrency)) : subscription ? cliSend(Number(a.concurrency)) : apiSend();
if (codex) await confirmCodexSubscription();
else if (subscription) await confirmCliSubscription();
// 이전 실행의 calls.json에는 provider가 없을 수 있다.
const calls: { at: string; model: string; provider?: string; cliModels?: string[]; ms: number; usage?: Anthropic.Usage; error?: string }[] = resumed ? JSON.parse(readFileSync(join(resumed, 'calls.json'), 'utf8')) : [];
const send: Send = async req => {
  const started = Date.now();
  // 진행 표시용: 모델 응답을 기다리는 중인지와 지금까지 쓴 비용을 알린다(요청·응답 내용은 보내지 않는다).
  emit({ type: 'model', state: 'start', model: req.model, spent: budget.spent, limit: budget.limitUsd });
  try {
    const res = await create(req);
    const cliModels = 'cliModels' in res && Array.isArray(res.cliModels) ? res.cliModels : undefined;
    calls.push({ at: new Date().toISOString(), model: req.model, provider: a.provider, ms: Date.now() - started, usage: res.usage, cliModels });
    emit({ type: 'model', state: 'end', model: req.model, ms: Date.now() - started });
    return res;
  } catch (e) {
    calls.push({ at: new Date().toISOString(), model: req.model, provider: a.provider, ms: Date.now() - started, error: String((e as Error).message).slice(0, 300) });
    emit({ type: 'model', state: 'error', model: req.model, error: String((e as Error).message).slice(0, 200) });
    throw e;
  }
};

const requirements: Requirement[] = a.requirements ? JSON.parse(readFileSync(a.requirements, 'utf8').replace(/^﻿/, '')) : [];  // 요구사항은 선택 입력(설계 3.3)
const app = a.app ? readAppConfig(a.app) : {};
const policy = { origins: a.origins ? a.origins.split(',') : [new URL(a.url).origin], allowWrites: a['allow-writes'], ...(app.deny ? { deny: app.deny } : {}) };
const budget = new Budget(Number(a.budget), subscription ? 'subscription' : 'api');
// 다시 실행은 앞 실행의 비용을 이어 센다(보고서의 비용이 전체 비용이 되게). 한도도 앞 실행과 합친 금액이다.
if (prior) budget.spent = Number(prior.spentUsd) || 0;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = resumed ?? join(QA, 'runs', `${a.name}-${stamp}`);
if (resumed) {
  // 앞 실행의 실행·재현 결과는 지우지 않고 옆으로 옮겨 둔다(최초 실패 보존).
  for (const d of ['run', 'run-retry', 'repro']) if (existsSync(join(out, d))) renameSync(join(out, d), join(out, `${d}-before-resume-${stamp}`));
} else {
  if (existsSync(out)) throw new Error(`이미 있음: ${out}`);
  mkdirSync(out, { recursive: true });
}
const save = (name: string, data: unknown) => writeFileSync(join(out, name), JSON.stringify(data, null, 2));
const t0 = Date.now();
const timing: Record<string, number> = {};

emit({ type: 'run', out, url: a.url, budget: budget.limitUsd, allowWrites: policy.allowWrites, models: { plan: a['plan-model'], triage: a['triage-model'] }, requirements: requirements.length, login: !!app.login, resumed: !!resumed });
// QA_CHROMIUM: 브라우저 실행 파일을 직접 지정한다(데스크톱 앱에 함께 넣은 Chromium). 없으면 Playwright가 설치한 것을 쓴다.
const browser = await chromium.launch(process.env.QA_CHROMIUM ? { executablePath: process.env.QA_CHROMIUM } : {});
let summary: Record<string, unknown> = {};
let observationReport = false;
// 로그인: 실패해도 멈추지 않고 로그인 없이 검사하며, 보고서에 "로그인 이후 기능 미검사"로 남긴다. 사유에 비밀값은 없다.
let storageState: StorageState | undefined;
// 계정 비밀값 환경 변수는 실행 프로세스에 넘기지 않는다.
const hideEnv = app.login ? [app.login.env.username, app.login.env.password] : [];
let loginStatus: { status: 'none' | 'ok' | 'failed'; reason?: string } = { status: 'none' };
// 등록된 초기화: 쓰기 허용 실행에서만 실행 전에 한 번, 재현 전에 한 번. 결과는 보고서 범위에 남긴다.
// 초기화가 서버 세션을 지울 수 있어, 로그인하는 앱이면 초기화 뒤 다시 로그인한 상태로 실행·재현한다.
const resetLog: { at: 'explore' | 'run' | 'retry' | 'repro'; ok: boolean; reason?: string }[] = [];
let resetPhase: 'explore' | 'run' | 'retry' | 'repro' = 'explore';
const reset = app.reset && policy.allowWrites ? async (): Promise<ResetResult> => {
  let r: ResetResult = await resetApp(policy, app.reset!, storageState);
  if (r.ok && app.login) {
    const again = await login(browser, policy, app.login);
    r = again.ok ? { ok: true, storageState: again.state } : { ok: false, reason: `초기화 뒤 다시 로그인 실패: ${again.reason}` };
    if (again.ok) storageState = again.state;
  }
  resetLog.push({ at: resetPhase, ok: r.ok, ...(r.ok ? {} : { reason: r.reason }) });
  return r;
} : undefined;
if (app.login) {
  emit({ type: 'phase', phase: 'login', state: 'start' });
  const r = await login(browser, policy, app.login);
  emit({ type: 'phase', phase: 'login', state: 'end', ok: r.ok, ...(r.ok ? {} : { reason: r.reason }) });
  if (r.ok) { storageState = r.state; loginStatus = { status: 'ok' }; } else loginStatus = { status: 'failed', reason: r.reason };
  console.log(`로그인: ${r.ok ? '성공' : `실패 — ${r.reason}`}`);
}
// 요약과 호출 기록 저장. 끝날 때와, 계획이 저장된 직후에 한 번 쓴다.
const persist = () => {
  save('calls.json', calls);
  save('summary.json', { startUrl: a.url, login: loginStatus, reset: { registered: !!app.reset, used: !!reset, calls: resetLog }, ...summary, timingMs: { ...timing, total: Date.now() - t0 }, ...(prior ? { resumedFrom: { timingMs: prior.timingMs, spentUsd: prior.spentUsd } } : {}), spentUsd: budget.spent, budgetUsd: budget.limitUsd,
    models: { plan: a['plan-model'], triage: a['triage-model'] }, provider: a.provider, calls: calls.length });
};
try {
  // 탐색도 실행과 같은 서버 상태(초기화 직후)에서 시작한다. 탐색이 앞선 실행·탐색이 남긴 데이터를 보고 계획하면
  // 실행 전 초기화로 그 데이터가 사라져 시작 조건이 깨진다(집터 11/28: 계정에 저장된 예산을 전제로 한 시나리오 20개 검사 실행 안 됨).
  if (reset && !resumed) {
    const r = await reset();
    console.log(`탐색 전 초기화: ${r.ok ? '확인됨' : `실패 — ${r.reason}`}`);
  }
  resetPhase = 'run';
  emit({ type: 'phase', phase: 'sitemap', out });
  const e = resumed ? { ...JSON.parse(readFileSync(join(out, 'explore.json'), 'utf8')), plan: JSON.parse(readFileSync(join(out, 'plan.json'), 'utf8')) } as Awaited<ReturnType<typeof explore>> : await explore({ browser, policy, startUrl: a.url, requirements, reviewEarly: a['review-early'], ...(a['plan-effort'] ? { effort: a['plan-effort'] as 'low' | 'medium' | 'high' } : {}), send, model: a['plan-model']!, budget, maxTurns: Number(a['max-turns']), serverReset: !!reset, observationModel: a['triage-model'], extendTurns: a['extend-turns'], autoVisual: a['auto-visual'], confirmObservations: a['confirm-observations'], agent,
    maxPages: Number(a['max-pages']), maxTemplates: Number(a['max-templates']), turnsPerTemplate: Number(a['turns-per-template']), pagesPerTemplate: Number(a['pages-per-template']), concurrency: Number(a.concurrency), sessions: a.sessions as 'template' | 'cluster', fixedTurns: a['fixed-turns'], ...(a['ai-structure'] ? { structureModel: a['triage-model'] } : {}),
    // 분류·재현·제목 몫. 30%를 남겼더니 실제 분류는 $0.09~0.35만 써(Maison·Adminator·Agora 11/14, 예산 $6) 약 $1.5가 매번 남고 탐색은 7~8종에서 멈췄다.
    // 15%(최소 $0.5)로 줄인다. 분류가 모자라면 남은 항목은 판정 못 함으로 남는다(오류가 아니다).
    ...(subscription ? {} : { keepUsd: Math.max(0.5, budget.limitUsd * 0.15) }), deadline: t0 + Number(a['explore-minutes']) * 60_000, storageState, outDir: out });
  timing.explore = Date.now() - t0;
  const observations = e.observations ?? e.plan?.observations ?? [];
  const saveExplore = () => save('explore.json', { stop: e.stop, detail: e.detail, blocked: e.blocked, violations: e.violations, sitemap: e.sitemap, conversations: e.conversations,
    complete: e.complete, exploredUrls: e.exploredUrls, turns: e.turns, observations, policy: { origins: policy.origins, allowWrites: policy.allowWrites } });
  saveExplore();
  if (e.sitemap) save('site-structure.json', siteStructure(e.sitemap, new URL(a.url).href));
  const exploreProvider = prior?.explore?.provider ?? prior?.provider ?? a.provider;
  const usageSummary = prior?.subscriptionUsage ?? (['codex-cli', 'claude-cli'].includes(exploreProvider)
    ? summarizeSubscriptionUsage(e.conversations.filter(c => c.stop !== 'not_attempted').map(c => resumed
      ? subscriptionUsage(prior?.models?.plan ?? '', cliTokens(c.usage?.tokens)) : c.usage)) : undefined);
  summary = { explore: { provider: exploreProvider, stop: e.stop, detail: e.detail, turns: e.turns.length, spentUsd: budget.spent, conversations: e.conversations,
    templates: e.sitemap?.templates.map(t => ({ key: t.key, pages: t.pages.length })), unvisited: e.sitemap?.unvisited.length },
    ...(usageSummary ? { subscriptionUsage: usageSummary } : {}) };
  observationReport = !e.plan && observations.length > 0;
  if (!e.plan && !observationReport) { emit({ type: 'stop', stop: e.stop, detail: e.detail, spentUsd: budget.spent }); throw new Error(`계획 없음: ${e.stop} ${e.detail ?? ''}`); }
  if (e.plan) {
    save('plan.json', e.plan);
    // 계획까지 끝났으면 요약을 한 번 저장해 둔다. 이 뒤에 프로세스가 끊겨도(사용자 중지·전원) --resume으로 실행부터 다시 할 수 있다.
    // 다시 실행(--resume) 중에는 쓰지 않는다: 앞 실행의 요약을 그대로 두고 끝에서 한 번에 바꾼다.
    if (!resumed) persist();
    emit({ type: 'phase', phase: 'plan', scenarios: e.plan.scenarios.map(s => `${s.id} ${s.title}`), spentUsd: budget.spent });
    // 진행 표시용 계획 요약: 시나리오 제목과 단계(대상 이름·입력값). 원본은 plan.json이다.
    { const plan = e.plan; const name = (id?: string) => { const t = id ? plan.targets[id]?.target : undefined; return t ? t.name ?? t.text ?? t.role ?? id : undefined; };
      emit({ type: 'plan', features: plan.features.length, scenarios: plan.scenarios.map(s => ({ id: s.id, title: s.title, url: s.start.url, viewport: s.viewport ?? 'desktop',
        steps: s.steps.map(st => ({ id: st.id, op: st.op, target: name(st.target), value: st.value })), checks: s.checks.map(c => c.id) })) }); }

    // 실행 전 초기화가 실패하면 시작 상태를 모른다. 실행은 하되 보고서 범위에 남기고, 재현은 판단하지 않는다(reset_failed).
    const startReset = reset ? await reset() : undefined;
    if (startReset) console.log(`초기화: ${startReset.ok ? '확인됨' : `실패 — ${startReset.reason}`}`);
    // 이동 점검: 로그인해야 열리는 페이지가 로그인 뒤 원래 자리로 돌아오는지(모델 없음). 로그인한 실행에서만, 로그인 화면은 빼고 본다.
    // 쓰기 허용 탐색이 계정 상태(비밀번호·세션)를 바꿨을 수 있어 초기화 뒤에 본다. 결과는 explore.json의 화면 점검에 더해 다시 저장한다.
    if (app.login && storageState && e.sitemap) {
      const map = e.sitemap, wall = new URL(app.login.url).pathname, errors: string[] = [];
      const pages = map.templates.filter(t => !t.anon).map(t => map.visited.find(v => t.pages.includes(v)) ?? t.pages[0]).filter(u => new URL(u).pathname !== wall);
      const back = await loginReturn(browser, policy, app.login, pages, undefined, undefined, undefined, errors);
      if (back.length) map.audit = [...map.audit ?? [], ...back];
      if (errors.length) map.auditErrors = [...map.auditErrors ?? [], ...errors];
      if (back.length || errors.length) saveExplore();
    }
    emit({ type: 'phase', phase: 'run', scenarios: e.plan.scenarios.length });
    const run = await runPlan({ plan: e.plan, policy, runDir: join(out, 'run'), workers: Number(a.workers), storageState, hideEnv });
    // 시작 조건이 실패한 시나리오는 초기화 뒤 한 번 다시 돌린다(앞 시나리오가 바꾼 서버 상태). 초기화가 등록된 쓰기 허용 실행에서만.
    resetPhase = 'retry';
    const retry = reset && startReset?.ok ? await retryFailedStart(run, { plan: e.plan, policy, runDir: join(out, 'run-retry'), reset, storageState, hideEnv, workers: Number(a.workers) }) : undefined;
    if (retry?.retried.length) console.log(`시작 조건 실패 다시 실행: ${retry.retried.length}개 중 ${retry.recovered.length}개 회복${retry.reason ? ` (${retry.reason})` : ''}`);
    timing.run = Date.now() - t0 - timing.explore;
    resetPhase = 'repro';
    emit({ type: 'phase', phase: 'judge' });
    const j = await judge({ plan: e.plan, run, send, model: a['triage-model']!, budget, reproduceDir: join(out, 'repro'), concurrency: Number(a.concurrency), storageState, hideEnv, reset, startReset });
    timing.judge = Date.now() - t0 - timing.explore - timing.run;
    emit({ type: 'phase', phase: 'verdicts', levels: j.verdicts.reduce<Record<string, number>>((n, v) => (v.system && (n[v.system.level] = (n[v.system.level] ?? 0) + 1), n), {}) });
    summary = { ...summary, run: { exitCode: run.exitCode, problems: run.problems, ...(retry?.retried.length ? { retry } : {}),
      scenarios: run.scenarios.map(s => ({ id: s.id, valid: s.valid, start: s.start, ready: s.ready, precondition: s.precondition, ...(s.retriedFrom ? { retriedFrom: s.retriedFrom } : {}), steps: s.steps.map(x => x.status), checks: s.checks.map(c => c.status) })) },
      verdicts: j.verdicts.map(v => ({ id: v.id, observed: v.observed, class: v.class, reproduction: v.reproduction, system: v.system })), requirements: j.requirements,
      system: j.system, features: j.features, questions: j.pendingQuestions, observations: e.plan.observations };
  }
} finally {
  persist();
  // 판정이나 탐색 관찰이 있으면 저장된 결과로 보고서를 만든다. node src/report.ts <폴더>로 다시 만들 수 있다.
  const hasVerdicts = existsSync(join(out, 'run', 'verdicts.json'));
  if (hasVerdicts) {
    // 발견 제목(AI): 판정은 바꾸지 않는다. 실패하면 보고서는 기대 동작 + 실제 한 줄로 만든다.
    try { await writeHeadlines({ dir: out, send, model: a['triage-model']!, budget }); } catch (e) { console.error(`발견 제목을 만들지 못함: ${(e as Error).message}`); }
    // 제목 호출까지 비용·호출 기록에 넣는다(보고서의 비용이 콘솔 비용과 같게).
    persist();
  }
  if (hasVerdicts || observationReport) {
    emit({ type: 'phase', phase: 'report', state: 'start' });
    try {
      const r = await writeReport(out, browser);
      emit({ type: 'report', html: join(out, 'report.html'), ...(r.pdf ? { pdf: r.pdf } : { error: r.pdfError }) });
      console.log(`보고서: report.json · report.html${r.pdf ? ' · report.pdf' : ` (PDF 실패: ${r.pdfError})`}`);
    } catch (e) { console.error(`보고서를 만들지 못함: ${(e as Error).message}`); }
  }
  await browser.close();
  emit({ type: 'done', out, spentUsd: budget.spent, seconds: Math.round((Date.now() - t0) / 1000) });
  console.log(`결과: ${out}`);
  console.log(`비용(토큰 기준 추정): $${budget.spent.toFixed(4)} / 한도 $${budget.limitUsd}  호출 ${calls.length}회  ${((Date.now() - t0) / 1000).toFixed(0)}초`);
}

function apiSend(): Send {
  // API 제공자만 환경 변수 또는 저장소 루트 .env에서 키를 읽는다. 값은 출력하지 않는다.
  const keyName = openai ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY';
  const apiKey = process.env[keyName] ?? readDotEnv(join(QA, '..', '.env'))[keyName];
  if (!apiKey) throw new Error(`${keyName}가 없다 (환경변수 또는 루트 .env)`);
  if (openai) return openaiSend(apiKey);
  const client = new Anthropic({ apiKey });
  return req => client.messages.create(req);
}

function readDotEnv(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return Object.fromEntries(readFileSync(path, 'utf8').split(/\r?\n/).filter(l => /^\s*[A-Z_]+=/.test(l))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
}
