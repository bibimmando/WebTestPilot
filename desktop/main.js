// WebTestPilot 데스크톱 앱의 메인 프로세스.
// 하는 일: ① 창 ② 설정·API 키 보관 ③ 요청 문장 해석 ④ qa 엔진(node qa/src/cli.ts) 실행·중지 ⑤ 엔진의 진행 이벤트(표준 출력의 @qa 줄)를 받아 화면에 전달 ⑥ 검사 기록·보고서 열기.
// 검사 로직은 여기 없다. 판정·보고서는 모두 qa/ 엔진이 만든다.
'use strict';
const { app, BrowserWindow, Menu, ipcMain, dialog, shell, safeStorage, protocol, net, screen, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { Readable } = require('node:stream');
const fsp = fs.promises;
const { spawn, execFile } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const WIN = process.platform === 'win32';
const PACKAGED = app.isPackaged;
const API_BASE = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, '');
// concurrency: 동시에 여는 탐색·분류 대화 수. 1이면 페이지 종류를 하나씩 차례로 탐색해 오래 걸린다(집터 8종류 50분, 11/28 팀원 실행).
const DEFAULTS = { budget: 10, maxPages: 30, maxTemplates: 8, exploreMinutes: 40, concurrency: 2, planModel: 'claude-opus-5-5', triageModel: 'claude-sonnet-5-5',
  // 실행 화면 녹화: 검사할 때마다 이 앱 창을 영상으로 남긴다(결과 폴더의 recording.webm). 초당 장수는 8(가볍게)·15(부드럽게).
  record: true, recordFps: 8 };

protocol.registerSchemesAsPrivileged([{ scheme: 'wtp', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

/** @type {BrowserWindow | undefined} */
let win;
const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };

// ───────────────────────── 경로
// 개발 실행: 저장소의 qa/를 그대로 쓴다. 설치본: resources/engine을 사용자 폴더로 복사해 쓴다(실행 결과를 쓸 수 있는 곳이어야 하고,
// 실행 폴더는 qa 폴더 안이어야 spec이 의존성을 찾는다).
function paths() {
  if (!PACKAGED) {
    const root = path.join(__dirname, '..');
    return { root, qa: path.join(root, 'qa'), node: process.env.WTP_NODE || 'node', chromium: process.env.QA_CHROMIUM || undefined };
  }
  const res = process.resourcesPath;
  const root = path.join(app.getPath('userData'), 'engine');
  return { root, qa: path.join(root, 'qa'), res, node: path.join(res, 'runtime', WIN ? 'node.exe' : 'node'),
    chromium: path.join(res, 'chromium', WIN ? path.join('chrome-win64', 'chrome.exe') : path.join('chrome-linux64', 'chrome')) };
}
const runsDir = () => path.join(paths().qa, 'runs');

/**
 * 설치본 첫 실행(또는 버전이 바뀐 뒤): resources/engine.tgz를 사용자 폴더에 푼다. 이전 실행 결과(qa/runs/)는 건드리지 않는다.
 * 창을 띄우는 일과 따로 돈다. 화면은 이 작업을 기다리지 않고(기다리게 했더니 푸는 동안 입력창도 클릭도 없는 빈 화면이었다),
 * 진행 상태를 시작 화면과 홈에 보여 준다. 검사 시작(run:start)만 끝나기를 기다린다.
 */
let engineState = { state: 'checking' };
function setEngine(next) {
  engineState = next;
  send('engine', next);
  if (splash && !splash.isDestroyed()) splash.webContents.send('splash', next);
  maybeReveal();
}
let enginePromise;
function ensureEngine() {
  enginePromise ??= (async () => {
    const p = paths();
    if (!PACKAGED) {
      const ok = fs.existsSync(path.join(p.qa, 'src', 'cli.ts'));
      setEngine(ok ? { state: 'ready' } : { state: 'failed', error: 'qa/src/cli.ts 없음' });
      return { ok };
    }
    const stamp = path.join(p.root, '.version');
    const want = fs.readFileSync(path.join(p.res, 'engine.version'), 'utf8').trim();
    if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8').trim() === want) { setEngine({ state: 'ready' }); return { ok: true }; }
    let total = 0;
    try { total = Number(fs.readFileSync(path.join(p.res, 'engine.count'), 'utf8')) || 0; } catch { /* 진행률 없이 푼다 */ }
    setEngine({ state: 'installing', done: 0, total });
    await fsp.mkdir(p.root, { recursive: true });
    await fsp.rm(stamp, { force: true });
    for (const d of ['node_modules', path.join('qa', 'node_modules'), path.join('qa', 'src'), path.join('qa', 'prompts')])
      await fsp.rm(path.join(p.root, d), { recursive: true, force: true });
    let done = 0, last = 0;
    await require('tar').x({ file: path.join(p.res, 'engine.tgz'), cwd: p.root,
      onReadEntry: () => { done++; if (Date.now() - last > 150) { last = Date.now(); setEngine({ state: 'installing', done, total }); } } });
    await fsp.writeFile(stamp, want);
    setEngine({ state: 'ready' });
    return { ok: true };
  })().catch(e => {
    enginePromise = undefined;
    const error = String(e.message ?? e);
    log(`엔진 준비 실패: ${e.stack ?? error}`);
    setEngine({ state: 'failed', error });
    return { ok: false, error };
  });
  return enginePromise;
}
ipcMain.handle('engine:get', () => engineState);

/** 문제가 생겼을 때 볼 수 있게 사용자 폴더에 남기는 기록(main.log). 키·계정 값은 쓰지 않는다. */
function log(line) {
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'main.log'), `${new Date().toISOString()} ${line}\n`); } catch { /* 기록 실패는 무시 */ }
}
process.on('uncaughtException', e => log(`uncaughtException: ${e.stack ?? e}`));
process.on('unhandledRejection', e => log(`unhandledRejection: ${e?.stack ?? e}`));

/**
 * 고를 수 있는 모델: 엔진의 가격표(qa/src/agent.ts의 PRICES)에 있는 모델. 엔진은 가격을 모르는 모델의 호출을 보내지 않으므로
 * (예산을 계산할 수 없다) 목록을 앱에 따로 적지 않고 엔진에서 읽는다. 가격 단위는 100만 토큰당 USD.
 */
