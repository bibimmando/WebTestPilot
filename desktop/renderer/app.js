// WebTestPilot 데스크톱 앱의 화면. 프레임워크 없이 DOM을 직접 만든다.
// 검사 화면(#run)은 엔진이 보낸 실시간 이벤트만으로 그린다: 브라우저 화면 프레임, 행동 위치(커서), 단계, 기록(ledger) 요약.
'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const SVG = 'http://www.w3.org/2000/svg';
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(3)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
}
function icon(id) {
  const s = document.createElementNS(SVG, 'svg'), u = document.createElementNS(SVG, 'use');
  u.setAttribute('href', `#${id}`);
  s.append(u);
  return s;
}
const money = n => `$${(Number(n) || 0).toFixed(2)}`;
const hostOf = url => { try { return new URL(url).host; } catch { return String(url); } };
const dur = ms => { const s = Math.round((Number(ms) || 0) / 1000); return s < 60 ? `${s}초` : s < 3600 ? `${Math.floor(s / 60)}분${s % 60 ? ` ${s % 60}초` : ''}` : `${Math.floor(s / 3600)}시간 ${Math.floor(s % 3600 / 60)}분`; };
const clock = ms => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const day = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const pathOf = url => { try { const u = new URL(url); return (u.pathname + u.search) || '/'; } catch { return String(url || ''); } };
/** 사람이 읽는 페이지 이름: 첫 화면은 '/' 대신 '첫 화면'. */
const pageName = url => { const p = pathOf(url); return p === '/' ? '첫 화면(/)' : p; };
const hostPath = url => { try { const u = new URL(url); return u.host + (u.pathname === '/' ? '' : u.pathname) + u.search; } catch { return String(url || ''); } };
/** 계획의 대상 이름은 정규식 모양(^이름$)일 수 있다. 사람이 읽는 이름으로 바꾼다. */
const plain = name => String(name ?? '').replace(/^\^|\$$/g, '').replace(/\\(.)/g, '$1');
const short = (s, n = 34) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

const S = { settings: null, init: null, history: [], thread: [], attachments: [], allowWrites: false, busy: false, pending: null, view: 'home', openName: null, records: 'all' };
const EXAMPLES = [
  ['회원가입·로그인 흐름 검사', ' 회원가입과 로그인 흐름을 중심으로 입력값 검증과 오류 처리까지 확인해 줘.'],
  ['전체 페이지 훑어보기', ' 사이트 전체를 돌아보고 눈에 띄는 기능을 검사해 줘.'],
  ['목록·필터·정렬 검사', ' 목록의 필터·정렬·페이지 넘김과 개수 표시가 맞는지 확인해 줘.'],
  ['모바일 화면 점검', ' 모바일 화면(폭 390px)에서 메뉴와 버튼이 가려지거나 잘리지 않는지 확인해 줘.'],
];

// ───────────────────────── 화면 전환·사이드바
function show(view) {
  S.view = view;
  for (const id of ['home', 'chat', 'records']) $(`#${id}`).hidden = id !== view;
  $('#nav-records').classList.toggle('on', view === 'records' && S.records === 'all');
  $('#nav-reports').classList.toggle('on', view === 'records' && S.records === 'reports');
  renderRecent();
}
function toast(text, ms = 2600) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}
function renderRecent() {
  const box = $('#recent');
  box.replaceChildren(...(S.history.length ? S.history.slice(0, 8).map(r => h('button', { class: S.view === 'chat' && S.openName === r.name ? 'on' : '', onclick: () => openHistory(r.name) },
    h('b', { text: r.title || r.host || r.name }), h('span', { text: r.host || r.startUrl }))) : [h('div', { class: 'empty', text: '아직 검사 기록이 없습니다' })]));
}
function renderKey() {
  $('#key-dot').classList.toggle('ok', !!S.settings?.hasKey);
  $('#team').title = S.settings?.hasKey ? `API 키 등록됨 ${S.settings.keyHint}` : 'API 키를 등록해 주세요';
}
async function refreshHistory() {
  S.history = await wtp.invoke('history:list');
  renderRecent();
  renderHome();
  if (S.view === 'records') renderRecords();
}

