// 개발용: 탐색 대화와 단발 모델 호출을 Claude Code CLI(`claude -p`)로 돌린다. 로그인한 구독 사용량을 쓴다.
// 도구는 이 프로세스 안의 로컬 HTTP MCP 서버로 열어 브라우저·대상 고정 상태를 그대로 쓴다. 진행 현황·턴 연장·마감 안내는 runAgent와 같은 turnNotes로 붙인다.
// 제품(데스크톱 앱·배포)에는 쓰지 않는다: Anthropic은 제3자 제품이 claude.ai 로그인·구독 한도를 쓰는 것을 허용하지 않는다(Agent SDK 문서, 2026-12 확인).
// CLI가 자체 지침·도구 이름(mcp__qa__…)·생각 설정을 더하므로 API 실행과 같은 조건이 아니다. 이 경로의 결과는 이 경로끼리만 비교한다.
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import type Anthropic from '@anthropic-ai/sdk';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { CLI_FINISH_MESSAGE, CLI_RESULT_GRACE_MS, cliTokens, subscriptionUsage, turnNotes, turnUsageSum,
  type AgentResult, type runAgent, type Send, type ToolOutcome } from './agent.ts';

/** QA_CLAUDE_BIN: claude 실행 파일(.js·.mjs·.ts면 node로 실행, 테스트용 가짜 CLI). 없으면 npm 전역 설치의 claude.exe, 그다음 PATH의 claude */
function bin(): { cmd: string; pre: string[] } {
  const override = process.env.QA_CLAUDE_BIN;
  if (override) {
    if (/\.(m?js|ts)$/.test(override)) return { cmd: process.execPath, pre: [resolve(override)] };
    return { cmd: /[\\/]/.test(override) ? resolve(override) : override, pre: [] };
  }
  const installed = join(process.env.APPDATA ?? '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  return { cmd: existsSync(installed) ? installed : 'claude', pre: [] };
}

/**
 * 자식 CLI 환경: API 키·다른 Claude Code 세션의 변수를 빼서 CLI 자신의 구독 로그인을 쓰게 한다.
 * ANTHROPIC_API_KEY가 남으면 CLI가 그 키로 과금하고, 이 앱 안에서 부를 때는 부모 세션의 설정(프록시 주소 등)이 섞인다.
 */
export function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE$|CLAUDE_AGENT_SDK)/i.test(k)));
}

/** 실행 시작 전에 한 번 확인한다. 환경 변수를 제거해도 CLI에 저장한 Console 키로 과금될 수 있다. */
export async function confirmCliSubscription(): Promise<void> {
  const cwd = mkdtempSync(join(tmpdir(), 'qa-cli-auth-'));
  try {
    const { cmd, pre } = bin();
    const { stdout } = await promisify(execFile)(cmd, [...pre, '--setting-sources', 'project', 'auth', 'status', '--json'],
      { cwd, env: childEnv(process.env), windowsHide: true, timeout: 15_000 });
    const auth = JSON.parse(stdout);
    if (auth.loggedIn === true && auth.authMethod === 'claude.ai' && auth.apiProvider === 'firstParty' && !auth.apiKeySource) return;
  } catch { /* 계정 정보가 들어 있는 인증 출력은 오류에 포함하지 않는다. */ }
  finally { rmSync(cwd, { recursive: true, force: true }); }
  throw new Error('claude CLI: Claude 구독 로그인을 확인할 수 없습니다. claude auth status로 로그인 유형을 확인하세요.');
}

