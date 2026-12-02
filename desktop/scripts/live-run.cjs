'use strict';
// 유료 실제 검사 1회를 앱에서 돌리며 실행 장면을 녹화한다. 사용자가 컴퓨터를 쓰는 동안 방해하지 않도록
// 창을 화면 밖으로 옮기고(가려진 창도 그리게 Chromium 가림 판정을 끈다), 입력은 마우스·키보드가 아니라 Playwright로 넣는다.
//   node scripts/live-run.cjs <시작 URL> [--budget 8] [--templates 8] [--exe <WebTestPilot.exe>] [--out <저장 폴더>]
// 결과: 엔진 결과 폴더(보고서·앱 녹화 recording.webm) 복사본 + Playwright 녹화(playwright-video.webm)를 <저장 폴더>에 둔다.
// API 키는 환경 변수 ANTHROPIC_API_KEY 또는 저장소 루트 .env에서 읽고 출력하지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const repo = path.resolve(__dirname, '..', '..');
const { _electron } = require(require.resolve('playwright', { paths: [repo] }));

const { values: a, positionals } = parseArgs({ allowPositionals: true, options: {
  budget: { type: 'string', default: '8' }, templates: { type: 'string', default: '8' }, exe: { type: 'string' }, out: { type: 'string' }, minutes: { type: 'string', default: '90' } } });
const url = positionals[0];
if (!url) { console.error('사용법: node scripts/live-run.cjs <시작 URL> [--budget 8] [--templates 8]'); process.exit(2); }
const key = process.env.ANTHROPIC_API_KEY ?? (fs.readFileSync(path.join(repo, '.env'), 'utf8').match(/^\s*ANTHROPIC_API_KEY\s*=\s*"?([^"\r\n]+)/m) || [])[1];
if (!key) throw new Error('ANTHROPIC_API_KEY 없음');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = path.resolve(a.out ?? path.join(repo, 'qa', 'runs', `desktop-live-${stamp}`));
const profile = path.join(out, 'app-profile');
fs.mkdirSync(profile, { recursive: true });
const log = (...x) => console.log(new Date().toISOString().slice(11, 19), ...x);

(async () => {
  const desktop = path.resolve(__dirname, '..');
  const exe = a.exe ?? path.join(desktop, 'release', 'win-unpacked', 'WebTestPilot.exe');
  const env = { ...process.env, ANTHROPIC_API_KEY: key };
  delete env.ELECTRON_RUN_AS_NODE;
  // 설정을 미리 써 둔다: 종류 수·예산·동시 2·녹화 초당 15장
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ budget: Number(a.budget), maxTemplates: Number(a.templates), concurrency: 2, record: true, recordFps: 15 }));
  const W = 1600, H = 1000;
  const app = await _electron.launch({ executablePath: exe, env, recordVideo: { dir: out, size: { width: W, height: H } },
    args: [`--user-data-dir=${profile}`, '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });
  // 창을 화면 밖으로: 사용자의 작업을 가리거나 포커스를 뺏지 않게
  const park = () => app.evaluate(({ BrowserWindow }, [w, h]) => { for (const b of BrowserWindow.getAllWindows()) { if (b.isMaximized()) b.unmaximize(); b.setBounds({ x: -w - 200, y: 0, width: w, height: h }); b.setSkipTaskbar(true); b.webContents.setBackgroundThrottling(false); b.blur(); } }, [W, H]).catch(() => {});
  let win;
  for (let i = 0; i < 240 && !win; i++) { await park(); win = app.windows().find(w => w.url().endsWith('index.html')); if (!win) await new Promise(r => setTimeout(r, 500)); }
  if (!win) throw new Error('창이 뜨지 않음');
  await park();
  for (let i = 0; i < 600; i++) { const st = await win.evaluate(() => window.wtp.invoke('engine:get')); if (st.state === 'ready') break; if (st.state === 'failed') throw new Error(st.error); await win.waitForTimeout(500); }
  await park();
  log('앱 준비, 요청 보냄');
  const box = win.locator('#home-composer textarea');
  await box.fill(`${url} 사이트 버그를 찾아줘`);
  await box.press('Enter');
  // "네" 버튼은 설정 표(.config) 아래 같은 답변 안에 있다.
  const yes = win.locator('#thread').getByRole('button', { name: '네', exact: true }).last();
  await yes.waitFor({ timeout: 120_000 }).catch(async e => {
    await win.screenshot({ path: path.join(out, 'start-failed.png') }).catch(() => {});
    log('화면 글자:', (await win.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(-600));
    throw e;
  });
  // 미리 보기를 잠깐 기다려 카드에 범위가 찍히게 한다(녹화에 남김). 길어지면 그냥 시작한다.
  await win.locator('.config').last().getByText(/페이지 종류 \d+개 발견|미리 보기를 하지 못했습니다/).waitFor({ timeout: 150_000 }).catch(() => {});
  log('설정 카드:', (await win.locator('.config').last().innerText()).replace(/\s+/g, ' ').slice(0, 300));
  await yes.click();
  log('검사 시작');
  const started = Date.now(), limit = Number(a.minutes) * 60_000;
  let done = false;
  while (!done && Date.now() - started < limit) {
    await win.waitForTimeout(30_000);
    await park();
    const cost = await win.locator('#run-cost').textContent().catch(() => '');
    const phase = await win.locator('#run-badge').textContent().catch(() => '');
    log(`진행 ${Math.round((Date.now() - started) / 60000)}분 · ${phase?.trim()} · ${cost?.trim()}`);
    // 끝나면 배지가 done(완료)·fail(중지·실패)로 바뀐다(renderer/app.js onExit).
    done = await win.evaluate(() => /\b(done|fail)\b/.test(document.querySelector('#run-badge')?.className ?? '')).catch(() => false);
  }
  await win.waitForTimeout(8000); // 녹화 마지막 조각 저장
  const list = await win.evaluate(() => window.wtp.invoke('history:list'));
  const last = list[0];
  log('결과:', JSON.stringify({ name: last?.name, finished: last?.finished, bugs: last?.bugs, bugTypes: last?.bugTypes, uiDefects: last?.uiDefects, hold: last?.hold, spentUsd: last?.spentUsd, videos: last?.videos }));
  const videoPath = await win.video()?.path();
  await app.close();
  if (videoPath && fs.existsSync(videoPath)) fs.renameSync(videoPath, path.join(out, 'playwright-video.webm'));
  if (last?.name) fs.cpSync(path.join(profile, 'engine', 'qa', 'runs', last.name), path.join(out, last.name), { recursive: true });
  log(`저장: ${out}`);
})().catch(e => { console.error(e); process.exit(1); });