// ───────────────────────── 입력창(홈·대화 공용)
const composers = [];
function makeComposer(mount) {
  const ta = h('textarea', { rows: 2, placeholder: '테스트할 사이트 주소와 원하는 점검을 적어 주세요' });
  const row = h('div', { class: 'composer-row' });
  const sendBtn = h('button', { class: 'send', title: '보내기', onclick: () => go() }, icon('i-up'));
  const go = () => { const text = ta.value; if (!text.trim() || S.busy || R.active) return; ta.value = ''; fit(); submit(text); };
  const fit = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(160, ta.scrollHeight)}px`; };
  ta.addEventListener('input', fit);
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } });
  const refresh = () => {
    row.replaceChildren(
      h('button', { class: 'round', title: '파일 첨부: 앱 설정(app.json) · 요구사항(JSON) · .env', onclick: pickFiles }, icon('i-plus')),
      h('button', { class: `toggle${S.allowWrites ? ' on' : ''}`, title: '서버에 저장되는 요청(가입·주문 등)을 허용합니다. 테스트 서버에서만 켜세요.',
        onclick: () => { S.allowWrites = !S.allowWrites; composers.forEach(c => c.refresh()); renderHome(); } }, S.allowWrites ? '쓰기 허용됨' : '쓰기 허용'),
      ...S.attachments.map(a => h('span', { class: `attach${a.kind === 'unknown' ? ' bad' : ''}`, title: a.detail },
        `${a.name} · ${{ app: '앱 설정', requirements: '요구사항', env: '.env', unknown: '알 수 없음' }[a.kind]}`,
        h('button', { title: '빼기', onclick: () => { S.attachments = S.attachments.filter(x => x !== a); composers.forEach(c => c.refresh()); } }, icon('i-x')))),
      sendBtn);
    sendBtn.disabled = S.busy || R.active;
  };
  mount.replaceChildren(h('div', { class: 'composer' }, ta, row));
  const c = { ta, refresh, fit };
  composers.push(c);
  refresh();
  return c;
}
async function pickFiles() {
  const picked = await wtp.invoke('files:pick');
  for (const a of picked) {
    // 같은 종류는 마지막에 고른 파일 하나만 쓴다.
    if (a.kind !== 'unknown') S.attachments = S.attachments.filter(x => x.kind !== a.kind);
    S.attachments.push(a);
  }
  composers.forEach(c => c.refresh());
  // 확인 대기 중인 설정 카드가 있으면 새 첨부를 반영한다.
  const waiting = S.thread.findLast(m => m.kind === 'config' && m.state === 'ask');
  if (waiting) { applyAttachments(waiting.cfg); renderThread(); }
}
function applyAttachments(cfg) {
  const app = S.attachments.find(a => a.kind === 'app'), env = S.attachments.find(a => a.kind === 'env'), req = S.attachments.find(a => a.kind === 'requirements');
  cfg.app = app; cfg.env = env; cfg.appId = app?.id; cfg.envId = env?.id;
  if (req && !cfg.reqFileUsed) { cfg.requirements = [...req.requirements, ...cfg.requirements]; cfg.reqFileUsed = true; }
}

// ───────────────────────── 홈
function renderHome() {
  $('#chips').replaceChildren(...EXAMPLES.map(([label, tail]) => h('button', { onclick: () => {
    const c = composers[0];
    const url = c.ta.value.match(/https?:\/\/\S+/)?.[0];
    // 주소가 이미 있으면 그대로 두고 문장만 붙인다. 없으면 http:// 뒤에 커서를 둔다.
    c.ta.value = `${url ?? 'http://'}${tail}`;
    c.fit(); c.ta.focus();
    if (!url) c.ta.setSelectionRange(7, 7);
  } }, label)));
  const recent = S.history.filter(r => r.finished).slice(0, 3);
  $('#home-recent').replaceChildren(...(recent.length ? [
    h('div', { class: 'section-label' }, '최근 검사', h('button', { onclick: () => openRecords('all') }, '전체 보기')),
    h('div', { class: 'cards' }, recent.map(r => h('button', { class: 'run-card', onclick: () => openHistory(r.name) },
      h('b', { text: r.title || r.host }), h('div', { class: 'sub', text: `${r.host} · ${day(r.at)}` }),
      h('div', { class: 'nums' }, h('span', { class: r.bugs ? 'bug' : '', text: `수정할 버그 ${r.bugs}` }), h('span', { text: `확인할 사항 ${r.followUp}` }), h('span', { text: money(r.spentUsd) }), h('span', { text: dur(r.durationMs) }))))),
  ] : []));
  const s = S.settings;
  if (!s) return;
  // replaceChildren은 null을 글자 "null"로 넣으므로 없는 항목은 걸러 낸다.
  $('#status').replaceChildren(...[
    h('span', null, h('i', { class: s.hasKey ? '' : 'off' }), s.hasKey ? `API 키 등록됨 ${s.keyHint}${s.keySource === 'env' ? ' (환경 변수)' : ''}` : 'API 키 없음',
      s.hasKey ? null : h('button', { onclick: openSettings }, '등록하기')),
    h('span', { text: `예산 한도 ${money(s.budget)}` }),
    h('span', { text: S.allowWrites ? '쓰기 요청 허용' : '쓰기 요청 차단(기본)' }),
    h('span', null, h('i', { class: S.init?.bundledChromium || !S.init?.packaged ? '' : 'off' }), S.init?.bundledChromium ? 'Chromium 내장' : S.init?.packaged ? 'Chromium 없음' : '개발 실행'),
    S.engine?.state === 'installing' ? h('span', null, h('i', { class: 'off' }), `검사 엔진 준비 중${S.engine.total ? ` ${Math.min(100, Math.round(S.engine.done / S.engine.total * 100))}%` : ''}`)
      : S.engine?.state === 'failed' ? h('span', null, h('i', { class: 'off' }), '검사 엔진 준비 실패') : null,
    h('span', { text: `v${S.init?.version ?? ''}` })].filter(Boolean));
}

// ───────────────────────── 대화
function push(msg) { if (msg.role === 'agent') msg.t0 = performance.now(); S.thread.push(msg); renderThread(); return msg; }
function drop(msg) { S.thread = S.thread.filter(m => m !== msg); renderThread(); }
function agent(...body) { return h('div', { class: 'msg-agent' }, h('div', { class: 'ico' }, icon('i-logo')), h('div', { class: 'body' }, body)); }

function renderThread() {
  const first = S.thread.find(m => m.role === 'user');
  const cfg = S.thread.findLast(m => m.kind === 'config')?.cfg, res = S.thread.findLast(m => m.kind === 'result')?.summary;
  const url = cfg?.url || res?.startUrl;
  let host = ''; try { host = new URL(url).host; } catch { /* 주소 없음 */ }
  $('#chat-title').textContent = res?.title && res.title !== host ? `${res.title} · ${host}` : host || (first ? short(first.text, 40) : '새 검사');
  const thread = $('#thread');
  thread.replaceChildren(...S.thread.map(renderMessage));
  thread.scrollTop = thread.scrollHeight;
  composers.forEach(c => c.refresh());
}
// 새로 도착한 답변은 한 번에 내놓지 않고 차례로 보여 준다: 문장은 글자 단위로, 카드·버튼은 조각마다 조금씩 늦게.
// 시각은 메시지가 도착한 때(m.t0) 기준이라, 중간에 대화가 다시 그려져도 이어서 진행한다. 기록에서 연 대화(t0 없음)는 바로 보인다.
const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches, CHAR_MS = 18, STEP_MS = 90;
function reveal(m, node) {
  const body = node.querySelector('.body');
  if (!m.t0 || m.revealed || CALM || !body) return node;
  const t0 = m.t0, now = performance.now() - t0;
  let at = 0;
  const fade = el => { el.style.animation = `reveal .3s ${Math.round(at - now)}ms both`; at += STEP_MS; };
  const type = el => {
    const full = el.textContent, start = at;
    at += full.length * CHAR_MS + 140;
    const draw = () => { const n = Math.floor((performance.now() - t0 - start) / CHAR_MS); el.hidden = n <= 0; el.textContent = n >= full.length ? full : full.slice(0, Math.max(0, n)); return n < full.length; };
    const tick = () => { if (!el.isConnected) return; const more = draw(), t = $('#thread'); if (t.scrollHeight - t.scrollTop - t.clientHeight < 80) t.scrollTop = t.scrollHeight; if (more) requestAnimationFrame(tick); };
    if (draw()) requestAnimationFrame(tick);
  };
  for (const el of [...body.children]) {
    if (el.tagName === 'P') type(el);
    else if (el.matches('.config, .tiles, .findings')) { const first = at; fade(el); at = first; for (const kid of el.children) fade(kid); at += 60; }
    else fade(el);
  }
  if (now > at + 300) m.revealed = true;
  return node;
}
function renderMessage(m) { const node = buildMessage(m); return m.role === 'agent' ? reveal(m, node) : node; }
function buildMessage(m) {
  if (m.role === 'user') return h('div', { class: 'msg-user' }, h('div', { text: m.text }));
  if (m.kind === 'typing') return agent(h('span', { class: 'typing' }, h('i'), h('i'), h('i')));
  if (m.kind === 'needkey') return agent(h('p', { text: 'Claude API 키가 아직 등록되지 않았습니다. 키는 이 PC에만 암호화해 저장하고, 검사 실행에만 씁니다.' }),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: openSettings }, 'API 키 등록')));
  if (m.kind === 'config') return renderConfig(m);
  if (m.kind === 'result') return renderResult(m);
  return agent(h('p', { text: m.text }), m.tail ? h('pre', { class: 'tail', text: m.tail }) : null);
}

function renderConfig(m) {
  const c = m.cfg, s = S.settings, ask = m.state === 'ask', edit = ask && m.editing;
  const row = (k, ...v) => h('div', { class: 'config-row' }, h('div', { class: 'k', text: k }), h('div', { class: 'v' }, v));
  const text = (key, type = 'text') => h('input', { type, value: c[key], ...(type === 'number' ? { min: 1, step: key === 'budget' ? 0.5 : 1 } : {}),
    oninput: e => { c[key] = type === 'number' ? Number(e.target.value) : e.target.value; } });
  const reqs = edit
    ? [c.requirements.map((r, i) => h('div', { class: 'req' }, h('span', { text: `R${i + 1}` }),
        h('input', { type: 'text', value: r, oninput: e => { c.requirements[i] = e.target.value; } }),
        h('button', { title: '삭제', onclick: () => { c.requirements.splice(i, 1); renderThread(); } }, icon('i-x')))),
      h('button', { class: 'linklike', onclick: () => { c.requirements.push(''); renderThread(); } }, '+ 요구사항 추가')]
    : c.requirements.filter(r => r.trim()).length ? c.requirements.filter(r => r.trim()).map((r, i) => h('div', { class: 'req' }, h('span', { text: `R${i + 1}` }), h('div', { text: r })))
      : [h('div', { text: '없음' }), h('small', { text: '사이트를 자율 탐색해 기능을 찾고 검사합니다' })];
  const missing = c.app ? (c.app.loginEnv || []).filter(n => !c.env?.envNames?.includes(n)) : [];
  const login = c.app
    ? [h('div', { text: `${c.app.name} (${c.app.detail || '앱 설정'})` }),
      (c.app.loginEnv || []).length ? h('small', { class: missing.length ? 'warn' : '',
        text: missing.length ? `계정 변수 ${missing.join('·')}가 첨부한 .env에 없습니다. 이대로 시작하면 로그인 없이 검사합니다.` : `계정은 ${c.env.name}의 ${c.app.loginEnv.join('·')} (값은 화면에 표시하지 않음)` }) : null]
    : [h('div', { text: '사용 안 함' }), c.wantsLogin ? h('small', { class: 'warn', text: '로그인을 요청했지만 로그인 절차가 든 앱 설정(app.json)이 없습니다. 입력창의 + 로 app.json과 .env를 첨부하세요.' }) : null,
      ask ? h('button', { class: 'linklike', onclick: pickFiles }, '앱 설정·.env 첨부') : null];
  const site = !c.app ? null
    : c.savedSite ? h('small', null, '저장된 사이트 설정을 붙였습니다. ', ask ? h('button', { class: 'linklike', onclick: async () => { await wtp.invoke('sites:forget', c.url); c.savedSite = null; toast('저장한 사이트 설정을 지웠습니다'); renderThread(); } }, '저장 지우기') : null)
    : ask ? h('button', { class: 'linklike', onclick: async () => {
        const r = await wtp.invoke('sites:save', { url: c.url, appId: c.appId, envId: c.envId });
        if (!r.ok) return void toast(r.error);
        c.savedSite = r.origin; toast(r.account ? '이 사이트에 저장했습니다(계정은 이 PC에 암호화)' : '앱 설정만 저장했습니다(계정은 저장하지 않음)'); renderThread();
      } }, `이 사이트(${hostOf(c.url)})에 저장 — 다음부터 자동으로 붙입니다`) : null;
  if (site) login.push(site);
  const sv = m.survey, conc = s.concurrency ?? 1;
  const scope = !sv ? null : sv.state === 'loading' ? h('small', { text: '사이트 지도를 모으는 중입니다(무료, 약 1분). 기다리지 않고 시작해도 됩니다.' })
    : sv.state === 'failed' ? h('small', { class: 'warn', text: `미리 보기를 하지 못했습니다: ${sv.error ?? ''}` })
    : (() => {
      const n = sv.templates.length, now = Math.min(n, c.maxTemplates), all = estimate(n, conc), part = estimate(now, conc);
      return [h('div', { text: `페이지 종류 ${n}개 발견(방문 ${sv.pages}곳, 링크만 본 곳 ${sv.unvisited}곳)` }),
        h('small', { class: now < n ? 'warn' : '', text: `지금 설정은 앞쪽 ${now}개를 계획합니다 — 예상 ${money(part.lo)}~${money(part.hi)}, 약 ${part.minutes}분${now < n ? ` · 나머지 ${n - now}개는 검사하지 않음` : ''}` }),
        now < n ? h('small', { text: `${n}개 전부: 예상 ${money(all.lo)}~${money(all.hi)}, 약 ${all.minutes}분, 예산 ${money(all.budget)} 이상 필요` }) : null,
        ask && now < n ? h('button', { class: 'linklike', onclick: () => { c.maxTemplates = n; c.budget = Math.max(c.budget, all.budget); renderThread(); } }, `${n}개 전부 계획하기(예산 ${money(Math.max(c.budget, all.budget))})`) : null,
        h('small', { text: `동시 대화 ${conc}개 기준 실측 어림값입니다. 로그인하면 로그인 뒤 페이지 종류가 더 늘 수 있습니다.` })];
    })();
  const writes = ask
    ? h('span', { class: 'switch' }, h('button', { class: c.allowWrites ? '' : 'on', onclick: () => { c.allowWrites = false; renderThread(); } }, '차단'),
      h('button', { class: c.allowWrites ? 'on' : '', onclick: () => { c.allowWrites = true; renderThread(); } }, '허용'))
    : h('span', { text: c.allowWrites ? '허용' : '차단' });
  return agent(
    h('p', { text: c.via === 'model' ? '요청을 확인했습니다. 아래 설정으로 진행합니다.' : '아래 설정으로 진행합니다.' }),
    c.note ? h('div', { class: 'note', text: c.note }) : null,
    h('div', { class: 'config' },
      h('div', { class: 'config-head' }, '테스트 설정', h('span', { class: 'tag', text: m.state === 'started' ? '시작됨' : m.state === 'cancelled' ? '취소됨' : edit ? '수정 중' : '기본값' })),
      row('대상 URL', edit ? text('url') : c.url),
      row('탐색 범위', edit ? [h('div', null, '같은 origin 전체 · 최대 ', h('input', { type: 'number', value: c.maxPages, min: 1, oninput: e => { c.maxPages = Number(e.target.value); } }), ' 페이지 · 페이지 종류 ',
          h('input', { type: 'number', value: c.maxTemplates, min: 1, oninput: e => { c.maxTemplates = Number(e.target.value); } }), ' 개')]
        : `같은 origin 전체 · 최대 ${c.maxPages}페이지 · 페이지 종류 ${c.maxTemplates}개까지 계획`,
        c.focus ? h('small', { text: `요청한 중점: ${c.focus} — 참고용입니다. 엔진은 사이트 전체를 자율 탐색하며, 꼭 확인할 동작은 요구사항으로 적어야 먼저 계획합니다.` }) : null),
      scope ? row('범위 미리 보기', scope) : null,
      row('요구사항', reqs),
      row('로그인', login),
      row('화면', '데스크톱 1280×720 · 모바일 390×844(계획이 필요로 할 때)'),
      row('쓰기 요청', writes, c.allowWrites && !c.app?.hasReset ? h('small', { class: 'warn', text: '초기화가 등록된 앱 설정이 없어, 앞 시나리오가 바꾼 서버 상태를 되돌리지 못합니다. 결함 후보의 재현을 판단하지 못할 수 있습니다.' }) : null,
        c.allowWrites ? h('small', { class: 'warn', text: '가입·주문 같은 요청이 실제로 서버에 전송됩니다. 테스트 서버에서만 허용하세요.' }) : h('small', { text: '서버에 저장되는 흐름(가입 완료·주문 등)은 검사 범위에서 빠집니다' })),
      row('예산 한도', edit ? text('budget', 'number') : money(c.budget), h('small', { text: '토큰 사용량 기준 추정이며, 한도를 넘을 호출은 보내지 않습니다' })),
      row('모델', `계획 ${s.planModel} · 판정 ${s.triageModel}`),
      row('탐색 시간', `최대 ${s.exploreMinutes}분 (넘으면 새 탐색 대화를 시작하지 않음) · 동시 대화 ${s.concurrency ?? 1}개`)),
    ask ? [h('p', { class: 'strong', text: '이 설정으로 테스트를 시작하겠습니다. 진행할까요?' }),
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', onclick: () => startRun(m) }, '네'),
        h('button', { class: 'btn', onclick: () => { m.editing = !m.editing; c.requirements = c.requirements.filter(r => r.trim()); renderThread(); } }, edit ? '수정 완료' : '설정 바꾸기'),
        h('button', { class: 'btn', onclick: () => { m.state = 'cancelled'; renderThread(); } }, '취소'))] : null);
}

function renderResult(m) {
  const r = m.summary, x = m.exit || {};
  const buttons = r ? h('div', { class: 'actions' },
    (r.videos || []).map((v, i) => h('button', { class: 'btn', onclick: () => openVideo(r, v) }, r.videos.length > 1 ? `실행 영상 ${i + 1} 보기` : '실행 영상 보기')),
    r.html ? h('button', { class: 'btn', onclick: () => wtp.invoke('open', { name: r.name, what: 'html' }) }, 'report.html 열기') : null,
    h('button', { class: 'btn', onclick: () => wtp.invoke('open', { name: r.name, what: 'folder' }) }, '결과 폴더 열기')) : null;
  if (!r?.finished) {
    const thrown = (x.tail || []).find(l => /^Error: /.test(l))?.replace(/^Error: /, '');
    const why = x.stopped ? '검사를 중지했습니다.' : x.error || `검사가 끝까지 진행되지 못했습니다${thrown ? `: ${thrown}` : '.'}`;
    const hint = /401|authentication|x-api-key|invalid.*key/i.test((x.tail || []).join('\n')) ? 'API 키가 올바른지 확인해 주세요(왼쪽 아래 QA 팀).' : r?.detail ? `탐색이 멈춘 사유: ${r.stop} ${r.detail}` : '';
    // 탐색·계획까지 저장된 검사는 그 계획으로 실행부터 다시 할 수 있다(가장 비싼 탐색·계획을 다시 하지 않는다).
    const again = r?.canResume ? [h('div', { class: 'note', text: '탐색·계획은 저장되어 있습니다. 이어서 실행하면 그 계획으로 실행·판정·보고서만 다시 합니다(계획 모델 호출 없음).' }),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: () => resumeRun(m) }, '이어서 실행'))]
      // 계획이 저장되기 전(탐색·계획 중)에 멈춘 검사는 이어서 할 것이 없다. 왜 버튼이 없는지 알린다.
      : x.stopped ? h('div', { class: 'note', text: '탐색·계획이 끝나기 전에 멈춰서 저장된 계획이 없습니다. 이어서 실행할 수 없고, 같은 요청을 다시 보내면 처음부터 시작합니다.' }) : null;
    return agent(h('p', { text: why }), hint ? h('div', { class: 'note', text: hint }) : null,
      !x.stopped && x.tail?.length ? h('pre', { class: 'tail', text: x.tail.join('\n') }) : null, again, buttons);
  }
  const started = r.scenarios?.started ?? 0;
  return agent(
    h('p', { text: `테스트가 완료되었습니다. ${dur(r.durationMs)} 동안 ${r.pages}곳(페이지 종류 ${r.templates}개)을 탐색하고 시나리오 ${started}개를 실행했습니다. 버그와 재현 방법, 기대값 근거는 보고서에 정리했습니다.` }),
    r.endReason === 'incomplete' && r.incompleteReasons?.length ? h('div', { class: 'note', text: `일부 범위는 검사하지 못했습니다: ${r.incompleteReasons.slice(0, 2).join(' / ')}` }) : null,
    h('div', { class: 'tiles' },
      h('div', { class: `tile${r.bugs ? ' bug' : ''}` }, h('b', { text: `수정할 버그 ${r.bugs}건` }),
        h('span', { text: `고유 발견 · ${[['function', '기능'], ['input', '입력 검증'], ['routing', '라우팅'], ['ui', 'UI']].map(([k, t]) => `${t} ${r.bugTypes?.[k] ?? 0}`).join(' · ')}` }),
        r.checkItems ? h('span', { text: `확정 검사 ${r.checkItems.confirmed}개 · 전체 검사 ${r.checkItems.total}개` }) : null),
      ...[...FOLLOW_UP, 'check_incomplete', 'passed'].map(k => h('div', { class: 'tile' },
        h('b', { text: `${r.levels[k]}${k === 'check_incomplete' || k === 'passed' ? '개' : '건'}` }),
        h('span', { text: k === 'passed' ? '통과 검사' : LEVEL_LABEL[k] }))),
      h('div', { class: 'tile' }, h('b', { text: `${started}개` }), h('span', { text: `시나리오 실행${r.scenarios?.planned > started ? ` (계획 ${r.scenarios.planned})` : ''}` })),
      h('div', { class: 'tile' }, h('b', { text: money(r.spentUsd) }), h('span', { text: `비용 추정 · ${dur(r.durationMs)}` }))),
    r.findings?.length ? h('ul', { class: 'findings' }, r.findings.map(f => h('li', null,
      h('span', { class: `lv${f.level === 'confirmed_bug' ? '' : ' hold'}`, text: LEVEL_LABEL[f.level] ?? f.level }),
      h('span', { text: `${f.title} (${f.id})` })))) : null,
    r.pdf ? h('button', { class: 'file', onclick: () => openPdf(r) }, icon('i-pdf'), h('span', null, h('b', { text: 'report.pdf' }), h('span', { text: 'PDF · 앱에서 보기' }))) : null,
    buttons);
}

async function submit(text) {
  text = text.trim();
  if (!text || S.busy) return;
  if (!S.settings) return void toast('앱을 준비하는 중입니다. 잠시 뒤에 다시 보내 주세요.');
  if (S.view !== 'chat') { S.thread = []; S.openName = null; show('chat'); }
  push({ role: 'user', text });
  if (!S.settings.hasKey) { S.pending = text; push({ role: 'agent', kind: 'needkey' }); return; }
  await interpret(text);
}
async function interpret(text) {
  S.busy = true;
  const typing = push({ role: 'agent', kind: 'typing' });
  let r;
  try { r = await wtp.invoke('chat:parse', text); } catch (e) { r = { url: '', requirements: [], focus: '', via: 'local', note: String(e.message) }; }
  S.busy = false;
  drop(typing);
  if (!r.url) return void push({ role: 'agent', kind: 'text', text: '검사할 사이트 주소를 찾지 못했습니다. http:// 로 시작하는 주소를 넣어 다시 적어 주세요.' });
  const cfg = { message: text, url: r.url, requirements: r.requirements || [], focus: r.focus || '', wantsLogin: !!r.login, allowWrites: S.allowWrites || !!r.allowWrites,
    budget: r.budget ?? S.settings.budget, maxPages: S.settings.maxPages, maxTemplates: S.settings.maxTemplates, via: r.via, note: r.note };
  applyAttachments(cfg);
  // 첨부한 앱 설정이 없으면, 같은 사이트에 저장해 둔 로그인·초기화 설정을 붙인다.
  if (!cfg.app) {
    const site = await wtp.invoke('sites:match', cfg.url).catch(() => ({ ok: false }));
    if (site.ok && site.app) { cfg.app = site.app; cfg.env = site.env; cfg.appId = site.app.id; cfg.envId = site.env?.id; cfg.savedSite = site.origin; }
  }
  const m = push({ role: 'agent', kind: 'config', cfg, state: 'ask' });
  survey(m);
}
// 범위 미리 보기: 사이트 지도만 모아(무료, 약 1분) 페이지 종류 수를 보여 주고 계획할 종류 수를 고르게 한다.
async function survey(m) {
  m.survey = { state: 'loading' };
  renderThread();
  const r = await wtp.invoke('run:survey', { url: m.cfg.url, maxPages: m.cfg.maxPages }).catch(e => ({ ok: false, error: String(e.message) }));
  m.survey = r.ok ? { state: 'done', ...r } : { state: 'failed', error: r.error };
  renderThread();
}
// 예상 비용·시간: 실측으로 어림한다(계획 모델 Opus, 종류당 집터 11/16~17 $0.63~0.74, Maison 11/16 $0.81). 엔진은 분류·재현 몫으로 예산의 15%를 남긴다.
// 시간은 대화 하나 약 5분을 동시 대화 수로 나누고, 사이트 지도·실행·판정에 10분을 더한다.
function estimate(types, concurrency) {
  const lo = types * 0.6, hi = types * 0.85;
  return { lo, hi, budget: Math.ceil(hi / 0.85), minutes: Math.ceil(types / Math.max(1, concurrency)) * 5 + 10 };
}
async function startRun(m) {
  const c = m.cfg;
  c.requirements = c.requirements.map(r => r.trim()).filter(Boolean);
  if (m.starting) return;
  m.starting = true;
  const waiting = S.engine?.state === 'installing' ? push({ role: 'agent', kind: 'text', text: '검사 엔진을 준비하는 중입니다. 끝나는 대로 시작합니다.' }) : null;
  const res = await wtp.invoke('run:start', { message: c.message, url: c.url, requirements: c.requirements, focus: c.focus, allowWrites: c.allowWrites, budget: c.budget, maxPages: c.maxPages, maxTemplates: c.maxTemplates, appId: c.appId, envId: c.envId });
  m.starting = false;
  if (waiting) drop(waiting);
  if (!res.ok) return void push({ role: 'agent', kind: 'text', text: res.error });
  m.state = 'started'; m.editing = false;
  // 첨부한 파일은 이 검사에 쓰였다. 입력창에 남겨 두면 다음 요청(다른 사이트일 수 있다)에 그대로 붙으므로 비운다.
  // 이 검사를 이어서 실행할 때 쓸 수 있게 메인 프로세스가 앱을 끌 때까지 기억한다.
  S.attachments = [];
  composers.forEach(c => c.refresh());
  push({ role: 'agent', kind: 'text', text: '테스트를 시작합니다. 에이전트가 브라우저로 사이트를 직접 조작합니다.' });
  openRun(c);
}
async function resumeRun(m) {
  const r = m.summary;
  if (m.starting || R.active) return;
  m.starting = true;
  const app = S.attachments.find(a => a.kind === 'app'), env = S.attachments.find(a => a.kind === 'env');
  const res = await wtp.invoke('run:resume', { name: r.name, appId: app?.id, envId: env?.id });
  m.starting = false;
  if (!res.ok) return void push({ role: 'agent', kind: 'text', text: res.error });
  push({ role: 'agent', kind: 'text', text: '저장된 계획으로 실행부터 다시 시작합니다. 탐색·계획은 다시 하지 않습니다.' });
  openRun({ url: r.startUrl, budget: r.budgetUsd ?? r.config?.budget ?? 0 });
}
async function openHistory(name) {
  const r = await wtp.invoke('history:get', name);
  if (!r) return toast('기록을 찾을 수 없습니다');
  S.openName = name;
  S.thread = [...(r.message ? [{ role: 'user', text: r.message }] : []), { role: 'agent', kind: 'result', summary: r, exit: {} }];
  show('chat');
  renderThread();
}

const LEVEL_LABEL = {
  confirmed_bug: '수정할 버그', needs_evidence_review: '이상 징후 검토', needs_retest: '같은 조건에서 재검사',
  needs_rule_clarification: '업무 규칙 확인', check_incomplete: '검사 미완료 · 사유 확인', passed: '통과', improvement: '개선 제안',
};
const FOLLOW_UP = ['needs_evidence_review', 'needs_retest', 'needs_rule_clarification'];

// ───────────────────────── 검사 기록·보고서
function openRecords(kind) { S.records = kind; show('records'); renderRecords(); }
function renderRecords() {
  $('#records-title').textContent = S.records === 'reports' ? '보고서' : '검사 기록';
  const rows = S.history.filter(r => S.records !== 'reports' || r.pdf);
  $('#records-body').replaceChildren(rows.length ? h('table', { class: 'records' },
    h('thead', null, h('tr', null, ['사이트', '일시', '수정할 버그', '확인할 사항', '시나리오', '비용', '시간', ''].map((t, i) => h('th', { class: i >= 2 && i <= 6 ? 'num' : '', text: t })))),
    h('tbody', null, rows.map(r => h('tr', { class: 'row', onclick: () => openHistory(r.name) },
      h('td', null, h('b', { text: r.title || r.host || r.name }), h('small', { text: r.startUrl })),
      h('td', { text: day(r.at) }),
      h('td', { class: 'num', text: r.finished ? String(r.bugs) : '–' }), h('td', { class: 'num', text: r.finished ? String(r.followUp) : '–' }),
      h('td', { class: 'num', text: r.scenarios ? String(r.scenarios.started) : '–' }), h('td', { class: 'num', text: r.spentUsd !== undefined ? money(r.spentUsd) : '–' }),
      h('td', { class: 'num', text: r.durationMs ? dur(r.durationMs) : '–' }),
      h('td', null, h('span', { class: 'row-actions' },
        r.videos?.length ? h('button', { class: 'ghost', onclick: e => { e.stopPropagation(); openVideo(r, r.videos.at(-1)); } }, '영상') : null,
        r.pdf ? h('button', { class: 'ghost', onclick: e => { e.stopPropagation(); openPdf(r); } }, '보고서') : h('small', { text: r.finished ? '' : '미완료' })))))))
    : h('div', { class: 'empty-box', text: S.records === 'reports' ? '아직 만들어진 보고서가 없습니다.' : '아직 검사 기록이 없습니다.' }));
}
function openPdf(r) {
  $('#pdf-name').textContent = `report.pdf — ${r.title || r.host}`;
  $('#pdf-frame').src = `wtp://runs/${encodeURIComponent(r.name)}/report.pdf`;
  $('#pdf-html').hidden = !r.html;
  $('#pdf-html').onclick = () => wtp.invoke('open', { name: r.name, what: 'html' });
  $('#pdf-folder').onclick = () => wtp.invoke('open', { name: r.name, what: 'folder' });
  $('#pdf').hidden = false;
}
function closePdf() { $('#pdf').hidden = true; $('#pdf-frame').src = 'about:blank'; }

