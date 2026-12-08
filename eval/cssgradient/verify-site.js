const { chromium } = require(require.resolve('playwright', {
  paths: ['C:/Users/lsc05/Documents/ChatGPT/WebTeste'],
}));

const fs = require('fs');
const path = require('path');

const BASE = 'https://cssgradient.io';
const SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

async function open(page, pathname) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    await page.goto(`${BASE}${pathname}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForTimeout(1_500);
    const bodyLength = await page.locator('body').innerText().then((text) => text.length).catch(() => 0);
    const textInputCount = await page.locator('input:not([type]), input[type="text"]').count();
    const rootReady = pathname !== '/' || textInputCount > 0;
    if (!rootReady || bodyLength <= 100) {
      console.error(JSON.stringify({ pathname, attempt, url: page.url(), title: await page.title(), bodyLength, textInputCount }));
    }
    if (bodyLength > 100 && rootReady) return;
  }
  throw new Error(`Page did not reach a usable state after retry: ${pathname}`);
}

async function screenshot(page, filename, fullPage = false) {
  await page.screenshot({ path: path.join(SHOTS, filename), fullPage });
  return `shots/${filename}`;
}

async function focusTrace(page, wantedNames, maxTabs = 30) {
  const rows = [];
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  for (let i = 0; i < maxTabs; i += 1) {
    await page.keyboard.press('Tab');
    const row = await page.evaluate(() => {
      const e = document.activeElement;
      const s = getComputedStyle(e);
      return {
        tag: e?.tagName,
        text: (e?.innerText || '').trim(),
        aria: e?.getAttribute?.('aria-label'),
        placeholder: e?.getAttribute?.('placeholder'),
        focusVisible: e?.matches?.(':focus-visible') || false,
        outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`,
        boxShadow: s.boxShadow,
        borderColor: s.borderColor,
        backgroundColor: s.backgroundColor,
      };
    });
    rows.push(row);
    if (wantedNames.includes(row.text)) break;
  }
  return rows;
}

