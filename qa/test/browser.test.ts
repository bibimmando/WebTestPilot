import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { createAuditCamera } from '../src/screenshot.ts';
import { absentEverywhere, areaOf, backAudit, focusAudit, inputAudit, resolvePosition, auditPage, blockedSummary, pressKey, goneFromArea, MOBILE, openContext, stableOnReload, snapshot, resolveRef, resolveText, resolveGroup, toLocator, shapeChanged, valuePattern, parseSnapshot, ariaText, ariaTextV1, type AriaNode } from '../src/browser.ts';

let browser: Browser | undefined;
let server: Server | undefined;
let origin = '';
const received: string[] = [];

before(async () => {
  browser = await chromium.launch();
  server = createServer((req, res) => {
    received.push(`${req.method} ${req.url}`);
    if (req.url === '/redirect') { res.writeHead(302, { location: 'http://localhost:1/' }); return res.end(); }
    res.end(req.method === 'GET' ? '<p>ok</p>' : 'written');
  });
  await new Promise<void>(r => server!.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => { await browser?.close(); server?.close(); });

async function page(html: string): Promise<Page> {
  const p = await browser!.newPage();
  await p.setContent(html);
  return p;
}

test('화면 점검의 최초 관측과 재점검에서 사진을 남기며 실패와 상한은 점검 결과를 바꾸지 않는다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-photo-'));
  const html = '<button id="save" style="position:absolute;left:25px;top:85px;width:130px;height:44px">저장하기</button>'
    + '<div id="cover" style="position:absolute;left:50px;top:96px;width:90px;height:40px;background:#bbb">겹침</div>'
    + '<input type="password" value="local-fixture-secret" style="position:absolute;left:30px;top:40px;width:100px">';
  const p = await page(html);
  const camera = createAuditCamera(dir);
  const detection = await auditPage(p, 'desktop', undefined, { camera, phase: 'detection' });
  const first = detection.find(f => f.kind === 'covered-control')!;
  assert.equal(first.photo?.phase, 'detection');
  assert.equal(readFileSync(join(dir, first.photo!.path!)).subarray(1, 4).toString(), 'PNG');
  const recheck = await auditPage(p, 'desktop', undefined, { camera, phase: 'recheck', accepts: f => f.kind === 'covered-control' });
  assert.equal(recheck.find(f => f.kind === 'covered-control')?.photo?.phase, 'recheck');
  assert.equal(readdirSync(join(dir, 'evidence')).length, 2);
  const capped = await auditPage(p, 'desktop', undefined, { camera, phase: 'recheck' });
  assert.deepEqual(capped.map(({ photo, ...f }) => f), detection.map(({ photo, ...f }) => f));
  assert.match(capped.find(f => f.kind === 'covered-control')?.photo?.error ?? '', /촬영 한도/);
  const noDirectory = join(dir, 'file');
  writeFileSync(noDirectory, '');
  const failed = await auditPage(p, 'desktop', undefined, { camera: createAuditCamera(noDirectory), phase: 'detection' });
  assert.match(failed.find(f => f.kind === 'covered-control')?.photo?.error ?? '', /촬영 실패/);
  await p.close();
});

const refs = (snap: string, line: string) =>
  snap.split('\n').filter(l => l.includes(line)).map(l => l.match(/\[ref=(e\d+)\]/)![1]);
const refOf = (snap: string, line: string) => {
  const [r] = refs(snap, line);
  assert.ok(r, `no ref for ${line} in\n${snap}`);
  return r;
};

test('부분 snapshot은 전체 snapshot과 같은 ref를 쓴다', async () => {
  const p = await page('<ul><li>사과 <button>담기</button></li></ul><p>합계</p>');
  const full = await snapshot(p);
  const scoped = await snapshot(p, refOf(full, '- list'));
  assert.ok(scoped.includes(`[ref=${refOf(full, 'button "담기"')}]`));
  assert.ok(!scoped.includes('합계'));
});

test('이름 있는 컨트롤은 역할·이름 대상이 된다', async () => {
  const p = await page('<button aria-label="수량 증가">+</button>');
  const r = await resolveRef(p, refOf(await snapshot(p), 'button "수량 증가"'));
  assert.deepEqual(r, { ok: true, ref: r.ref, target: { role: 'button', name: '^수량 증가$' } });
});

test('이름 있는 링크 안의 숫자 배지는 그 링크를 범위로 고정하고, 숫자가 바뀌어도 같은 요소를 가리킨다', async () => {
  const p = await page('<header><a href="/wish" aria-label="위시리스트"><svg width=10 height=10></svg><div>2</div></a><a href="/cart" aria-label="장바구니"><svg width=10 height=10></svg><div>5</div></a></header>');
  const snap = await snapshot(p);
  const r = await resolveRef(p, refOf(snap, ': "2"'));
  assert.ok(r.ok, JSON.stringify(r) + snap);
  assert.deepEqual(r.target.within, { role: 'link', name: '^위시리스트$' });
  await p.evaluate(() => { document.querySelector("a div")!.textContent = '3'; });
  assert.equal(await toLocator(p, r.target).textContent(), '3');
});

test('반복 카드마다 있는 라벨 옆 값은 몇 번째 카드 안의 라벨로 고정하고 각자 자기 값을 가리킨다', async () => {
  const card = (no: string, total: string) => `<article><p>Order Number</p><p>${no}</p><div><p>Total</p><p>${total}</p></div></article>`;
  const p = await page(`<h1>Orders</h1>${card('MA-1001', '$510')}${card('MA-1002', '$835')}`);
  const snap = await snapshot(p);
  for (const value of ['$510', '$835']) {
    const r = await resolveRef(p, refOf(snap, `: ${value}`));
    assert.ok(r.ok, `${value} ${JSON.stringify(r)}`);
    assert.equal(await toLocator(p, r.target).textContent(), value);
    assert.equal(r.target.within?.role, 'article', JSON.stringify(r.target));
    assert.equal(await shapeChanged(p, r.target), false, '다른 카드에 같은 라벨이 있어도 선택한 카드 안에서는 유일하다');
  }
});

