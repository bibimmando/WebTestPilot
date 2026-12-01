// 개발용: 탐색 대화(runAgent와 같은 입력·결과)를 Claude Code CLI(`claude -p`)로 돌린다. API 키 대신 그 CLI에 로그인한 구독 사용량을 쓴다.
// 도구는 이 프로세스 안의 로컬 HTTP MCP 서버로 열어 브라우저·대상 고정 상태를 그대로 쓴다. 진행 현황·턴 연장·마감 안내는 runAgent와 같은 turnNotes로 붙인다.
// 제품(데스크톱 앱·배포)에는 쓰지 않는다: Anthropic은 제3자 제품이 claude.ai 로그인·구독 한도를 쓰는 것을 허용하지 않는다(Agent SDK 문서, 2026-12 확인).
// CLI가 자체 지침·도구 이름(mcp__qa__…)·생각 설정을 더하므로 API 실행과 같은 조건이 아니다. 이 경로의 결과는 이 경로끼리만 비교한다.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type Anthropic from '@anthropic-ai/sdk';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { turnNotes, type AgentResult, type runAgent, type ToolOutcome } from './agent.ts';

/** QA_CLAUDE_BIN: claude 실행 파일(.js·.mjs·.ts면 node로 실행, 테스트용 가짜 CLI). 없으면 npm 전역 설치의 claude.exe, 그다음 PATH의 claude */
function bin(): { cmd: string; pre: string[] } {
  const b = process.env.QA_CLAUDE_BIN ?? join(process.env.APPDATA ?? '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  if (/\.(m?js|ts)$/.test(b)) return { cmd: process.execPath, pre: [b] };
  return { cmd: existsSync(b) ? b : 'claude', pre: [] };
}

/**
 * 자식 CLI 환경: API 키·다른 Claude Code 세션의 변수를 빼서 CLI 자신의 구독 로그인을 쓰게 한다.
 * ANTHROPIC_API_KEY가 남으면 CLI가 그 키로 과금하고, 이 앱 안에서 부를 때는 부모 세션의 설정(프록시 주소 등)이 섞인다.
 */
export function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE$|CLAUDE_AGENT_SDK)/.test(k)));
}

type Options = Parameters<typeof runAgent>[0];

