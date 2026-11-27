// 컷 4용: 실제 Maison(8081) /signup에서 정확히 8자 비밀번호로 가입을 한 번 제출하며
// 행동마다 화면을 찍어 assets/site/에 저장한다. 결함 때문에 거부되는 것이 정상이며,
// 가입이 성공하면(주소가 /signup을 벗어나면) 실패 코드로 멈춘다.
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.resolve(__dirname, '../../../node_modules/playwright'));

const BASE = process.env.DEMO_BASE || 'http://13.124.7.113:8081';
const OUT = path.join(__dirname, 'assets/site');
const W = 1280, H = 800;

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const frames = [];
  let n = 0;
  const shot = async (kind, extra = {}) => {
    const file = `f${String(n++).padStart(3, '0')}.png`;
    await page.screenshot({ path: path.join(OUT, file) });
    frames.push({ file, kind, ...extra });
  };
  const center = async (loc) => {
    const b = await loc.boundingBox();
    return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
  };

  await page.goto(`${BASE}/signup`, { waitUntil: 'networkidle' });
  await shot('load');

  const fields = [
    ['Name *', 'QA Demo'],
    ['Email *', `demo-loop-${Date.now()}@example.com`],
    ['Password *', 'abcd1234'],
  ];
  for (const [label, value] of fields) {
    const loc = page.getByLabel(label).first();
    const at = await center(loc);
    await loc.click();
    await shot('click', { at, field: label.replace(' *', '') });
    for (const ch of value) {
      await page.keyboard.type(ch);
      await shot('key', { field: label.replace(' *', '') });
    }
  }

  const btn = page.getByRole('button', { name: 'Create Account' });
  const at = await center(btn);
  const resp = page.waitForResponse((r) => r.url().includes('/api/auth/signup'), { timeout: 10000 });
  await btn.click();
  const r = await resp;
  await page.waitForTimeout(800);
  await shot('result', { at, status: r.status() });

  const url = page.url();
  const alert = await page.getByText('비밀번호는 8자 이상이어야 합니다').count();
  const meta = JSON.stringify({ base: BASE, url, status: r.status(), alert, frames }, null, 1);
  fs.writeFileSync(path.join(OUT, 'frames.json'), meta);
  fs.writeFileSync(path.join(OUT, 'frames.js'), `window.FRAMES = ${meta};
`);  // file:// 에서 fetch가 막혀 스크립트로도 둔다
  await browser.close();
  console.log(JSON.stringify({ frames: frames.length, status: r.status(), url, alert }));
  if (!url.endsWith('/signup') || r.ok()) {
    console.error('가입이 거부되지 않았다. 계정이 생겼을 수 있으니 사용자에게 알릴 것.');
    process.exit(2);
  }
})();
