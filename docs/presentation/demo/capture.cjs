// index.html의 시간표를 프레임 단위로 렌더링해 찍는다. 실시간 녹화가 아니어서 프레임이 끊기지 않는다.
//   node capture.cjs                 → frames/00000.jpg … (30fps 전체)
//   node capture.cjs --stills 0,9,20 → stills/t-<초>.png (확인용 정지 화면)
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { chromium } = require(path.resolve(__dirname, '../../../node_modules/playwright'));

const FPS = 30;
const stillsArg = process.argv.indexOf('--stills');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', (e) => { console.error('페이지 오류:', e.message); process.exitCode = 1; });
  await page.goto(pathToFileURL(path.join(__dirname, 'index.html')).href + '?capture');
  await page.evaluate(() => window.ready);
  const T = await page.evaluate(() => T);

  if (stillsArg > 0) {
    const dir = path.join(__dirname, 'stills');
    fs.mkdirSync(dir, { recursive: true });
    for (const s of process.argv[stillsArg + 1].split(',').map(Number)) {
      await page.evaluate((t) => render(t), s);
      await page.screenshot({ path: path.join(dir, `t-${s}.png`) });
    }
  } else {
    const dir = path.join(__dirname, 'frames');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
    const n = Math.round(T * FPS);  // 마지막 프레임(T)은 첫 프레임(0)과 같으므로 찍지 않는다
    for (let i = 0; i < n; i++) {
      await page.evaluate((t) => render(t), i / FPS);
      await page.screenshot({ path: path.join(dir, `${String(i).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92 });
      if (i % 300 === 0) console.log(`${i}/${n}`);
    }
    console.log(`완료: ${n}프레임`);
  }
  await browser.close();
})();
