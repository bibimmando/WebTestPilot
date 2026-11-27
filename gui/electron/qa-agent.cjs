'use strict';
// WebTestPilot qa 백엔드 연결: qa/src/cli.ts를 자식 프로세스로 실행하고 "@qa " 진행 이벤트를 GUI 이벤트로 바꾼다.
// 사이트 투어(site-agent.cjs)와 같은 호출 모양이라 openai.cjs의 siteAgent 자리에 그대로 들어간다.
// 탐색·계획·실행·판정·보고서는 모두 qa가 한다. 이 파일은 진행 상황과 화면을 옮기고, qa가 만든 report.pdf를 첨부할 뿐이다.
const path = require('node:path');
const fs = require('node:fs');
const { spawn, execFile } = require('node:child_process');

const QA_DIR = process.env.WEBPILOT_QA_DIR || path.join(__dirname, '..', '..', 'qa');
const HEARTBEAT_MS = 30_000; // 실행 단계(별도 Playwright 프로세스)는 몇 분씩 조용하다. 렌더러의 무응답 감시가 끊지 않게 알린다

// qa/src/explore.ts의 도구 이름
const TOOL_LABELS = { snapshot: '페이지 읽기', navigate: '페이지 이동', restart: '처음 상태로 되돌리기', click: '클릭', fill: '입력', select: '선택', press: '키 입력',
  screenshot: '화면 보기', viewport: '화면 크기 바꾸기', pin: '대상 고정', read_guide: '점검 안내 읽기', ask_user: '질문 남기기', add_scenarios: '시나리오 추가', submit_plan: '계획 제출' };
const ACTING = new Set(['navigate', 'restart', 'click', 'fill', 'select', 'press', 'viewport']);
const PHASES = { sitemap: '사이트 지도를 만들고 있습니다(페이지를 열어 링크와 페이지 종류를 모읍니다)', explore: '사이트 지도를 만들고 페이지 종류마다 AI가 탐색·계획합니다', run: '계획한 시나리오를 브라우저에서 실행합니다', judge: '실패한 검사를 분류하고 결함 후보를 다시 실행합니다' };
const LEVELS = { bug_high: '버그 확신 높음', bug_medium: '버그 확신 중간', ui_defect: '화면 결함', hold: '판단 보류', incomplete: '미완료', not_bug: '버그 아님', improvement: '개선 제안' };

const qaAvailable = () => fs.existsSync(path.join(QA_DIR, 'src', 'cli.ts'));

/** 자식 프로세스와 그 아래 Playwright 프로세스까지 끝낸다. */
function killTree(child) {
  if (child.exitCode !== null) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else child.kill('SIGTERM');
}

