// Codex의 JSONL과 Streamable HTTP MCP를 흉내 내며 실제 모델은 호출하지 않는다.
import { basename } from 'node:path';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const argv = process.argv.slice(2);
const flags = name => argv.flatMap((arg, i) => arg === name ? [argv[i + 1]] : []);
const emit = event => process.stdout.write(JSON.stringify(event) + '\n');
const script = JSON.parse(process.env.FAKE_CODEX_SCRIPT ?? '{}');
const log = { argv, env: Object.keys(process.env), files: readdirSync('.'), results: [] };
const save = () => writeFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify(log));

if (argv.includes('login')) {
  save();
  process.stderr.write(script.login ?? 'Logged in using ChatGPT\n');
  process.exit(0);
}

log.prompt = readFileSync(0, 'utf8');
log.images = flags('-i').map(path => ({ name: basename(path), data: readFileSync(path).toString('base64') }));
const [schema] = flags('--output-schema');
log.schema = schema ? JSON.parse(readFileSync(schema, 'utf8')) : undefined;
save();
emit({ type: 'thread.started', thread_id: 'local-test' });
emit({ type: 'turn.started' });

if (script.failure) {
  emit({ type: 'turn.failed', error: { message: 'fixture CLI failure' } });
  process.exitCode = 1;
} else {
  const config = flags('-c').find(arg => arg.startsWith('mcp_servers='));
  const url = config?.match(/http:\/\/127\.0\.0\.1:\d+\/mcp/)?.[0];
  if (url) {
    const tokenName = config.match(/bearer_token_env_var\s*=\s*"([^"]+)"/)?.[1];
    log.unauthorized = (await fetch(url)).status;
    const client = new Client({ name: 'fake-codex', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${process.env[tokenName]}` } } }));
    log.tools = (await client.listTools()).tools.map(t => t.name);
    for (const [i, call] of script.calls.entries()) {
      const args = { ...call.input };
      if (call.snapshotRef) {
        const screen = log.results[call.snapshotRef.call].content[0].text;
        const line = screen.split('\n').find(line => line.includes(call.snapshotRef.label));
        const ref = line?.match(/\[ref=([^\]]+)\]/)?.[1];
        if (!ref) throw new Error('가짜 모델이 snapshot에서 ref를 찾지 못함');
        args.ref = ref;
      }
      const item = { id: `item_${i}`, type: 'mcp_tool_call', server: 'qa', tool: call.name, arguments: args };
      // 첫 요청은 stdout보다 HTTP가 먼저 도착하고, 이후 호출은 반대 순서다.
      if (i > 0) emit({ type: 'item.started', item: { ...item, status: 'in_progress' } });
      const result = await client.callTool({ name: call.name, arguments: args });
      emit({ type: 'item.completed', item: { ...item, result, status: 'completed' } });
      log.results.push(result);
      save();
    }
    await client.close();
  }
  emit({ type: 'item.completed', item: { id: 'final', type: 'agent_message', text: script.text ?? '확인했습니다.' } });
  if (script.finalDelayMs) await new Promise(resolve => setTimeout(resolve, script.finalDelayMs));
  emit({ type: 'turn.completed', usage: Object.hasOwn(script, 'usage') ? script.usage : { input_tokens: 13, cached_input_tokens: 3, output_tokens: 5 } });
}