async function run() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const result = {};

  // 2장 버그 + 6장 중복 후보: 잘못된 HEX가 생성 CSS를 오염시키는지 확인.
  await open(page, '/');
  const editorHex = page.locator('input:not([type]), input[type="text"]').first();
  await editorHex.fill('#123456');
  await page.waitForTimeout(300);
  const validCss = await page.locator('code').first().innerText();
  await editorHex.fill('#GGGGGG');
  await page.waitForTimeout(300);
  const invalidCss = await page.locator('code').first().innerText();
  result.invalidHex = {
    validCss,
    invalidCss,
    valueAfterInvalid: await editorHex.inputValue(),
    screenshot: await screenshot(page, 'invalid-hex.png'),
  };

  // 5장 화면 점검: 실제 키보드 Tab 포커스에서 표시 스타일을 기록.
  await open(page, '/');
  const radialBefore = await page.getByRole('button', { name: 'Radial', exact: true }).evaluate((e) => {
    const s = getComputedStyle(e);
    return { outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`, boxShadow: s.boxShadow, borderColor: s.borderColor, backgroundColor: s.backgroundColor };
  });
  const focusRows = await focusTrace(page, ['Radial']);
  const radialFocused = focusRows.at(-1);
  result.generatorFocus = {
    before: radialBefore,
    focused: radialFocused,
    trace: focusRows,
    screenshot: await screenshot(page, 'focus-radial.png'),
  };

  await open(page, '/shades-of-blue/');
  const htmlFilter = page.getByRole('button', { name: 'HTML', exact: true });
  const filterBefore = await htmlFilter.evaluate((e) => {
    const s = getComputedStyle(e);
    return { outline: s.outline, boxShadow: s.boxShadow, borderColor: s.borderColor, backgroundColor: s.backgroundColor };
  });
  await htmlFilter.focus();
  const filterFocused = await htmlFilter.evaluate((e) => {
    const s = getComputedStyle(e);
    return { focusVisible: e.matches(':focus-visible'), outline: s.outline, boxShadow: s.boxShadow, borderColor: s.borderColor, backgroundColor: s.backgroundColor };
  });
  result.filterFocus = { before: filterBefore, focused: filterFocused };

  // 5장 화면 점검: Grabient 제목의 전경/실효 배경색과 화면.
  await open(page, '/gradient-backgrounds/');
  const grabient = page.getByRole('heading', { name: 'Grabient', exact: true }).first();
  result.grabient = await grabient.evaluate((e) => {
    const chain = [];
    let n = e;
    while (n) {
      const s = getComputedStyle(n);
      chain.push({ tag: n.tagName, className: String(n.className || ''), color: s.color, backgroundColor: s.backgroundColor, backgroundImage: s.backgroundImage });
      n = n.parentElement;
    }
    return { text: e.textContent.trim(), chain };
  });
  result.grabient.screenshot = await screenshot(page, 'grabient.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/gradient-backgrounds/');
  const mobileGrabient = page.getByRole('heading', { name: 'Grabient', exact: true }).first();
  result.grabient.mobile = {
    visible: await mobileGrabient.isVisible(),
    color: await mobileGrabient.evaluate((e) => getComputedStyle(e).color),
    screenshot: await screenshot(page, 'grabient-mobile.png'),
  };
  await page.setViewportSize({ width: 1440, height: 900 });

  // 6장 후보: Blue 제목과 소개가 같은 색상 계열을 가리키는지 확인.
  await open(page, '/shades-of-blue/');
  result.blueDescription = {
    heading: await page.getByRole('heading', { name: 'Shades of Blue', exact: true }).first().innerText(),
    paragraph: await page.locator('header p, main p').filter({ hasText: /Shades of/i }).first().innerText(),
    screenshot: await screenshot(page, 'blue-description.png'),
  };

  // 6장 후보: 튜토리얼 예제의 자리표시자/정지점 표기를 확인.
  await open(page, '/blog/how-to-create-a-gradient-background/');
  const tutorialCode = await page.locator('code').allInnerTexts();
  result.tutorial = {
    relevantCode: tutorialCode.filter((t) => /color\s*2\s+50%|color\s*3\s+20%/i.test(t)),
    screenshot: await screenshot(page, 'tutorial-code.png', true),
  };

  // 6장 후보: Green의 HTML 필터 결과와 Spring Green 카드 유무.
  await open(page, '/shades-of-green/');
  await page.getByRole('button', { name: 'HTML', exact: true }).click();
  await page.waitForTimeout(300);
  const greenText = await page.locator('main').innerText();
  result.greenHtml = {
    resultHeading: (greenText.match(/\b\d+ results?\b/i) || [null])[0],
    hasSpringGreen: /(^|\n)Spring Green(\n|$)/i.test(greenText),
    hasMediumSpringGreen: /Medium Spring Green/i.test(greenText),
    matchingLines: greenText.split('\n').filter((line) => /spring green/i.test(line)),
    screenshot: await screenshot(page, 'green-html.png', true),
  };

  // 6장 후보: 정책의 갱신일과 이를 가리키는 본문 문구의 실제 위치.
  await open(page, '/privacy-policy/');
  const policyText = await page.locator('body').innerText();
  result.privacyPolicy = {
    lastUpdatedLines: policyText.split('\n').filter((line) => /last updated/i.test(line)),
    ending: policyText.slice(-800),
    screenshot: await screenshot(page, 'privacy-policy.png', true),
  };

  // 6장 후보: 결과가 하나일 때 단수/복수 표기.
  await open(page, '/shades-of-yellow/');
  await page.getByRole('button', { name: 'HTML', exact: true }).click();
  await page.getByRole('button', { name: 'Brand', exact: true }).click();
  await page.waitForTimeout(300);
  const yellowMain = await page.locator('main').innerText();
  result.yellowBrand = {
    resultHeading: (yellowMain.match(/\b\d+ results?\b/i) || [null])[0],
    screenshot: await screenshot(page, 'yellow-brand.png'),
  };

  // 6장 보류: 두 문서에 실제 링크가 있는지와 목적지를 직접 확인.
  result.colorStopsLinks = [];
  for (const pathname of ['/blog/css-gradient-examples/', '/blog/linear-gradient-css/']) {
    await open(page, pathname);
    const links = await page.locator('a').evaluateAll((as) => as
      .filter((a) => /linear gradient color stops/i.test(a.textContent || ''))
      .map((a) => ({ text: a.textContent.trim(), href: a.href })));
    result.colorStopsLinks.push({ pathname, links });
  }

  await browser.close();
  console.log(JSON.stringify(result, null, 2));
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