// ───────────────────────── 실행 영상 보기
// 녹화 파일(webm)은 길이 정보 없이 이어 쓴 것이라, 열면 끝까지 한 번 가 보게 해서 길이를 알아낸 뒤 처음으로 돌아온다.
const V = { step: 0.125 };
function openVideo(r, v) {
  const el = $('#vid-el');
  $('#vid-name').textContent = `실행 영상 — ${r.title || r.host}`;
  $('#vid-info').textContent = `${v.file} · ${(v.bytes / 1048576).toFixed(1)}MB`;
  $('#vid-folder').onclick = () => wtp.invoke('open', { name: r.name, what: 'folder' });
  $('#vid').hidden = false;
  el.onerror = () => { $('#vid-info').textContent = `${v.file} · 영상을 열지 못했습니다`; };
  el.onloadedmetadata = () => {
    if (Number.isFinite(el.duration)) return;
    el.ontimeupdate = () => { el.ontimeupdate = null; el.currentTime = 0; };
    el.currentTime = 1e9;
  };
  el.src = `wtp://runs/${encodeURIComponent(r.name)}/${encodeURIComponent(v.file)}`;
  setRate(1);
}
function closeVideo() {
  const el = $('#vid-el');
  el.pause(); el.removeAttribute('src'); el.load();
  $('#vid').hidden = true;
}
function setRate(rate) {
  $('#vid-el').playbackRate = rate;
  for (const b of $('#vid-speed').children) b.classList.toggle('on', Number(b.dataset.rate) === rate);
}
/** 한 장씩 넘긴다(순간적으로 지나가는 표시를 찾을 때). */
function stepVideo(dir) { const el = $('#vid-el'); el.pause(); el.currentTime = Math.max(0, el.currentTime + dir * V.step); }