function engineModels() {
  try {
    const src = fs.readFileSync(path.join(paths().qa, 'src', 'agent.ts'), 'utf8');
    const block = src.slice(src.indexOf('export const PRICES'), src.indexOf('};', src.indexOf('export const PRICES')));
    // 가격표에는 다른 제공자(OpenAI) 모델도 있다. 이 앱은 Claude API 키만 받으므로 Claude 모델만 보인다(다른 모델은 --provider와 그쪽 키가 필요하다).
    const found = [...block.matchAll(/^\s*'([\w.-]+)':\s*\{\s*input:\s*([\d.]+),\s*output:\s*([\d.]+)/gm)].map(m => ({ id: m[1], input: Number(m[2]), output: Number(m[3]) }))
      .filter(m => m.id.startsWith('claude-'));
    if (found.length) return found;
  } catch { /* 엔진을 아직 풀지 않았거나 형식이 바뀜 */ }
  return [...new Set([settings.planModel, settings.triageModel, DEFAULTS.planModel, DEFAULTS.triageModel])].map(id => ({ id }));
}
ipcMain.handle('models:list', () => engineModels());

// ───────────────────────── 설정·API 키
// 키는 OS 보안 저장소(Windows DPAPI)로 암호화해 사용자 폴더에 둔다. 화면(렌더러)에는 끝 4자리만 보낸다. 실행 파일에는 어떤 키도 들어 있지 않다.
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settings = { ...DEFAULTS };
let sessionKey;
function loadSettings() {
  try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; } catch { settings = { ...DEFAULTS }; }
}
function saveSettings() {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
}
function apiKey() {
  if (sessionKey) return { key: sessionKey, source: 'session' };
  if (settings.key && safeStorage.isEncryptionAvailable()) {
    try { return { key: safeStorage.decryptString(Buffer.from(settings.key, 'base64')), source: 'stored' }; } catch { /* 다른 계정에서 만든 값 등 */ }
  }
  if (process.env.ANTHROPIC_API_KEY) return { key: process.env.ANTHROPIC_API_KEY, source: 'env' };
  return { key: undefined, source: 'none' };
}
function publicSettings() {
  const k = apiKey();
  return { hasKey: !!k.key, keySource: k.source, keyHint: k.key ? `…${k.key.slice(-4)}` : '', canPersistKey: safeStorage.isEncryptionAvailable(),
    budget: settings.budget, maxPages: settings.maxPages, maxTemplates: settings.maxTemplates, exploreMinutes: settings.exploreMinutes, concurrency: settings.concurrency, planModel: settings.planModel, triageModel: settings.triageModel,
    record: settings.record !== false, recordFps: settings.recordFps === 15 ? 15 : 8 };
}
ipcMain.handle('settings:get', () => publicSettings());
ipcMain.handle('settings:save', (_e, patch = {}) => {
  if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
    const key = patch.apiKey.trim();
    if (safeStorage.isEncryptionAvailable()) { settings.key = safeStorage.encryptString(key).toString('base64'); sessionKey = undefined; } else sessionKey = key;
  }
  if (patch.clearKey) { delete settings.key; sessionKey = undefined; }
  for (const k of ['budget']) if (Number(patch[k]) > 0) settings[k] = Number(patch[k]);
  // 엔진은 이 값들을 1 이상의 정수로만 받는다.
  for (const k of ['maxPages', 'maxTemplates', 'exploreMinutes']) if (Number(patch[k]) >= 1) settings[k] = Math.round(Number(patch[k]));
  if (Number(patch.concurrency) >= 1 && Number(patch.concurrency) <= 4) settings.concurrency = Math.round(Number(patch.concurrency));
  for (const k of ['planModel', 'triageModel']) if (typeof patch[k] === 'string' && /^[\w.-]+$/.test(patch[k].trim())) settings[k] = patch[k].trim();
  if (typeof patch.record === 'boolean') settings.record = patch.record;
  if ([8, 15].includes(Number(patch.recordFps))) settings.recordFps = Number(patch.recordFps);
  saveSettings();
  return publicSettings();
});

// ───────────────────────── 첨부 파일(앱 설정·요구사항·.env)
// 내용은 메인 프로세스에만 둔다. 화면에는 종류와 이름만 보낸다(.env의 값은 보내지 않는다).
const attachments = new Map();
let attachSeq = 0;
function classify(file) {
  const name = path.basename(file);
  let text;
  try { text = fs.readFileSync(file, 'utf8').replace(/^﻿/, ''); } catch (e) { return { kind: 'unknown', name, detail: `읽을 수 없음: ${e.message}` }; }
  try {
    const j = JSON.parse(text);
    if (Array.isArray(j) && j.every(r => r && typeof r.text === 'string'))
      return { kind: 'requirements', name, detail: `요구사항 ${j.length}개`, requirements: j.map(r => String(r.text)) };
    if (j && typeof j === 'object' && (j.login || j.deny || j.reset))
      return { kind: 'app', name, file, detail: [j.login ? '로그인 절차' : '', j.deny ? `금지 주소 ${j.deny.length}개` : '', j.reset ? '초기화' : ''].filter(Boolean).join(' · '),
        loginEnv: j.login?.env ? [j.login.env.username, j.login.env.password] : [], hasReset: !!j.reset };
    return { kind: 'unknown', name, detail: '알 수 없는 JSON(앱 설정 또는 요구사항 배열이 아님)' };
  } catch { /* JSON이 아님 */ }
  const env = Object.fromEntries(text.split(/\r?\n/).filter(l => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=/.test(l)).map(l => {
    const i = l.indexOf('=');
    return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
  }));
  if (Object.keys(env).length) return { kind: 'env', name, detail: `변수 ${Object.keys(env).length}개(값은 표시하지 않음)`, env, envNames: Object.keys(env) };
  return { kind: 'unknown', name, detail: '알 수 없는 형식' };
}
ipcMain.handle('files:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: '앱 설정(app.json) · 요구사항(JSON) · .env 선택', properties: ['openFile', 'multiSelections', 'showHiddenFiles'] });
  if (r.canceled) return [];
  return r.filePaths.map(f => {
    const a = { id: `a${++attachSeq}`, ...classify(f) };
    attachments.set(a.id, a);
    const { env, file, ...shown } = a;
    return shown;
  });
});

