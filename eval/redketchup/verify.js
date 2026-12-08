const fs = require('fs');
const path = require('path');
const { chromium } = require(require.resolve('playwright', {
  paths: ['C:/Users/lsc05/Documents/ChatGPT/WebTeste'],
}));

const baseUrl = 'https://redketchup.io';
const shotsDir = path.join(__dirname, 'shots');
fs.mkdirSync(shotsDir, { recursive: true });

const results = {};

async function open(page, pathname) {
  await page.goto(`${baseUrl}${pathname}`, {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  await page.waitForTimeout(1_200);
}

async function screenshot(page, name, fullPage = false) {
  await page.screenshot({
    path: path.join(shotsDir, name),
    fullPage,
  });
  return `shots/${name}`;
}

async function verifyColorPicker(page) {
  await open(page, '/color-picker');
  const css = page.locator('input[ng-model="picker.color.css"]');
  const hex = page.locator('input[ng-model="picker.color.hex"]');
  const components = page.locator('input[type="number"][ng-model="color.components[$index].value"]');
  const red = components.nth(0);
  const green = components.nth(1);
  const blue = components.nth(2);

  await green.fill('0');
  await blue.fill('0');
  await red.fill('255');
  await red.press('Tab');
  const beforeRange = { red: await red.inputValue(), hex: await hex.inputValue() };
  await red.fill('256');
  await red.press('Tab');
  const afterRange = { red: await red.inputValue(), hex: await hex.inputValue() };
  const rangeShot = await screenshot(page, 'color-range-256.png');

  await css.fill('turquoise');
  await css.press('Tab');
  const beforeName = { css: await css.inputValue(), hex: await hex.inputValue() };
  await css.fill('turquois');
  await css.press('Tab');
  const afterName = { css: await css.inputValue(), hex: await hex.inputValue() };
  const nameShot = await screenshot(page, 'invalid-css-name.png');

  results.color = { beforeRange, afterRange, rangeShot, beforeName, afterName, nameShot };
}

async function verifyFavicon(page) {
  await open(page, '/favicon-generator');
  const text = page.locator('input[ng-model="favicon.text"]');
  await text.fill('');
  const generate = page.locator('a.btn-save');
  await generate.click();
  await page.waitForTimeout(600);
  const bodyText = await page.locator('body').innerText();
  const countdown = /download will begin in \d+ seconds/i.test(bodyText);
  const downloadStarted = /redketchup\.zip is downloading/i.test(bodyText);
  const guidance = /Set 1 or 2 characters in the Text field\./i.test(bodyText);
  const shot = await screenshot(page, 'favicon-empty-text.png');
  results.favicon = { countdown, downloadStarted, guidance, shot };
}

async function verifyCopy(page) {
  const checks = [
    ['/image-resizer', 'Flip horizontaly'],
    ['/gif-resizer', 'Flip horizontaly'],
    ['/icon-converter', 'Flip horizontaly'],
    ['/account', 'Signin in with'],
    ['/background-remover/help', 'The lower the value, the smallest the file size.'],
  ];
  results.copy = [];
  for (const [pathname, text] of checks) {
    await open(page, pathname);
    const bodyText = await page.locator('body').innerText();
    const bodyContent = await page.locator('body').textContent();
    const titled = page.locator(`[title="${text}"]`);
    const found = bodyText.includes(text) || bodyContent.includes(text) || await titled.count() > 0;
    const slug = pathname.replace(/^\//, '').replaceAll('/', '-') || 'home';
    let shot = null;
    if (found) {
      const match = await titled.count() ? titled.first() : page.getByText(text, { exact: false }).first();
      if (await match.count() && await match.isVisible()) {
        await match.scrollIntoViewIfNeeded();
        await match.hover();
        await page.waitForTimeout(250);
        shot = await screenshot(page, `copy-${slug}.png`);
      }
    }
    results.copy.push({ pathname, text, found, shot });
  }
}

async function verifyIconEditor(page) {
  await open(page, '/icon-editor');
  const add = page.getByText('Add a New Image Entry', { exact: false }).first();
  await add.click();
  await page.getByText('Custom size and format...', { exact: true }).click();
  await page.waitForTimeout(300);

  const inputs = page.locator('input[type="number"]:visible');
  const count = await inputs.count();
  const values = [];
  for (let i = 0; i < count; i += 1) values.push(await inputs.nth(i).inputValue());
  const checkboxes = page.locator('input[type="checkbox"]:visible');
  const checkboxCount = await checkboxes.count();
  const checkboxStates = [];
  for (let i = 0; i < checkboxCount; i += 1) {
    checkboxStates.push({ checked: await checkboxes.nth(i).isChecked() });
  }

  results.iconEditor = { count, values, checkboxCount, checkboxStates, attempted: false };
  if (count >= 2 && checkboxCount > 0) {
    const width = inputs.nth(0);
    const height = inputs.nth(1);
    const lock = checkboxes.last();
    if (!(await lock.isChecked())) await lock.check({ force: true });
    await width.fill('32');
    await width.press('Tab');
    await height.fill('32');
    await height.press('Tab');
    await width.fill('257');
    await width.press('Tab');
    results.iconEditor.attempted = true;
    results.iconEditor.after = {
      width: await width.inputValue(),
      height: await height.inputValue(),
      locked: await lock.isChecked(),
    };
    results.iconEditor.shot = await screenshot(page, 'icon-editor-aspect-lock.png');
  }
}

async function verifyHelpToc(page) {
  const pages = [
    ['/background-remover/help', 'Select Image'],
    ['/image-compressor/help', 'Compress Image'],
  ];
  results.helpToc = [];
  for (const [pathname, label] of pages) {
    await open(page, pathname);
    const target = page.getByText(label, { exact: true }).first();
    const targetInfo = await target.evaluate((el) => ({
      tag: el.tagName,
      role: el.getAttribute('role'),
      tabindex: el.getAttribute('tabindex'),
      cursor: getComputedStyle(el).cursor,
    }));
    const beforeY = await page.evaluate(() => scrollY);
    await target.click();
    await page.waitForTimeout(250);
    const afterY = await page.evaluate(() => scrollY);

    await open(page, pathname);
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Tab');
    const firstFocus = await page.evaluate(() => ({
      tag: document.activeElement?.tagName,
      text: (document.activeElement?.textContent || '').trim().slice(0, 120),
      href: document.activeElement?.getAttribute('href'),
    }));
    await page.keyboard.press('Tab');
    const secondFocus = await page.evaluate(() => ({
      tag: document.activeElement?.tagName,
      text: (document.activeElement?.textContent || '').trim().slice(0, 120),
      href: document.activeElement?.getAttribute('href'),
    }));
    const slug = pathname.split('/')[1];
    const shot = await screenshot(page, `help-toc-${slug}.png`);
    results.helpToc.push({ pathname, label, targetInfo, beforeY, afterY, firstFocus, secondFocus, shot });
  }
}

async function verifyScreenChecks(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/');
  const h1 = page.locator('h1').first();
  const headingMetrics = await h1.evaluate((el) => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      text: el.textContent.trim(),
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      rectHeight: rect.height,
      lineHeight: style.lineHeight,
      overflow: style.overflow,
      overflowY: style.overflowY,
    };
  });
  const headingShot = await screenshot(page, 'mobile-heading-clipped.png');

  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, '/');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  const focusRows = [];
  for (let i = 0; i < 15; i += 1) {
    await page.keyboard.press('Tab');
    focusRows.push(await page.evaluate(() => {
      const el = document.activeElement;
      const s = getComputedStyle(el);
      return {
        tag: el?.tagName,
        text: (el?.textContent || '').trim().slice(0, 80),
        outline: s.outline,
        boxShadow: s.boxShadow,
        borderColor: s.borderColor,
        backgroundColor: s.backgroundColor,
      };
    }));
  }
  const noVisibleIndicator = focusRows.filter((row) =>
    (!row.outline || row.outline.includes(' none ')) &&
    (!row.boxShadow || row.boxShadow === 'none')
  ).length;
  const focusShot = await screenshot(page, 'desktop-focus-indicator.png');
  results.screenChecks = {
    headingMetrics,
    headingShot,
    focusRows,
    noVisibleIndicator,
    focusShot,
  };
}

async function verifyHelpOverflow(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/background-remover/help');
  const usage = page.getByText('Usage', { exact: true }).first();
  await usage.scrollIntoViewIfNeeded();
  const metrics = await usage.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const table = el.closest('table');
    const tableRect = table?.getBoundingClientRect();
    return {
      viewportWidth: innerWidth,
      usageLeft: rect.left,
      usageRight: rect.right,
      usageWidth: rect.width,
      tableLeft: tableRect?.left,
      tableRight: tableRect?.right,
      tableWidth: tableRect?.width,
      bodyScrollWidth: document.body.scrollWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
    };
  });
  const shot = await screenshot(page, 'mobile-help-table-overflow.png');
  results.helpOverflow = { metrics, shot };
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await verifyColorPicker(page);
    await verifyFavicon(page);
    await verifyCopy(page);
    await verifyIconEditor(page);
    await verifyHelpToc(page);
    await verifyScreenChecks(page);
    await verifyHelpOverflow(page);
  } finally {
    await browser.close();
  }
  process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
