// 테스트용 가짜 Claude Code CLI: `claude -p --output-format stream-json`처럼 stdout에 이벤트를 내고, --mcp-config의 HTTP MCP 서버 도구를 부른다.
// FAKE_CLAUDE_SCRIPT: 턴 배열(JSON). 턴은 [{name, input}...](도구 호출) 또는 {text}(글로 끝냄). FAKE_CLAUDE_LOG: 받은 인자·환경·도구 결과를 쓸 파일.
import { readFileSync, writeFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const argv = process.argv.slice(2);
const opt = k => argv[argv.indexOf(k) + 1];
const prompt = readFileSync(0, 'utf8');
const server = JSON.parse(opt('--mcp-config')).mcpServers.qa;
const log = { argv, prompt, apiKey: process.env.ANTHROPIC_API_KEY !== undefined, results: [], tools: [] };
const save = () => writeFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify(log));
const out = ev => process.stdout.write(JSON.stringify(ev) + '\n');

const client = new Client({ name: 'fake', version: '0' });
await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: server.headers } }));
log.tools = (await client.listTools()).tools.map(t => t.name);
save();
const script = JSON.parse(process.env.FAKE_CLAUDE_SCRIPT);
for (const [n, turn] of script.entries()) {
  const id = `msg_${n}`, usage = { input_tokens: 10, output_tokens: 5 };
  if (!Array.isArray(turn)) {
    out({ type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'text', text: turn.text }], usage } });
    break;
  }
  // 실제 CLI처럼 내용 블록마다 assistant 이벤트를 따로 낸다(같은 메시지 ID).
  turn.forEach((c, k) => out({ type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'tool_use', id: `tu_${n}_${k}`, name: `mcp__qa__${c.name}`, input: c.input ?? {} }], usage } }));
  for (const c of turn) {
    const r = await client.callTool({ name: `mcp__qa__${c.name}`, arguments: c.input ?? {} });
    log.results.push({ turn: n, name: c.name, text: r.content.map(b => b.text ?? '').join(''), isError: !!r.isError });
    save();
  }
}
await client.close();
const terminal = JSON.parse(process.env.FAKE_CLAUDE_RESULT ?? '{}');
if (terminal.delayMs) await new Promise(resolve => setTimeout(resolve, terminal.delayMs));
out({ type: 'result', subtype: 'success', is_error: false, result: '확인', usage: terminal.usage, total_cost_usd: 123 });