// ───────────────────────── 실행 화면 녹화
// 검사하는 동안 이 앱 창을 영상으로 찍어 몇 초마다 메인 프로세스에 넘긴다(결과 폴더의 recording.webm). 창을 최소화하면 그동안은 멈춘 화면이 찍힌다.
const REC = { rec: null };
async function startRecording() {
  if (!S.settings?.record || REC.rec) return;
  try {
    const fps = S.settings.recordFps === 15 ? 15 : 8;
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: fps }, audio: false });
    // 큰 화면에서는 줄여서 찍는다(파일 크기).
    await stream.getVideoTracks()[0].applyConstraints({ frameRate: fps, width: { max: 1600 }, height: { max: 1000 } }).catch(() => {});
    const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m));
    const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: fps === 15 ? 1_100_000 : 650_000 });
    await wtp.invoke('rec:start');
    let chain = Promise.resolve();
    rec.ondataavailable = e => { if (e.data.size) chain = chain.then(async () => wtp.invoke('rec:chunk', await e.data.arrayBuffer())).catch(() => {}); };
    const done = new Promise(resolve => { rec.onstop = () => chain.then(resolve); });
    rec.start(3000);
    Object.assign(REC, { rec, stream, done });
  } catch (e) {
    REC.rec = null;
    toast(`실행 화면을 녹화하지 못했습니다: ${short(e.message, 60)}`, 4000);
  }
}
async function stopRecording() {
  const { rec, stream, done } = REC;
  if (!rec) return;
  REC.rec = null;
  if (rec.state !== 'inactive') rec.stop();
  await Promise.race([done, new Promise(r => setTimeout(r, 4000))]);
  for (const t of stream.getTracks()) t.stop();
  await wtp.invoke('rec:stop').catch(() => {});
}

