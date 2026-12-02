'use strict';
// 개발 실행 확인(모델 호출 없음, 네트워크는 이 PC 안에서만):
//   ① 창이 뜨고 저장소의 qa 엔진·모델 목록을 읽는다
//   ② 요청을 보내면 설정 카드가 범위 미리 보기(엔진 survey.ts)로 페이지 종류 수·예상 비용을 보이고, "전부 계획하기"가 종류 수·예산을 맞춘다
//   ③ 첨부한 앱 설정·.env를 사이트에 저장하면 다음 요청에 자동으로 붙는다(계정 값은 화면에 나오지 않는다)
//   ④ 동시 대화 기본값 2
//   node scripts/smoke.cjs   (화면 캡처: test-results/smoke-*.png)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require(require.resolve('playwright', { paths: [path.resolve(__dirname, '..', '..')] }));

// 페이지 종류 3개(홈·목록·상세 2곳)인 작은 사이트
const PAGES = {
  '/': '<h1>홈</h1><a href="/items">목록</a> <a href="/about">소개</a>',
  '/items': '<h1>목록</h1><a href="/items/1">하나</a> <a href="/items/2">둘</a>',
  '/items/1': '<h1>하나</h1><a href="/">홈</a>', '/items/2': '<h1>둘</h1><a href="/">홈</a>',
  '/about': '<h1>소개</h1><a href="/">홈</a>',
};

(async () => {
  const desktop = path.resolve(__dirname, '..');
  const shots = path.join(desktop, 'test-results');
  fs.mkdirSync(shots, { recursive: true });
  const server = http.createServer((q, s) => { const b = PAGES[q.url.split('?')[0]]; s.writeHead(b ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }); s.end(`<!doctype html><title>t</title>${b ?? '없음'}`); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${server.address().port}/`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wtp-desktop-smoke-'));
  // 앱 설정과 .env(가짜 계정). 값이 화면에 나오지 않는지 본다.
  const appJson = path.join(profile, 'site.app.json'), envFile = path.join(profile, 'site.env');
  fs.writeFileSync(appJson, JSON.stringify({ login: { url: `${site}login`, username: { role: 'textbox', name: '아이디' }, password: { role: 'textbox', name: '비밀번호' }, submit: { role: 'button', name: '로그인' }, success: { text: '로그아웃' }, env: { username: 'SMOKE_USER', password: 'SMOKE_PASS' } }, reset: { request: { method: 'POST', url: `${site}_reset` }, verify: { url: site, status: 200 } } }));
  fs.writeFileSync(envFile, 'SMOKE_USER=smoke-user-value\nSMOKE_PASS=smoke-pass-value\n');
  const env = { ...process.env, ANTHROPIC_API_KEY: 'smoke-not-a-key', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ args: [desktop, `--user-data-dir=${profile}`], env, executablePath: require(path.join(desktop, 'node_modules', 'electron')) });
  try {
    const errors = [];
    let win;
    for (let i = 0; i < 60 && !win; i++) { win = app.windows().find(w => w.url().endsWith('index.html')); if (!win) await new Promise(r => setTimeout(r, 500)); }
    assert.ok(win, '본 창이 뜬다');
    win.on('pageerror', e => errors.push(e.message));
    await win.waitForLoadState('domcontentloaded');
    // ①
    const engine = await win.evaluate(() => window.wtp.invoke('engine:get'));
    assert.equal(engine.state, 'ready', `엔진 준비: ${JSON.stringify(engine)}`);
    const models = await win.evaluate(() => window.wtp.invoke('models:list'));
    assert.ok(models.some(m => m.id.startsWith('claude-')), '엔진 가격표에서 모델 목록을 읽는다');
    // ④ 기본값, 그리고 미리 보기가 "일부만 계획"을 보이도록 종류 수를 1로
    const s = await win.evaluate(() => window.wtp.invoke('settings:save', { maxTemplates: 1 }));
    assert.equal(s.concurrency, 2, '동시 대화 기본값 2');
    await win.reload(); await win.waitForLoadState('domcontentloaded');
    await win.waitForTimeout(800);

    // ② 요청 → 설정 카드 → 미리 보기(요청 해석 호출은 닿지 않는 주소라 문장에서 주소만 읽는다)
    const send = async text => { const box = win.locator('#home-composer textarea, #chat-composer textarea').locator('visible=true').first(); await box.fill(text); await box.press('Enter'); };
    await send(`${site} 검사해 줘`);
    const card = win.locator('.config').last();
    await card.getByText(/페이지 종류 \d+개 발견/).waitFor({ timeout: 180_000 });
    const found = Number((await card.getByText(/페이지 종류 \d+개 발견/).textContent()).match(/종류 (\d+)개/)[1]);
    assert.ok(found >= 2, `종류 ${found}개`);
    assert.match(await card.innerText(), /지금 설정은 앞쪽 1개를 계획합니다/);
    await win.screenshot({ path: path.join(shots, 'smoke-survey.png') });
    await card.getByRole('button', { name: new RegExp(`${found}개 전부 계획하기`) }).click();
    assert.match(await win.locator('.config').last().innerText(), new RegExp(`페이지 종류 ${found}개까지 계획`), '전부 계획하기가 종류 수를 맞춘다');

    // ③ 첨부(파일 선택 창 대신) → 사이트에 저장 → 다음 요청에 자동으로 붙음
    await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }); }, [appJson, envFile]);
    await win.locator('.config').last().getByRole('button', { name: '앱 설정·.env 첨부' }).click();
    await win.locator('.config').last().getByRole('button', { name: /이 사이트\(.+\)에 저장/ }).click();
    await win.getByText(/이 사이트에 저장했습니다|앱 설정만 저장했습니다/).waitFor();
    // 새로 연 앱(첨부 없음)에서 같은 사이트를 요청한다.
    await win.reload(); await win.waitForLoadState('domcontentloaded'); await win.waitForTimeout(800);
    await send(`${site} 다시 검사해 줘`);
    const again = win.locator('.config').last();
    await again.getByText('저장된 사이트 설정을 붙였습니다.').waitFor({ timeout: 20_000 });
    const text = await win.locator('#thread').innerText();
    assert.doesNotMatch(text, /smoke-(user|pass)-value/, '계정 값은 화면에 나오지 않는다');
    await win.screenshot({ path: path.join(shots, 'smoke-saved-site.png') });

    assert.deepEqual(errors, [], '화면 오류 없음');
    console.log(`데스크톱 개발 실행 확인 통과: 엔진 ${engine.state}, 미리 보기 종류 ${found}개, 사이트 설정 저장·자동 첨부, 동시 대화 기본 2`);
  } finally {
    await app.close();
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
