const { chromium, request } = require(require.resolve('playwright', {
  paths: ['C:/Users/lsc05/Documents/ChatGPT/WebTeste'],
}));
const fs = require('fs');

const DEFECT = 'http://54.180.42.43:8003';
const NORMAL = 'http://54.180.42.43:8002';
fs.mkdirSync('shots', { recursive: true });

async function reset(base) {
  const api = await request.newContext();
  const response = await api.post(`${base}/_reset`);
  const result = { status: response.status(), ok: response.ok() };
  await api.dispose();
  return result;
}

async function login(page, base, email = 'demo@jipteo.kr', password = 'jipteo1234') {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page.locator('input[type="email"]').fill(email);
  await page.getByRole('button', { name: '계속', exact: true }).click();
  await page.locator('input[type="password"]').fill(password);
  await Promise.all([
    page.waitForLoadState('networkidle'),
    page.getByRole('button', { name: /로그인/ }).click(),
  ]);
}

async function rect(locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
  });
}

function overlap(a, b) {
  const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y));
  return { width: w, height: h, area: w * h };
}

async function headerCheck(page, base, path, shot) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
  const logo = page.getByRole('link', { name: '집터 홈', exact: true }).first();
  const sell = page.getByRole('link', { name: /집 내놓기|내 집 내놓기/ }).first();
  const a = await rect(logo);
  const b = await rect(sell);
  if (shot) await page.screenshot({ path: shot, fullPage: false });
  return { url: page.url(), logo: a, sell: b, overlap: overlap(a, b), gap: b.x - a.right };
}

async function accountCheck(page, base, shotPrefix) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await login(page, base);
  await page.goto(`${base}/account`, { waitUntil: 'networkidle' });
  const passwordInputs = page.locator('input[type="password"]');
  const count = await passwordInputs.count();
  const desktop = [];
  for (let i = 0; i < count; i++) {
    desktop.push(await passwordInputs.nth(i).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return { rect: { x:r.x,y:r.y,width:r.width,height:r.height }, background:s.backgroundColor, opacity:s.opacity, visibility:s.visibility, display:s.display };
    }));
  }
  if (shotPrefix) await page.screenshot({ path: `${shotPrefix}-desktop.png`, fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: 'networkidle' });
  const mobile = [];
  for (let i = 0; i < await passwordInputs.count(); i++) {
    mobile.push(await passwordInputs.nth(i).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return { rect: { x:r.x,y:r.y,width:r.width,height:r.height }, background:s.backgroundColor, opacity:s.opacity, visibility:s.visibility, display:s.display };
    }));
  }
  if (shotPrefix) await page.screenshot({ path: `${shotPrefix}-mobile.png`, fullPage: true });
  return { desktop, mobile };
}

async function ratesMobile(page, base, shot) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/loan/rates`, { waitUntil: 'networkidle' });
  const table = page.locator('table').first();
  const data = await table.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const chain = [];
    let node = el;
    while (node && chain.length < 5) {
      const s = getComputedStyle(node);
      chain.push({ tag: node.tagName, className: node.className, clientWidth: node.clientWidth, scrollWidth: node.scrollWidth, overflowX: s.overflowX });
      node = node.parentElement;
    }
    return { rect: { x:r.x,y:r.y,width:r.width,height:r.height,right:r.right }, viewport: innerWidth, chain, headers: [...el.querySelectorAll('th')].map(x => ({ text:x.innerText, rect:(() => { const q=x.getBoundingClientRect(); return {x:q.x,right:q.right,width:q.width}; })() })) };
  });
  if (shot) await page.screenshot({ path: shot, fullPage: false });
  return data;
}

async function loginReturn(base, path) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
  if (!(await page.locator('input[type="email"]').count())) {
    await Promise.all([
      page.waitForLoadState('networkidle'),
      page.getByRole('link', { name: '로그인하기', exact: true }).first().click(),
    ]);
  }
  const redirectUrl = page.url();
  await page.locator('input[type="email"]').fill('demo@jipteo.kr');
  await page.getByRole('button', { name: '계속', exact: true }).click();
  await page.locator('input[type="password"]').fill('jipteo1234');
  await Promise.all([page.waitForLoadState('networkidle'), page.getByRole('button', { name: /로그인/ }).click()]);
  const finalUrl = page.url();
  await browser.close();
  return { redirectUrl, finalUrl };
}

async function coveredControls(page, base, shot) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/search?sgg=36110`, { waitUntil: 'networkidle' });
  const names = ['새롬동', '나성동', '어진동', '집현동'];
  const results = [];
  for (const name of names) {
    const button = page.getByRole('button', { name, exact: true }).first();
    if (!(await button.count())) { results.push({ name, missing: true }); continue; }
    await button.scrollIntoViewIfNeeded();
    const info = await button.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const points = [
        [r.left+r.width/2, r.top+r.height/2],
        [r.left+2, r.top+2],
        [r.right-2, r.bottom-2],
      ];
      return { rect:{x:r.x,y:r.y,width:r.width,height:r.height}, points: points.map(([x,y]) => { const t=document.elementFromPoint(x,y); return {x,y,tag:t?.tagName,text:(t?.innerText||'').slice(0,80),same:t===el||el.contains(t)}; }) };
    });
    results.push({ name, ...info });
  }
  if (shot) await page.screenshot({ path: shot, fullPage: true });
  return results;
}