// ───────────────────────── 설정(QA 팀)
async function openSettings() {
  const s = S.settings;
  if (!s) return;
  // 고를 수 있는 모델은 엔진의 가격표에서 읽는다(가격을 모르는 모델은 엔진이 호출을 보내지 않는다).
  let models = [];
  try { models = await wtp.invoke('models:list'); } catch { /* 지금 값만 보여 준다 */ }
  const modelSelect = current => {
    const list = models.some(m => m.id === current) ? models : [...models, { id: current, unknown: true }];
    const el = h('select', null, list.map(m => h('option', { value: m.id, selected: m.id === current },
      m.unknown ? `${m.id} (엔진 가격표에 없음)` : m.input !== undefined ? `${m.id} — 입력 $${m.input} · 출력 $${m.output}` : m.id)));
    el.value = current;
    return el;
  };
  const key = h('input', { type: 'password', placeholder: s.hasKey ? `등록됨 ${s.keyHint} — 바꾸려면 새 키 입력` : 'sk-ant-…', autocomplete: 'off', spellcheck: 'false' });
  const num = (v, step = 1) => h('input', { type: 'number', value: v, min: 1, step });
  const budget = num(s.budget, 0.5), pages = num(s.maxPages), templates = num(s.maxTemplates), minutes = num(s.exploreMinutes);
  const conc = h('select', null, [1, 2, 3, 4].map(n => h('option', { value: String(n) }, n === 1 ? '1 — 하나씩 차례로(가장 느림)' : `${n}${n === 2 ? ' — 기본' : ''}`)));
  conc.value = String(s.concurrency ?? 2);
  const plan = modelSelect(s.planModel), triage = modelSelect(s.triageModel);
  const recMode = h('select', null, [['off', '끄기'], ['8', '가볍게 — 초당 8장 (문제 찾기용)'], ['15', '부드럽게 — 초당 15장 (시연 자료용, 파일이 더 큼)']].map(([v, t]) => h('option', { value: v }, t)));
  recMode.value = s.record ? String(s.recordFps) : 'off';
  const close = () => { $('#modal').hidden = true; $('#modal').replaceChildren(); };
  const save = async patch => {
    S.settings = await wtp.invoke('settings:save', patch);
    renderKey(); renderHome(); close();
    toast(patch.clearKey ? 'API 키를 지웠습니다' : '저장했습니다');
    // 키가 없어 멈춰 있던 요청을 이어서 처리한다.
    if (S.settings.hasKey && S.pending) { const t = S.pending; S.pending = null; S.thread = S.thread.filter(m => m.kind !== 'needkey'); renderThread(); interpret(t); }
  };
  $('#modal').replaceChildren(h('div', { class: 'sheet' },
    h('h2', { text: 'QA 팀 설정' }),
    h('p', { text: 'Claude API 키와 검사 기본값입니다. 키는 실행 파일에 들어 있지 않으며, 여기서 등록한 키만 씁니다.' }),
    h('div', { class: 'field' }, h('label', { text: 'Claude API 키' }), key,
      h('small', { class: s.hasKey ? 'ok' : 'bad', text: s.hasKey ? `${{ stored: '등록됨', session: '이번 실행 동안만 보관', env: '환경 변수 ANTHROPIC_API_KEY 사용 중' }[s.keySource]} ${s.keyHint}` : '등록된 키가 없습니다' }),
      h('small', { text: s.canPersistKey ? '이 PC의 Windows 계정으로 암호화해 저장합니다. 화면에는 끝 4자리만 표시합니다.' : '이 PC에서는 암호화 저장을 쓸 수 없어 앱을 끌 때까지만 보관합니다.' })),
    h('div', { class: 'two' },
      h('div', { class: 'field' }, h('label', { text: '예산 한도 (USD)' }), budget),
      h('div', { class: 'field' }, h('label', { text: '탐색 시간 한도 (분)' }), minutes)),
    h('div', { class: 'two' },
      h('div', { class: 'field' }, h('label', { text: '최대 페이지 수 (사이트 지도)' }), pages),
      h('div', { class: 'field' }, h('label', { text: '페이지 종류 수 (계획 대상)' }), templates)),
    h('div', { class: 'field' }, h('label', { text: '동시 탐색 대화 수' }), conc,
      h('small', { text: '페이지 종류마다 AI 대화를 하나씩 엽니다. 동시에 여러 개를 열면 빨리 끝나고 비용은 같습니다. 대상 서버가 느리면 줄이세요.' })),
    h('div', { class: 'field' }, h('label', { text: '계획 모델 — 사이트를 써 보며 시나리오와 기대값을 만든다(비용의 대부분)' }), plan),
    h('div', { class: 'field' }, h('label', { text: '판정 모델 — 애매한 실패 분류, 보고서 제목, 요청 문장 해석' }), triage,
      h('small', { text: '가격은 100만 토큰당 USD입니다. 엔진 가격표(qa/src/agent.ts)에 있는 모델만 고를 수 있습니다. 다음 검사부터 적용됩니다.' })),
    h('div', { class: 'field' }, h('label', { text: '실행 화면 녹화' }), recMode,
      h('small', { text: '검사하는 동안 이 앱 창을 영상으로 남깁니다(결과 폴더의 recording.webm). 창을 최소화하면 그동안은 멈춘 화면이 찍힙니다. 파일은 이 PC에만 저장합니다.' })),
    h('div', { class: 'actions' },
      s.keySource === 'stored' || s.keySource === 'session' ? h('button', { class: 'btn left', onclick: () => save({ clearKey: true }) }, '키 삭제') : null,
      h('button', { class: 'btn', onclick: close }, '닫기'),
      h('button', { class: 'btn primary', onclick: () => save({ apiKey: key.value, budget: budget.value, maxPages: pages.value, maxTemplates: templates.value, exploreMinutes: minutes.value, concurrency: conc.value, planModel: plan.value, triageModel: triage.value,
        record: recMode.value !== 'off', ...(recMode.value !== 'off' ? { recordFps: Number(recMode.value) } : {}) }) }, '저장'))));
  $('#modal').hidden = false;
  key.focus();
}
function confirmBox(title, body, yes, onYes) {
  const close = () => { $('#modal').hidden = true; $('#modal').replaceChildren(); };
  $('#modal').replaceChildren(h('div', { class: 'sheet' }, h('h2', { text: title }), h('p', { text: body }),
    h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: close }, '계속 진행'), h('button', { class: 'btn primary', onclick: () => { close(); onYes(); } }, yes))));
  $('#modal').hidden = false;
}

// ───────────────────────── 실행 화면
const STEPS = [['explore', '탐색', '사이트를 돌아보며 구조 파악'], ['plan', '계획', '화면을 써 보고 시나리오 작성'], ['exec', '실행', '계획대로 브라우저 조작'], ['repro', '판정', '실패 항목을 분류하고 다시 실행해 확인']];
const R = { active: false };
function resetRun(cfg) {
  Object.assign(R, { active: true, cfg, t0: Date.now(), steps: Object.fromEntries(STEPS.map(([k, , idle]) => [k, { state: 'idle', sub: idle }])), plan: null, scenario: null, mode: 'explore',
    rows: [], rowSeq: 0, pages: new Map(), cur: null, holds: new Set(), resumed: false, vw: 1280, vh: 720, spent: 0, limit: cfg?.budget ?? 0, mismatches: [], doneScenarios: 0, lastPointerAt: 0, conv: null, url: '', ptr: null });
}
function openRun(cfg) {
  resetRun(cfg);
  $('#run').hidden = false;
  $('#run-badge').className = 'badge live'; $('#run-badge').lastChild.textContent = '테스트 진행 중';
  $('#run-stop').hidden = false; $('#run-stop').textContent = '중지';
  $('#screen-wrap').classList.remove('on'); $('#stage-wait').hidden = false; $('#stage-wait').textContent = '브라우저를 여는 중…';
  $('#cursor').hidden = true; $('#hl').hidden = true; $('#chip').hidden = true; $('#finding').hidden = true; $('#thinking').hidden = true;
  $('#run-url').textContent = hostPath(cfg.url);
  setCaption('엔진을 시작하는 중입니다');
  setLogTitle('행동 기록'); renderLog(); renderSteps(); renderMeter(); fitScreen();
  clearInterval(R.timer);
  R.timer = setInterval(renderMeter, 1000);
  composers.forEach(c => c.refresh());
  void startRecording();
}
function closeRun() {
  R.active = false;
  clearInterval(R.timer);
  $('#run').hidden = true;
  composers.forEach(c => c.refresh());
}
function renderMeter() {
  $('#run-time').textContent = clock(Date.now() - R.t0);
  $('#run-cost').textContent = `${money(R.spent)} / ${money(R.limit)}`;
}
function renderSteps() {
  $('#steps').replaceChildren(...STEPS.map(([k, name]) => h('li', { class: R.steps[k].state },
    h('span', { class: 'mk' }, icon('i-check')), h('div', null, h('b', { text: name }), h('span', { text: R.steps[k].sub })))));
}
function step(key, state, sub) {
  const s = R.steps[key];
  if (state) s.state = state;
  if (sub !== undefined) s.sub = sub;
  // 뒤 단계가 시작되면 앞 단계는 끝난 것이다.
  if (state === 'active') for (const [k] of STEPS) { if (k === key) break; if (R.steps[k].state === 'active' || R.steps[k].state === 'idle') R.steps[k].state = 'done'; }
  renderSteps();
}
function setCaption(text, bad = false) { const c = $('#caption'); c.textContent = text; c.classList.toggle('bad', bad); }
function setLogTitle(text) { $('#log-title').textContent = text; }
function addRow(text, status = '완료', cls = '', n) {
  const row = { n: n ?? `${++R.rowSeq}`, text, status, cls };
  R.rows.push(row);
  if (R.rows.length > 200) R.rows.shift();
  renderLog();
  return row;
}
function renderLog() {
  const log = $('#log');
  log.replaceChildren(...R.rows.map(r => h('div', { class: `log-row ${r.cls}` }, h('span', { class: 'n', text: r.n }), h('span', { class: 't', text: r.text, title: r.text }), h('span', { class: 's', text: r.status }))));
  const focus = log.querySelector('.doing') || log.lastElementChild;
  focus?.scrollIntoView({ block: 'nearest' });
}
function showFinding(f) {
  const el = $('#finding');
  if (!f) { el.hidden = true; return; }
  el.replaceChildren(h('div', { class: 'ft' }, h('span', { class: 'lv', text: f.tag }), h('span', { text: f.id }), h('small', { text: f.note || '' })),
    h('div', { class: 'fr' }, h('span', { text: '기대' }), h('span', { text: f.expected })), h('div', { class: 'fr' }, h('span', { text: '실제' }), h('span', { text: f.actual })));
  el.hidden = false;
  // 결과 카드가 나타나면 기록 영역이 줄어든다. 방금 추가된 줄이 가려지지 않게 다시 맞춘다.
  ($('#log').querySelector('.doing') || $('#log').lastElementChild)?.scrollIntoView({ block: 'nearest' });
}

