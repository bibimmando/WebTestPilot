'use strict';
// 설치본에 넣을 자원(build-res/)을 만든다. main.js의 paths()·ensureEngine()이 읽는 모양 그대로다.
//   engine.tgz      저장소의 qa 엔진(src·prompts·assets와 설치된 의존성) + 루트 Playwright
//   engine.version  바뀌면 설치본이 처음 실행할 때 사용자 폴더의 엔진을 새로 푼다(qa/runs는 그대로)
//   engine.count    푸는 동안 진행률 표시용 항목 수
//   runtime/        엔진을 돌릴 node.exe(지금 이 스크립트를 돌리는 Node)
//   chromium/       Playwright가 설치한 Chromium(버전은 playwright-core/browsers.json)
// 먼저 저장소 루트와 qa/에서 npm ci를 해 둔다. 실행: npm run engine
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const tar = require('tar');

const desktop = path.resolve(__dirname, '..');
const repo = path.resolve(desktop, '..');
const out = path.join(desktop, 'build-res');
const WIN = process.platform === 'win32';

const need = ['package.json', 'package-lock.json', 'node_modules/playwright', 'node_modules/playwright-core', 'node_modules/@playwright/test',
  'qa/package.json', 'qa/package-lock.json', 'qa/tsconfig.json', 'qa/src', 'qa/prompts', 'qa/assets', 'qa/node_modules'];
for (const p of need) if (!fs.existsSync(path.join(repo, p))) throw new Error(`없음: ${p} (저장소 루트와 qa/에서 npm ci를 먼저 하세요)`);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

let count = 0;
tar.c({ gzip: true, file: path.join(out, 'engine.tgz'), cwd: repo, sync: true, portable: true,
  // 넣을 경로를 위 목록으로만 정하므로 이전 기록(qa/runs)·테스트(qa/test)는 들어가지 않는다.
  filter: () => (count++, true),
}, need.map(p => './' + p));

const sha = (() => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(); } catch { return 'nogit'; } })();
const version = require(path.join(desktop, 'package.json')).version;
fs.writeFileSync(path.join(out, 'engine.version'), `${version}+${sha}.${Date.now()}`);
fs.writeFileSync(path.join(out, 'engine.count'), String(count));

const runtime = path.join(out, 'runtime');
fs.mkdirSync(runtime);
fs.copyFileSync(process.execPath, path.join(runtime, WIN ? 'node.exe' : 'node'));
fs.writeFileSync(path.join(runtime, 'VERSION'), process.versions.node);

const browsers = require(path.join(repo, 'node_modules', 'playwright-core', 'browsers.json')).browsers;
const chromium = browsers.find(b => b.name === 'chromium');
const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || (WIN ? path.join(process.env.LOCALAPPDATA, 'ms-playwright') : path.join(os.homedir(), '.cache', 'ms-playwright'));
const dirName = WIN ? 'chrome-win64' : 'chrome-linux64';
const src = path.join(cache, `chromium-${chromium.revision}`, dirName);
if (!fs.existsSync(src)) throw new Error(`Chromium ${chromium.revision} 없음: ${src} (npx playwright install chromium)`);
fs.cpSync(src, path.join(out, 'chromium', dirName), { recursive: true });
fs.writeFileSync(path.join(out, 'chromium', 'VERSION'), chromium.browserVersion);

console.log(`build-res 준비: 엔진 ${count}개 항목(${sha}), Node ${process.versions.node}, Chromium ${chromium.browserVersion}`);