async function unitCards(page, base, shot) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${base}/search?sido=11&sgg=11440`, { waitUntil: 'networkidle' });
  const texts = await page.locator('a').filter({ hasText: /전용\s*\d/ }).evaluateAll((els) => els.slice(0, 10).map(e => e.innerText.replace(/\s+/g, ' ').trim()));
  if (shot) await page.screenshot({ path: shot, fullPage: false });
  return texts;
}

async function helpInquiry(base, shotPrefix) {
  await reset(base);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await login(page, base);
  await page.goto(`${base}/help`, { waitUntil: 'networkidle' });
  const beforeHeading = await page.getByRole('heading', { name: /내 문의 내역 \d+건/ }).textContent().catch(() => null);
  if (shotPrefix) await page.screenshot({ path: `${shotPrefix}-before.png`, fullPage: true });
  const select = page.locator('select').first();
  await select.selectOption({ label: '기타' });
  const titleInput = page.getByLabel('제목 *').or(page.getByLabel('제목')).first();
  await titleInput.fill('QA probe 문의 목록 갱신 확인');
  await page.locator('textarea').fill('문의 제출 뒤 기존 문의 목록이 함께 나타나는지 확인합니다.');
  await Promise.all([page.waitForLoadState('networkidle'), page.getByRole('button', { name: '문의 보내기' }).click()]);
  const afterHeading = await page.getByRole('heading', { name: /내 문의 내역 \d+건/ }).textContent().catch(() => null);
  const cards = await page.locator('main').innerText().catch(() => page.locator('body').innerText());
  if (shotPrefix) await page.screenshot({ path: `${shotPrefix}-after.png`, fullPage: true });
  await browser.close();
  await reset(base);
  return { beforeHeading, afterHeading, hasPriorAd: /A-00001|광고/.test(cards) };
}

async function mapCheck(page, base, shot) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${base}/complex/47190-1611`, { waitUntil: 'networkidle' });
  const body = await page.locator('body').innerText();
  if (shot) await page.screenshot({ path: shot, fullPage: true });
  return { failed: /지도를 불러오지 못했어요/.test(body), text: (body.match(/지도를 불러오지 못했어요[^\n]*/)||[])[0] || null };
}

async function loanPeriod(page, base, shot) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${base}/loan/rates`, { waitUntil: 'networkidle' });
  const select = page.locator('select').first();
  await select.selectOption({ label: '10억' });
  await page.getByRole('radio', { name: '40년', exact: true }).click();
  const link = page.getByRole('link', { name: /대출 계산/ }).last();
  const href = await link.getAttribute('href');
  await Promise.all([page.waitForLoadState('networkidle'), link.click()]);
  const periodInput = page.locator('input[type="number"]').last();
  const period = await periodInput.inputValue();
  if (shot) await page.screenshot({ path: shot, fullPage: false });
  return { href, finalUrl: page.url(), period };
}

async function runVersion(base, name, shots) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const out = {};
  out.resetBefore = await reset(base);
  out.header = await headerCheck(page, base, '/updates', shots ? `shots/${name}-header.png` : null);
  out.account = await accountCheck(page, base, shots ? `shots/${name}-account` : null);
  out.ratesMobile = await ratesMobile(page, base, shots ? `shots/${name}-rates-mobile.png` : null);
  out.searchControls = await coveredControls(page, base, shots ? `shots/${name}-search-controls.png` : null);
  out.units = await unitCards(page, base, shots ? `shots/${name}-units.png` : null);
  out.map = await mapCheck(page, base, shots ? `shots/${name}-map.png` : null);
  out.loanPeriod = await loanPeriod(page, base, shots ? `shots/${name}-loan-period.png` : null);
  await browser.close();
  out.sellReturn = await loginReturn(base, '/sell');
  await reset(base);
  out.helpReturn = await loginReturn(base, '/help');
  out.helpInquiry = await helpInquiry(base, shots ? `shots/${name}-help` : null);
  out.resetAfter = await reset(base);
  return out;
}

(async () => {
  const result = {
    checkedAt: new Date().toISOString(),
    defect: await runVersion(DEFECT, 'defect', true),
    normal: await runVersion(NORMAL, 'normal', false),
  };
  fs.writeFileSync('observations.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
})().catch(async (error) => {
  console.error(error);
  try { await reset(DEFECT); } catch {}
  try { await reset(NORMAL); } catch {}
  process.exitCode = 1;
});