test('이름 없는 링크는 라벨 영역이 없어도 주소로 고정하고, 이름 없는 버튼은 여전히 거부한다', async () => {
  const p = await page('<div><a href="/cart"><svg width=10 height=10></svg></a><a href="/wish"><svg width=10 height=10></svg></a></div>'
    + '<div><a href="/order/1"><div><svg width=10 height=10></svg></div></a><a href="/order/2"><div><svg width=10 height=10></svg></div></a></div><button><svg width=10 height=10></svg></button>');
  const snap = await snapshot(p);
  const links = snap.split('\n').filter(l => /- link \[ref=/.test(l)).map(l => l.match(/\[ref=(e\d+)\]/)![1]);
  assert.equal(links.length, 4, snap);
  for (const ref of links) {
    const r = await resolveRef(p, ref);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(await toLocator(p, r.target).and(p.getByRef(ref)).count(), 1);
  }
  const b = snap.split('\n').find(l => /- button \[ref=/.test(l))!.match(/\[ref=(e\d+)\]/)![1];
  assert.deepEqual(await resolveRef(p, b), { ok: false, ref: b, reason: 'unnamed' });
});

test('같은 이름의 버튼은 상위 항목으로 구분하고 각자 자기 요소를 가리킨다', async () => {
  const p = await page('<ul><li>사과 <button>담기</button></li><li>배 <button>담기</button></li></ul>');
  const [a, b] = await Promise.all(refs(await snapshot(p), 'button "담기"').map(ref => resolveRef(p, ref)));
  assert.ok(a.ok && b.ok, JSON.stringify([a, b]));
  assert.notDeepEqual(a.target, b.target);
  assert.equal(await toLocator(p, a.target).textContent(), '담기');
  assert.equal(await toLocator(p, a.target).and(p.getByRef(a.ref)).count(), 1);
});

test('숫자가 든 텍스트는 값이 바뀌거나 숫자가 아니게 돼도 같은 요소를 찾는다', async () => {
  const p = await page('<p>합계 100원</p><p>배송비 3,000원</p>');
  const r = await resolveRef(p, refOf(await snapshot(p), '합계 100원'));
  assert.ok(r.ok, JSON.stringify(r));
  const el = toLocator(p, r.target);
  for (const value of ['합계 12,500원', '합계 NaN원', '합계 원']) {
    await p.evaluate(v => { document.querySelector('p')!.textContent = v; }, value);
    assert.equal(await el.count(), 1, value);
    assert.equal(await el.textContent(), value);
  }
});

test('값이 서로 바뀌어도 다른 요소로 옮겨가지 않는다', async () => {
  const p = await page('<p>상품 1개</p><p>합계 2개</p>');
  const r = await resolveRef(p, refOf(await snapshot(p), '상품 1개'));
  assert.ok(r.ok);
  await p.evaluate(() => { const [a, b] = document.querySelectorAll('p'); a.textContent = '상품 2개'; b.textContent = '합계 1개'; });
  assert.equal(await toLocator(p, r.target).textContent(), '상품 2개');
});

test('신원이 약한 요소는 거부한다', async () => {
  const p = await page('<div><span>12</span></div><button><svg width="9" height="9"></svg></button><button>3</button>');
  const snap = await snapshot(p);
  assert.deepEqual(await resolveRef(p, refOf(snap, '"12"')), { ok: false, ref: refOf(snap, '"12"'), reason: 'value_only' });
  const unnamed = refs(snap, '- button [ref=').at(0)!;
  assert.deepEqual(await resolveRef(p, unnamed), { ok: false, ref: unnamed, reason: 'unnamed' });
  const digitsOnly = refOf(snap, 'button "3"');
  assert.deepEqual(await resolveRef(p, digitsOnly), { ok: false, ref: digitsOnly, reason: 'value_only' });
});

test('사라짐 판단: 글자 모양으로 고정한 값은 내용이 바뀌어 모양에서 벗어나도 사라졌다고 보지 않는다', async () => {
  const p = await page('<section><h2>수량</h2><span>1</span></section>');
  const t = { text: String.raw`^s*S.{0,39}$`, anchor: '^수량$', of: 1 };
  const area = await areaOf(p, t);
  await p.evaluate(() => { document.querySelector('span')!.textContent = '재고를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요 (오류 코드 503)'; });
  assert.equal(await goneFromArea(p, t, area), false);
});

test('없음 판단: 처음부터 닫혀 있는 메뉴는 라벨이 있고 같은 역할 요소가 페이지에 없을 때만 없다고 본다', async () => {
  const p = await page('<header><h2>Communications</h2><button onclick="this.after(Object.assign(document.createElement(\'ul\'), { role: \'menu\', innerHTML: \'<li role=menuitem>Logout</li>\' }))">Account</button></header>');
  const t = { role: 'menu', anchor: '^Communications$', of: 1 };
  assert.equal(await absentEverywhere(p, t), true, '닫혀 있음');
  await p.getByRole('button', { name: 'Account' }).click();
  assert.equal(await absentEverywhere(p, t), false, '열림');
  // 라벨이 없으면(아직 그려지지 않은 화면) 없다고 단정하지 않는다.
  const blank = await page('<main></main>');
  assert.equal(await absentEverywhere(blank, t), false);
  // 행동 뒤 검사(labelGone)는 결과 영역이 라벨째 사라진 것도 없음으로 본다. 같은 모양 요소가 남아 있으면 여전히 아니다.
  assert.equal(await absentEverywhere(blank, t, true), true);
  // 같은 역할 요소가 다른 곳에 있으면 그것이 대상인지 모르므로 없다고 하지 않는다.
  const other = await page('<header><h2>Communications</h2></header><nav><ul role="menu"><li role="menuitem">Help</li></ul></nav>');
  assert.equal(await absentEverywhere(other, t), false);
  const renamed = await page('<nav><ul role="menu"><li role="menuitem">Help</li></ul></nav>');
  assert.equal(await absentEverywhere(renamed, t, true), false, '라벨이 없어도 같은 모양 요소가 있으면 없다고 하지 않는다');
});

test('글자 대비 점검: 배경과 거의 같은 색의 글자만 찾고, 사진 위 글자·기호만 있는 글자는 계산하지 않는다', async () => {
  const contrast = async (html: string) => (await auditPage(await page(html), 'desktop')).filter(f => f.kind === 'low-contrast-text');
  assert.equal((await contrast('<body style="background:#1a1a1a"><h1 style="color:#222">받은 편지함</h1></body>')).length, 1, '어두운 배경에 어두운 글자');
  assert.equal((await contrast('<body><h1 style="color:#222">받은 편지함</h1><p style="color:#767676">보조 글자</p></body>')).length, 0, '읽을 수 있는 대비');
  const img = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#000"/></svg>');
  assert.equal((await contrast(`<div style="position:relative;height:200px"><img src="${img}" style="position:absolute;inset:0;width:100%;height:100%"><h1 style="position:relative;color:#fff">사진 위 제목</h1></div>`)).length, 0, '사진 위 글자');
  assert.equal((await contrast('<nav><a href="#">홈</a><span style="color:#f4f4f4">/</span><a href="#">목록</a></nav>')).length, 0, '구분 기호');
});

test('투명 조작 요소 점검: 투명한데 눌리는 링크만 찾고, 마우스를 올리면 나타나는 버튼·꾸민 체크박스·닫힌 메뉴는 뺀다', async () => {
  const inv = async (html: string) => (await auditPage(await page(html), 'desktop')).filter(f => f.kind === 'invisible-control').map(f => f.target);
  assert.deepEqual(await inv('<nav><a href="#a">Email</a><a href="#b" style="display:block;opacity:0">Compose</a></nav>'), ['a "Compose"'], '투명한 링크');
  assert.deepEqual(await inv('<style>.row .act{opacity:0}.row:hover .act{opacity:1}</style><div class="row" style="padding:20px">메일 <button class="act">삭제</button></div>'), [], '올리면 나타나는 버튼');
  assert.deepEqual(await inv('<label><input type="checkbox" style="opacity:0;position:absolute"> 읽음</label>'), [], '꾸민 체크박스');
  assert.deepEqual(await inv('<ul role="menu" style="opacity:0;pointer-events:none"><li><a href="#x" role="menuitem">Logout</a></li></ul>'), [], '닫힌 메뉴');
});

test('잘린 스크롤 영역 점검: 모바일에서 작은 세로 스크롤 영역 아래로 잘린 조작 요소만 찾는다', async () => {
  const cut = async (html: string, vp: 'mobile' | 'desktop' = 'mobile') => (await auditPage(await page(html), vp)).filter(f => f.kind === 'clipped-content').map(f => f.detail);
  const rail = (h: number) => `<aside style="height:${h}px;overflow-y:auto">${['Inbox', 'Sent', 'important', 'work', 'success'].map(x => `<button style="display:block;height:40px">${x}</button>`).join('')}</aside>`;
  const found = await cut(rail(120));
  assert.equal(found.length, 2, JSON.stringify(found));
  assert.match(found[0], /"work".*잘려/);
  assert.match(found[1], /"success".*잘려/);
  assert.deepEqual(await cut(rail(120), 'desktop'), [], '데스크톱은 보지 않는다');
  assert.deepEqual(await cut(rail(400)), [], '다 들어가는 영역');
  assert.deepEqual(await cut(`<div style="height:${2000}px">긴 글</div><a href="#e">맨 아래</a>`), [], '페이지 전체 스크롤은 대상이 아니다');
});

test('구분할 수 없는 같은 요소는 순서로 고르지 않고 거부한다', async () => {
  const p = await page('<button>삭제</button><button>삭제</button>');
  const ref = refs(await snapshot(p), 'button "삭제"')[1];
  assert.deepEqual(await resolveRef(p, ref), { ok: false, ref, reason: 'ambiguous' });
});

test('같은 이름 링크: 이름 없는 머리말·꼬리말은 영역으로 나누고, 영역으로도 안 나뉘면 주소가 같은 링크끼리만 순서로 고정한다', async () => {
  const p = await page('<header><a href="/shop">Shop</a></header><footer><a href="/shop">Shop</a></footer>');
  const [head, foot] = refs(await snapshot(p), 'link "Shop"');
  assert.deepEqual(await resolveRef(p, foot), { ok: true, ref: foot, target: { role: 'link', name: '^Shop$', within: { role: 'contentinfo' } } });
  assert.deepEqual(await resolveRef(p, head), { ok: true, ref: head, target: { role: 'link', name: '^Shop$', within: { role: 'banner' } } });

  // 한 영역 안의 같은 이름 링크 셋: 주소가 같은 둘은 순서로, 주소가 다른 하나는 주소로 고정한다.
  const q = await page('<div><a href="/shop">Shop</a><a href="/sale">Shop</a><a href="/shop">Shop</a></div>');
  const [a, sale, b] = refs(await snapshot(q), 'link "Shop"');
  const r = await resolveRef(q, b);
  assert.deepEqual(r, { ok: true, ref: b, target: { role: 'link', name: '^Shop$', href: '/shop', nth: 1, of: 2 } });
  assert.equal(await toLocator(q, r.ok ? r.target : {}).and(q.getByRef(b)).count(), 1, '자기 요소를 가리킨다');
  assert.deepEqual(await resolveRef(q, sale), { ok: true, ref: sale, target: { role: 'link', name: '^Shop$', href: '/sale' } });
  assert.ok((await resolveRef(q, a)).ok);
  // 같은 주소 링크가 하나 더 생기면 순서가 다른 요소를 가리킬 수 있어 대상이 바뀐 것으로 본다.
  await q.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<a href="/shop">Shop</a>'));
  assert.ok(r.ok && await shapeChanged(q, r.target));
});

test('새로 열어 확인: 지정한 화면 크기에서 연다(모바일에서만 보이는 요소)', async () => {
  const html = '<style>button{display:none}@media (max-width:600px){button{display:inline}}</style><button>메뉴</button>';
  // stableOnReload는 같은 컨텍스트에 새 페이지를 연다. browser.newPage()의 페이지는 컨텍스트에 새 페이지를 열 수 없다.
  const context = await browser!.newContext();
  const p = await context.newPage();
  const url = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
  const t = { role: 'button', name: '^메뉴$' };
  assert.equal(await stableOnReload(p, t, false, 1000, url), false, '지금 크기(데스크톱)에서는 숨는다');
  assert.equal(await stableOnReload(p, t, false, 1000, url, MOBILE), true);
  await context.close();
});

test('텍스트 고정: ref 없는 span의 값을 찾고, 자식 버튼의 같은 텍스트는 거부한다', async () => {
  const p = await page('<header>합계 <span>3</span>개</header><section aria-label="요약">합계 <button>합계 보기</button></section>');
  const snap = await snapshot(p);
  const ok = await resolveText(p, refOf(snap, '- banner'), '합계 3개');
  assert.ok(ok.ok, JSON.stringify(ok) + '\n' + snap);
  assert.equal(await toLocator(p, ok.target).textContent(), '합계 3개');
  const r = await resolveText(p, refOf(snap, 'region "요약"'), '합계');
  if (r.ok) assert.equal(await toLocator(p, r.target).and(p.getByRole('button')).count(), 0, JSON.stringify(r));
});

test('그룹 고정: 중첩 목록의 하위 항목이 섞이면 거부한다', async () => {
  const flat = await page('<ul aria-label="상품"><li>a</li><li>b</li></ul>');
  const okRef = refs(await snapshot(flat), '- listitem')[0];
  const ok = await resolveGroup(flat, okRef);
  assert.ok(ok.ok && (await toLocator(flat, ok.target).count()) === 2, JSON.stringify(ok));
  const nested = await page('<ul aria-label="메뉴"><li>a<ul><li>a1</li><li>a2</li></ul></li><li>b</li></ul>');
  const r = await resolveGroup(nested, refs(await snapshot(nested), '- listitem')[0]);
  assert.ok(!r.ok, JSON.stringify(r));
});

test('그룹 고정: 이름 없는 목록은 페이지의 다른 목록(머리말 메뉴)과 섞지 않고 목록 밖 가까운 고유 제목으로 범위를 잡는다', async () => {
  const p = await page('<header><nav><ul><li><a href="/x">매매</a></li><li><a href="/y">실거래가</a></li></ul></nav></header>'
    + '<main><section><h2>추천 단지</h2><ul><li>대우</li><li>성원</li><li>자이</li></ul></section><section><h2>새 소식</h2><ul><li>공지</li></ul></section></main>');
  const snap = await snapshot(p);
  const list = refs(snap, '- list [')[1];
  const r = await resolveGroup(p, list);
  assert.ok(r.ok && r.target.anchor === '^추천 단지$', JSON.stringify(r));
  assert.deepEqual(await toLocator(p, r.target).allTextContents(), ['대우', '성원', '자이']);
});

test('그룹 고정: 표의 칸은 같은 열을 모은다(머리글 줄 제외), 큰 표의 같은 값 칸 하나는 순서로 고르지 않는다', async () => {
  const row = (d: string, n: string, p: string) => `<tr><td>${d}</td><td>${n}</td><td>${p}</td></tr>`;
  const html = `<main><table><tr><th>날짜</th><th>단지</th><th>표시</th></tr>${[...Array(8)].map((_, i) => row(`2026.10.${20 + i}`, `단지${i}`, '최고가 경신')).join('')}</table></main>`;
  const p = await page(html);
  const snap = await snapshot(p);
  const cell = refs(snap, 'cell "최고가 경신"')[0];
  const g = await resolveGroup(p, cell);
  assert.ok(g.ok && g.target.column === 3, JSON.stringify(g));
  assert.equal(await toLocator(p, g.target).count(), 8);
  assert.ok(!(await resolveRef(p, cell)).ok, '8줄 중 하나를 순서로 고르면 정렬에 따라 다른 칸이 된다');
});

test('같은 글자의 값이 여럿이면 가까운 고유 라벨 영역으로 고정한다(값·라벨 짝)', async () => {
  const p = await page('<main><div><div><p>-- 원</p><p>목표 매매가</p></div><div><p>-- 원</p><p>최대 매매가</p></div></div></main>');
  const [a, b] = refs(await snapshot(p), '-- 원');
  const ra = await resolveRef(p, a), rb = await resolveRef(p, b);
  assert.ok(ra.ok && ra.target.anchor === '^목표 매매가$' && rb.ok && rb.target.anchor === '^최대 매매가$', JSON.stringify([ra, rb]));
  assert.ok(await toLocator(p, ra.target).and(p.getByRef(a)).count() === 1);
});

test('그룹 고정: 이름 있는 상위 영역이 없는 카드 링크는 같은 상세 주소 앞부분으로 묶고, 주소가 제각각인 메뉴 링크는 거부한다', async () => {
  const list = '<nav><a href="#/">홈</a><a href="#/contact">연락</a></nav><div><div><a href="#/product/1">펜치 $14</a><a href="#/product/2">망치 $12</a><a href="#/product/13">톱 $9</a></div></div>';
  const p = await page(list);
  const snap = await snapshot(p);
  const card = await resolveGroup(p, refs(snap, '- link "펜치')[0]);
  assert.ok(card.ok && card.target.hrefPrefix === '#/product/' && (await toLocator(p, card.target).count()) === 3, JSON.stringify(card));
  const menu = await resolveGroup(p, refs(snap, '- link "연락')[0]);
  // 목록 밖에 같은 모양 링크(추천 상품)가 있으면 섞이므로 거부한다.
  const mixed = await page(list + '<a href="#/product/9">추천 상품</a>');
  assert.ok(!(await resolveGroup(mixed, refs(await snapshot(mixed), '- link "펜치')[0])).ok);
  assert.ok(!menu.ok, JSON.stringify(menu));
});

test('클릭할 수 있는 링크와 콜론이 든 이름(YAML에서 따옴표로 감싸지는 줄)도 고정한다', async () => {
  const p = await page('<nav><a href="/products">Shop: All</a></nav>');
  const snap = await snapshot(p);
  assert.match(snap, /'link "Shop: All" \[ref=\w+\] \[cursor=pointer\]'/, '이 회귀가 지키는 줄 형태가 바뀌었다');
  const r = await resolveRef(p, refOf(snap, 'link "Shop: All"'));
  assert.deepEqual(r, { ok: true, ref: r.ref, target: { role: 'link', name: '^Shop: All$' } });
});

test('없는 ref는 거부한다', async () => {
  const p = await page('<button>확인</button>');
  assert.deepEqual(await resolveRef(p, 'e999'), { ok: false, ref: 'e999', reason: 'unknown_ref' });
});

test('특수문자가 든 이름도 안전하게 처리한다', async () => {
  const names = [`Bob's "best" 100'`, 'a/b\\c (3)', 'line 1 😀', 'x $^.*+?'];
  const p = await page(names.map(n => `<button aria-label="${n.replace(/"/g, '&quot;')}">x</button>`).join(''));
  const snap = await snapshot(p);
  for (const ref of refs(snap, '- button')) {
    const r = await resolveRef(p, ref);
    assert.ok(r.ok, JSON.stringify(r));
  }
});

test('쓰기 요청·허용 밖 origin·WebSocket을 막고 서버에 도달하지 않는다', async () => {
  const { context, blocked } = await openContext(browser!, { origins: [origin] });
  const p = await context.newPage();
  await p.goto(origin);
  received.length = 0;
  const send = (url: string, method: string) =>
    p.evaluate(([u, m]) => fetch(u, { method: m }).then(r => r.text(), () => 'blocked'), [url, method]);
  assert.equal(await send(origin + '/r', 'GET'), '<p>ok</p>');
  assert.equal(await send(origin + '/w', 'POST'), 'blocked');
  assert.equal(await send('http://localhost:1/', 'GET'), 'blocked');
  await p.evaluate(u => navigator.sendBeacon(u + '/beacon', 'x'), origin);
  await p.evaluate(u => new Promise(r => { const ws = new WebSocket(u.replace('http', 'ws')); ws.onclose = ws.onerror = r; }), origin);
  await p.waitForTimeout(300);
  assert.deepEqual(received, ['GET /r']);
  assert.ok(blocked.some(b => b.startsWith('POST') && b.endsWith('/w')));
  assert.ok(blocked.some(b => b.startsWith('WS ')));
  await context.close();
});

test('다른 origin의 이미지·글꼴·스타일시트 GET은 브라우저가 직접 받아 쓰고, 스크립트·fetch·이동·금지 주소는 막는다', async t => {
  // 다른 origin(다른 포트)의 서버. 유효한 1×1 PNG와 CSS를 준다.
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const got: string[] = [];
  const cdn = createServer((req, res) => {
    got.push(`${req.method} ${req.url}`);
    if (req.url === '/redirect') { res.writeHead(302, { location: '/moved.png' }); return res.end(); }
    if (req.url === '/to-denied') { res.writeHead(302, { location: '/denied/logout' }); return res.end(); }
    if (req.url!.endsWith('.png')) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(PNG); }
    if (req.url === '/s.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end('#probe { color: rgb(1, 2, 3); }'); }
    res.end('');
  });
  await new Promise<void>(r => cdn.listen(0, '127.0.0.1', r));
  const other = `http://127.0.0.1:${(cdn.address() as { port: number }).port}`;
  // 받아 넘긴(fulfill) 문서에서 로컬 주소(127.0.0.1)로 가는 요청은 크롬의 사설망 접근 보호가 막는다. 공용 사이트에는 없는 테스트 환경의 제약이라 끈다.
  const b = await chromium.launch({ args: ['--disable-features=BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults,LocalNetworkAccessChecks'] });
  t.after(async () => { await b.close(); cdn.closeAllConnections(); cdn.close(); });
  const { context, blocked, violations } = await openContext(b, { origins: [origin], deny: ['/denied'] });
  const p = await context.newPage();
  await p.goto(origin);
  await p.evaluate(o => {
    document.body.insertAdjacentHTML('beforeend', `<p id="probe">x</p><img id="a" src="${o}/a.png"><link rel="stylesheet" href="${o}/s.css"><img src="${o}/denied.png"><img id="r" src="${o}/redirect"><img src="${o}/to-denied">`);
    new FontFace('X', `url(${o}/f.woff2)`).load().catch(() => {});
    const s = document.createElement('script'); s.src = `${o}/x.js`; document.body.append(s);
  }, other);
  // 자원이 실제로 쓰였다: 이미지가 그려지고(리다이렉트한 이미지 포함) 스타일이 적용된다.
  await p.waitForFunction(() => (document.getElementById('a') as HTMLImageElement).naturalWidth === 1 && (document.getElementById('r') as HTMLImageElement).naturalWidth === 1
    && getComputedStyle(document.getElementById('probe')!).color === 'rgb(1, 2, 3)', null, { timeout: 5000 });
  assert.equal(await p.evaluate(o => fetch(`${o}/api`).then(() => 'ok', () => 'blocked'), other), 'blocked');
  assert.ok(['GET /a.png', 'GET /s.css', 'GET /f.woff2', 'GET /redirect', 'GET /moved.png'].every(x => got.includes(x)), got.join('\n'));
  assert.ok(['/x.js', '/api', '/denied.png'].every(path => blocked.some(x => x.endsWith(path))), blocked.join('\n'));
  // 이동이 아닌 요청의 리다이렉트는 막지 못한다. 금지 주소로 갔으면 위반으로 남겨 실행을 믿지 않게 한다. 다른 정적 자원 리다이렉트는 위반이 아니다.
  await p.waitForTimeout(300);
  assert.deepEqual(violations.map(v => v.replace(other, '')), ['redirect to denied /denied/logout']);
  // 다른 origin으로의 페이지 이동은 그대로 막는다.
  await p.goto(`${other}/page`).catch(() => {});
  assert.ok(!got.includes('GET /page'));
  await context.close();
});

test('blockedSummary: 막힌 다른 서버 요청을 origin별 건수로(경로·쿼리·금지 주소·WebSocket·허용 origin 제외)', () => {
  assert.equal(blockedSummary(['GET https://cdn.x/a.js?token=1', 'GET https://cdn.x/b.js', 'POST https://api.y/z', 'DENY GET https://app/logout', 'WS ws://app/s', 'POST https://app/save'], ['https://app']),
    'https://cdn.x 2건, https://api.y 1건');
  assert.equal(blockedSummary([], ['https://app']), undefined);
});

test('외부로의 리다이렉트는 위반으로 남긴다', async () => {
  const { context, violations } = await openContext(browser!, { origins: [origin] });
  const p = await context.newPage();
  await p.goto(origin + '/redirect').catch(() => {});
  assert.deepEqual(violations, ['redirect http://localhost:1/']);
  await context.close();
});

test('쓰기 권한이 있으면 쓰기 요청을 통과시킨다', async () => {
  const { context } = await openContext(browser!, { origins: [origin], allowWrites: true });
  const p = await context.newPage();
  await p.goto(origin);
  assert.equal(await p.evaluate(u => fetch(u, { method: 'POST' }).then(r => r.text()), origin), 'written');
  await context.close();
});

test('valuePattern은 숫자만 임의 값으로 바꾸고 숫자뿐이면 null', () => {
  assert.equal(valuePattern('담기'), '담기');
  assert.equal(valuePattern('합계 1,000원'), '합계 .*?원');
  assert.equal(valuePattern('장바구니 (3)'), '장바구니 \\(.*?\\)');
  assert.equal(valuePattern('12'), null);
  // 숫자 뒤 단어는 개수에 따라 단·복수가 바뀐다. 어느 쪽을 먼저 봐도 둘 다 맞는다.
  for (const seen of ['2 pieces saved', '1 piece saved']) {
    const re = new RegExp(`^${valuePattern(seen)}$`);
    assert.deepEqual(['1 piece saved', '2 pieces saved', '2 pieces savedx', '2 cards saved'].map(t => re.test(t)), [true, true, false, false], seen);
  }
  // 실제 짝 하나만 허용하고 없는 철자는 만들지 않는다.
  const forms = (seen: string, tries: string[]) => { const re = new RegExp(`^${valuePattern(seen)}$`); return tries.map(t => re.test(t)); };
  assert.deepEqual(forms('1 piece saved', ['1 piecees saved']), [false]);
  assert.deepEqual(forms('1 box', ['2 boxes', '2 boxs']), [true, false]);
  assert.deepEqual(forms('3 boxes', ['1 box', '1 boxe']), [true, false]);
  assert.deepEqual(forms('1 status saved', ['2 statuses saved', '2 statues saved', '2 statu saved']), [true, false, false]);
  assert.deepEqual(forms('2 classes', ['1 class', '1 classe']), [true, false]);
  assert.equal(valuePattern('3,000 ₩'), null);
});

test('parseSnapshot은 구조화 snapshot에서 이름·텍스트·부모·ownText를 읽는다', () => {
  // ariaSnapshotJSON 형태. 텍스트 조각은 문자열 자식이다.
  const m = parseSnapshot([
    { role: 'list', ref: 'e1', children: [{ role: 'listitem', ref: 'e2', children: ['사과', { role: 'button', name: '담: "기"', ref: 'e3' }] }] },
    { role: 'paragraph', ref: 'e4', text: '12' },
    { role: 'iframe', ref: 'e5', children: [{ role: 'button', name: 'in', ref: 'f1e2' }] },
    { role: 'link', name: 'Shop: All', ref: 'f2e48' },
  ]);
  assert.equal(m.get('f1e2')!.parent!.ref, 'e5');
  assert.equal(m.get('f2e48')!.name, 'Shop: All');
  assert.equal(m.get('e3')!.name, '담: "기"');
  assert.equal(m.get('e3')!.parent!.ref, 'e2');
  assert.deepEqual(m.get('e2')!.ownText, ['사과']);
  assert.equal(m.get('e4')!.text, '12');
});

test('ariaText는 모델이 본 텍스트와 같다: 숨긴 텍스트 제외, CSS 변환 미적용, 이름 있는 요소는 이름', async () => {
  const p = await page([
    '<p id=a style="text-transform:uppercase">Textiles<span hidden> secret</span></p>',
    '<ul><li id=b>사과 <b>1,100원</b> <button>담기</button></li></ul>',
    '<a id=c href="/cart" aria-label="View cart"><img alt="Bag" src="data:,"></a>',
    '<button id=d><span aria-hidden="true">+</span> 담기</button>',
  ].join(''));
  const read = async (id: string) => ariaText(await p.locator('#' + id).ariaSnapshotJSON({ mode: 'ai' }) as AriaNode[]);
  assert.equal(await read('a'), 'Textiles');
  assert.equal(await read('b'), '사과 1,100원 담기', '이름 없는 목록 항목은 자손 텍스트');
  assert.equal(await read('c'), 'View cart', '안의 아이콘 대체 텍스트는 내용이 아니다');
  const snap = await snapshot(p);
  const seen = snap.split('\n').find(l => l.includes('button') && l.includes('담기') && !l.includes('listitem'))!;
  assert.ok(seen.includes(await read('d')), `실행에서 읽은 버튼 텍스트(${await read('d')})가 탐색 snapshot(${seen})과 같아야 한다`);
  assert.match(snap, /Textiles/, '모델이 보는 YAML snapshot도 같은 텍스트');
});

test('그룹 안 순서: 고유한 라벨 옆의 이름 없는 아이콘 버튼과 숫자 값을 고정하고, 값이 바뀌어도 같은 요소를 찾는다', async () => {
  const qty = `<div><div>Quantity</div><div><button disabled><svg width="9" height="9"></svg></button><span>1</span>
    <button onclick="const s=this.previousElementSibling; s.textContent=+s.textContent+1; this.parentElement.firstElementChild.disabled=false">
    <svg width="9" height="9"></svg></button></div></div><p>Price $120</p>`;
  const p = await page(qty);
  const snap = await snapshot(p);
  const plus = refs(snap, '- button [ref=').at(-1)!;
  const r = await resolveRef(p, plus);
  assert.ok(r.ok, JSON.stringify(r) + '\n' + snap);
  assert.deepEqual(r.target, { role: 'button', anchor: '^Quantity$', nth: 1, of: 2 });
  // ref 없는 숫자 텍스트는 담은 요소의 ref와 text로 고정한다.
  const value = await resolveText(p, refs(snap, '- generic [ref=').at(-1)!, '1');
  assert.ok(value.ok && value.target.anchor === '^Quantity$', JSON.stringify(value) + '\n' + snap);
  await toLocator(p, r.target).click();
  assert.equal(await toLocator(p, value.target).textContent(), '2', '값이 바뀌어도 같은 칸을 읽는다');
  assert.equal(await shapeChanged(p, r.target), false);
  await p.evaluate(() => document.querySelector('button')!.remove());
  assert.equal(await shapeChanged(p, r.target), true, '그룹 모양이 바뀌면 순서가 다른 요소를 가리킬 수 있다');

  // 숫자가 블록 요소(자기 ref가 있는 값)여도 같은 방식으로 고정한다.
  const block = await page(qty.replace('<span>1</span>', '<div>1</div>'));
  const bs = await snapshot(block);
  const bv = await resolveRef(block, refOf(bs, ': "1"'));
  assert.ok(bv.ok && bv.target.anchor === '^Quantity$', JSON.stringify(bv) + '\n' + bs);

  // 같은 라벨이 둘이면 기준점이 될 수 없다.
  const twice = await page(qty + qty);
  const s2 = await snapshot(twice);
  const again = await resolveRef(twice, refs(s2, '- button [ref=').at(-1)!);
  assert.deepEqual([again.ok, !again.ok && again.reason], [false, 'unnamed']);
});

test('그룹 안 순서: 실행 때 라벨이 중복되면 모양 변화로 보고, 숫자 칸이 숫자가 아니게 돼도 같은 칸을 읽는다', async () => {
  const p = await page(`<div><div>수량</div><div><button><svg width="9" height="9"></svg></button><span id="q">1</span><button><svg width="9" height="9"></svg></button></div></div>`);
  const snap = await snapshot(p);
  const value = await resolveText(p, refs(snap, '- generic [ref=').at(-1)!, '1');
  assert.ok(value.ok, JSON.stringify(value) + '\n' + snap);
  await p.evaluate(() => { document.getElementById('q')!.textContent = 'NaN'; });
  assert.equal(await toLocator(p, value.target).textContent(), 'NaN', '값이 깨져도 읽어서 불일치로 비교할 수 있어야 한다');
  assert.equal(await shapeChanged(p, value.target), false);
  await p.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div><div>수량</div><div><span>9</span></div></div>'));
  assert.equal(await shapeChanged(p, value.target), true, '같은 라벨 영역이 하나 더 생기면 어느 영역인지 모른다');
});

test('그룹 고정: 목록 컨테이너를 고르면 그 안의 항목들을 그룹으로 본다', async () => {
  const p = await page('<h1>상품</h1><ul><li>a</li><li>b</li><li>c</li></ul>');
  const snap = await snapshot(p);
  const r = await resolveGroup(p, refOf(snap, '- list'));
  assert.ok(r.ok, JSON.stringify(r) + '\n' + snap);
  assert.equal(await toLocator(p, r.target).count(), 3);
});

test('ariaText: 이름 있는 요소는 이름과 안의 내용을 함께 읽고, 내용이 이름과 같으면 이름만 읽는다', async () => {
  const p = await page([
    '<section id=faq aria-label="배송비는 얼마인가요?"><p>$500 미만은 $25입니다.</p></section>',
    '<a id=w href="/wishlist" aria-label="위시리스트"><svg width="9" height="9"></svg><span>1</span></a>',
    '<h2 id=h>상품 상세</h2>',
    '<button id=b>담기</button>',
  ].join(''));
  const read = async (id: string) => ariaText(await p.locator('#' + id).ariaSnapshotJSON({ mode: 'ai' }) as AriaNode[]);
  assert.equal(await read('faq'), '배송비는 얼마인가요? $500 미만은 $25입니다.', '내용을 담은 영역은 이름만 읽으면 실제 값을 놓친다');
  assert.equal(await read('w'), '위시리스트 1', '링크 안의 배지 숫자도 읽는다');
  assert.equal(await read('h'), '상품 상세');
  assert.equal(await read('b'), '담기');
  // 예전 계획(읽기 규칙 버전 없음)은 예전 규칙으로 읽어 기대값을 바꾸지 않는다.
  assert.equal(ariaTextV1(await p.locator('#w').ariaSnapshotJSON({ mode: 'ai' }) as AriaNode[]), '위시리스트');
});

test('ariaText: 이름 있는 요소에도 CSS 대소문자 변환·숨긴 텍스트가 섞이지 않고, 이름 없는 요소의 text와 자식을 함께 읽는다', async () => {
  const p = await page([
    '<a id=l href="/x" aria-label="Shop" style="text-transform:uppercase">Shop<span hidden> secret</span> <b>3</b></a>',
    '<section id=s aria-label="FAQ"><p>Shipping <a href="/x">25 dollars</a></p></section>',
  ].join(''));
  const read = async (id: string) => ariaText(await p.locator('#' + id).ariaSnapshotJSON({ mode: 'ai' }) as AriaNode[]);
  assert.equal(await read('l'), 'Shop 3');
  assert.equal(await read('s'), 'FAQ Shipping 25 dollars');
});

test('품질·사용성 점검: 이름 없는 조작 요소·가려진 버튼·가로 넘침을 찾고, 꾸민 체크박스와 클릭이 통과하는 장식은 빼며, 모달이 열려 있으면 가림을 보지 않는다', async () => {
  const html = (await import('node:fs')).readFileSync(new URL('./fixtures/audit.html', import.meta.url), 'utf8');
  const p = await page(html);
  await p.setViewportSize({ width: 1280, height: 720 });
  const desktop = await auditPage(p, 'desktop');
  assert.deepEqual(desktop.map(f => [f.kind, f.level, f.detail]), [
    ['unnamed-control', 'improvement', 'button'],
    ['covered-control', 'ui_defect', 'button "구매하기" 를 div "" 가 가림'],
  ], '장식 위 버튼(pointer-events:none)과 꾸민 체크박스(투명 input, 라벨 클릭)는 가림이 아니다. 데스크톱에서는 넘치지 않는다');
  await p.setViewportSize(MOBILE);
  // 데스크톱에서 이미 센 이름 없는 역할(button)은 모바일에서 다시 세지 않는다.
  const mobile = await auditPage(p, 'mobile', new Set(['button']));
  assert.deepEqual(mobile.map(f => f.kind), ['covered-control', 'horizontal-overflow'], '모바일에서는 넓은 요소가 넘친다(이름 없음은 데스크톱에서만 센다)');
  assert.match(mobile[1].detail, /^페이지 폭 \d+px > 화면 390px, 가장 넓게 나간 요소 div/);
  assert.ok(!(await auditPage(p, 'mobile', new Set(['button']))).some(f => f.detail.includes('슬라이드 2')), '잘려 숨은 캐러셀 슬라이드는 가림이 아니다');
  // 열린 모달: 뒤의 가림은 정상이라 보지 않지만, 모달 안의 닫기 버튼이 가려진 것은 찾는다. 숨은 모달은 점검을 끄지 않는다.
  await p.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-modal="true" style="display:none"><button>숨은 모달</button></div>'));
  assert.ok((await auditPage(p, 'mobile', new Set(['button']))).some(f => f.detail.startsWith('button "구매하기"')), '숨은 모달은 가림 점검을 끄지 않는다');
  await p.evaluate(() => document.body.insertAdjacentHTML('beforeend',
    '<div role="dialog" aria-modal="true" style="position:fixed;top:10px;left:10px;width:200px;height:60px;background:#fff"><button>닫기</button><div style="position:absolute;inset:0;background:rgba(0,0,0,.1)"></div></div>'));
  const withModal = (await auditPage(p, 'mobile', new Set(['button']))).filter(f => f.kind === 'covered-control');
  assert.deepEqual(withModal.map(f => f.detail.split(' 를 ')[0]), ['button "닫기"'], '모달 안만 보고, 모달의 가려진 닫기 버튼은 찾는다');
  await p.close();
});

test('품질·사용성 점검: ARIA 없는 모달의 보이는 배경 덮개 아래는 가림이 아니고, 투명한 전체 덮개와 모달 안의 가림은 찾는다', async () => {
  const base = '<button style="margin:40px">계속 읽기</button>';
  const modal = '<div style="position:fixed;inset:0;background:rgba(20,20,20,.6)"></div>'
    + '<div style="position:fixed;top:30%;left:20%;width:60%;padding:20px;background:#fff"><p>쿠폰 안내</p><button>창 닫기</button><span style="position:absolute;left:0;bottom:0;width:100%;height:60px"></span></div>';
  const covered = async (html: string) => {
    const p = await page(html);
    const f = (await auditPage(p, 'desktop')).filter(x => x.kind === 'covered-control').map(x => x.detail.split(' 를 ')[0]);
    await p.close();
    return f;
  };
  assert.deepEqual(await covered(base + modal), ['button "창 닫기"'], '배경 아래 버튼은 빼고, 모달 안에서 가려진 닫기 버튼은 찾는다');
  assert.deepEqual(await covered(base + '<div style="position:fixed;inset:0"></div>'), ['button "계속 읽기"'], '투명한 전체 덮개는 조작을 막는 결함일 수 있다');
  assert.deepEqual(await covered(base + '<div style="position:fixed;inset:0;background:rgba(0,0,0,.4)"></div>'), ['button "계속 읽기"'], '창 없이 남은 반투명 덮개도 결함일 수 있다');
  // z-index가 틀려 모달 창(닫기 버튼 포함)이 덮개 아래에 깔리면 닫기 버튼을 누를 수 없다.
  assert.ok((await covered(base + '<div style="position:fixed;top:30%;left:20%;width:60%;padding:20px;background:#fff;z-index:1"><p>안내</p><button>창 닫기</button></div><div style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:2"><p style="position:absolute;top:0;left:0;margin:0;background:#fff">공지</p></div>')).includes('button "창 닫기"'), '모달 창의 버튼은 덮개 아래에 깔려도 결함이다');
  // 창이 덮개 안에 있는 모양도 모달이다.
  assert.deepEqual(await covered(base + '<div style="position:fixed;inset:0;background:rgba(0,0,0,.5)"><div style="margin:20% auto;width:50%;background:#fff"><p>공지</p><button>확인</button></div></div>'), [], '덮개 안의 창: 뒤의 버튼은 가림이 아니다');
  // 화면 아래 고정 버튼(채팅 등): 스크롤로 비켜 갈 수 있으면 누를 수 있고, 페이지가 짧아 비켜 갈 수 없으면 결함이다.
  const chat = '<div style="position:fixed;right:0;bottom:0;width:300px;height:80px;background:#08f"><button>채팅</button></div>';
  const low = '<div style="height:670px"></div><button style="float:right;width:250px">보내기</button>';
  assert.deepEqual(await covered(low + '<div style="height:1500px"></div>' + chat), [], '스크롤하면 고정 버튼 위로 올라온다');
  assert.deepEqual(await covered(low + chat), ['button "보내기"'], '짧은 페이지에서는 비켜 갈 수 없다');
  assert.deepEqual(await covered('<div style="position:fixed;top:0;left:0;right:0;height:60px;background:#fff">머리</div><button style="margin-top:10px">맨 위 버튼</button><div style="height:2000px"></div>'),
    ['button "맨 위 버튼"'], '페이지 맨 위 요소를 가리는 머리 띠는 스크롤로 비켜 갈 수 없다');
});

test('품질·사용성 점검: 자식 링크로 이름을 얻는 메뉴 항목은 이름 없음이 아니고, 글자 없는 아이콘 메뉴 항목은 이름 없음이다', async () => {
  const p = await page('<ul role="menubar" aria-label="주 메뉴"><li role="menuitem"><a href="/a">Home</a></li><li role="menuitem"><a href="/b"><img src="data:," alt=""></a></li></ul>');
  const f = (await auditPage(p, 'desktop')).filter(x => x.kind === 'unnamed-control').map(x => x.detail);
  await p.close();
  assert.deepEqual(f, ['menuitem ("주 메뉴" 안)'], 'Home 메뉴 항목은 세지 않아 1개다');
});

test('pressKey: 이동 단축키만 goBack·goForward로, 상속 속성 이름·일반 키는 키 입력으로 보낸다', async () => {
  const log: string[] = [];
  const page = { keyboard: { press: async (k: string) => { log.push(`key ${k}`); } },
    goBack: async () => { log.push('back'); return null; }, goForward: async () => { log.push('forward'); return null; } } as never;
  for (const k of ['Alt+ArrowLeft', 'Meta+]', 'Enter', 'constructor', 'toString', '__proto__']) await pressKey(page, k, 1000);
  assert.deepEqual(log, ['back', 'forward', 'key Enter', 'key constructor', 'key toString', 'key __proto__']);
});

test('품질·사용성 점검: 화면 글자·같은 사이트 링크 주소에 채워지지 않은 값을 찾고, 코드·입력칸·사람 이름·외부 링크는 빼며 모바일에서는 다시 세지 않는다', async () => {
  const p = await browser!.newPage();
  const html = '<p>가격: NaN원</p><p>Nan Goldin</p><p>C 언어 명세에서 이런 코드는 undefined behavior 로 분류되며 컴파일러마다 결과가 다르다.</p><a href="/category/undefined">공구</a><a href="https://other.test/x/undefined">밖</a>'
    + '<code>undefined</code><input value="undefined"><p>안녕하세요 {{ user.name }}</p><a href="/p?id=null">상품</a><a href="/nullable">정상</a><p hidden>undefined</p><span>undefined</span>';
  await p.route('**/*', r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await p.goto('http://app.test/');
  const f = (await auditPage(p, 'desktop')).filter(x => x.kind === 'unrendered-value');
  assert.equal(f.length, 1);
  assert.match(f[0].detail, /^채워지지 않은 값 5곳, 예: p "가격: NaN원" 글자에 "NaN", p "안녕하세요 \{\{ user.name \}\}" 글자에 "\{\{ user.name \}\}", span "undefined" 글자에 "undefined"$/, '글자 3곳 + 링크 2곳(/category/undefined, ?id=null)');
  assert.ok(!/Goldin|behavior/.test(f[0].detail), '사람 이름 Nan, 긴 글 속 낱말은 빼야 한다');
  await p.setViewportSize(MOBILE);
  assert.deepEqual((await auditPage(p, 'mobile')).filter(x => x.kind === 'unrendered-value'), []);
  await p.close();
});

test('anchor 고정: 라벨이 페이지 주 제목(h1)이면 글자 대신 주 제목으로 고정해, 제목이 다른 같은 템플릿 페이지에서도 같은 버튼을 찾는다', async () => {
  const body = (title: string) => `<main><div><h1>${title}</h1><p>설명</p><div><button aria-label="">−</button><input type="number" value="1"><button>+</button></div></div><aside><h2>관련 상품</h2><a href="/p/9">톱</a></aside></main>`;
  const p = await page(body('펜치'));
  // 숫자 입력칸은 이름이 없어 라벨 영역으로 고정된다. 가까운 라벨은 주 제목뿐이다.
  const spin = refs(await snapshot(p), '- spinbutton')[0];
  const r = await resolveRef(p, spin);
  assert.ok(r.ok && r.target.anchor === '^펜치$' && r.target.anchorTitle === true, JSON.stringify(r));
  if (!r.ok) return;
  await p.setContent(body('망치'));
  assert.equal(await toLocator(p, r.target).count(), 1, '제목이 다른 페이지에서도 같은 영역의 입력칸을 찾는다');
  assert.equal(await shapeChanged(p, r.target), false);
  await p.close();
});

test('순서 고정: 같은 목록의 다른 카드 안 글자는 라벨로 쓰지 않고, 제목을 먼저 라벨로 써서 고른 카드를 그대로 가리킨다', async () => {
  const card = (t: string, d: string) => `<a href="/${t}"><p>${t}</p><p>${d}</p></a>`;
  const p = await page(`<section aria-labelledby="h"><h2 id="h">안내 모음</h2><p>설명 글</p><div>${card('배송', '배송 안내입니다')}${card('관리', '관리 방법입니다')}${card('문의', '문의 방법입니다')}</div></section>`);
  const lines = (await snapshot(p)).split('\n');
  const r = await resolvePosition(p, lines[lines.findIndex(l => l.includes('/url: /관리')) - 1].match(/\[ref=(e\d+)\]/)![1]);
  assert.ok(r.ok, JSON.stringify(r));
  const t = (r as { target: Parameters<typeof toLocator>[1] }).target;
  assert.equal(t.anchor, '^안내 모음$', JSON.stringify(t));
  assert.equal(await toLocator(p, t).getAttribute('href'), '/관리');
});

test('순서 고정: 페이지 주 제목은 글자 대신 첫 h1로, 머리 줄에 같은 모양 링크(전체 보기)가 있는 카드 목록은 카드 순서로 고정한다', async () => {
  const card = (t: string) => `<article><a href="/p/${t}"><h3>${t}</h3><p>${t} 설명</p></a></article>`;
  const html = (title: string, a: string, b: string) => `<main><h1>${title}</h1><p>본문</p><section><div><p>함께 보면 좋은 상품</p><a href="/all">전체 보기</a></div>${card(a)}${card(b)}</section></main>`;
  const p = await page(html('램프', '의자', '탁자'));
  const lines = (await snapshot(p)).split('\n');
  const refOf = (s: string) => lines.find(l => l.includes(s))!.match(/\[ref=(e\d+)\]/)![1];
  const h = await resolvePosition(p, refOf('heading "램프"'));
  assert.ok(h.ok && h.target.mainTitle === true && h.target.name === undefined, JSON.stringify(h));
  const c = await resolvePosition(p, lines[lines.findIndex(l => l.includes('/url: /p/탁자')) - 1].match(/\[ref=(e\d+)\]/)![1]);
  assert.ok(c.ok, JSON.stringify(c));
  if (!h.ok || !c.ok) return;
  assert.equal(await toLocator(p, c.target).getAttribute('href'), '/p/탁자');
  // 새로 열 때 카드 내용과 페이지 제목이 바뀌어도 같은 자리를 가리킨다.
  await p.setContent(html('소파', '선반', '거울'));
  assert.equal(await toLocator(p, c.target).getAttribute('href'), '/p/거울');
  assert.equal(await shapeChanged(p, c.target), false);
  assert.equal(await toLocator(p, h.target).textContent(), '소파');
  // 카드 수가 바뀌면 다른 카드를 가리킬 수 있어 바뀜으로 본다.
  await p.setContent(html('소파', '선반', '거울').replace('</section>', `${card('책상')}</section>`));
  assert.equal(await shapeChanged(p, c.target), true);
  await p.close();
});

test('잘린 글자: 말줄임 표시 없이 잘린 글자만 남기고, 말줄임·화면 읽기 전용 숨김은 남기지 않는다', async () => {
  const cut = await page('<div style="width:60px;overflow:hidden;white-space:nowrap">아주 긴 상품 이름이 잘립니다</div>');
  assert.deepEqual((await auditPage(cut, 'desktop')).filter(f => f.kind === 'clipped-text').map(f => f.level), ['ui_defect']);
  const ok = await page('<div style="width:60px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">아주 긴 상품 이름이 잘립니다</div>'
    + '<span style="position:absolute;width:1px;height:1px;overflow:hidden">화면 읽기 전용 긴 설명 글자</span>'
    + '<button style="position:relative;height:30px;overflow:hidden">Sign In<span style="position:absolute;left:0;top:100%">Sign In</span></button>');
  assert.equal((await auditPage(ok, 'desktop')).filter(f => f.kind === 'clipped-text').length, 0);
});

test('키보드 포커스: Tab으로 포커스해도 모양이 그대로인 조작 요소가 둘 이상이면 남기고, 기본 외곽선이 보이면 남기지 않는다', async () => {
  const none = await page('<style>button:focus,button:focus-visible{outline:none}</style><button>가</button><button>나</button><button>다</button>');
  const f = await focusAudit(none);
  assert.equal(f.length, 1);
  assert.match(f[0].detail, /3개 중 3개/);
  const shown = await page('<button>가</button><button>나</button><a href="#x">링크</a>');
  assert.deepEqual(await focusAudit(shown), []);
});

test('입력 점검: 형식에 맞지 않는 값을 막지 않고 보내면 남기고, 화면에서 막거나 서버가 거절하면 남기지 않으며, 로그인 폼은 보지 않는다', async () => {
  const posts: string[] = [];
  const open = async (body: string, status = 200) => {
    const p = await browser!.newPage();
    await p.route('http://qa.test/**', r => r.request().method() === 'GET'
      ? r.fulfill({ contentType: 'text/html; charset=utf-8', body })
      : (posts.push(r.request().postData() ?? ''), r.fulfill({ status, body: '{}' })));
    await p.goto('http://qa.test/form');
    return p;
  };
  const send = `<script>document.querySelector('form').onsubmit = e => { e.preventDefault(); fetch('/save', { method: 'POST', body: document.querySelector('#m').value }); };</script>`;
  const loose = `<form novalidate><label for=m>이메일</label><input id=m><label for=n>이름</label><input id=n><button>가입</button></form>${send}`;
  const f = await inputAudit(await open(loose), 2000);
  assert.equal(f.length, 1);
  assert.equal(f[0].level, 'improvement');
  assert.match(f[0].detail, /이메일.*not-an-email.*가입/);
  assert.equal(posts.length, 0, '쓰기를 막은 점검은 서버에 보내지 않는다');
  // 쓰기 허용: 서버가 받아들이면 결함, 거절하면 남기지 않는다.
  assert.equal((await inputAudit(await open(loose), 2000, true))[0]?.level, 'ui_defect');
  assert.deepEqual(await inputAudit(await open(loose, 400), 2000, true), []);
  // 브라우저 검사(type=email)나 앱이 aria-invalid로 막으면 결함이 아니다.
  assert.deepEqual(await inputAudit(await open(`<form><input type=email aria-label=이메일><button>가입</button></form>${send}`), 2000), []);
  const checks = `<form novalidate><input id=m aria-label=이메일><button>가입</button></form><script>document.querySelector('form').onsubmit = e => { e.preventDefault(); const m = document.querySelector('#m'); if (!m.value.includes('@')) return m.setAttribute('aria-invalid', 'true'); fetch('/save', { method: 'POST' }); };</script>`;
  assert.deepEqual(await inputAudit(await open(checks), 2000), []);
  assert.deepEqual(await inputAudit(await open(`<form novalidate><input id=m aria-label=이메일><input type=password aria-label=비밀번호><button>로그인</button></form>${send}`), 2000), []);
});

test('입력 점검: textarea는 min 속성이 없어 숫자 칸으로 보지 않고 필수 표시로 본다', async () => {
  const p = await browser!.newPage();
  await p.route('http://qa.test/**', r => r.request().method() === 'GET'
    ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<form novalidate><textarea aria-label="내용*"></textarea><button>보내기</button></form><script>document.querySelector('form').onsubmit = e => { e.preventDefault(); fetch('/save', { method: 'POST' }); };</script>` })
    : r.fulfill({ body: '{}' }));
  await p.goto('http://qa.test/form');
  const f = await inputAudit(p, 2000);
  assert.equal(f.length, 2);
  assert.match(f[0].detail, /필수 칸 비움, 빈 값/);
  assert.match(f[1].detail, /필수 칸에 공백만, 공백만/);
});

test('입력 점검: 비밀번호 확인 칸에 다른 값, minlength보다 짧은 값을 막지 않으면 남기고, 앱이 막으면 남기지 않는다', async () => {
  const open = async (check: string) => {
    const p = await browser!.newPage();
    await p.route('http://qa.test/**', r => r.request().method() === 'GET'
      ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<form novalidate><input type=password id=a aria-label="새 비밀번호" minlength=8><input type=password id=b aria-label="비밀번호 확인"><button>변경</button></form>
          <script>document.querySelector('form').onsubmit = e => { e.preventDefault(); const a = document.querySelector('#a'), b = document.querySelector('#b'); ${check} fetch('/save', { method: 'POST' }); };</script>` })
      : r.fulfill({ body: '{}' }));
    await p.goto('http://qa.test/form');
    return p;
  };
  const f = await inputAudit(await open(''), 2000);
  assert.deepEqual(f.map(x => x.target.split(':')[0]).sort(), ['confirm', 'minlength']);
  assert.match(f.find(x => x.target.startsWith('confirm'))!.detail, /앞 칸과 다른 확인 값/);
  const strict = `if (a.value.length < 8) return a.setAttribute('aria-invalid', 'true'); if (a.value !== b.value) return b.setAttribute('aria-invalid', 'true');`;
  assert.deepEqual(await inputAudit(await open(strict), 2000), []);
});

