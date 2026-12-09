const fs = require('fs');
const path = require('path');
const { chromium } = require(require.resolve('playwright', {
  paths: ['C:/Users/lsc05/Documents/ChatGPT/WebTeste'],
}));

const root = 'http://13.124.7.113:8083';
const shots = path.join(__dirname, 'shots');
fs.mkdirSync(shots, { recursive: true });

function envFile(file) {
  return Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/)
    .filter(line => line && !line.trimStart().startsWith('#') && line.includes('='))
    .map(line => {
      const i = line.indexOf('=');
      return [line.slice(0, i).trim(), line.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')];
    }));
}

async function shot(page, name, fullPage = false) {
  await page.screenshot({ path: path.join(shots, name), fullPage });
  return `shots/${name}`;
}

async function box(locator) {
  if (!await locator.count()) return null;
  const b = await locator.first().boundingBox();
  return b && Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Math.round(v * 10) / 10]));
}

(async () => {
  const credentials = envFile('C:/Users/lsc05/Documents/ChatGPT/WebTeste/.env');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(`${root}/signin.html`, { waitUntil: 'domcontentloaded' });

  if (await page.locator('input[type="password"]:visible').count()) {
    const user = page.getByRole('textbox', { name: /Username|internal email/i }).first();
    await user.fill(credentials.QA8083_USER);
    await page.locator('input[type="password"]').first().fill(credentials.QA8083_PASS);
    await page.locator('button[type="submit"], input[type="submit"]').first().click();
    await page.waitForTimeout(1500);
  }

  await page.goto(`${root}/`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('input[type="password"]:visible').count()) {
    const message = (await page.locator('body').innerText()).split('\n').filter(Boolean).slice(0, 15).join(' | ');
    throw new Error(`로그인 후에도 로그인 화면으로 돌아옴: ${message}`);
  }

  const blockedWrites = [];
  await context.route('**/*', async route => {
    const method = route.request().method();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      blockedWrites.push({ method, url: route.request().url() });
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });

  const out = { startUrl: page.url(), blockedWrites, checks: {} };
  out.checks.identity = {
    title: await page.title(),
    headings: await page.locator('h1,h2').allTextContents(),
    links: (await page.locator('a').allTextContents()).filter(Boolean).slice(0, 30),
    screenshot: await shot(page, 'site-identity.png'),
  };

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${root}/chat.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  const searchWork = page.getByRole('button', { name: /Search work/i }).first();
  out.checks.mobileHeader = {
    url: page.url(),
    searchWork: await box(searchWork),
    topText: await page.locator('body').innerText().then(t => t.slice(0, 350)),
    screenshot: await shot(page, 'mobile-header-chat.png'),
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${root}/chat.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  const newChat = page.getByRole('button', { name: 'New chat', exact: true }).first();
  const al = page.getByText('AL', { exact: true }).first();
  const newChatHandle = await newChat.elementHandle();
  const alHandle = await al.count() ? await al.elementHandle() : null;
  out.checks.contrast = await page.evaluate(([newChatEl, alEl]) => {
    const read = el => el ? {
      text: el.textContent.trim(), color: getComputedStyle(el).color,
      backgroundColor: getComputedStyle(el).backgroundColor,
    } : null;
    return { newChat: read(newChatEl), al: read(alEl) };
  }, [newChatHandle, alHandle]);
  out.checks.contrast.screenshot = await shot(page, 'chat-contrast.png');

  await page.goto(`${root}/tasks.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  const title = page.getByRole('textbox', { name: 'Title', exact: true });
  await title.fill('QA reset verification');
  await page.getByRole('button', { name: 'New task', exact: true }).click();
  await page.waitForTimeout(300);
  out.checks.newTaskReset = {
    valueAfterNewTask: await title.inputValue(),
    url: page.url(),
    screenshot: await shot(page, 'tasks-new-task-reset.png'),
  };

  await page.goto(`${root}/calendar.html?new=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  const names = ['Today', 'Next', 'Day', 'Week'];
  const boxes = {};
  for (const name of names) boxes[name] = await box(page.locator('button', { hasText: new RegExp(`^${name}$`) }));
  const statusText = await page.locator('[role="status"], [role="alert"]').allTextContents();
  const dialogsBefore = await page.getByRole('dialog').count();
  await page.getByRole('button', { name: 'New event', exact: true }).click().catch(() => {});
  await page.waitForTimeout(300);
  out.checks.calendar = {
    boxes,
    buttonMeta: await page.locator('button').evaluateAll(buttons => buttons.map(b => ({
      text: b.textContent.trim(), aria: b.getAttribute('aria-label'), title: b.getAttribute('title'),
      rect: Object.fromEntries(['x', 'y', 'width', 'height'].map(k => [k, Math.round(b.getBoundingClientRect()[k] * 10) / 10])),
    })).filter(b => b.rect.y > 230 && b.rect.y < 310)),
    statusText,
    dialogsBefore,
    dialogsAfterNewEvent: await page.getByRole('dialog').count(),
    urlAfterNewEvent: page.url(),
    screenshot: await shot(page, 'calendar-toolbar.png'),
  };

  await page.goto(`${root}/people.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  const emailLink = page.locator('a[href*="compose"]', { hasText: 'Email' }).first();
  const emailHref = await emailLink.getAttribute('href');
  await emailLink.click();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(500);
  const to = page.getByRole('textbox', { name: 'To', exact: true });
  out.checks.peopleEmail = {
    href: emailHref,
    url: page.url(),
    toValue: await to.count() ? await to.inputValue() : null,
    composeFound: Boolean(await to.count()),
    screenshot: await shot(page, 'people-email-empty.png'),
  };

  await page.goto(`${root}/search.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  const search = page.locator('input[type="search"], input[name*="search" i], input').first();
  await search.fill('project');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.waitForTimeout(300);
  const afterProject = await page.locator('body').innerText();
  await search.fill('p');
  const valid = await search.evaluate(el => ({ valid: el.checkValidity(), message: el.validationMessage }));
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.waitForTimeout(200);
  out.checks.oneCharSearch = {
    ...valid,
    statusAfterProject: afterProject.includes('Search complete.'),
    noResultsAfterProject: afterProject.includes('No results in accessible resources.'),
    screenshot: await shot(page, 'search-one-char.png'),
  };

  await page.goto(`${root}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  const recent = page.locator('main a[href*="chat.html?room="]').first();
  if (await recent.count()) {
    const href = await recent.getAttribute('href');
    await recent.click();
    await page.waitForTimeout(500);
    out.checks.recentChat = { href, urlAfterClick: page.url() };
  } else {
    out.checks.recentChat = { found: false };
  }

  out.blockedWrites = blockedWrites;
  fs.writeFileSync(path.join(__dirname, 'verify-observed.json'), JSON.stringify(out, null, 2));
  await browser.close();
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
