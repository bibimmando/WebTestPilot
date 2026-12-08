const fs = require('fs');
const path = require('path');
const { chromium } = require(require.resolve('playwright', { paths: ['C:/Users/lsc05/Documents/ChatGPT/WebTeste'] }));

const base = 'http://13.124.7.113:8083';
const shots = path.join(__dirname, 'shots');
fs.mkdirSync(shots, { recursive: true });

const env = Object.fromEntries(
  fs.readFileSync('C:/Users/lsc05/Documents/ChatGPT/WebTeste/.env', 'utf8')
    .split(/\r?\n/)
    .filter(line => line && !line.startsWith('#') && line.includes('='))
    .map(line => {
      const i = line.indexOf('=');
      return [line.slice(0, i), line.slice(i + 1).replace(/^['"]|['"]$/g, '')];
    })
);

async function signIn(page) {
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  const password = page.locator('input[type="password"]');
  if (await password.count()) {
    const user = page.locator('input[name="username"], input[name="email"], input[type="email"], input[autocomplete="username"]').first();
    await user.fill(env.QA8083_USER);
    await password.first().fill(env.QA8083_PASS);
    await page.locator('button[type="submit"], input[type="submit"]').first().click();
    await page.waitForTimeout(1000);
    await page.waitForLoadState('domcontentloaded');
  }
  if (page.url().includes('signin')) {
    const fields = await page.locator('input').evaluateAll(nodes => nodes.map(n => ({ name: n.name, type: n.type, autocomplete: n.autocomplete })));
    const message = (await page.locator('main, body').first().innerText()).slice(0, 800);
    throw new Error(`로그인 실패: ${page.url()} fields=${JSON.stringify(fields)} page=${JSON.stringify(message)}`);
  }
}

async function text(page, selector) {
  return (await page.locator(selector).first().textContent().catch(() => ''))?.trim() || '';
}

async function box(page, role, name) {
  const el = page.getByRole(role, { name, exact: true }).first();
  return { count: await el.count(), box: await el.boundingBox().catch(() => null) };
}

async function style(page, selector) {
  const el = page.locator(selector).first();
  if (!(await el.count())) return null;
  return el.evaluate(node => {
    const s = getComputedStyle(node);
    return { text: node.textContent.trim(), color: s.color, backgroundColor: s.backgroundColor, opacity: s.opacity };
  });
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await signIn(page);

  const blockedWrites = [];
  await context.route('**/*', route => {
    const method = route.request().method();
    if (method === 'GET' || method === 'HEAD') return route.continue();
    blockedWrites.push({ method, url: route.request().url() });
    return route.abort('blockedbyclient');
  });

  const out = { checkedAt: new Date().toISOString(), base, blockedWrites, checks: {} };

  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  out.checks.identity = { title: await page.title(), heading: await text(page, 'h1'), body: (await text(page, 'body')).slice(0, 500) };
  await page.screenshot({ path: path.join(shots, 'site-identity.png'), fullPage: true });

  await page.goto(`${base}/search.html`, { waitUntil: 'domcontentloaded' });
  const search = page.getByRole('searchbox').first();
  const searchButton = page.getByRole('button', { name: 'Search', exact: true }).first();
  await search.fill('report');
  await searchButton.click();
  const afterValid = await page.locator('[role="status"]').allTextContents();
  await search.fill('r');
  await searchButton.click();
  out.checks.oneCharSearch = {
    afterValid,
    afterOneChar: await page.locator('[role="status"]').allTextContents(),
    validity: await search.evaluate(el => ({ valid: el.validity.valid, tooShort: el.validity.tooShort, message: el.validationMessage, minLength: el.minLength }))
  };
  await page.screenshot({ path: path.join(shots, 'search-one-char.png'), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/chat.html`, { waitUntil: 'domcontentloaded' });
  out.checks.mobileHeader = {
    heading: await text(page, 'h1'),
    searchWork: await box(page, 'button', 'Search work'),
    headerText: (await text(page, 'header')).slice(0, 300)
  };
  await page.screenshot({ path: path.join(shots, 'mobile-header-chat.png'), fullPage: true });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/calendar.html?new=1`, { waitUntil: 'domcontentloaded' });
  out.checks.calendarNew = {
    statuses: await page.locator('[role="status"]').allTextContents(),
    today: await box(page, 'button', 'Today'),
    next: await box(page, 'button', 'Next'),
    day: await box(page, 'button', 'Day'),
    week: await box(page, 'button', 'Week'),
    newEvent: await box(page, 'button', 'New event'),
    quickAdd: await box(page, 'button', 'Quick add event')
  };
  await page.screenshot({ path: path.join(shots, 'calendar-toolbar.png'), fullPage: true });
  const quick = page.getByRole('button', { name: 'Quick add event', exact: true }).first();
  if (await quick.count()) await quick.click();
  out.checks.calendarNew.afterQuickAdd = { statuses: await page.locator('[role="status"]').allTextContents(), dialogs: await page.getByRole('dialog').count() };

  await page.goto(`${base}/chat.html`, { waitUntil: 'domcontentloaded' });
  out.checks.chat = {
    newChat: await style(page, 'button:has-text("New chat")'),
    avatarAL: await style(page, 'div:text-is("AL")'),
    bodyHasSquares: (await text(page, 'body')).includes('□'),
    bodySample: (await text(page, 'main')).slice(0, 1200)
  };
  await page.screenshot({ path: path.join(shots, 'chat-desktop.png'), fullPage: true });
  const secondRoom = page.getByRole('button', { name: /2팀/ }).first();
  if (await secondRoom.count()) {
    await secondRoom.click();
    await page.waitForTimeout(500);
    out.checks.chat.secondRoom = { main: (await text(page, 'main')).slice(0, 1600) };
    await page.screenshot({ path: path.join(shots, 'chat-second-room.png'), fullPage: true });
  }

  await page.goto(`${base}/people.html`, { waitUntil: 'domcontentloaded' });
  const firstEmail = page.locator('main').getByRole('link', { name: 'Email', exact: true }).first();
  out.checks.peopleEmail = { href: await firstEmail.getAttribute('href') };
  await firstEmail.click();
  const to = page.locator('input[name="to"], input[aria-label="To"], input[placeholder*="recipient" i]').first();
  out.checks.peopleEmail.url = page.url();
  out.checks.peopleEmail.toValue = await to.inputValue().catch(() => null);
  await page.screenshot({ path: path.join(shots, 'people-email-empty.png'), fullPage: true });

  await page.goto(`${base}/email.html`, { waitUntil: 'domcontentloaded' });
  const calendarLink = page.getByRole('link', { name: 'Calendar', exact: true }).first();
  out.checks.calendarNav = { href: await calendarLink.getAttribute('href') };
  await calendarLink.click();
  out.checks.calendarNav.url = page.url();

  await page.goto(`${base}/tasks.html`, { waitUntil: 'domcontentloaded' });
  const title = page.getByLabel('Title', { exact: true }).first();
  if (await title.count()) {
    await title.fill('read-only reset check');
    const newTask = page.getByRole('button', { name: 'New task', exact: true }).first();
    if (await newTask.count()) await newTask.click();
    out.checks.newTaskReset = { valueAfterNewTask: await title.inputValue() };
  }

  const publicContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const publicPage = await publicContext.newPage();
  for (const [name, url] of [['signup', `${base}/signup.html`], ['signin', `${base}/signin.html?reason=session`]]) {
    for (const [viewport, size] of [['desktop', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
      await publicPage.setViewportSize(size);
      await publicPage.goto(url, { waitUntil: 'domcontentloaded' });
      const passwords = publicPage.locator('input[type="password"]');
      const passwordStyles = [];
      for (let i = 0; i < await passwords.count(); i++) {
        passwordStyles.push(await passwords.nth(i).evaluate(el => {
          const s = getComputedStyle(el);
          return { backgroundColor: s.backgroundColor, color: s.color, visibility: s.visibility, box: el.getBoundingClientRect().toJSON() };
        }));
      }
      out.checks[`${name}Passwords${viewport[0].toUpperCase()}${viewport.slice(1)}`] = passwordStyles;
      await publicPage.screenshot({ path: path.join(shots, `${name}-passwords-${viewport}.png`), fullPage: true });
    }
  }

  out.blockedWrites = blockedWrites;
  fs.writeFileSync(path.join(__dirname, 'verification.json'), JSON.stringify(out, null, 2));
  await browser.close();
  console.log(JSON.stringify(out, null, 2));
})().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