// 화면 프레임: 지금 보여 줄 탭 하나를 고른다. 행동(커서)이 있는 탭이 우선이고, 그 탭이 닫히면 가장 최근에 그려진 탭으로 넘어간다.
function fitScreen() {
  // 브라우저 카드를 검사 화면 비율에 맞춰 줄이고, 옆 패널 높이를 그에 맞춘다.
  // 카드 둘레: 좌우 8px + 테두리 1px씩(18), 주소창 38px, 아래 8px + 테두리 위아래 2px(48). 자막 줄은 64px이다(styles.css와 같은 값).
  const FRAME_W = 18, FRAME_H = 48, CAPTION = 64;
  const col = $('#browser-col'), stage = $('#stage');
  const sw = col.clientWidth - FRAME_W, room = $('#run-main').clientHeight - CAPTION, sh = room - FRAME_H;
  if (sw <= 0 || sh <= 0) return;
  const k = Math.min(sw / R.vw, sh / R.vh);
  const w = Math.floor(R.vw * k), hgt = Math.floor(R.vh * k);
  stage.style.width = `${w}px`;
  stage.style.height = `${hgt}px`;
  $('#panel').style.height = `${Math.min(room, Math.max(hgt + FRAME_H, 470))}px`;
  R.scale = w / R.vw;
  if (R.cursor) placeCursor();
}
function draw(f) {
  if (f.w && f.h && (f.w !== R.vw || f.h !== R.vh)) { R.vw = f.w; R.vh = f.h; fitScreen(); }
  $('#screen').src = `data:image/jpeg;base64,${f.data}`;
  if (f.url && !/^about:/.test(f.url)) $('#run-url').textContent = hostPath(f.url);
  if (!$('#screen-wrap').classList.contains('on')) { $('#screen-wrap').classList.add('on'); $('#stage-wait').hidden = true; fitScreen(); }
}
function usePage(id) {
  if (R.cur === id) return;
  R.cur = id;
  clearOverlay();
  const f = R.pages.get(id);
  R.url = f?.url || '';
  if (f) draw(f);
}
// 보던 탭이 다른 주소로 넘어갔다: 앞 화면에서 그린 강조 상자·입력 표시·검사 표시는 새 화면과 상관없으니 바로 지운다.
// 새 주소에서 만든 표시(화면보다 알림이 먼저 도착한 경우)는 남긴다.
function onNavigate(url) {
  if (R.ptr && R.ptr.url !== url) { clearTimeout(R.tArrive); clearTimeout(R.tHide); $('#hl').hidden = true; $('#chip').hidden = true; R.ptr = null; }
  for (const el of $('#overlay').querySelectorAll('.mark, .mark-chip, .ripple')) if (el.dataset.url !== url) el.remove();
}
function onFrame(e) {
  if (R.holds.has(e.page)) return;
  e.seen = Date.now();
  R.pages.delete(e.page);
  R.pages.set(e.page, e);
  // 보던 탭이 3초 넘게 조용하고 행동도 없으면(닫힘 알림을 못 받은 경우 포함) 새로 그려진 탭으로 넘어간다.
  // 잠깐 열렸다 닫히는 확인용 탭(대상 고정의 새로고침 확인)은 1.2초 안에 닫히므로 그동안은 넘어가지 않는다.
  const cur = R.cur ? R.pages.get(R.cur) : undefined;
  if (!cur) usePage(e.page);
  else if (e.page !== R.cur && !R.switching && Date.now() - cur.seen > 3000 && Date.now() - R.lastPointerAt > 3000) {
    const to = e.page;
    R.switching = setTimeout(() => { R.switching = null; if (R.pages.has(to) && Date.now() - R.lastPointerAt > 3000) usePage(to); }, 1200);
  }
  if (e.page === R.cur) {
    if (e.url && R.url && e.url !== R.url) onNavigate(e.url);
    if (e.url) R.url = e.url;
    draw(e);
  }
}
function clearOverlay() {
  clearTimeout(R.tArrive); clearTimeout(R.tHide); R.ptr = null;
  $('#hl').hidden = true; $('#chip').hidden = true;
  for (const el of $('#overlay').querySelectorAll('.mark, .mark-chip, .ripple')) el.remove();
}
function placeCursor() {
  const c = $('#cursor');
  c.hidden = false;
  c.style.transform = `translate(${R.cursor.x * R.scale}px, ${R.cursor.y * R.scale}px)`;
}
function onPointer(e) {
  R.lastPointerAt = Date.now();
  usePage(e.page);
  if (e.vw && e.vh && (e.vw !== R.vw || e.vh !== R.vh)) { R.vw = e.vw; R.vh = e.vh; fitScreen(); }
  const hl = $('#hl'), chip = $('#chip');
  clearTimeout(R.tArrive); clearTimeout(R.tHide);
  hl.hidden = true; chip.hidden = true; R.ptr = null;
  if (!e.box) {
    if (e.op === 'press' && e.value) { chip.textContent = `⌨ ${e.value}`; chip.style.left = '12px'; chip.style.top = '12px'; chip.hidden = false; R.tHide = setTimeout(() => { chip.hidden = true; }, 1600); }
    return;
  }
  R.ptr = { box: e.box, click: e.op === 'click', op: e.op, value: e.value, url: e.url ?? R.url, shown: false };
  if (!R.cursor) { R.cursor = { x: R.vw * 0.62, y: R.vh * 0.72 }; placeCursor(); void $('#cursor').getBoundingClientRect(); }
  aim();
  // 커서가 도착하는 때(이동 0.5초)에 표시한다. 엔진은 위치를 알리고 0.6초 뒤에 실제로 누른다.
  R.tArrive = setTimeout(() => {
    const p = R.ptr;
    if (!p) return;
    if (p.click) {
      const s = R.scale || 1, r = h('div', { class: 'ripple' });
      r.dataset.url = p.url;
      r.style.left = `${R.cursor.x * s}px`; r.style.top = `${R.cursor.y * s}px`;
      $('#overlay').append(r);
      setTimeout(() => r.remove(), 700);
      return;
    }
    p.shown = true;
    frameTarget();
    R.tHide = setTimeout(() => { hl.hidden = true; chip.hidden = true; R.ptr = null; }, 1900);
  }, 480);
}
// 커서를 대상 위치로 보낸다. 화면 밖 좌표는 가장자리로 모은다(스크롤 직전일 수 있다).
function aim() {
  const b = R.ptr.box;
  R.cursor = { x: Math.max(4, Math.min(R.vw - 4, R.ptr.click ? b.x + b.width / 2 : b.x + Math.min(b.width / 2, 70))), y: Math.max(4, Math.min(R.vh - 4, b.y + b.height / 2)) };
  placeCursor();
}
// 강조 상자와 입력 표시를 대상의 지금 위치에 놓는다.
function frameTarget() {
  const p = R.ptr, b = p.box, s = R.scale || 1, hl = $('#hl'), chip = $('#chip');
  Object.assign(hl.style, { left: `${b.x * s - 2}px`, top: `${b.y * s - 2}px`, width: `${b.width * s + 4}px`, height: `${b.height * s + 4}px` });
  hl.hidden = false;
  if (p.value !== undefined) {
    chip.textContent = p.op === 'select' ? `선택: ${p.value}` : `입력: ${p.value}`;
    chip.style.left = `${Math.max(4, b.x * s)}px`;
    chip.style.top = `${b.y * s > 34 ? b.y * s - 30 : (b.y + b.height) * s + 8}px`;
    chip.hidden = false;
  }
}
// 엔진이 대상 위치를 다시 재서 알렸다: 움직였으면 따라가고, 사라졌으면(다음 화면으로 넘어감 등) 강조를 거둔다.
function onPointerBox(e) {
  const p = R.ptr;
  if (!p || e.page !== R.cur) return;
  if (!e.box) {
    if (p.click && !p.shown) return;   // 누르기는 물결만 그린다. 대상이 사라져도 커서는 그 자리에 둔다.
    clearTimeout(R.tArrive); clearTimeout(R.tHide); $('#hl').hidden = true; $('#chip').hidden = true; R.ptr = null;
    return;
  }
  p.box = e.box;
  aim();
  if (p.shown) frameTarget();
}
function onMark(e) {
  if (e.page !== R.cur) return;
  const s = R.scale || 1, fail = e.status === 'fail', overlay = $('#overlay');
  const url = e.url ?? R.url;
  const chip = h('div', { class: `mark-chip${fail ? ' fail' : ''}`, 'data-url': url, text: fail ? e.text.replace(/^\S+ 불일치 · /, '불일치 · ') : `통과 · ${e.text.replace(/ 통과$/, '')}` });
  if (e.box) {
    const b = e.box, box = h('div', { class: `mark${fail ? ' fail' : ''}`, 'data-url': url });
    Object.assign(box.style, { left: `${b.x * s - 3}px`, top: `${b.y * s - 3}px`, width: `${b.width * s + 6}px`, height: `${b.height * s + 6}px` });
    const right = (b.x + b.width) * s + 12, wide = overlay.clientWidth;
    if (right + 150 < wide) { chip.style.left = `${right}px`; chip.style.top = `${(b.y + b.height / 2) * s - 12}px`; }
    else { chip.style.left = `${Math.max(4, b.x * s)}px`; chip.style.top = `${(b.y + b.height) * s + 10}px`; }
    overlay.append(box);
    setTimeout(() => box.remove(), fail ? 3600 : 2400);
  } else {
    // 대상 요소가 없는 검사(주소 검사 등)는 주소창에 표시한다.
    const bar = $('#run-url');
    bar.classList.add(fail ? 'fail' : 'pass');
    setTimeout(() => bar.classList.remove('fail', 'pass'), fail ? 3600 : 2400);
    chip.style.left = '12px'; chip.style.top = '10px';
  }
  overlay.append(chip);
  setTimeout(() => chip.remove(), fail ? 3600 : 2400);
}

