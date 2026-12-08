const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(require.resolve('playwright', {
  paths: ['C:/Users/lsc05/Documents/ChatGPT/WebTeste'],
}));

const base = 'https://cssgradient.io';
const shotsDir = path.join(__dirname, 'shots');
fs.mkdirSync(shotsDir, { recursive: true });

const result = { checkedAt: new Date().toISOString(), pages: {}, errors: [] };

async function goto(page, pathname) {
  await page.goto(`${base}${pathname}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(800);
}

async function bodyText(page) {
  return (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();
}

async function shot(page, name, fullPage = false) {
  const file = path.join(shotsDir, name);
  await page.screenshot({ path: file, fullPage });
  return `shots/${name}`;
}

async function focusByTab(page, wantedText, max = 30) {
  await page.locator('body').click({ position: { x: 2, y: 2 } });
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    const state = await page.evaluate(() => {
      const e = document.activeElement;
      const s = getComputedStyle(e);
      return {
        tag: e?.tagName,
        text: (e?.innerText || e?.getAttribute?.('aria-label') || '').trim(),
        type: e?.getAttribute?.('type'),
        outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`,
        boxShadow: s.boxShadow,
        borderColor: s.borderColor,
        backgroundColor: s.backgroundColor,
      };
    });
    if (state.text === wantedText) return state;
  }
  return null;
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', error => result.errors.push({ kind: 'pageerror', message: error.message }));

  await goto(page, '/');
  const home = {};
  const code = page.locator('code').first();
  home.initialCss = await code.innerText();

  const angleInput = page.locator('input[placeholder="Angle (deg)"]').first();
  home.angleInputFound = await angleInput.count();
  if (home.angleInputFound) {
    await angleInput.fill('135');
    home.cssAt135 = await code.innerText();
    await angleInput.fill('');
    home.cssAtEmptyAngle = await code.innerText();
  }

  const hexInput = page.locator('label').filter({ hasText: /^Hex$/i }).locator('input').first();
  home.hexInputFound = await hexInput.count();
  if (home.hexInputFound) {
    await hexInput.fill('#123456');
    home.cssAtValidHex = await code.innerText();
    await hexInput.fill('#12345Z');
    home.cssAtInvalidHex = await code.innerText();
    home.hexValueAfterInvalid = await hexInput.inputValue();
  }

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Radial', exact: true }).click();
  home.radialCssBefore = await code.innerText();
  const checkboxCandidates = page.getByRole('checkbox');
  home.checkboxCount = await checkboxCandidates.count();
  const visibleCheckbox = checkboxCandidates.filter({ visible: true }).first();
  if (await visibleCheckbox.count()) {
    home.checkboxRole = await visibleCheckbox.evaluate(e => ({
      tag: e.tagName,
      checked: e.getAttribute('aria-checked') ?? e.checked,
      outerHTML: e.outerHTML.slice(0, 500),
    }));
    await visibleCheckbox.click();
    await page.waitForTimeout(250);
    home.radialCssAfter = await code.innerText();
    home.checkboxAfter = await visibleCheckbox.evaluate(e => e.getAttribute('aria-checked') ?? e.checked);
  }
  home.linearFocus = await focusByTab(page, 'Linear');
  home.radialFocus = await focusByTab(page, 'Radial');
  home.shot = await shot(page, 'homepage-generator.png');
  result.pages.home = home;

  await goto(page, '/gradient-backgrounds/');
  const gradient = {};
  gradient.frameUrls = page.frames().map(f => f.url());
  gradient.bodyExcerpt = (await bodyText(page)).slice(0, 1500);
  const grabient = page.getByText('Grabient', { exact: true }).first();
  gradient.grabientCount = await grabient.count();
  if (gradient.grabientCount) {
    gradient.grabientStyle = await grabient.evaluate(e => {
      const chain = [];
      let cur = e;
      while (cur && chain.length < 6) {
        const s = getComputedStyle(cur);
        chain.push({
          tag: cur.tagName,
          className: cur.className,
          color: s.color,
          backgroundColor: s.backgroundColor,
          backgroundImage: s.backgroundImage,
          opacity: s.opacity,
        });
        cur = cur.parentElement;
      }
      return chain;
    });
  }
  gradient.initialShot = await shot(page, 'gradient-backgrounds-grabient.png');
  const uiGradients = page.getByText('uiGradients', { exact: true }).first();
  if (await uiGradients.count()) {
    await uiGradients.click();
    await page.waitForFunction(() => {
      const frame = document.querySelector('iframe');
      return frame && frame.src && frame.src !== 'about:blank';
    }, null, { timeout: 10_000 }).catch(() => null);
    await page.waitForTimeout(2500);
    gradient.afterUiGradients = {
      frameUrls: page.frames().map(f => f.url()),
      bodyExcerpt: (await bodyText(page)).slice(0, 1500),
    };
  }
  gradient.shot = await shot(page, 'gradient-backgrounds.png');
  result.pages.gradientBackgrounds = gradient;

  await goto(page, '/blog/resources/');
  const resourcesText = await bodyText(page);
  const typoParagraph = page.locator('p').filter({ hasText: /for you desktop, laptop or mobile phone/i }).first();
  result.pages.resources = {
    typoText: resourcesText.match(/for you.{0,80}mobile phone/i)?.[0] ?? null,
    correctTextPresent: resourcesText.includes('for your desktop, laptop or mobile phone'),
    shot: await (async () => {
      if (await typoParagraph.count()) {
        await typoParagraph.screenshot({ path: path.join(shotsDir, 'resources-typo.png') });
        return 'shots/resources-typo.png';
      }
      return shot(page, 'resources-typo.png', true);
    })(),
  };

  await goto(page, '/blog/css-gradient-text/');
  const article = {};
  const checkLink = page.getByRole('link', { name: 'Check it out', exact: true }).first();
  article.checkLinkCount = await checkLink.count();
  if (article.checkLinkCount) article.checkLinkHref = await checkLink.getAttribute('href');
  article.headingEntries = await page.locator('h1,h2,h3,h4,h5,h6').evaluateAll(es =>
    es.map(e => ({ tag: e.tagName, text: e.innerText.trim() })).filter(x => /Text Gradients Matter|Gradient Text/i.test(x.text))
  );
  const articleText = await bodyText(page);
  article.concatenated = articleText.match(/Why Text Gradients Matter.{0,30}Coders and website builders/i)?.[0] ?? null;
  const mergedParagraph = page.locator('p').filter({ hasText: /Why Text Gradients MatterCoders and website builders/i }).first();
  if (await mergedParagraph.count()) {
    await mergedParagraph.screenshot({ path: path.join(shotsDir, 'gradient-text-article.png') });
    article.shot = 'shots/gradient-text-article.png';
  } else {
    article.shot = await shot(page, 'gradient-text-article.png', true);
  }
  result.pages.gradientText = article;

  await goto(page, '/shades-of-blue/');
  const blue = {};
  blue.intro = (await bodyText(page)).slice(0, 1000);
  blue.hasRedIntro = /Shades of red/i.test(blue.intro) && /#FF0000/i.test(blue.intro);
  blue.allFocus = await focusByTab(page, 'All', 40);
  blue.relatedLinks = await page.getByRole('link').filter({ hasText: /Shades of (Red|Blue)/ }).evaluateAll(es =>
    es.map(e => ({ text: e.innerText.trim(), href: e.href, target: e.target }))
  );
  blue.shot = await shot(page, 'shades-blue-intro.png');
  const redLink = page.getByRole('link', { name: 'Shades of Red', exact: true }).first();
  if (await redLink.count()) {
    const popupPromise = context.waitForEvent('page', { timeout: 3000 }).catch(() => null);
    await redLink.click();
    const destination = (await popupPromise) || page;
    await destination.waitForLoadState('domcontentloaded');
    blue.redDestination = {
      url: destination.url(),
      intro: (await bodyText(destination)).slice(0, 500),
    };
    if (destination !== page) await destination.close();
  }
  result.pages.blue = blue;

  await goto(page, '/shades-of-pink/');
  const pink = {};
  const pinkSport = page.getByRole('button', { name: 'Sport', exact: true });
  pink.sportCount = await pinkSport.count();
  if (pink.sportCount) {
    await pinkSport.click();
    await page.waitForTimeout(300);
    pink.resultHeading = await page.locator('h2').filter({ hasText: /result/i }).first().innerText().catch(() => null);
    pink.shot = await shot(page, 'pink-one-results.png');
  }
  result.pages.pink = pink;

  await goto(page, '/shades-of-yellow/');
  const yellow = {};
  const yellowBrand = page.getByRole('button', { name: 'Brand', exact: true });
  yellow.brandCount = await yellowBrand.count();
  if (yellow.brandCount) {
    await yellowBrand.click();
    await page.waitForTimeout(300);
    yellow.resultHeading = await page.locator('h2').filter({ hasText: /result/i }).first().innerText().catch(() => null);
    yellow.shot = await shot(page, 'yellow-one-results.png');
  }
  result.pages.yellow = yellow;

  await goto(page, '/privacy-policy/');
  const privacy = {};
  const ptext = await bodyText(page);
  privacy.lastUpdated = ptext.match(/Last updated[^.]*\./i)?.[0] ?? null;
  privacy.positionClaim = ptext.match(/Those changes will go into effect[^.]*\./i)?.[0] ?? null;
  privacy.textOrder = {
    lastUpdated: ptext.indexOf('Last updated'),
    positionClaim: ptext.indexOf('Those changes will go into effect'),
    contactUs: ptext.lastIndexOf('Contact Us'),
  };
  privacy.shot = await shot(page, 'privacy-date-location.png', true);
  result.pages.privacy = privacy;

  fs.writeFileSync(path.join(__dirname, 'observations.json'), `${JSON.stringify(result, null, 2)}\n`);
  await browser.close();
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
