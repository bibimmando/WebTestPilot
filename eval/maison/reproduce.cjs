const fs = require('fs');
const path = require('path');
const { chromium, request } = require(require.resolve('playwright', {
  paths: ['C:/Users/lsc05/Documents/ChatGPT/WebTeste'],
}));

const base = 'http://13.124.7.113:8081';
const shots = path.join(__dirname, 'shots');
fs.mkdirSync(shots, { recursive: true });

async function reset() {
  const api = await request.newContext();
  const response = await api.post(`${base}/_reset`);
  const result = { status: response.status(), ok: response.ok() };
  await api.dispose();
  if (!result.ok) throw new Error(`reset failed: ${result.status}`);
  return result;
}

async function login(page) {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('Email *').fill('demo@maison.com');
  await page.getByLabel('Password *').fill('demo1234');
  const loginResponse = page.waitForResponse((response) => response.url().includes('/api/auth/login'));
  await page.getByRole('button', { name: 'Sign In' }).click();
  const response = await loginResponse;
  if (!response.ok()) throw new Error(`login failed: ${response.status()}`);
  return page.url();
}

async function layout(page, pathname, viewport, screenshot, selectors = []) {
  await page.setViewportSize(viewport);
  await page.goto(`${base}${pathname}`, { waitUntil: 'networkidle' });
  const metrics = await page.evaluate((wanted) => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
    };
    return {
      viewport: { width: innerWidth, height: innerHeight },
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      elements: Object.fromEntries(wanted.map((selector) => [selector, box(document.querySelector(selector))])),
    };
  }, selectors);
  await page.screenshot({ path: path.join(shots, screenshot), fullPage: true });
  return metrics;
}

async function inputVisibility(page, pathname, viewport, screenshot) {
  await page.setViewportSize(viewport);
  await page.goto(`${base}${pathname}`, { waitUntil: 'networkidle' });
  const input = page.locator('input[type=password]').first();
  const count = await input.count();
  let measurement = { count };
  if (count) {
    await input.fill('Probe123!');
    measurement = await input.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const atCenter = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      const s = getComputedStyle(el);
      return {
        count: 1,
        box: { x: r.x, y: r.y, width: r.width, height: r.height },
        centerElement: atCenter?.tagName || null,
        centerIsInput: atCenter === el,
        valueLength: el.value.length,
        backgroundColor: s.backgroundColor,
        opacity: s.opacity,
        visibility: s.visibility,
      };
    });
  }
  await page.screenshot({ path: path.join(shots, screenshot), fullPage: true });
  return measurement;
}