const TOOL_TEXT = { snapshot: '화면 구조 읽기', pin: '검사 대상 고정', screenshot: '화면 캡처 확인', read_guide: '점검 안내 읽기', ask_user: '업무 규칙 질문 남김', submit_plan: '계획 제출',
  restart: '처음 상태로 되돌리기', classify: '실패 분류 제출', visual_assessment: '화면 판정 제출', replay_assessment: '재현 화면 판정 제출', answer: '사이트 구조 판정 제출' };
function stepText(st, value) {
  const t = plain(st.target) || '대상';
  const v = value !== undefined ? value : st.value;
  return st.op === 'click' ? `${t} 누르기` : st.op === 'fill' ? `${t}에 ${v !== undefined ? `"${short(v, 24)}" ` : ''}입력` : st.op === 'select' ? `${t}에서 "${short(v, 24)}" 선택` : `${v ?? ''} 키 누르기`;
}
const phaseName = () => R.mode === 'repro' ? '재현' : R.mode === 'exec' ? '실행' : R.mode === 'plan' ? '계획' : '탐색';

function onLive(e) {
  if (!R.active) return;
  switch (e.t) {
    case 'frame': return onFrame(e);
    case 'hold': return void (e.on ? R.holds.add(e.page) : R.holds.delete(e.page));
    case 'page-close': {
      R.pages.delete(e.page); R.holds.delete(e.page);
      if (R.cur === e.page) { R.cur = null; const last = [...R.pages.keys()].pop(); if (last) usePage(last); }
      return;
    }
    case 'run':
      R.limit = e.budget; R.out = e.out;
      // 이어서 실행: 탐색·계획은 앞 검사의 결과를 그대로 쓴다.
      if (e.resumed) { R.resumed = true; step('explore', 'done', '앞 검사의 결과 사용'); step('plan', 'done', '저장된 계획 사용'); setCaption('저장된 계획으로 실행을 준비합니다'); }
      return renderMeter();
    case 'model': {
      if (typeof e.spent === 'number') { R.spent = e.spent; renderMeter(); }
      const t = $('#thinking');
      if (e.state === 'start') { t.lastChild.textContent = `AI 응답 대기 중 · ${e.model}`; t.hidden = false; } else t.hidden = true;
      if (e.state === 'error') addRow(`모델 호출 실패: ${short(e.error, 60)}`, '오류', 'bad', '!');
      return;
    }
    case 'phase': return onPhase(e);
    case 'conversation': {
      if (e.state === 'start') {
        R.mode = 'plan'; R.conv = e; R.rows = []; R.rowSeq = 0; R.pages.clear(); R.cur = null;
        step('plan', 'active', `페이지 종류 ${e.index + 1}/${e.total} · ${pageName(e.url)}${e.retry ? ' (다시 시도)' : ''}`);
        setLogTitle(`${pageName(e.url)} · 계획 기록`);
        setCaption(`계획: AI가 ${pageName(e.url)}을 직접 써 보며 시나리오를 만듭니다`);
        renderLog();
      } else addRow(e.scenarios?.length ? `시나리오 ${e.scenarios.map(s => s.id).join(', ')} 확정` : `계획 없이 끝남 (${e.stop})`, e.scenarios?.length ? '완료' : '없음', e.scenarios?.length ? '' : 'warn', '✓');
      return;
    }
    case 'tool': {
      if (['click', 'fill', 'select', 'press'].includes(e.name)) return;   // 위치 이벤트(pointer)가 기록한다
      if (e.name === 'headline') return;
      addRow(e.name === 'navigate' ? `${pageName(e.url)} 열기` : e.name === 'viewport' ? `화면 크기 ${e.size === 'mobile' ? '모바일' : '데스크톱'}로 변경` : TOOL_TEXT[e.name] ?? e.name);
      return;
    }
    case 'plan': {
      R.plan = e;
      step('plan', 'done', `시나리오 ${e.scenarios.length}개 · 기능 ${e.features}개`);
      return;
    }
    case 'pointer': {
      onPointer(e);
      const what = e.op === 'click' ? `"${e.label}" 누르기` : e.op === 'fill' ? `${e.label || '입력칸'}에 ${e.value !== undefined ? `"${short(e.value, 24)}" ` : ''}입력` : e.op === 'select' ? `${e.label}에서 "${e.value}" 선택` : `${e.value} 키 누르기`;
      if (e.note) { setCaption(`탐색: ${e.note}`); addRow(e.note); return; }
      if (R.mode === 'exec' || R.mode === 'repro') {
        const row = R.rows.find(r => r.pending);
        if (row) { row.pending = false; row.cls = 'doing'; row.status = '진행'; row.text = stepText(row.step, e.value); renderLog(); }
        setCaption(`${phaseName()}: ${R.scenario ? `${R.scenario.id} ${R.scenario.title} — ` : ''}${row ? row.text : what}`);
      } else {
        addRow(what);
        setCaption(`계획: ${R.conv ? `${pageName(R.conv.url)} — ` : ''}${what}`);
      }
      return;
    }
    case 'pointer-box': return onPointerBox(e);
    case 'mark': return onMark(e);
    case 'ledger': return onLedger(e);
    case 'nav': return;
    default: return;
  }
}
function onPhase(e) {
  const on = e.state === 'start';
  if (R.resumed && (e.name === 'sitemap' || e.name === 'explore')) return;
  if (e.name === 'login') {
    if (on) { step('explore', 'active', '테스트 계정으로 로그인 중'); setCaption('탐색: 앱 설정의 테스트 계정으로 로그인합니다'); setLogTitle('로그인'); }
    else { addRow(e.ok ? '로그인 성공' : `로그인 실패 — ${short(e.reason, 50)}`, e.ok ? '완료' : '실패', e.ok ? '' : 'bad', '✓'); if (!e.ok) setCaption('로그인에 실패해 로그인 없이 검사합니다', true); }
  } else if (e.name === 'sitemap') {
    if (on) { R.mode = 'explore'; R.pages.clear(); R.cur = null; step('explore', 'active', '페이지를 돌아보는 중'); setLogTitle('탐색 기록'); setCaption('탐색: 같은 사이트 안의 페이지를 돌아보며 구조를 파악합니다'); addRow('사이트 지도 수집 시작', '진행', 'doing'); }
    else { const r = R.rows.at(-1); if (r) { r.status = '완료'; r.cls = ''; r.text = e.pages ? `사이트 지도 수집 — ${e.pages}곳` : '사이트 지도 수집'; renderLog(); } step('explore', 'done', e.pages ? `${e.pages}곳 · 페이지 종류 ${e.templates}개` : '시작 페이지만'); step('plan', 'active', '화면을 써 보고 시나리오 작성'); }
  } else if (e.name === 'explore') {
    if (!on && e.stop !== 'done') { step('plan', 'fail', `계획을 만들지 못함 (${e.stop})`); setCaption(`계획을 만들지 못했습니다: ${e.detail || e.stop}`, true); }
    if (typeof e.spent === 'number') { R.spent = e.spent; renderMeter(); }
  } else if (e.name === 'confirm') {
    // 엔진이 탐색 뒤 버그 후보 관찰을 다시 확인하는 짧은 대화를 연다(검사로 만들지 못한 관찰을 검사로 바꾸기).
    step('plan', 'active', `버그 후보 관찰 ${e.candidates}건 확인 중`); setCaption(`탐색: 검사로 만들지 못한 버그 후보 관찰 ${e.candidates}건을 페이지 종류 ${e.conversations}곳에서 다시 확인합니다`);
  } else if (e.name === 'run') {
    if (on) { R.mode = 'exec'; R.pages.clear(); R.cur = null; R.rows = []; R.doneScenarios = 0; step('exec', 'active', `시나리오 ${e.scenarios}개`); setLogTitle('실행 기록'); setCaption('실행: 고정된 계획대로 브라우저를 조작합니다 (AI 없음)'); renderLog(); clearOverlay(); }
    else step('exec', 'done', `시나리오 ${R.doneScenarios}개 실행 · 불일치 ${R.mismatches.length}건`);
  } else if (e.name === 'triage') {
    if (on) { step('repro', 'active', `실패 ${e.items}건 판정 중`); setCaption('판정: 통과하지 못한 항목을 분류합니다 (애매한 것만 AI)'); setLogTitle('판정 기록'); R.rows = []; renderLog(); }
  } else if (e.name === 'repro') {
    if (on) { R.mode = 'repro'; R.pages.clear(); R.cur = null; R.rows = []; renderLog(); step('repro', 'active', e.candidates.length ? `버그 후보 ${e.candidates.length}건 다시 실행` : '다시 실행할 후보 없음');
      setCaption(e.candidates.length ? '재현: 버그 후보를 처음부터 다시 실행해 확인합니다' : '재현: 다시 실행할 버그 후보가 없습니다'); setLogTitle('재현 기록'); }
    else {
      const v = e.verdicts || [], bugs = v.filter(x => x.level === 'confirmed_bug'), review = v.filter(x => FOLLOW_UP.includes(x.level));
      step('repro', 'done', `버그 판정 항목 ${bugs.length}개 · 확인할 항목 ${review.length}개`);
      const last = R.mismatches.at(-1), verdict = last && v.find(x => x.id === last.id);
      if (verdict) showFinding({ ...last, tag: LEVEL_LABEL[verdict.level] ?? '판정',
        note: [{ high: '확신 높음', medium: '확신 중간' }[verdict.confidence], { reproduced: '재현됨', flaky: '재현 불안정', reproduction_inconclusive: '재현 판단 불가' }[verdict.reproduction]].filter(Boolean).join(' · ') });
    }
  } else if (e.name === 'report' && on) { setCaption('보고서를 만드는 중입니다'); $('#thinking').hidden = true; }
}
function onLedger(e) {
  if (e.kind === 'start') {
    const sc = R.plan?.scenarios.find(s => s.id === e.scenario) ?? { id: e.scenario, title: '', steps: [] };
    R.scenario = sc; R.pages.clear(); R.cur = null; R.cursor = null; $('#cursor').hidden = true; clearOverlay();
    R.rows = [{ n: 'A0', text: `${pageName(sc.url || e.url)} 열기${sc.viewport === 'mobile' ? ' (모바일)' : ''}`, status: e.status === 'ok' ? '완료' : '실패', cls: e.status === 'ok' ? '' : 'bad' },
      ...sc.steps.map(st => ({ n: st.id.split('.').pop(), id: st.id, step: st, pending: true, text: st.op === 'fill' ? `${plain(st.target) || '대상'}에 입력` : stepText(st), status: '대기', cls: 'pending' }))];
    R.doneScenarios++;
    const total = R.plan?.scenarios.length;
    if (R.mode === 'exec') step('exec', 'active', `${sc.id} · ${short(sc.title, 22)}${total ? ` (${R.doneScenarios}/${total})` : ''}`);
    else step('repro', 'active', `${sc.id} · ${short(sc.title, 26)}`);
    setLogTitle(`${sc.id} · 행동 기록`);
    setCaption(`${phaseName()}: ${sc.id} ${sc.title}`);
    renderLog();
  } else if (e.kind === 'act') {
    const row = R.rows.find(r => r.id === e.id);
    if (row) { row.pending = false; Object.assign(row, e.status === 'ok' ? { status: '완료', cls: '' } : { status: e.status === 'not_executed' ? '미실행' : '불확실', cls: 'warn' }); renderLog(); }
  } else if (e.kind === 'check') {
    const passed = e.status === 'passed', mismatch = e.status === 'mismatch';
    const label = { url: '주소', text: '글자', value: '입력값', visible: '보임', count: '개수', checked: '선택 상태', items: '항목', visual: '화면' }[e.read] ?? e.read ?? '';
    R.rows.push({ n: e.id.split('.').pop(), text: `${label} 검사${e.expected !== undefined ? ` — 기대 "${short(e.expected, 22)}"` : ''}`,
      status: passed ? '통과' : mismatch ? '불일치' : e.status === 'visual_pending' ? '판정 대기' : '미확인', cls: passed ? '' : mismatch ? 'bad' : 'warn' });
    renderLog();
    if (mismatch) {
      const f = { id: e.id, tag: '불일치', note: R.mode === 'repro' ? '재현 실행' : '판정 전', expected: String(e.expected ?? ''), actual: String(e.actual ?? '') };
      if (R.mode !== 'repro') R.mismatches.push(f);
      showFinding(f);
      setCaption(`${R.mode === 'repro' ? '재현에서도 ' : ''}기대 "${short(e.expected, 30)}" 와 다름 → 실제 "${short(e.actual, 40)}"`, true);
    }
  }
}