test('뒤로 가기 상태: 주소에 담은 선택을 화면이 되살리지 못하면 결함, 주소에 담지 않으면 개선 제안, 되살리면 남기지 않는다', async () => {
  const open = async (list: string) => {
    const p = await browser!.newPage();
    await p.route('http://qa.test/**', r => r.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'cache-control': 'no-store' },
      body: new URL(r.request().url()).pathname === '/item' ? '<h1>상품</h1>' : list }));
    await p.goto('http://qa.test/list');
    return p;
  };
  const page = (onChange: string, onLoad = '') => `<main><select aria-label="정렬" autocomplete="off"><option value="new">최신</option><option value="price">가격</option></select><a href="/item">상품 보기</a></main>
    <script>const s = document.querySelector('select'); ${onLoad} s.onchange = () => { ${onChange} };</script>`;
  const push = `history.pushState(null, '', '?sort=' + s.value);`;
  const lost = await backAudit(await open(page(push)), 2000);
  assert.equal(lost[0]?.level, 'ui_defect');
  assert.match(lost[0].detail, /정렬.*처음 값으로 돌아감.*\?sort=price/);
  assert.equal((await backAudit(await open(page('')), 2000))[0]?.level, 'improvement');
  assert.deepEqual(await backAudit(await open(page(push, `s.value = new URLSearchParams(location.search).get('sort') ?? 'new';`)), 2000), []);
});