(async () => {
  const results = { resetBefore: await reset() };
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();

  // N1: identify the observed card by its displayed product name, not by position.
  await page.goto(`${base}/product/arc-pendant-light`, { waitUntil: 'networkidle' });
  const orb = page.getByRole('link', { name: /Orb Table Lamp/ }).first();
  results.N1 = { href: await orb.getAttribute('href'), cardText: (await orb.innerText()).trim() };
  await orb.click();
  await page.waitForLoadState('networkidle');
  results.N1.destination = page.url();
  results.N1.heading = await page.getByRole('heading', { level: 1 }).first().innerText();
  await page.screenshot({ path: path.join(shots, 'n1-related-product.png'), fullPage: false });

  // F3: the plus button is identified by the public SVG icon in the quantity control.
  await page.goto(`${base}/product/arc-pendant-light`, { waitUntil: 'networkidle' });
  const plus = page.locator('button:has(svg.lucide-plus)').first();
  const quantityText = async () => page.locator('button:has(svg.lucide-minus)').first().locator('xpath=following-sibling::*[1]').textContent().catch(() => null);
  const quantityContainer = plus.locator('xpath=..');
  results.F3 = { before: (await quantityContainer.innerText()).trim(), plusDisabled: await plus.isDisabled() };
  await plus.click();
  results.F3.after = (await quantityContainer.innerText()).trim();
  results.F3.quantitySibling = await quantityText();
  await page.screenshot({ path: path.join(shots, 'f3-quantity.png'), fullPage: false });

  // V5: exactly eight non-space characters satisfy the visible minimum-length instruction.
  await page.goto(`${base}/signup`, { waitUntil: 'networkidle' });
  await page.getByLabel('Name *').fill('Maison Probe');
  await page.getByLabel('Email *').fill(`maison.probe.${Date.now()}@example.com`);
  await page.getByLabel('Password *').fill('Ab12!xyz');
  const signupResponse = page.waitForResponse((r) => r.url().includes('/api/auth/signup')).catch(() => null);
  await page.getByRole('button', { name: 'Create Account' }).click();
  const signupResult = await signupResponse;
  await page.waitForTimeout(500);
  results.V5 = {
    url: page.url(),
    responseStatus: signupResult ? signupResult.status() : null,
    alerts: await page.getByRole('alert').allTextContents(),
    helpText: await page.getByText(/8자 이상/).allTextContents(),
  };
  await page.screenshot({ path: path.join(shots, 'v5-eight-character-password.png'), fullPage: false });

  // F1, F2, V2 require the seeded test account.
  await reset();
  results.loginDestination = await login(page);
  await page.goto(`${base}/product/arc-pendant-light`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Add to Wishlist' }).click();
  await page.goto(`${base}/wishlist`, { waitUntil: 'networkidle' });
  results.F1 = {
    savedText: await page.getByText(/piece saved/).allTextContents(),
    productHeadingCount: await page.getByRole('heading', { name: 'Arc Pendant Light' }).count(),
    mainText: (await page.locator('main').innerText()).trim(),
  };
  await page.screenshot({ path: path.join(shots, 'f1-wishlist-missing-card.png'), fullPage: false });

  await page.goto(`${base}/product/arc-pendant-light`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Add to Bag' }).click();
  results.F2 = { statusAfterAdd: await page.getByRole('status').allTextContents() };
  await page.goto(`${base}/cart`, { waitUntil: 'networkidle' });
  results.F2.cartHeading = await page.getByRole('heading', { level: 1 }).first().innerText();
  results.F2.productHeadingCount = await page.getByRole('heading', { name: 'Arc Pendant Light' }).count();
  await page.screenshot({ path: path.join(shots, 'f2-cart-empty-after-add.png'), fullPage: false });

  await page.goto(`${base}/account`, { waitUntil: 'networkidle' });
  const displayName = page.getByLabel('Display Name *');
  results.V2 = { before: await displayName.inputValue() };
  await displayName.fill('   ');
  await page.getByRole('button', { name: 'Save Name' }).click();
  await page.waitForTimeout(500);
  results.V2.after = await displayName.inputValue();
  results.V2.status = await page.getByRole('status').allTextContents();
  results.V2.accountMenu = await page.getByRole('button', { name: /계정 메뉴/ }).getAttribute('aria-label');
  await page.screenshot({ path: path.join(shots, 'v2-blank-display-name.png'), fullPage: false });

  // U1 representatives: compare actual document width with the mobile viewport.
  results.U1 = {};
  for (const [name, pathname, selectors] of [
    ['home', '/', ['main']],
    ['products', '/products', ['main']],
    ['about', '/about', ['main']],
    ['order', '/order/MA-1001', ['main']],
  ]) {
    results.U1[name] = await layout(page, pathname, { width: 390, height: 844 }, `u1-${name}-mobile.png`, selectors);
  }

  // U5: quantify header/body overlap at representative desktop and mobile pages.
  results.U5 = {};
  for (const [name, pathname, viewport] of [
    ['shippingDesktop', '/info/shipping-returns', { width: 1280, height: 720 }],
    ['shippingMobile', '/info/shipping-returns', { width: 390, height: 844 }],
    ['infoMobile', '/info', { width: 390, height: 844 }],
    ['cookiesDesktop', '/info/cookies', { width: 1280, height: 720 }],
  ]) {
    await page.setViewportSize(viewport);
    await page.goto(`${base}${pathname}`, { waitUntil: 'networkidle' });
    const overlap = await page.evaluate(() => {
      const header = document.querySelector('header');
      const h1 = document.querySelector('h1');
      const breadcrumb = document.querySelector('main a');
      const box = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
      };
      const hb = box(header), tb = box(h1), bb = box(breadcrumb);
      return {
        header: hb,
        heading: tb,
        breadcrumb: bb,
        headingOverlapPx: hb && tb ? Math.max(0, Math.min(hb.bottom, tb.bottom) - Math.max(hb.y, tb.y)) : null,
        breadcrumbOverlapPx: hb && bb ? Math.max(0, Math.min(hb.bottom, bb.bottom) - Math.max(hb.y, bb.y)) : null,
      };
    });
    results.U5[name] = overlap;
    await page.screenshot({ path: path.join(shots, `u5-${name}.png`), fullPage: false });
  }

  // U2: report title boxes whose rendered content exceeds their boxes without an ellipsis.
  results.U2 = {};
  for (const [name, pathname] of [['products', '/products'], ['harvest', '/product/harvest-dining-table']]) {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`${base}${pathname}`, { waitUntil: 'networkidle' });
    results.U2[name] = await page.locator('h3').evaluateAll((els) => els.map((el) => {
      const s = getComputedStyle(el);
      return {
        text: el.textContent.trim(),
        clientWidth: el.clientWidth,
        scrollWidth: el.scrollWidth,
        overflow: s.overflow,
        whiteSpace: s.whiteSpace,
        textOverflow: s.textOverflow,
      };
    }).filter((x) => x.scrollWidth > x.clientWidth));
    await page.screenshot({ path: path.join(shots, `u2-${name}.png`), fullPage: true });
  }

  // U3: use keyboard Tab and compare the active element's focus styles.
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await page.locator('body').click({ position: { x: 2, y: 2 } });
  results.U3 = [];
  for (let i = 0; i < 15; i += 1) {
    await page.keyboard.press('Tab');
    results.U3.push(await page.evaluate(() => {
      const el = document.activeElement;
      const s = getComputedStyle(el);
      return {
        tag: el.tagName,
        text: (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80),
        focusVisible: el.matches(':focus-visible'),
        outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`,
        boxShadow: s.boxShadow,
        borderColor: s.borderColor,
        backgroundColor: s.backgroundColor,
      };
    }));
  }
  await page.screenshot({ path: path.join(shots, 'u3-focus-indicator.png'), fullPage: false });

  // Visual-model findings: prove whether the password input is actually covered and unusable.
  const publicContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const publicPage = await publicContext.newPage();
  results.passwordVisuals = {
    loginDesktop: await inputVisibility(publicPage, '/login', { width: 1280, height: 720 }, 'fp-login-desktop.png'),
    loginMobile: await inputVisibility(publicPage, '/login', { width: 390, height: 844 }, 'fp-login-mobile.png'),
    signupDesktop: await inputVisibility(publicPage, '/signup', { width: 1280, height: 720 }, 'fp-signup-desktop.png'),
    signupMobile: await inputVisibility(publicPage, '/signup', { width: 390, height: 844 }, 'fp-signup-mobile.png'),
  };
  await publicContext.close();
  await page.setViewportSize({ width: 390, height: 844 });
  results.passwordVisuals.accountMobile = await inputVisibility(page, '/account', { width: 390, height: 844 }, 'fp-account-mobile.png');

  // Hold item: the named FAQ belongs to /info/faq, not the shipping article.
  await page.goto(`${base}/info/shipping-returns`, { waitUntil: 'networkidle' });
  results.holdFaq = { shippingPageCount: await page.getByRole('button', { name: '배송비는 얼마인가요?' }).count() };
  await page.goto(`${base}/info/faq`, { waitUntil: 'networkidle' });
  results.holdFaq.faqPageCount = await page.getByRole('button', { name: '배송비는 얼마인가요?' }).count();

  await browser.close();
  results.resetAfter = await reset();
  console.log(JSON.stringify(results, null, 2));
})().catch(async (error) => {
  console.error(error);
  try { console.error('resetAfterFailure', await reset()); } catch (resetError) { console.error(resetError); }
  process.exit(1);
});