/** runAgent와 같은 입력으로 대화 하나를 CLI로 돌린다. send·budget은 쓰지 않는다(구독 사용량, API 비용 없음). */
export async function cliConversation(o: Options): Promise<AgentResult> {
  const user = typeof o.user === 'string' ? o.user : o.user.map(b => b.type === 'text' ? b.text : '').join('\n');
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: o.user }];
  const turns: AgentResult['turns'] = [];
  const state = { maxTurns: o.maxTurns, extended: false };
  let final: Omit<AgentResult, 'messages' | 'turns'> | undefined;
  // 지금 응답(assistant 메시지 하나): CLI는 내용 블록마다 assistant 이벤트를 따로 내므로 메시지 ID로 모은다.
  let current: { id: string; content: Anthropic.ContentBlock[]; uses: Anthropic.ToolUseBlock[]; done: number; results: Anthropic.ToolResultBlockParam[]; usage?: Anthropic.Usage } | undefined;
  let turn = -1, lastResult: { subtype?: string; is_error?: boolean; result?: string; usage?: Anthropic.Usage; total_cost_usd?: number } | undefined;

  const byName = new Map(o.tools.map(t => [t.def.name, t]));
  const token = randomUUID();
  const server = new Server({ name: 'webtestpilot-qa', version: '0.1.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: o.tools.map(t => ({ name: t.def.name, description: t.def.description, inputSchema: t.def.input_schema as any })) }));
  // 브라우저 상태를 함께 쓰므로 도구는 들어온 순서대로 하나씩 실행한다.
  let queue: Promise<unknown> = Promise.resolve();
  server.setRequestHandler(CallToolRequestSchema, req => {
    const run = queue.then(() => call(req.params.name, req.params.arguments ?? {}));
    queue = run.catch(() => {});
    return run;
  });

  async function call(name: string, input: unknown) {
    // CLI가 응답 이벤트를 표준 출력에 내기 전에 도구 호출이 먼저 올 수 있다. 이 호출이 속한 응답이 보일 때까지 잠깐 기다린다.
    for (let waited = 0; (!current || current.done >= current.uses.length) && waited < 10_000; waited += 20) await new Promise(r => setTimeout(r, 20));
    if (final) return { content: [{ type: 'text' as const, text: '대화가 이미 끝났습니다.' }], isError: true };
    const at = current!;
    const tool = byName.get(name.replace(/^mcp__qa__/, ''));
    let out: ToolOutcome;
    try { out = tool ? await tool.run(input, { turnsLeft: state.maxTurns - turn - 1, maxTurns: state.maxTurns }) : { text: `알 수 없는 도구: ${name}`, isError: true }; }
    catch (e) { out = { text: `도구 오류: ${(e as Error).message.split('\n')[0]}`, isError: true }; }
    const use = at.uses[at.done++];
    let text = out.text;
    if (out.done !== undefined) finish('done', { result: out.done });
    else if (out.stall) finish('stalled', { detail: out.stall });
    else if (at.done >= at.uses.length) {
      // 이 응답의 마지막 도구 결과에 runAgent와 같은 안내를 붙인다.
      const notes = turnNotes(o, turn, state);
      if (notes.length) text += `\n\n${notes.join('\n')}`;
      if (turn + 1 >= state.maxTurns) finish('max_turns');
    }
    at.results.push({ type: 'tool_result', tool_use_id: use?.id ?? `call_${turn}_${at.done}`, content: text, ...(out.isError ? { is_error: true } : {}) });
    return { content: [{ type: 'text' as const, text }, ...(out.image ? [{ type: 'image' as const, data: out.image, mimeType: 'image/png' }] : [])], isError: out.isError ?? false };
  }

  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
  await server.connect(transport);
  // 이 컴퓨터 안에서만, 대화마다 새 토큰으로 연다.
  const http = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
    let body: unknown;
    if (req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
    }
    await transport.handleRequest(req, res, body);
  });
  await new Promise<void>(r => http.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;

  // 빈 작업 폴더: 프로젝트 CLAUDE.md·설정을 읽지 않는다. --setting-sources project로 사용자 설정의 훅·플러그인도 싣지 않는다.
  const cwd = mkdtempSync(join(tmpdir(), 'qa-cli-'));
  const { cmd, pre } = bin();
  const args = [...pre, '-p', '--output-format', 'stream-json', '--verbose', '--model', o.model, '--system-prompt', o.system,
    '--mcp-config', JSON.stringify({ mcpServers: { qa: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }), '--strict-mcp-config',
    '--tools', '', '--allowedTools', 'mcp__qa', '--setting-sources', 'project', '--no-session-persistence', ...(o.effort ? ['--effort', o.effort] : [])];
  const child = spawn(cmd, args, { cwd, env: childEnv(process.env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let stderr = '';
  child.stderr.on('data', d => { stderr = (stderr + d).slice(-2000); });
  child.stdin.end(user);

  function finish(stop: AgentResult['stop'], extra: Partial<AgentResult> = {}) {
    if (final) return;
    final = { stop, ...extra };
    // 이 도구 결과가 CLI에 전달된 뒤 끝낸다.
    setTimeout(() => child.kill(), 300).unref();
  }

  let buf = '';
  child.stdout.on('data', d => {
    buf += d;
    for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let ev: any;
      try { ev = JSON.parse(line); } catch { continue; }
      if (ev.type === 'assistant' && ev.message) {
        const m = ev.message;
        if (!current || current.id !== m.id) {
          // 앞 응답과 그 도구 결과를 대화 기록에 남기고 새 턴을 연다(분석 스크립트가 쓰는 explore.json turns 모양).
          if (current) messages.push({ role: 'assistant', content: current.content }, { role: 'user', content: current.results });
          turn++;
          current = { id: m.id, content: [], uses: [], done: 0, results: [] };
          const prev = messages.slice(-2);
          turns.push({ request: { model: o.model, max_tokens: 0, messages: turn === 0 ? [messages[0]] : prev }, reserved: 0 });
        }
        // 기록은 API 실행과 같은 도구 이름으로 남긴다(분석 스크립트가 pin·add_scenarios를 이름으로 센다).
        const blocks = (m.content ?? []).map((b: any) => b.type === 'tool_use' ? { ...b, name: String(b.name).replace(/^mcp__qa__/, '') } : b);
        current.content.push(...blocks);
        current.uses.push(...blocks.filter((b: any) => b.type === 'tool_use'));
        // 이 사용량은 응답 시작 때 값이라 출력 토큰이 적게 잡힌다. 대화 합계는 result 이벤트의 값을 쓴다(usage 필드).
        if (m.usage) current.usage = m.usage;
        turns[turns.length - 1].response = { ...m, content: current.content, usage: current.usage } as Anthropic.Message;
      } else if (ev.type === 'result') lastResult = ev;
    }
  });

  const code = await new Promise<number | null>(r => child.on('close', r));
  http.close();
  await transport.close().catch(() => {});
  rmSync(cwd, { recursive: true, force: true });
  if (current) messages.push({ role: 'assistant', content: current.content }, ...(current.results.length ? [{ role: 'user' as const, content: current.results }] : []));
  // 대화 합계 사용량(CLI result 이벤트). 우리가 끝낸 대화(done·max_turns)는 result 이벤트가 없어 비어 있다.
  const usage = lastResult?.usage ? { usage: { tokens: lastResult.usage, apiEquivalentUsd: lastResult.total_cost_usd } } : {};
  if (final) return { ...final, messages, turns, ...usage };
  // 도구 없이 글로 끝났으면 제출 없이 끝난 것(runAgent의 end_turn과 같다). CLI 오류(로그인 만료·사용 한도 등)는 error로 남긴다.
  if (lastResult && !lastResult.is_error && lastResult.subtype === 'success') return { stop: 'no_submit', messages, turns, ...usage };
  const why = lastResult?.result ?? lastResult?.subtype ?? (stderr.trim().split('\n').at(-1) || `종료 코드 ${code}`);
  return { stop: lastResult?.subtype === 'error_max_turns' ? 'max_turns' : 'error', detail: `claude CLI: ${String(why).slice(0, 300)}`, messages, turns, ...usage };
}
