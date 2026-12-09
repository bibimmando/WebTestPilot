import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

test('GUI 연결: 이벤트를 켜면 탐색 화면 프레임과 도구 호출(입력값 없이)을 @qa 줄로 낸다', async () => {
  process.env.QA_EVENTS = '1'; process.env.QA_LIVE = '1';
  const { announce, watch } = await import('../src/live.ts');
  const lines: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string) => { if (String(chunk).startsWith('@qa ')) { lines.push(String(chunk)); return true; } return write(chunk); }) as typeof process.stdout.write;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await watch(page, 'home');
    await page.setContent('<input type="password" aria-label="비밀번호"><button>가입</button>');
    const [tool] = announce([{ def: { name: 'fill', input_schema: { type: 'object' } }, run: async () => ({ text: 'ok' }) }], 'home');
    await tool.run({ ref: 'e2', text: 'secret-pass' });
    await page.getByRole('button').click();
    await page.waitForTimeout(800);
  } finally { process.stdout.write = write; await browser.close(); }
  const events = lines.map(l => JSON.parse(l.slice(4)));
  assert.ok(events.some(e => e.type === 'frame' && e.id === 'home' && Buffer.from(e.data, 'base64').subarray(0, 2).toString('hex') === 'ffd8'), 'JPEG 프레임');
  assert.deepEqual(events.find(e => e.type === 'tool'), { type: 'tool', id: 'home', name: 'fill', ref: 'e2' });
  assert.ok(!lines.join('').includes('secret-pass'), '입력값은 내보내지 않는다');
});