function onExit(e) {
  const finished = !!e.summary?.finished;
  $('#run-badge').className = `badge ${finished ? 'done' : 'fail'}`;
  $('#run-badge').lastChild.textContent = finished ? '테스트 완료' : e.stopped ? '중지됨' : '끝까지 진행하지 못함';
  $('#thinking').hidden = true; $('#run-stop').hidden = true;
  clearInterval(R.timer);
  if (finished) setCaption('보고서가 준비되었습니다');
  setTimeout(async () => {
    // 마지막 화면까지 찍은 뒤 녹화를 끝내고, 영상 파일이 반영된 요약을 다시 받는다.
    await stopRecording();
    closeRun();
    S.openName = e.name ?? null;
    const summary = e.name ? await wtp.invoke('history:get', e.name).catch(() => e.summary) : e.summary;
    push({ role: 'agent', kind: 'result', summary: summary ?? e.summary, exit: e });
    refreshHistory();
  }, finished ? 1400 : 500);
}

// ───────────────────────── 시작
// 화면과 버튼을 먼저 만들고, 그 뒤에 상태(설정·엔진·기록)를 받아 채운다. 상태를 기다리느라 빈 화면이 되지 않게 한다.
function onEngine(e) {
  const before = S.engine?.state;
  S.engine = e;
  renderHome();
  if (e.state === 'ready' && before === 'installing') { toast('검사 엔진 준비 완료'); refreshHistory(); }
  if (e.state === 'failed') toast(`검사 엔진을 준비하지 못했습니다: ${e.error ?? ''}`, 9000);
}
window.addEventListener('error', e => toast(`화면 오류: ${e.message}`, 9000));
window.addEventListener('unhandledrejection', e => toast(`화면 오류: ${e.reason?.message ?? e.reason}`, 9000));

async function main() {
  resetRun(null); R.active = false;
  makeComposer($('#home-composer'));
  makeComposer($('#chat-composer'));
  $('#new').onclick = () => { S.thread = []; S.openName = null; show('home'); composers[0].ta.focus(); };
  $('#nav-records').onclick = () => openRecords('all');
  $('#nav-reports').onclick = () => openRecords('reports');
  $('#team').onclick = openSettings;
  $('#pdf-close').onclick = closePdf;
  $('#vid-close').onclick = closeVideo;
  $('#vid-prev').onclick = () => stepVideo(-1);
  $('#vid-next').onclick = () => stepVideo(1);
  for (const b of $('#vid-speed').children) b.onclick = () => setRate(Number(b.dataset.rate));
  // 바깥을 눌러 닫기: 누르기 시작한 곳과 뗀 곳이 모두 바깥(배경)일 때만 닫는다.
  // click은 누른 곳과 뗀 곳이 다르면 둘의 공통 조상(배경)에서 나므로, 입력칸에서 글자를 끌어 선택하다 바깥에서 떼면 닫혀 버렸다.
  let pressedOn = null;
  document.addEventListener('mousedown', e => { pressedOn = e.target; }, true);
  $('#pdf').addEventListener('click', e => { if (e.target === $('#pdf') && pressedOn === $('#pdf')) closePdf(); });
  $('#modal').addEventListener('click', e => { if (e.target === $('#modal') && pressedOn === $('#modal')) $('#modal').hidden = true; });
  $('#run-stop').onclick = () => confirmBox('검사를 중지할까요?', '지금까지의 기록은 결과 폴더에 남지만 보고서는 만들어지지 않습니다.', '중지', () => { $('#run-stop').textContent = '중지하는 중…'; wtp.invoke('run:stop'); });
  document.addEventListener('keydown', e => {
    if (!$('#vid').hidden && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); return stepVideo(e.key === 'ArrowLeft' ? -1 : 1); }
    if (e.key === 'Escape') { if (!$('#vid').hidden) closeVideo(); else if (!$('#pdf').hidden) closePdf(); else if (!$('#modal').hidden) $('#modal').hidden = true; }
  });
  window.addEventListener('resize', fitScreen);
  wtp.on('live', onLive);
  wtp.on('run:exit', onExit);
  wtp.on('engine', onEngine);
  show('home');
  renderHome();
  composers[0].ta.focus();

  S.init = await wtp.invoke('app:init');
  S.settings = S.init.settings;
  S.engine = S.init.engine;
  renderKey();
  renderHome();
  await refreshHistory();
}
main();
