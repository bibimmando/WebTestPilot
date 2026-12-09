const fs = require('fs');
const { chromium, request } = require(require.resolve('playwright', {
  paths: ['C:/Users/lsc05/Documents/ChatGPT/WebTeste'],
}));

const bad = 'http://13.124.7.113:8081';
const good = 'http://13.124.7.113:8080';
const results = {};

async function reset(base) {
  const api = await request.newContext();
  const response = await api.post(`${base}/_reset`);
  await api.dispose();
  return response.status();
}

async function ready(page, path) {
  await page.goto(`${bad}${path}`);
  await page.waitForFunction(() => !document.title.startsWith('불러오는 중'), null, { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(300);
}

async function mobileGeometry(page, path) {
  await ready(page, path);
  return page.evaluate(() => ({
    viewport: innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    overflow: [...document.querySelectorAll('body *')]
      .map(e => ({ text: (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 80), right: e.getBoundingClientRect().right }))
      .filter(x => x.right > innerWidth + 1)
      .sort((a, b) => b.right - a.right)
      .slice(0, 3),
  }));
}

(async () => {
  fs.mkdirSync('shots', { recursive: true });
  results.resetBefore = await reset(bad);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();

  await ready(page, '/product/arc-pendant-light');
  const orb = page.getByRole('link', { name: /Orb Table Lamp/ });
  results.recommendation = { card: 'Orb Table Lamp', href: await orb.getAttribute('href') };
  await orb.click();
  await page.waitForTimeout(500);
  results.recommendation.actualTitle = await page.locator('h1').innerText();
  await page.screenshot({ path: 'shots/recommendation-wrong-target.png', fullPage: true });

  await ready(page, '/signup');
  await page.getByLabel(/Name/).fill('Maison QA Verify');
  await page.getByLabel(/Email/).fill(`maison.verify.${Date.now()}@example.com`);
  await page.getByLabel(/Password/).fill('Ab12!xyz');
  await page.getByRole('button', { name: /Create Account/i }).click();
  await page.waitForTimeout(900);
  results.signup8 = { url: page.url(), body: (await page.locator('body').innerText()).match(/.{0,20}8.{0,30}/)?.[0] || '' };

  await ready(page, '/products');
  const initialCards = await page.locator('main h3').count();
  await page.getByRole('button', { name: /CERAMICS/i }).click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: /^ALL$/i }).click();
  await page.waitForTimeout(500);
  results.allFilter = { initialCards, url: page.url(), cards: await page.locator('main h3').count(), bodyCount: (await page.locator('main').innerText()).match(/\d+ pieces?/)?.[0] || '' };

  await ready(page, '/product/arc-pendant-light');
  const quantity = page.getByText('Quantity', { exact: true }).locator('..');
  const before = await quantity.locator('span').nth(1).innerText();
  await quantity.getByRole('button').nth(1).click();
  await page.waitForTimeout(350);
  results.quantity = { before, after: await quantity.locator('span').nth(1).innerText() };
  await page.getByRole('button', { name: 'ADD TO BAG' }).click();
  await page.waitForTimeout(500);
  results.addBagToast = (await page.locator('body').innerText()).match(/\d+ × Arc Pendant Light added to your bag\./)?.[0] || '';
  await ready(page, '/cart');
  results.cart = { heading: await page.locator('h1').innerText(), productCards: await page.locator('main h3').count() };
  await page.screenshot({ path: 'shots/cart-empty-after-add.png', fullPage: true });

  await reset(bad);
  await ready(page, '/product/arc-pendant-light');
  await page.getByRole('button', { name: 'ADD TO WISHLIST' }).click();
  await page.waitForTimeout(450);
  await ready(page, '/wishlist');
  const wishText = await page.locator('main').innerText();
  results.wishlist = { saved: wishText.match(/\d+ pieces? saved/)?.[0] || '', cards: await page.locator('main h3').count(), addAll: await page.getByRole('button', { name: /Add All to Bag/i }).count() };
  if (results.wishlist.addAll) {
    await page.getByRole('button', { name: /Add All to Bag/i }).click();
    await page.waitForTimeout(450);
    results.wishlist.afterAddAll = (await page.locator('main').innerText()).match(/\d+ pieces? saved/)?.[0] || '';
    results.wishlist.toast = (await page.locator('body').innerText()).match(/\d+ piece moved to your bag\./)?.[0] || '';
  }
  await page.screenshot({ path: 'shots/wishlist-count-without-card.png', fullPage: true });

  await ready(page, '/login');
  await page.getByLabel(/Email/).fill('demo@maison.com');
  await page.getByLabel(/Password/).fill('demo1234');
  await page.getByRole('button', { name: /Sign In/i }).click();
  await page.waitForTimeout(700);
  await ready(page, '/account');
  const display = page.getByLabel(/Display Name/i);
  results.accountBefore = await display.inputValue();
  await display.fill('   ');
  const accountForm = display.locator('xpath=ancestor::form');
  await accountForm.getByRole('button').click();
  await page.waitForTimeout(500);
  results.accountBlank = { value: await display.inputValue(), accountButton: await page.getByRole('button', { name: /계정 메뉴/ }).getAttribute('aria-label'), body: (await accountForm.innerText()).slice(-160) };

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mp = await mobile.newPage();
  for (const path of ['/', '/products', '/about', '/order/MA-1001']) results[`mobile:${path}`] = await mobileGeometry(mp, path);
  await ready(mp, '/about');
  await mp.screenshot({ path: 'shots/mobile-about-overflow.png', fullPage: true });

  const overlaps = {};
  for (const path of ['/info/shipping-returns', '/info']) {
    await ready(page, path);
    overlaps[path] = await page.evaluate(() => {
      const header = document.querySelector('header');
      const h1 = document.querySelector('h1');
      const a = header?.getBoundingClientRect(), b = h1?.getBoundingClientRect();
      return { headerBottom: a?.bottom, titleTop: b?.top, titleBottom: b?.bottom, overlaps: !!(a && b && a.bottom > b.top) };
    });
  }
  results.headerOverlap = overlaps;
  await ready(page, '/info/shipping-returns');
  await page.screenshot({ path: 'shots/header-overlap.png', fullPage: false });

  await ready(page, '/');
  const logo = page.getByRole('link', { name: 'Maison', exact: true }).first();
  const style = async () => logo.evaluate(e => { const s = getComputedStyle(e); return { outline: s.outline, boxShadow: s.boxShadow, border: s.border }; });
  results.focus = { before: await style() };
  await logo.focus();
  results.focus.after = await style();
  await page.screenshot({ path: 'shots/focus-invisible.png', fullPage: false });

  await ready(page, '/product/harvest-dining-table');
  results.clippedText = await page.getByRole('heading', { name: 'Woven Lounge Chair', exact: true }).evaluate(e => {
    const s = getComputedStyle(e); return { clientWidth: e.clientWidth, scrollWidth: e.scrollWidth, overflow: s.overflow, textOverflow: s.textOverflow, whiteSpace: s.whiteSpace };
  });

  await mobile.close();
  await context.close();
  await browser.close();
  results.resetAfter = await reset(bad);
  fs.writeFileSync('browser-observations.json', JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
})().catch(async error => {
  try { results.resetAfterError = await reset(bad); } catch {}
  fs.writeFileSync('browser-observations.json', JSON.stringify({ ...results, error: String(error.stack || error) }, null, 2));
  console.error(error);
  process.exitCode = 1;
});
