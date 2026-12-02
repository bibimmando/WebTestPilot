// 시작 화면: 버전·묶은 날짜와 검사 엔진 준비 상태를 보여 준다. 본 창이 준비되면 메인 프로세스가 이 창을 닫는다.
'use strict';
const q = new URLSearchParams(location.search);
document.getElementById('ver').textContent = `Version ${q.get('v') ?? ''} · ${q.get('d') ?? ''}`;
window.wtp?.on('splash', e => {
  const status = document.getElementById('status'), pct = document.getElementById('pct'), bar = document.getElementById('bar');
  bar.classList.remove('known', 'fail');
  pct.textContent = '';
  if (e.state === 'installing') {
    status.textContent = '검사 엔진을 준비하는 중입니다';
    if (e.total) {
      const p = Math.min(100, Math.round(e.done / e.total * 100));
      pct.textContent = `${p}%`;
      bar.classList.add('known');
      bar.firstElementChild.style.width = `${p}%`;
    }
  } else if (e.state === 'failed') { status.textContent = `검사 엔진을 준비하지 못했습니다: ${e.error ?? ''}`; bar.classList.add('fail'); }
  else if (e.state === 'ready') status.textContent = '화면을 여는 중…';
  else status.textContent = '시작하는 중…';
});
