'use strict';
// qa 백엔드 연결을 실제 데스크톱 앱에서 확인한다. 유료 모델 호출은 없다.
// 가짜 qa(cli.ts)는 모델 대신 정해진 진행 이벤트를 내지만, 화면 프레임은 진짜 qa/src/live.ts가 진짜 Chromium에서 받는다.
//   npm run build && node scripts/smoke-qa-desktop.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { _electron } = require('playwright');

async function main() {
  const project = path.resolve(__dirname, '..');
  const repo = path.resolve(project, '..');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'webpilot-qa-smoke-'));
  const qa = path.join(profile, 'qa');
  fs.mkdirSync(path.join(qa, 'src'), { recursive: true });
  // 보고서 자리에 넣을 최소 PDF
  const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
  fs.writeFileSync(path.join(qa, 'report.pdf'), pdf);
  const live = pathToFileURL(path.join(repo, 'qa', 'src', 'live.ts')).href;
  const playwright = pathToFileURL(require.resolve('playwright', { paths: [repo] })).href;
  fs.writeFileSync(path.join(qa, 'src', 'cli.ts'), `
import { emit, watch, announce } from '${live}';
import pw from '${playwright}';
import { mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
const out = join(process.cwd(), 'runs', 'gui-smoke');
mkdirSync(out, { recursive: true });
emit({ type: 'phase', phase: 'sitemap', out });
emit({ type: 'phase', phase: 'explore', conversations: 1 });
const browser = await pw.chromium.launch();
const page = await browser.newPage();
emit({ type: 'conversation', id: 'signup', url: 'http://local/signup', state: 'start' });
await watch(page, 'signup');
await page.setContent('<h1>회원 가입</h1><p style="margin-top:300px"><input aria-label="비밀번호" type="password"></p><button style="margin-left:600px" onclick="this.textContent=this.dataset.fail" data-fail="가입 실패">가입</button>');
const [snapshot, fill, click] = announce(['snapshot', 'fill', 'click'].map(name => ({ def: { name }, run: async () => ({ text: '' }) })), 'signup', page);
for (let i = 0; i < 4; i++) {
  const refs = await page.locator('body').ariaSnapshot({ mode: 'ai' });
  await snapshot.run({});
  const ref = name => refs.match(new RegExp(name + '.*\\\\[ref=(e\\\\d+)\\\\]'))[1];
  await fill.run({ ref: ref('textbox') }); await page.getByLabel('비밀번호').fill('12345678');
  await page.waitForTimeout(900);
  await click.run({ ref: ref('button') }); await page.getByRole('button').click();
  await page.waitForTimeout(2600);
}
await browser.close();
emit({ type: 'conversation', id: 'signup', url: 'http://local/signup', state: 'end' });
emit({ type: 'phase', phase: 'plan', scenarios: ['S1 8자리 비밀번호 가입'] });
emit({ type: 'phase', phase: 'run', scenarios: 1 });
emit({ type: 'scenario', id: 'S1', title: 'S1 8자리 비밀번호 가입', state: 'start' });
await new Promise(r => setTimeout(r, 1500));
emit({ type: 'scenario', id: 'S1', state: 'end', ok: true });
emit({ type: 'phase', phase: 'judge' });
emit({ type: 'phase', phase: 'verdicts', levels: { bug_high: 1 } });
copyFileSync(join(process.cwd(), 'report.pdf'), join(out, 'report.pdf'));
emit({ type: 'report', pdf: join(out, 'report.pdf'), html: '' });
emit({ type: 'done', out, spentUsd: 0, seconds: 6 });
`);
  if (process.env.SMOKE_DUMP) { console.log(path.join(qa, 'src', 'cli.ts')); return; }
  const environment = { ...process.env, ELECTRON_DEV: '0', WEBPILOT_QA_DIR: qa };
  delete environment.ELECTRON_RUN_AS_NODE;
  const desktop = await _electron.launch({ args: [project, `--user-data-dir=${profile}`], env: environment });
  try {
    const window = await desktop.firstWindow();
    await window.waitForSelector('#root > *');
    window.on("pageerror", e => console.log("화면 오류", e.message)); window.on("console", m => console.log("콘솔", m.type(), m.text().slice(0, 200))); desktop.process().stderr.on("data", d => console.log("메인", String(d).slice(0, 400)));
    await window.getByRole('textbox', { name: '메시지', exact: true }).fill('http://local/signup 회원 가입을 검사해 줘');
    await window.getByRole('button', { name: '메시지 보내기' }).click();
    await window.getByRole('button', { name: '시작하기', exact: true }).click();
    const status = window.getByRole('region', { name: '에이전트 버그 탐색 상태' });
    const screen = status.getByRole('img', { name: 'signup 탐색 화면' });
    await screen.waitFor({ timeout: 30_000 }).catch(async e => { console.log("본문", (await window.locator("main").innerText()).slice(-1500)); throw e; });
    await window.waitForTimeout(4000);
    await window.screenshot({ path: path.join(project, 'test-results', 'qa-live.png') });
    assert.match(await status.innerText(), /signup · (입력|클릭|페이지 읽기)/);
    assert.match(await status.getByRole('list', { name: '검사 단계' }).innerText(), /AI 탐색·계획\s*대화 1\/1/);
    assert.equal(await status.locator('.live-cursor').count(), 1, '대상 위치로 커서를 그린다');
    // 크게 보기: Esc는 보기만 닫고 검사는 멈추지 않는다
    await screen.hover();
    await status.getByRole('button', { name: 'signup 화면 크게 보기' }).click();
    const viewer = window.getByRole('dialog', { name: '실시간 탐색 화면 크게 보기' });
    await viewer.getByRole('img', { name: 'signup 탐색 화면' }).waitFor();
    await window.waitForTimeout(2500);
    await window.screenshot({ path: path.join(project, 'test-results', 'qa-viewer.png') });
    await window.keyboard.press('Escape');
    await viewer.waitFor({ state: 'detached' });
    assert.match(await status.innerText(), /웹사이트 버그 탐색중/, 'Esc로 크게 보기를 닫아도 검사는 계속된다');
    await status.getByText(/시나리오 실행\s*시나리오 1\/1/).waitFor({ timeout: 30_000 });
    await window.getByRole('region', { name: '버그 탐색 보고서' }).waitFor({ timeout: 60_000 });
    await window.getByText(/버그 탐색을 완료했고 보고서를 완성했어요/).waitFor({ timeout: 10_000 });
    const text = await window.locator('main').innerText();
    assert.match(text, /버그 탐색을 완료했고 보고서를 완성했어요/);
    assert.match(await window.locator('details.tour-log').textContent(), /판정 완료: 버그 확신 높음 1/);
    assert.equal(await screen.count(), 0, '끝나면 실시간 화면을 닫는다');
    await window.screenshot({ path: path.join(project, 'test-results', 'qa-done.png') });
    console.log('qa 연결 데스크톱 확인 통과: 실시간 화면 → 판정 → 보고서 첨부');
  } finally {
    await desktop.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
