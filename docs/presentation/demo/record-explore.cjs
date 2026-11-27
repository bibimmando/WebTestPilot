// 컷 4 앞뒤 장면 녹화(8081): .env 계정 로그인 → 탐색(목록·상세·장바구니) → 다음 시나리오 S308(Sign In 링크 이동).
// 로그인 말고는 쓰기가 없다. 이메일 칸은 페이지 안에서 흐리게 처리한 뒤 찍어 계정이 화면에 남지 않는다.
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.resolve(__dirname, '../../../node_modules/playwright'));

const BASE = process.env.DEMO_BASE || 'http://13.124.7.113:8081';
const OUT = path.join(__dirname, 'assets/explore');
const env = Object.fromEntries(fs.readFileSync(path.resolve(__dirname, '../../../.env'), 'utf8')
  .split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const USER = env.maison_id, PASS = env.maison_pw;
if (!USER || !PASS) throw new Error('.env에 maison_id / maison_pw가 없다');
const MASK = 'input[type=email],input[name*=mail i],input[autocomplete=username],input[autocomplete=email]{filter:blur(7px)!important}';

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const frames = [];
  let n = 0;

  async function session(page, prefix) {
    const shot = async (label, extra = {}) => {
      const file = `${prefix}${String(n++).padStart(3, '0')}.png`;
      await page.screenshot({ path: path.join(OUT, file) });
      frames.push({ file, label, url: page.url(), ...extra });
    };
    const center = async (loc) => {
      await loc.scrollIntoViewIfNeeded();
      const b = await loc.boundingBox();
      return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
    };
    // 스타일시트가 늦게 붙거나 끊기면 다시 불러온다(본문 배경색이 없으면 CSS 미적용)
    const settle = async (wait = 1300) => {  // 페이지 전환 페이드가 끝날 때까지
      for (let i = 0; i < 4; i++) {
        await page.waitForLoadState('networkidle');
        const styled = await page.evaluate(() => getComputedStyle(document.body).backgroundColor !== 'rgba(0, 0, 0, 0)');
        if (styled) break;
        await page.reload({ waitUntil: 'networkidle' });
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(wait);
      await page.evaluate(() => { for (const el of document.querySelectorAll('div,section,aside')) if (/^\s*demo account/i.test(el.innerText || '') && el.children.length < 8) el.style.filter = 'blur(7px)'; });
    };
    return { shot, center, settle };
  }

  // 1) 로그인 + 탐색 (계정 칸 흐림)
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript((css) => document.addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s);
  }), MASK);
  const page = await ctx.newPage();
  const { shot, center, settle } = await session(page, 'e');

  await page.goto(`${BASE}/`);
  await settle(1800);
  await shot('home');
  await page.goto(`${BASE}/login`);
  await settle();
  await shot('login');
  const email = page.getByLabel('Email *').first();
  const pw = page.getByLabel('Password *').first();
  let at = await center(email);
  await email.click();
  await shot('email-click', { at });
  for (let i = 0; i < USER.length; i++) {
    await page.keyboard.type(USER[i]);
    if (i % 4 === 3 || i === USER.length - 1) await shot('email-key');
  }
  at = await center(pw);
  await pw.click();
  await shot('pw-click', { at });
  for (const ch of PASS) { await page.keyboard.type(ch); await shot('pw-key'); }
  const submit = page.getByRole('button', { name: /^Sign In$/ });
  at = await center(submit);
  await submit.click();
  await page.getByRole('button', { name: /^계정 메뉴 \(.+\)$/ }).waitFor({ timeout: 10000 });
  await settle(1800);
  await shot('login-done', { at });

  const shop = page.getByRole('link', { name: 'SHOP ALL' }).first();
  at = await center(shop);
  await shop.click();
  await settle();
  await shot('products', { at });

  const card = page.locator('a[href^="/product/"]').first();
  at = await center(card);
  await shot('products-scrolled');
  await card.click();
  await settle();
  await shot('product', { at });

  const cart = page.locator('header a[href="/cart"]').first();
  at = await center(cart);
  await cart.click();
  await settle();
  await shot('cart', { at });
  await ctx.close();

  // 2) 다음 시나리오 S308: /signup의 Sign In 링크 → /login (비로그인, 읽기 전용)
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p2 = await ctx2.newPage();
  const s2 = await session(p2, 's');
  await p2.goto(`${BASE}/signup`);
  await s2.settle();
  await s2.shot('s308-start');
  const link = p2.getByRole('link', { name: 'Sign In' }).last();
  at = await s2.center(link);
  await link.click();
  await p2.waitForURL('**/login');
  await s2.settle();
  await s2.shot('s308-done', { at });
  await ctx2.close();
  await browser.close();

  const meta = JSON.stringify({ base: BASE, frames }, null, 1);
  fs.writeFileSync(path.join(OUT, 'frames.json'), meta);
  fs.writeFileSync(path.join(OUT, 'frames.js'), `window.EXPLORE = ${meta};\n`);
  console.log(frames.map((f) => `${f.file} ${f.label} ${f.url.replace(BASE, '')} ${f.at ? f.at.x + ',' + f.at.y : ''}`).join('\n'));
})();