test('가려짐: 같은 고정 띠가 가린 요소도 쌍마다 기록하고, 열린 목록·메뉴가 바깥을 덮는 것은 세지 않는다', async () => {
  const bar = await page('<header style="position:fixed;top:0;left:0;right:0;height:120px;background:#fff"><a href="/">로고</a></header><nav><a href="/a">하나</a> <a href="/b">둘</a></nav><p style="height:10px"></p>');
  const f = (await auditPage(bar, 'desktop')).filter(x => x.kind === 'covered-control');
  assert.equal(f.length, 2);
  assert.match(f[0].target, /^header .* 아래$/);
  assert.deepEqual(f.map(x => x.detail.split(' 를 ')[0]), ['a "하나"', 'a "둘"']);
  assert.notEqual(f[0].pair?.subject, f[1].pair?.subject);
  const pop = await page('<input role="combobox" aria-expanded="true" aria-controls="list" aria-label="검색"><ul id="list" role="listbox" style="position:absolute;top:20px;left:0;width:300px;height:200px;background:#fff;margin:0"><li role="option">추천</li></ul><p style="margin-top:60px"><button>담기</button></p>');
  assert.deepEqual((await auditPage(pop, 'desktop')).filter(x => x.kind === 'covered-control'), []);
  const menu = await page('<button aria-expanded="true" aria-controls="m">메뉴</button><div id="m" style="position:absolute;top:30px;left:0;width:300px;height:200px;background:#fff">메뉴 내용</div><p style="margin-top:60px"><a href="/x">본문 링크</a></p>');
  assert.deepEqual((await auditPage(menu, 'desktop')).filter(x => x.kind === 'covered-control'), []);
});
