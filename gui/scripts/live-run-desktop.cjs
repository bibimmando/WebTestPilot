'use strict';
// 실제 qa 유료 실행을 데스크톱 앱에서 돌려 본다(비용 발생: qa 예산 한도 WEBPILOT_QA_BUDGET, 기본 $10).
//   npm run build && node scripts/live-run-desktop.cjs <URL>
// 2분마다 화면을 test-results/live-<분>.png로 남기고, 보고서가 첨부되면 끝낸다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright');

async function main() {
  const url = process.argv[2];
  if (!/^https?:\/\//.test(url ?? '')) throw new Error('사용법: node scripts/live-run-desktop.cjs <URL>');
  const project = path.resolve(__dirname, '..');
  const shots = path.join(project, 'test-results');
  fs.mkdirSync(shots, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'webpilot-live-'));
  const environment = { ...process.env, ELECTRON_DEV: '0' };
  delete environment.ELECTRON_RUN_AS_NODE;
  const desktop = await _electron.launch({ args: [project, `--user-data-dir=${profile}`], env: environment });
  const started = Date.now();
  const minutes = () => Math.round((Date.now() - started) / 60000);
  try {
    const window = await desktop.firstWindow();
    await window.waitForSelector('#root > *');
    await window.getByRole('textbox', { name: '메시지', exact: true }).fill(`${url} 사이트를 테스트해 줘`);
    await window.getByRole('button', { name: '메시지 보내기' }).click();
    await window.getByRole('button', { name: '시작하기', exact: true }).click();
    const done = window.getByText(/버그 탐색을 완료했고 보고서를 완성했어요|버그 탐색을 마쳤지만|응답을 받지 못했습니다/);
    for (;;) {
      await window.screenshot({ path: path.join(shots, `live-${String(minutes()).padStart(2, '0')}.png`) });
      const detail = await window.getByRole('region', { name: '에이전트 버그 탐색 상태' }).innerText().catch(() => '');
      console.log(`[${minutes()}분] ${detail.replace(/\s+/g, ' ').slice(0, 160)}`);
      if (await done.count()) break;
      if (minutes() > 75) throw new Error('75분 안에 끝나지 않음');
      await done.waitFor({ timeout: 120_000 }).catch(() => {});
    }
    await window.waitForTimeout(2000);
    await window.screenshot({ path: path.join(shots, 'live-final.png') });
    console.log('끝:', (await done.first().innerText()).replace(/\s+/g, ' '));
  } finally {
    await desktop.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