// ───────────────────────── 요청 문장 해석
// 분류 모델로 문장에서 설정을 뽑는다(호출 1회). 실패하면 문장에서 URL만 직접 읽는다. 뽑은 설정은 사용자가 확인·수정한 뒤에만 실행에 쓴다.
const PARSE_TOOL = {
  name: 'set_test_config',
  description: '사용자의 요청에서 웹 테스트 실행 설정을 뽑아 제출한다.',
  input_schema: { type: 'object', required: ['url', 'requirements', 'focus', 'login', 'allow_writes'], properties: {
    url: { type: 'string', description: '검사할 시작 URL. 문장에 없으면 빈 문자열' },
    requirements: { type: 'array', items: { type: 'string' }, description: '사용자가 직접 말한, 화면에서 확인할 수 있는 구체적인 기대 동작만(예: "담기를 누르면 장바구니 개수가 1 늘어난다"). 없으면 빈 배열. 지어내지 않는다' },
    focus: { type: 'string', description: '"회원가입·로그인 흐름 중심"처럼 범위·중점을 말한 부분을 한 줄로. 없으면 빈 문자열' },
    login: { type: 'boolean', description: '테스트 계정으로 로그인해서 검사하라고 했는가' },
    allow_writes: { type: 'boolean', description: '서버에 저장되는 요청(가입·주문 등)을 허용하라고 명시했는가' },
    budget_usd: { type: 'number', description: '예산 한도를 말했으면 그 값(USD)' },
  } },
};
function parseLocally(text) {
  const url = (text.match(/https?:\/\/[^\s"'<>)]+/) || text.match(/\b(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|[a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d+)?(?:\/[^\s"'<>)]*)?/i) || [''])[0];
  const budget = text.match(/\$\s*(\d+(?:\.\d+)?)/) || text.match(/(\d+(?:\.\d+)?)\s*(?:달러|불)\b/);
  return { url: url && !/^https?:/.test(url) ? `http://${url}` : url, requirements: [], focus: '', login: /로그인(해서|하고|한 뒤)|계정으로/.test(text),
    allowWrites: /쓰기\s*(요청)?\s*(을|를)?\s*허용/.test(text), ...(budget ? { budget: Number(budget[1]) } : {}) };
}
ipcMain.handle('chat:parse', async (_e, text) => {
  const local = parseLocally(String(text));
  const { key } = apiKey();
  if (!key) return { ...local, via: 'local', note: 'API 키가 없어 문장에서 URL만 읽었습니다.' };
  try {
    const res = await net.fetch(`${API_BASE}/v1/messages`, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: settings.triageModel, max_tokens: 1500,
        system: '웹 사이트 자동 테스트 도구의 접수 담당이다. 사용자의 요청 문장에서 실행 설정만 뽑아 도구로 제출한다. 문장에 없는 내용은 지어내지 않는다.',
        tools: [PARSE_TOOL], tool_choice: { type: 'tool', name: PARSE_TOOL.name }, messages: [{ role: 'user', content: String(text) }] }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
    const input = body.content?.find(b => b.type === 'tool_use')?.input;
    if (!input) throw new Error('도구 응답이 없음');
    return { url: String(input.url || local.url || ''), requirements: (input.requirements || []).map(String).filter(Boolean).slice(0, 20), focus: String(input.focus || ''),
      login: !!input.login, allowWrites: !!input.allow_writes, ...(Number(input.budget_usd) > 0 ? { budget: Number(input.budget_usd) } : local.budget ? { budget: local.budget } : {}),
      via: 'model', model: settings.triageModel };
  } catch (e) {
    return { ...local, via: 'local', note: `요청 해석 호출이 실패해 문장에서 URL만 읽었습니다(${String(e.message).slice(0, 120)}).` };
  }
});

// ───────────────────────── 엔진 진행 이벤트
// 엔진(cli와 그 아래 playwright 실행 프로세스)은 진행 이벤트를 표준 출력에 "@qa " + JSON 한 줄로 낸다(qa/src/live.ts, 팀 gui/와 같은 통로).
// 여기서 화면(renderer/app.js)이 쓰는 모양으로 바꿔 넘긴다. 모르는 이벤트는 버린다.
function fromEngine(e) {
  switch (e.type) {
    case 'frame': return e.data ? [{ t: 'frame', page: e.id, url: e.url, w: e.w, h: e.h, data: e.data }] : [];
    case 'hold': return [{ t: 'hold', page: e.id, on: !!e.on }];
    case 'pointer': case 'pointer-box': case 'mark': { const { type, id, ...rest } = e; return [{ t: type, page: id, ...rest }]; }
    case 'ledger': case 'model': case 'plan': case 'run': { const { type, ...rest } = e; return [{ t: type, ...rest }]; }
    case 'tool': return [{ t: 'tool', page: e.id, name: e.name, ref: e.ref, url: e.url, key: e.key, size: e.size }];
    case 'conversation': return [{ t: 'conversation', state: e.state, page: e.id, index: e.index ?? 0, total: e.total ?? 1, url: e.url, retry: !!e.retry, stop: e.stop, scenarios: e.scenarios },
      ...(e.state === 'end' ? [{ t: 'page-close', page: e.id }] : [])];
    case 'scenario': return e.state === 'end' ? [{ t: 'page-close', page: e.id }] : [];
    // 계획을 만들지 못하고 끝남
    case 'stop': return [{ t: 'phase', name: 'explore', state: 'end', stop: e.stop, detail: e.detail, spent: e.spentUsd }];
    case 'done': return [{ t: 'done', out: e.out, spent: e.spentUsd }];
    case 'phase': switch (e.phase) {
      case 'sitemap': return [{ t: 'phase', name: 'sitemap', state: 'start' }];
      // 사이트 지도가 끝나고 AI 탐색·계획 대화가 시작된다
      case 'explore': return [{ t: 'page-close', page: 'sitemap' }, { t: 'phase', name: 'sitemap', state: 'end', pages: e.pages, templates: e.templates }];
      case 'plan': return [{ t: 'phase', name: 'explore', state: 'end', stop: 'done', spent: e.spentUsd }];
      case 'run': return [{ t: 'phase', name: 'run', state: 'start', scenarios: e.scenarios }];
      case 'judge': return [{ t: 'phase', name: 'run', state: 'end' }];
      case 'login': case 'triage': case 'repro': case 'report': case 'confirm': { const { type, phase, ...rest } = e; return [{ t: 'phase', name: phase, ...rest }]; }
      default: return [];
    }
    default: return [];
  }
}

// ───────────────────────── 엔진 실행
/** @type {{ child: import('node:child_process').ChildProcess, out?: string, meta: object, log: string[], stopped?: boolean } | undefined} */
let current;
function writeMeta() {
  if (!current?.out) return;
  try { fs.writeFileSync(path.join(current.out, 'desktop.json'), JSON.stringify(current.meta, null, 2)); } catch { /* 폴더가 아직 없음 */ }
}
function killTree(child) {
  if (!child.pid) return;
  if (WIN) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else {
    // SIGTERM만으로는 엔진(cli)이 끝나지 않는다: Playwright가 이 신호를 받아 브라우저만 닫고 프로세스는 계속 돌아, 반쯤 실행한 결과로 보고서까지 만든다.
    // 그래서 엔진부터 강제로 끝내고(Windows의 taskkill /F와 같은 결과), 같은 묶음의 실행 프로세스에는 브라우저를 닫을 시간을 잠깐 준 뒤 강제로 끝낸다.
    const group = sig => { try { process.kill(-child.pid, sig); } catch { /* 이미 끝남 */ } };
    try { child.kill('SIGKILL'); } catch { /* 이미 끝남 */ }
    group('SIGTERM');
    setTimeout(() => group('SIGKILL'), 700);
  }
}
const slug = url => { try { const u = new URL(url); return `${u.hostname}${u.port ? `-${u.port}` : ''}`.replace(/[^a-zA-Z0-9-]+/g, '-').slice(0, 40) || 'run'; } catch { return 'run'; } };

ipcMain.handle('run:start', async (_e, cfg) => {
  if (current) return { ok: false, error: '이미 실행 중인 검사가 있습니다.' };
  const engine = await ensureEngine();
  if (!engine.ok) return { ok: false, error: `엔진을 준비하지 못했습니다: ${engine.error ?? 'qa/src/cli.ts 없음'}` };
  const { key } = apiKey();
  if (!key) return { ok: false, error: 'API 키가 없습니다. 왼쪽 아래 QA 팀을 눌러 등록해 주세요.' };
  // 미리 보기가 아직 돌고 있으면 끝낸다(같은 사이트를 동시에 두 번 모으지 않게).
  if (surveying) { killTree(surveying); surveying = undefined; }
  let url;
  try { url = new URL(cfg.url).href; if (!/^https?:$/.test(new URL(url).protocol)) throw new Error(); } catch { return { ok: false, error: `시작 URL이 올바르지 않습니다: ${cfg.url}` }; }
  const p = paths();
  const tmp = path.join(app.getPath('userData'), 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const args = [path.join(p.qa, 'src', 'cli.ts'), '--url', url, '--name', slug(url),
    '--budget', String(Number(cfg.budget) > 0 ? Number(cfg.budget) : settings.budget), '--max-pages', String(Number(cfg.maxPages) > 0 ? Math.round(cfg.maxPages) : settings.maxPages),
    '--max-templates', String(Number(cfg.maxTemplates) > 0 ? Math.round(cfg.maxTemplates) : settings.maxTemplates),
    '--explore-minutes', String(settings.exploreMinutes), '--concurrency', String(settings.concurrency), '--plan-model', settings.planModel, '--triage-model', settings.triageModel];
  const requirements = (cfg.requirements || []).map(String).map(s => s.trim()).filter(Boolean);
  if (requirements.length) {
    const f = path.join(tmp, `requirements-${Date.now()}.json`);
    fs.writeFileSync(f, JSON.stringify(requirements.map((text, i) => ({ id: `R${i + 1}`, text })), null, 2));
    args.push('--requirements', f);
  }
  if (cfg.allowWrites) args.push('--allow-writes');
  // 로그인: 앱 설정 파일의 절차를 쓰고, 계정 값은 .env에서 그 설정이 이름 붙인 두 변수만 엔진에 넘긴다.
  const extraEnv = {};
  const appFile = cfg.appId ? attachments.get(cfg.appId) : undefined;
  if (appFile?.kind === 'app') {
    args.push('--app', appFile.file);
    const envFile = cfg.envId ? attachments.get(cfg.envId) : undefined;
    for (const name of appFile.loginEnv || []) if (envFile?.env?.[name] !== undefined) extraEnv[name] = envFile.env[name];
  }
  return launch(args, extraEnv, key, { attach: { appId: cfg.appId, envId: cfg.envId } }, { message: cfg.message ?? '', startedAt: new Date().toISOString(),
    config: { url, requirements, focus: cfg.focus ?? '', allowWrites: !!cfg.allowWrites, budget: Number(cfg.budget) || settings.budget, maxPages: Number(cfg.maxPages) || settings.maxPages, maxTemplates: Number(cfg.maxTemplates) || settings.maxTemplates, concurrency: settings.concurrency,
      login: appFile?.kind === 'app' ? appFile.name : '', models: { plan: settings.planModel, triage: settings.triageModel } } });
});

/** 엔진을 띄우고 출력(진행 이벤트·로그)을 화면에 넘긴다. 새 검사와 이어서 실행이 함께 쓴다. */
function launch(args, extraEnv, key, { attach }, meta) {
  const p = paths();
  // QA_EVENTS·QA_LIVE: 진행 이벤트와 화면 프레임. QA_LIVE_ACTIONS: 실행 단계의 행동 위치·검사 표시와 행동 전 잠깐 기다림(이 앱만 켠다).
  const env = { ...process.env, ...extraEnv, ANTHROPIC_API_KEY: key, QA_EVENTS: '1', QA_LIVE: '1', QA_LIVE_ACTIONS: '1', ...(p.chromium ? { QA_CHROMIUM: p.chromium } : {}) };
  delete env.ELECTRON_RUN_AS_NODE;
  let child;
  try { child = spawn(p.node, args, { cwd: p.qa, env, windowsHide: true, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { return { ok: false, error: `엔진을 시작하지 못했습니다: ${e.message}` }; }
  const run = current = { child, log: [], meta };
  const started = Date.now(), early = [meta.resumedAt ? JSON.stringify({ at: 0, type: 'resumed', when: meta.resumedAt }) + '\n' : ''];
  const logLine = (stream, line) => { if (!line.trim()) return; run.log.push(line); if (run.log.length > 400) run.log.shift(); send('run:log', { stream, line }); };
  // 화면 프레임 한 줄은 수백 KB라 여러 조각으로 나뉘어 온다. 줄이 끝날 때까지 모은다.
  const lines = stream => { let buf = ''; return d => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) onLine(stream, buf.slice(0, i).replace(/\r$/, '')); }; };
  const onLine = (stream, line) => {
    if (stream !== 'out' || !line.startsWith('@qa ')) return logLine(stream, line);
    let e;
    try { e = JSON.parse(line.slice(4)); } catch { return; }
    if (e.type === 'run') { run.out = e.out; writeMeta(); attachRecording(run.out); usedAttachments.set(path.basename(run.out), attach); }
    // 진행 기록(화면 프레임 제외): 녹화 영상의 시각과 맞춰 볼 수 있게 시작 뒤 지난 시간(ms)과 함께 결과 폴더에 남긴다.
    if (e.type !== 'frame') {
      const line = JSON.stringify({ at: Date.now() - started, ...e }) + '\n';
      if (run.out) { try { fs.appendFileSync(path.join(run.out, 'events.jsonl'), early.splice(0).join('') + line); } catch { /* 폴더가 없어짐 */ } } else if (early.length < 2000) early.push(line);
    }
    for (const x of fromEngine(e)) send('live', x);
  };
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', lines('out'));
  child.stderr.on('data', lines('err'));
  const finish = (code, error) => {
    if (current !== run) return;
    current = undefined;
    const name = run.out ? path.basename(run.out) : undefined;
    send('run:exit', { code, stopped: !!run.stopped, name, ...(error ? { error } : {}), tail: run.log.slice(-12), summary: name ? summarize(name) : undefined });
  };
  child.on('error', e => finish(null, `엔진을 시작하지 못했습니다: ${e.message}`));
  child.on('close', code => finish(code));
  return { ok: true };
}

/**
 * 이어서 실행(--resume): 탐색·계획은 끝났는데 실행·판정·보고서에서 깨진 검사를, 저장된 계획으로 실행부터 다시 한다(계획 모델 호출 없음).
 * 엔진이 스스로 결과를 저장하고 끝난 폴더만 된다(summary.json·calls.json·explore.json·plan.json). 사용자가 중지한 검사는 요약이 없어 안 된다.
 */
/** 검사마다 쓴 첨부(앱 설정·.env)의 id. 화면은 검사를 시작하면 첨부를 비우므로, 이어서 실행할 때 여기서 찾는다. 앱을 끄면 사라진다(계정 값을 저장하지 않는다). */
const usedAttachments = new Map();
const RESUME_FILES = ['summary.json', 'calls.json', 'explore.json', 'plan.json'];
const canResume = dir => RESUME_FILES.every(f => fs.existsSync(path.join(dir, f))) && !fs.existsSync(path.join(dir, 'report.json'));
ipcMain.handle('run:resume', async (_e, { name, appId, envId }) => {
  if (current) return { ok: false, error: '이미 실행 중인 검사가 있습니다.' };
  const engine = await ensureEngine();
  if (!engine.ok) return { ok: false, error: `엔진을 준비하지 못했습니다: ${engine.error ?? 'qa/src/cli.ts 없음'}` };
  const { key } = apiKey();
  if (!key) return { ok: false, error: 'API 키가 없습니다. 왼쪽 아래 QA 팀을 눌러 등록해 주세요.' };
  const dir = path.join(runsDir(), String(name));
  if (String(name).includes('..') || !fs.existsSync(dir) || !canResume(dir)) return { ok: false, error: '이어서 실행할 수 없는 검사입니다(저장된 계획이나 요약이 없음).' };
  const meta = readJson(path.join(dir, 'desktop.json')) ?? {}, prior = readJson(path.join(dir, 'summary.json')) ?? {}, cfg = meta.config ?? {};
  // 한도는 앞 실행과 합친 금액이다. 앞에서 한도 가까이 썼으면 판정·보고서 몫으로 $1을 더 둔다.
  const spent = Number(prior.spentUsd) || 0, budget = Math.max(Number(prior.budgetUsd) || Number(cfg.budget) || settings.budget, Math.ceil((spent + 1) * 100) / 100);
  const args = [path.join(paths().qa, 'src', 'cli.ts'), '--resume', dir, '--budget', String(budget), '--plan-model', prior.models?.plan ?? settings.planModel, '--triage-model', prior.models?.triage ?? settings.triageModel];
  if (cfg.allowWrites) args.push('--allow-writes');
  // 로그인해서 만든 계획은 로그인 상태로 실행해야 한다. 계정 값은 저장하지 않으므로 같은 앱 설정과 .env를 다시 첨부해야 한다.
  const extraEnv = {};
  // 지금 입력창에 붙어 있는 파일이 먼저고, 없으면 이 검사를 시작할 때 쓴 파일(앱을 끄지 않았다면)이다.
  const used = usedAttachments.get(String(name)) ?? {};
  appId ??= used.appId; envId ??= used.envId;
  // 앱을 껐다 켰으면 첨부 기억이 없다. 같은 사이트 설정을 저장해 두었으면 그것을 쓴다.
  if (cfg.login && !appId) { const site = (settings.sites || []).find(s => s.origin === originOf(cfg.url) && fs.existsSync(s.appFile)); if (site) { const r = registerSite(site); appId = r.app?.id; envId = r.env?.id; } }
  if (cfg.login) {
    const appFile = appId ? attachments.get(appId) : undefined;
    if (appFile?.kind !== 'app') return { ok: false, error: `로그인 설정(${cfg.login})을 쓴 검사입니다. 입력창의 + 로 같은 app.json과 .env를 첨부한 뒤 다시 눌러 주세요.` };
    args.push('--app', appFile.file);
    const envFile = envId ? attachments.get(envId) : undefined;
    for (const n of appFile.loginEnv || []) if (envFile?.env?.[n] !== undefined) extraEnv[n] = envFile.env[n];
  }
  return launch(args, extraEnv, key, { attach: { appId, envId } }, { ...meta, resumedAt: new Date().toISOString() });
});
ipcMain.handle('run:stop', () => {
  if (!current) return { ok: false };
  current.stopped = true;
  killTree(current.child);
  return { ok: true };
});

// ───────────────────────── 범위 미리 보기(무료)
// 검사 전에 엔진의 사이트 지도 수집만 돌려(qa/src/survey.ts, AI 없음·읽기만) 페이지 종류 수와 탐색 순서를 받는다.
// 설정 카드가 이 값으로 예상 비용·시간을 보여 주고 계획할 종류 수를 고르게 한다. 새 요청이 오면 앞 미리 보기는 끝낸다.
let surveying;
ipcMain.handle('run:survey', async (_e, { url, maxPages } = {}) => {
  const engine = await ensureEngine();
  if (!engine.ok) return { ok: false, error: '엔진을 준비하지 못했습니다' };
  try { url = new URL(url).href; } catch { return { ok: false, error: '주소가 올바르지 않습니다' }; }
  if (surveying) killTree(surveying);
  const p = paths();
  const env = { ...process.env, ...(p.chromium ? { QA_CHROMIUM: p.chromium } : {}) };
  delete env.ELECTRON_RUN_AS_NODE;
  return new Promise(resolve => {
    let out = '', child;
    try { child = surveying = spawn(p.node, [path.join(p.qa, 'src', 'survey.ts'), '--url', url, '--max-pages', String(Number(maxPages) >= 1 ? Math.round(maxPages) : settings.maxPages)],
      { cwd: p.qa, env, windowsHide: true, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { return resolve({ ok: false, error: e.message }); }
    const timer = setTimeout(() => killTree(child), 4 * 60_000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => { out += d; });
    child.on('error', e => { clearTimeout(timer); resolve({ ok: false, error: e.message }); });
    child.on('close', () => {
      clearTimeout(timer);
      if (surveying === child) surveying = undefined;
      const line = out.split(/\r?\n/).find(l => l.startsWith('@survey '));
      try { resolve(line ? { ok: true, ...JSON.parse(line.slice(8)) } : { ok: false, error: '사이트 지도를 모으지 못했습니다' }); } catch { resolve({ ok: false, error: '결과를 읽지 못했습니다' }); }
    });
  });
});

// ───────────────────────── 저장한 사이트 설정(로그인·초기화)
// 첨부한 앱 설정(app.json)과 .env를 시작 주소의 origin으로 저장해, 같은 사이트를 다시 검사할 때 자동으로 붙인다.
// 앱 설정은 사용자 폴더에 복사하고, 계정 값은 그 설정이 이름 붙인 변수만 OS 보안 저장소(DPAPI)로 암호화한다. 암호화를 못 쓰면 계정은 저장하지 않는다.
const sitesDir = () => path.join(app.getPath('userData'), 'sites');
const originOf = url => { try { return new URL(url).origin; } catch { return ''; } };
function registerSite(site) {
  const appFile = { id: `a${++attachSeq}`, ...classify(site.appFile), saved: true };
  if (appFile.kind !== 'app') return {};
  attachments.set(appFile.id, appFile);
  let envFile;
  if (site.env && safeStorage.isEncryptionAvailable()) {
    try {
      const env = JSON.parse(safeStorage.decryptString(Buffer.from(site.env, 'base64')));
      envFile = { id: `a${++attachSeq}`, kind: 'env', name: '저장된 계정', detail: `변수 ${Object.keys(env).length}개(값은 표시하지 않음)`, env, envNames: Object.keys(env), saved: true };
      attachments.set(envFile.id, envFile);
    } catch { /* 다른 Windows 계정에서 저장한 값 등 */ }
  }
  const shown = a => { if (!a) return undefined; const { env, file, ...rest } = a; return rest; };
  return { app: shown(appFile), env: shown(envFile) };
}
ipcMain.handle('sites:match', (_e, url) => {
  const site = (settings.sites || []).find(s => s.origin === originOf(url) && fs.existsSync(s.appFile));
  return site ? { ok: true, origin: site.origin, ...registerSite(site) } : { ok: false };
});
ipcMain.handle('sites:save', (_e, { url, appId, envId }) => {
  const origin = originOf(url), appFile = attachments.get(appId), envFile = envId ? attachments.get(envId) : undefined;
  if (!origin || appFile?.kind !== 'app') return { ok: false, error: '저장할 앱 설정이 없습니다' };
  fs.mkdirSync(sitesDir(), { recursive: true });
  const file = path.join(sitesDir(), `${origin.replace(/[^a-zA-Z0-9]+/g, '_')}.app.json`);
  if (path.resolve(appFile.file) !== path.resolve(file)) fs.copyFileSync(appFile.file, file);
  const env = Object.fromEntries((appFile.loginEnv || []).filter(n => envFile?.env?.[n] !== undefined).map(n => [n, envFile.env[n]]));
  const canStore = safeStorage.isEncryptionAvailable() && Object.keys(env).length > 0;
  settings.sites = [...(settings.sites || []).filter(s => s.origin !== origin),
    { origin, name: appFile.name, appFile: file, ...(canStore ? { env: safeStorage.encryptString(JSON.stringify(env)).toString('base64') } : {}) }];
  saveSettings();
  return { ok: true, origin, account: canStore };
});
ipcMain.handle('sites:forget', (_e, url) => {
  const origin = originOf(url), site = (settings.sites || []).find(s => s.origin === origin);
  if (!site) return { ok: false };
  settings.sites = settings.sites.filter(s => s !== site);
  saveSettings();
  try { if (path.dirname(site.appFile) === sitesDir()) fs.rmSync(site.appFile, { force: true }); } catch { /* 이미 없음 */ }
  return { ok: true };
});

// ───────────────────────── 실행 화면 녹화
// 화면(renderer)이 이 앱 창을 영상으로 찍어(getDisplayMedia + MediaRecorder) 몇 초마다 조각을 보낸다. 여기서는 결과 폴더의 파일에 이어 쓴다.
// 조각마다 바로 쓰므로 중간에 중지하거나 앱이 꺼져도 그때까지의 영상이 남는다. 결과 폴더는 엔진이 알려 준 뒤에야 알 수 있어 그 전 조각은 잠깐 쥐고 있는다.
/** @type {{ pending: Buffer[], file?: string, bytes: number } | undefined} */
let rec;
const RECORDING = /^recording(-\d+)?\.webm$/;
function attachRecording(out) {
  if (!rec || rec.file || !out) return;
  // 이어서 실행한 검사는 앞 영상을 덮지 않고 recording-2.webm, recording-3.webm … 으로 남긴다.
  let n = 1;
  while (fs.existsSync(path.join(out, n === 1 ? 'recording.webm' : `recording-${n}.webm`))) n++;
  rec.file = path.join(out, n === 1 ? 'recording.webm' : `recording-${n}.webm`);
  try { fs.writeFileSync(rec.file, Buffer.concat(rec.pending)); } catch { rec.file = undefined; }
  rec.pending = [];
}
ipcMain.handle('rec:start', () => { rec = { pending: [], bytes: 0 }; attachRecording(current?.out); return { ok: true }; });
ipcMain.handle('rec:chunk', (_e, data) => {
  if (!rec || !data) return { ok: false };
  const b = Buffer.from(data);
  rec.bytes += b.length;
  if (rec.file) { try { fs.appendFileSync(rec.file, b); } catch { /* 폴더가 없어짐 */ } } else if (rec.bytes < 64 * 1024 * 1024) rec.pending.push(b);
  return { ok: true };
});
ipcMain.handle('rec:stop', () => { const r = rec; rec = undefined; return { ok: true, file: r?.file ? path.basename(r.file) : undefined, bytes: r?.bytes ?? 0 }; });
const recordingsIn = dir => { try { return fs.readdirSync(dir).filter(f => RECORDING.test(f)).sort((a, b) => a.length - b.length || a.localeCompare(b)).map(f => ({ file: f, bytes: fs.statSync(path.join(dir, f)).size })).filter(v => v.bytes > 0); } catch { return []; } };

// ───────────────────────── 검사 기록
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return undefined; } };
function summarize(name) {
  const dir = path.join(runsDir(), name);
  if (!name || name.includes('..') || !fs.existsSync(dir)) return undefined;
  const raw = readJson(path.join(dir, 'report.json')), summary = readJson(path.join(dir, 'summary.json')), meta = readJson(path.join(dir, 'desktop.json'));
  // cli.ts가 만든 실행 폴더만 기록으로 본다(다른 도구·테스트가 runs/에 남긴 폴더는 건너뛴다).
  if (!summary && !meta) return undefined;
  const report = String(raw?.version ?? '').startsWith('report/') && Array.isArray(raw.bugs) ? raw : undefined;
  const startUrl = report?.run?.startUrl ?? summary?.startUrl ?? meta?.config?.url ?? '';
  let host = ''; try { host = new URL(startUrl).host; } catch { /* 주소 없음 */ }
  const templates = summary?.explore?.templates ?? [];
  const item = i => ({ id: i.id, title: report.headlines?.[i.id]?.text ?? i.title, level: i.level, page: i.page, reproduction: i.reproduction?.result });
  return { name, startUrl, host, title: report?.run?.title ?? host, at: meta?.startedAt ?? fs.statSync(dir).mtime.toISOString(), message: meta?.message ?? '', config: meta?.config,
    finished: !!report, canResume: !report && canResume(dir), videos: recordingsIn(dir), pdf: fs.existsSync(path.join(dir, 'report.pdf')), html: fs.existsSync(path.join(dir, 'report.html')),
    // 버그 수는 보고서와 같은 기준(같은 시나리오의 여러 불일치 = 1건, report.json bugTypes)으로 센다. 예전 보고서에는 없어 항목 수로 센다.
    bugs: report?.bugTypes?.total ?? report?.bugs?.length ?? 0, hold: report?.hold?.length ?? 0, uiDefects: report?.uiDefects?.length ?? 0, incomplete: report?.incomplete?.total ?? 0,
    // 버그 합계의 유형별 수(기능·입력·이동·UI)와, 합계에 들지 않는 화면 점검 결과(결함·개선 제안). 보고서 첫 장과 같은 기준이다.
    bugTypes: report?.bugTypes ? { function: report.bugTypes.function, input: report.bugTypes.input, routing: report.bugTypes.routing, ui: report.bugTypes.ui } : undefined,
    improvements: report?.improvements?.length ?? 0,
    questions: report?.questions?.length ?? 0, errorSignals: report?.errorSignals?.length ?? 0,
    scenarios: report?.run?.scenarios ?? undefined, pages: templates.reduce((n, t) => n + (t.pages ?? 0), 0), templates: templates.length,
    endReason: report?.run?.endReason, incompleteReasons: report?.run?.incompleteReasons ?? [],
    spentUsd: summary?.spentUsd ?? report?.run?.spentUsd, budgetUsd: summary?.budgetUsd, durationMs: summary?.timingMs?.total ?? report?.run?.durationMs,
    stop: summary?.explore?.stop, detail: summary?.explore?.detail,
    findings: report ? [...report.bugs.map(item), ...(report.visual ?? []).map(item), ...(report.hold ?? []).map(item)].slice(0, 10) : [] };
}
ipcMain.handle('history:list', () => {
  let names = [];
  try { names = fs.readdirSync(runsDir(), { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('test-')).map(d => d.name); } catch { /* 아직 실행 없음 */ }
  return names.map(summarize).filter(Boolean).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 100);
});
ipcMain.handle('history:get', (_e, name) => summarize(String(name)));
ipcMain.handle('open', (_e, { name, what }) => {
  const dir = path.join(runsDir(), String(name));
  if (String(name).includes('..') || !fs.existsSync(dir)) return { ok: false };
  const target = what === 'html' ? path.join(dir, 'report.html') : what === 'pdf' ? path.join(dir, 'report.pdf') : dir;
  shell.openPath(target);
  return { ok: true };
});
// 화면이 뜨자마자 부른다. 엔진 준비를 기다리지 않고 지금 상태만 돌려준다.
ipcMain.handle('app:init', () => ({ settings: publicSettings(), version: app.getVersion(), packaged: PACKAGED, engine: engineState, running: !!current,
  bundledChromium: !!paths().chromium && fs.existsSync(paths().chromium) }));

// ───────────────────────── 창
// 시작 화면(splash)을 먼저 띄우고, 본 창이 그려지고 엔진 준비가 끝나면(실패 포함) 바꿔 보여 준다. 최소 1.6초는 보여 준다.
let splash;
let splashAt = 0, mainReady = false, revealed = false, revealTimer;
function buildDate() {
  // 설치본: 묶은 시각(engine.version 끝의 숫자). 개발 실행: 오늘.
  let d = new Date();
  try { if (PACKAGED) d = new Date(Number(fs.readFileSync(path.join(process.resourcesPath, 'engine.version'), 'utf8').trim().split('.').pop())); } catch { /* 오늘 날짜 */ }
  if (isNaN(d)) d = new Date();
  return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
}
function createSplash() {
  splash = new BrowserWindow({ width: 640, height: 380, frame: false, resizable: false, maximizable: false, fullscreenable: false, center: true, show: false,
    title: 'WebTestPilot', backgroundColor: '#fcfcfd', icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  splash.loadFile(path.join(__dirname, 'renderer', 'splash.html'), { query: { v: app.getVersion(), d: buildDate() } });
  splash.once('ready-to-show', () => { splash.show(); splashAt = Date.now(); splash.webContents.send('splash', engineState); maybeReveal(); });
  splash.on('closed', () => { splash = undefined; });
}
function maybeReveal() {
  if (revealed || !win || win.isDestroyed() || !mainReady) return;
  // 엔진 준비가 60초를 넘기면 기다리지 않고 본 창을 연다(홈에 준비 상태가 보이고, 검사 시작만 기다린다).
  const settled = engineState.state === 'ready' || engineState.state === 'failed' || (splashAt && Date.now() - splashAt > 60_000);
  const wait = splashAt ? 1600 - (Date.now() - splashAt) : 300;
  clearTimeout(revealTimer);
  if (!settled) { revealTimer = setTimeout(maybeReveal, 2000); return; }
  if (wait > 0) { revealTimer = setTimeout(maybeReveal, wait); return; }
  revealed = true;
  // 화면에 맞춰 최대화해서 연다(큰 모니터에서 1320×840 창은 작게 보인다). 최대화를 풀면 그 크기로 돌아간다.
  win.maximize();
  win.show();
  if (splash && !splash.isDestroyed()) splash.close();
}
function createWindow() {
  // 작은 화면(노트북 125~150% 배율)에서도 창이 화면 밖으로 나가지 않게 작업 영역에 맞춘다.
  const area = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({ width: Math.min(1320, area.width), height: Math.min(840, area.height), minWidth: Math.min(1000, area.width), minHeight: Math.min(620, area.height),
    title: 'WebTestPilot', backgroundColor: '#f3f4f7', show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, plugins: true } });
  win.once('ready-to-show', () => { mainReady = true; maybeReveal(); });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // 화면 쪽 오류는 기록으로 남긴다(빈 화면의 원인을 나중에 볼 수 있게).
  win.webContents.on('console-message', (e, level, message, line, source) => {
    // Electron 버전에 따라 인자 모양이 다르다(이벤트 객체 하나 또는 위치 인자).
    const lv = e?.level ?? level;
    if (lv === 'error' || lv >= 3) log(`renderer: ${e?.message ?? message} (${path.basename(String(e?.sourceId ?? source ?? ''))}:${e?.lineNumber ?? line ?? ''})`);
  });
  win.webContents.on('render-process-gone', (_e, d) => log(`render-process-gone: ${d.reason}`));
  win.on('closed', () => { if (splash && !splash.isDestroyed()) splash.close(); });
  // 앱 안에서는 다른 곳으로 이동하지 않는다. 바깥 링크는 기본 브라우저로 연다.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) e.preventDefault(); });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    loadSettings();
    if (PACKAGED) Menu.setApplicationMenu(null);
    // wtp://runs/<실행 폴더>/<파일>: 실행 결과(보고서 PDF·증거 화면)를 앱 안에서 보여 준다. runs 폴더 밖은 열지 않는다.
    protocol.handle('wtp', request => {
      const u = new URL(request.url);
      const base = runsDir();
      const file = path.join(base, ...decodeURIComponent(u.pathname).split('/').filter(Boolean));
      if (u.host !== 'runs' || !file.startsWith(base + path.sep) || !fs.existsSync(file)) return new Response('not found', { status: 404 });
      // 영상은 부분 요청(Range)에 답해야 재생 위치를 옮길 수 있다. 나머지 파일(보고서 PDF 등)은 통째로 준다.
      if (!file.endsWith('.webm')) return net.fetch(pathToFileURL(file).toString());
      const size = fs.statSync(file).size, m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
      let start = 0, end = size - 1;
      if (m) {
        if (m[1] === '' && m[2] !== '') start = Math.max(0, size - Number(m[2]));
        else { start = Number(m[1] || 0); if (m[2] !== '') end = Math.min(end, Number(m[2])); }
        if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
      }
      return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status: m ? 206 : 200,
        headers: { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': String(end - start + 1), ...(m ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) } });
    });
    // 녹화: 화면이 getDisplayMedia를 부르면 고르는 창 없이 그 화면 자신(이 앱의 본 창 내용)만 내준다.
    // 운영체제의 창 캡처가 아니라 페이지 내용을 직접 받는 방식이라 다른 창이나 화면 전체는 찍히지 않고, 다른 창에 가려져도 찍힌다.
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      const mine = win && !win.isDestroyed() && request.frame && request.frame === win.webContents.mainFrame;
      callback(mine ? { video: request.frame } : {});
    });
    createSplash();
    createWindow();
    void ensureEngine();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { if (current) { current.stopped = true; killTree(current.child); } });
}