/** 단발 호출의 자식 프로세스 수를 제한한다. 대기자에게 자리를 바로 넘겨 후속 호출이 앞서가지 않게 한다. */
export function cliSend(concurrency = 1): Send {
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('CLI 동시 호출 수는 1 이상의 정수여야 합니다.');
  let active = 0;
  const waiting: (() => void)[] = [];
  return async req => {
    if (active < concurrency) active++;
    else await new Promise<void>(resolve => waiting.push(resolve));
    try { return await sendOnce(req); }
    finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

type Request = Parameters<Send>[0];
type PrintResult = { type: 'result'; subtype: string; is_error?: boolean; errors?: string[]; result?: string;
  stop_reason?: Anthropic.StopReason; terminal_reason?: string; structured_output?: unknown; usage?: Partial<Anthropic.Usage>; modelUsage?: Record<string, unknown> };
const PRINT_FAILURES = new Set(['turn_setup_failed', 'prompt_too_long', 'image_error', 'model_error', 'api_error', 'malformed_tool_use_exhausted',
  'budget_exhausted', 'structured_output_retry_exhausted', 'tool_deferred_unavailable']);

function submissionTool(req: Request): Anthropic.Tool | undefined {
  const choice = req.tool_choice;
  if (choice?.type === 'none') return undefined;
  const tools = req.tools ?? [];
  if (!tools.length && (!choice || choice.type === 'auto')) return undefined;
  const selected = choice?.type === 'tool' ? tools.find(t => 'name' in t && t.name === choice.name) : tools.length === 1 ? tools[0] : undefined;
  if (!selected || !('input_schema' in selected)) throw new Error('claude CLI: 단발 구조화 출력에는 제출 도구 하나 또는 이름으로 지정한 제출 도구가 필요합니다.');
  return selected;
}

// stream-json의 user 입력은 새 턴을 시작한다. 앞 턴은 --resume 기록으로 주입해 다시 호출하지 않는다.
// 마지막 입력이 도구 결과인 경우 호출과 결과가 함께 복원되도록 같은 기록에 두고 이어서 답하도록 요청한다.
function restoreHistory(cwd: string, req: Request, history: Anthropic.MessageParam[]): string[] {
  if (!history.length) return [];
  const sessionId = randomUUID();
  let parentUuid: string | null = null;
  const rows = history.map(message => {
    const uuid = randomUUID();
    const row = { parentUuid, uuid, sessionId, cwd, timestamp: new Date().toISOString(), isSidechain: false, type: message.role,
      message: message.role === 'user' ? message : { ...message, id: `msg_${uuid.replaceAll('-', '')}`, type: 'message', model: req.model,
        content: typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content } };
    parentUuid = uuid;
    return JSON.stringify(row);
  });
  const path = join(cwd, `${sessionId}.jsonl`);
  writeFileSync(path, rows.join('\n') + '\n');
  return ['--resume', path];
}

async function sendOnce(req: Request): Promise<Anthropic.Message> {
  const tool = submissionTool(req);
  const last = req.messages.at(-1);
  if (last?.role !== 'user') throw new Error('claude CLI: 단발 호출에는 마지막 user 메시지가 필요합니다.');
  if (req.output_config?.format) throw new Error('claude CLI: output_config.format 대신 제출 도구를 사용해야 합니다.');
  const hasToolResult = Array.isArray(last.content) && last.content.some(b => b.type === 'tool_result');
  const message = hasToolResult ? { role: 'user', content: '앞의 도구 결과를 반영해 응답을 이어 가세요.' } : last;
  const system = typeof req.system === 'string' ? req.system : req.system?.map(b => b.text).join('\n');
  const effort = req.output_config?.effort;
  const thinking = req.thinking?.type;
  const cwd = mkdtempSync(join(tmpdir(), 'qa-cli-send-'));
  try {
    const { cmd, pre } = bin();
    // CLI는 전체 모델 ID와 opus·sonnet 같은 별칭을 받는다. 명시된 모델 버전은 그대로 전달한다.
    const args = [...pre, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', req.model,
      '--tools', '', '--strict-mcp-config', '--setting-sources', 'project', '--no-session-persistence', '--disable-slash-commands', '--no-chrome',
      '--settings', JSON.stringify({ env: { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(req.max_tokens) } }),
      ...(system === undefined ? [] : ['--system-prompt', system]), ...(effort ? ['--effort', effort] : []),
      ...(thinking && thinking !== 'between_tools' ? ['--thinking', thinking] : []),
      ...(tool ? ['--json-schema', JSON.stringify({ description: tool.description, ...tool.input_schema }), '--append-system-prompt',
        `기존 지침에서 ${tool.name} 도구로 제출하라고 하면 CLI의 StructuredOutput 도구로 같은 필드를 제출하세요.`] : []),
      ...restoreHistory(cwd, req, hasToolResult ? req.messages : req.messages.slice(0, -1))];
    const child = spawn(cmd, args, { cwd, env: childEnv(process.env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '', stderr = '', ioError: Error | undefined;
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-2000); });
    child.on('error', e => { ioError = e; });
    child.stdin.on('error', e => { ioError ??= e; });
    child.stdin.end(JSON.stringify({ type: 'user', message, session_id: '', parent_tool_use_id: null }) + '\n');
    const code = await new Promise<number | null>(resolve => child.on('close', resolve));
    let result: PrintResult | undefined;
    try {
      for (const line of stdout.split('\n')) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event?.type === 'result') result = event;
      }
    } catch { throw new Error('claude CLI: 출력이 올바른 줄 단위 JSON이 아닙니다.'); }
    if (code !== 0 || ioError || result?.is_error || result?.subtype !== 'success' || PRINT_FAILURES.has(result.terminal_reason ?? '')) {
      const detail = result?.errors?.join('; ') || result?.result || stderr.trim().split('\n').at(-1) || ioError?.message || result?.terminal_reason
        || result?.subtype || `종료 코드 ${code}, 결과 없음`;
      throw new Error(`claude CLI: ${detail.slice(0, 300)}`);
    }

    const id = randomUUID();
    let stop = result.stop_reason ?? 'end_turn';
    const content: Anthropic.ContentBlock[] = [];
    if (tool && (stop === 'end_turn' || stop === 'tool_use')) {
      const input = result.structured_output;
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('claude CLI: 구조화 출력이 없거나 JSON 객체가 아닙니다.');
      content.push({ type: 'tool_use', id: `toolu_${id.replaceAll('-', '')}`, name: tool.name, input, caller: { type: 'direct' } });
      stop = 'tool_use';
    } else {
      if (typeof result.result !== 'string') throw new Error('claude CLI: 텍스트 결과가 없습니다.');
      if (result.result) content.push({ type: 'text', text: result.result, citations: null });
    }
    const usage: Anthropic.Usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: null,
      cache_read_input_tokens: null, cache_creation: null, inference_geo: null, output_tokens_details: null, server_tool_use: null, service_tier: null, ...result.usage };
    // 기존 Send 계약에는 요청 ID를 쓰고, 별칭의 실제 해석 결과는 CLI가 보고한 사용 모델로 기록한다.
    const cliModels = Object.keys(result.modelUsage ?? {});
    const response: Anthropic.Message & { cliModels?: string[] } = { id: `msg_${id.replaceAll('-', '')}`, model: req.model, role: 'assistant', type: 'message',
      content, usage, ...(cliModels.length ? { cliModels } : {}),
      stop_reason: stop, stop_sequence: null, stop_details: null, container: null, diagnostics: null };
    return response;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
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
  let turn = -1, lastResult: PrintResult | undefined;
  let stopTimer: NodeJS.Timeout | undefined;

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
    for (let waited = 0; !final && (!current || current.done >= current.uses.length) && waited < 10_000; waited += 20) await new Promise(r => setTimeout(r, 20));
    if (final) return { content: [{ type: 'text' as const, text: '대화가 이미 끝났습니다.' }], isError: true };
    if (!current || current.done >= current.uses.length) return { content: [{ type: 'text' as const, text: '도구 호출의 응답을 찾지 못했습니다.' }], isError: true };
    const at = current;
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
    if (final) text += CLI_FINISH_MESSAGE;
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
  // --include-partial-messages: 응답마다 끝에 오는 message_delta에 출력까지 포함한 정확한 사용량이 있다(result가 없을 때의 합계용).
  const args = [...pre, '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--model', o.model, '--system-prompt', o.system,
    '--mcp-config', JSON.stringify({ mcpServers: { qa: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }), '--strict-mcp-config',
    '--tools', '', '--allowedTools', 'mcp__qa', '--setting-sources', 'project', '--no-session-persistence', ...(o.effort ? ['--effort', o.effort] : [])];
  const child = spawn(cmd, args, { cwd, env: childEnv(process.env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let stderr = '';
  child.stderr.on('data', d => { stderr = (stderr + d).slice(-2000); });
  child.stdin.end(user);

  function finish(stop: AgentResult['stop'], extra: Partial<AgentResult> = {}) {
    if (final) return;
    final = { stop, ...extra };
    // 새 도구를 실행하지 않고 result 사용량이 도착할 때까지 잠시 기다린다.
    // 제출로 끝나면 마지막 답과 result가 5초 안에 오지 않아 토큰이 빠졌다(최종 평가 12/10: 탐색 15개 중 11개 미수집).
    stopTimer = setTimeout(() => child.kill(), CLI_RESULT_GRACE_MS * 6).unref();
  }

  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
      if (!line.trim()) return;
      let ev: any;
      try { ev = JSON.parse(line); } catch { return; }
      if (ev?.type === 'assistant' && ev.message && !final) {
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
      } else if (ev?.type === 'stream_event' && ev.event?.type === 'message_delta' && ev.event.usage && current) {
        // 응답 끝의 최종 사용량(출력 포함)으로 이 턴의 값을 바꾼다. 대화가 끝난 뒤 온 값도 받는다.
        current.usage = { ...current.usage, ...ev.event.usage };
        const t = turns[turns.length - 1];
        if (t?.response) t.response = { ...t.response, usage: current.usage } as Anthropic.Message;
      } else if (ev?.type === 'result') lastResult = ev;
  });

  const code = await new Promise<number | null>(r => child.on('close', r));
  clearTimeout(stopTimer);
  http.close();
  await transport.close().catch(() => {});
  rmSync(cwd, { recursive: true, force: true });
  if (current) messages.push({ role: 'assistant', content: current.content }, ...(current.results.length ? [{ role: 'user' as const, content: current.results }] : []));
  // CLI 자체 비용 추정 대신 실행에서 사용하는 모델 단가표로 환산한다.
  const usage = { usage: subscriptionUsage(o.model, cliTokens(lastResult?.usage) ?? turnUsageSum(turns.map(t => t.response?.usage))) };
  if (final) return { ...final, messages, turns, ...usage };
  // 도구 없이 글로 끝났으면 제출 없이 끝난 것(runAgent의 end_turn과 같다). CLI 오류(로그인 만료·사용 한도 등)는 error로 남긴다.
  if (lastResult && !lastResult.is_error && lastResult.subtype === 'success') return { stop: 'no_submit', messages, turns, ...usage };
  const why = lastResult?.result ?? lastResult?.subtype ?? (stderr.trim().split('\n').at(-1) || `종료 코드 ${code}`);
  return { stop: lastResult?.subtype === 'error_max_turns' ? 'max_turns' : 'error', detail: `claude CLI: ${String(why).slice(0, 300)}`, messages, turns, ...usage };
}