async function runQaAgent({ messages, targetUrl, credentials, signal, onEvent, reportProvider, spawnImpl = spawn, budgetUsd = process.env.WEBPILOT_QA_BUDGET || '10' }) {
  if (!qaAvailable()) throw new Error(`qa 백엔드를 찾지 못했습니다: ${QA_DIR}`);
  const runsDir = path.resolve(QA_DIR, 'runs');
  let visited = 0;
  let actions = 0;
  let url = targetUrl;
  let detail = PHASES.sitemap;
  let phase = 'reading';
  // 화면 위 단계 표시: sitemap → explore → run → judge → report. progress는 그 단계의 진행(예: 대화 3/8, 시나리오 5/40)
  let stage = 'sitemap';
  let progress = '';
  let conversations = 0, started = 0, scenarios = 0, ran = 0;
  const activity = () => onEvent({ type: 'activity', phase, actionCount: actions, visitedCount: visited, url, detail, stage, ...(progress ? { progress } : {}) });
  const close = id => onEvent({ type: 'frame', id: String(id), data: '' });
  let report;
  let finished;
  const stderr = [];

  onEvent({ type: 'browser', url: targetUrl, status: 'opened' });
  // shortcut: 계정은 아직 qa에 넘기지 않는다(qa는 --app 설정의 로그인 절차가 필요). 로그인 없이 검사하고 그 사실을 알린다.
  if (credentials) onEvent({ type: 'status', id: 'qa-login', label: '로그인 계정 연결은 아직 지원하지 않아 로그인 없이 검사합니다', state: 'complete' });
  const request = messages.findLast?.(m => m.role === 'user')?.content ?? '';
  if (/버그 탐색 요청:\s*\S/.test(request)) onEvent({ type: 'status', id: 'qa-request', label: '자연어 요청은 아직 qa 요구사항으로 넘기지 않습니다(사이트 전체 자율 탐색)', state: 'complete' });
  onEvent({ type: 'status', id: 'qa-explore', label: PHASES.explore, state: 'running' });
  activity();

  const args = ['src/cli.ts', '--url', targetUrl, '--name', 'gui', '--budget', String(budgetUsd), '--concurrency', '2'];
  const child = spawnImpl(process.env.WEBPILOT_NODE || 'node', args, { cwd: QA_DIR, env: { ...process.env, QA_EVENTS: '1', QA_LIVE: '1' }, windowsHide: true });
  const abort = () => killTree(child);
  signal.addEventListener('abort', abort, { once: true });
  const heartbeat = setInterval(activity, HEARTBEAT_MS);

  const handle = (ev) => {
    if (ev.type === 'frame') {
      // 렌더러가 최신 프레임만 그린다. 여기서는 줄이지 않는다(화면이 바뀔 때만 오고, 줄이면 마지막 화면을 놓친다).
      onEvent({ type: 'frame', id: String(ev.id), data: String(ev.data), ...(ev.w ? { w: ev.w, h: ev.h } : {}) });
    } else if (ev.type === 'conversation') {
      if (ev.state === 'start') { visited++; started++; url = ev.url; phase = 'reading'; detail = `${ev.id} 페이지 종류를 탐색합니다`; }
      else close(ev.id);
      if (conversations) progress = `대화 ${Math.min(started, conversations)}/${conversations}`;
      activity();
    } else if (ev.type === 'tool') {
      const label = TOOL_LABELS[ev.name] ?? ev.name;
      if (ev.name === 'add_scenarios' || ev.name === 'submit_plan') {
        phase = 'thinking';
        for (const s of ev.scenarios ?? []) onEvent({ type: 'status', id: `qa-scenario-${s.split(' ')[0]}`, label: `계획: ${s}`, state: 'complete' });
      } else {
        if (ACTING.has(ev.name)) actions++;
        phase = ACTING.has(ev.name) ? 'acting' : 'reading';
      }
      if (ev.box) onEvent({ type: 'cursor', id: String(ev.id), action: ev.name, label, box: ev.box });
      detail = `${ev.id} · ${label}${ev.ref ? ` (${ev.ref})` : ''}`;
      activity();
    } else if (ev.type === 'scenario') {
      if (ev.state === 'start') { ran++; url = targetUrl; phase = 'acting'; detail = `${ev.title}`; }
      else close(ev.id);
      if (stage === 'run') progress = `시나리오 ${Math.min(ran, scenarios)}/${scenarios}`;
      activity();
    } else if (ev.type === 'phase') {
      if (ev.phase === 'explore') {
        close('sitemap');
        stage = 'explore'; conversations = Number(ev.conversations) || 0; progress = `대화 0/${conversations}`; detail = PHASES.explore; activity();
      } else if (ev.phase === 'plan') {
        onEvent({ type: 'status', id: 'qa-explore', label: `탐색·계획 완료: 시나리오 ${ev.scenarios.length}개`, state: 'complete' });
      } else if (ev.phase === 'run' || ev.phase === 'judge') {
        if (ev.phase === 'run') { scenarios = Number(ev.scenarios) || 0; ran = 0; progress = `시나리오 0/${scenarios}`; } else progress = '';
        if (ev.phase === 'judge') onEvent({ type: 'status', id: 'qa-run', label: '시나리오 실행 완료', state: 'complete' });
        onEvent({ type: 'status', id: `qa-${ev.phase}`, label: PHASES[ev.phase], state: 'running' });
        stage = ev.phase; phase = 'acting'; detail = PHASES[ev.phase]; activity();
      } else if (ev.phase === 'verdicts') {
        const counts = Object.entries(ev.levels ?? {}).map(([k, n]) => `${LEVELS[k] ?? k} ${n}`).join(' · ');
        onEvent({ type: 'status', id: 'qa-judge', label: `판정 완료${counts ? `: ${counts}` : ''}`, state: 'complete' });
        stage = 'report'; progress = ''; phase = 'finalizing'; detail = '보고서를 만들고 있습니다'; activity();
      }
    } else if (ev.type === 'report') {
      report = ev;
    } else if (ev.type === 'done') finished = ev;
  };

  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    for (let i; (i = buffer.indexOf('\n')) !== -1;) {
      const line = buffer.slice(0, i).replace(/\r$/, '');
      buffer = buffer.slice(i + 1);
      if (!line.startsWith('@qa ')) continue;
      try { handle(JSON.parse(line.slice(4))); } catch { /* 깨진 줄은 버린다 */ }
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr.push(chunk); if (stderr.length > 20) stderr.shift(); });

  const code = await new Promise(resolve => { child.on('close', resolve); child.on('error', () => resolve(-1)); });
  clearInterval(heartbeat);
  signal.removeEventListener('abort', abort);
  signal.throwIfAborted();

  // qa가 알린 경로라도 qa/runs 안의 PDF만 첨부한다.
  const pdf = report?.pdf && path.resolve(report.pdf);
  if (pdf && pdf.startsWith(runsDir + path.sep) && reportProvider) {
    phase = 'finalizing'; activity();
    onEvent({ type: 'report', report: await reportProvider({ signal, source: pdf }) });
  }
  if (code !== 0 || !finished) {
    const last = stderr.join('').trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' / ');
    throw new Error(`qa 실행이 끝까지 가지 못했습니다(종료 코드 ${code}). ${last.slice(0, 400)}`);
  }
  phase = 'complete'; activity();
  onEvent({ type: 'delta', text: `${report?.pdf ? '버그 탐색을 완료했고 보고서를 완성했어요.' : '버그 탐색을 마쳤지만 PDF 보고서를 만들지 못했어요.'}\n비용(토큰 기준 추정) $${Number(finished.spentUsd).toFixed(2)} · ${Math.round(finished.seconds / 60)}분 · 결과 폴더 ${finished.out}` });
}

module.exports = { runQaAgent, qaAvailable, QA_DIR };
