// 구독 단발 호출의 stdin과 복원 기록을 읽고 CLI 형식의 결과를 돌려준다.
import { readFileSync, readdirSync, appendFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const opt = key => argv.includes(key) ? argv[argv.indexOf(key) + 1] : undefined;
if (argv.includes('auth')) {
  process.stdout.write(process.env.FAKE_CLAUDE_AUTH ?? '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}');
  process.exit(0);
}
const pending = readFileSync(0, 'utf8').trim().split('\n').map(line => JSON.parse(line));
const resume = opt('--resume');
const history = resume ? readFileSync(resume, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
const reply = JSON.parse(process.env.FAKE_CLAUDE_SEND_RESULTS)[history.length ? 1 : 0];
const started = Date.now();
await new Promise(resolve => setTimeout(resolve, Number(process.env.FAKE_CLAUDE_SEND_DELAY ?? 0)));
appendFileSync(process.env.FAKE_CLAUDE_SEND_LOG, JSON.stringify({ argv, pending, history, started, ended: Date.now(), cwd: process.cwd(),
  files: readdirSync('.'), leaked: Object.keys(process.env).filter(key => /^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE$)/i.test(key)) }) + '\n');
if (reply.malformed) {
  process.stdout.write('잘못된 JSON');
} else {
  const usage = { input_tokens: 21, output_tokens: 8, cache_read_input_tokens: 4 };
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, usage, total_cost_usd: 0.5, stop_reason: 'end_turn', ...reply }));
}
process.exitCode = reply.exitCode ?? 0;
