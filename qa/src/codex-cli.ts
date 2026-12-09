// 개발용 Codex 구독 경로. 탐색 도구는 로컬 MCP로 열고 단발 호출은 기존 Send 계약에 맞춘다.
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual, promisify } from 'node:util';
import type Anthropic from '@anthropic-ai/sdk';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { JsonSchemaType } from '@modelcontextprotocol/sdk/validation';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { CLI_FINISH_MESSAGE, CLI_RESULT_GRACE_MS, cliTokens, subscriptionUsage, turnNotes,
  type AgentResult, type runAgent, type Send, type ToolOutcome } from './agent.ts';

type Options = Parameters<typeof runAgent>[0];
type Request = Parameters<Send>[0];
type CodexItem = { id: string; type: string; text?: string; server?: string; tool?: string; arguments?: unknown };
type CodexEvent = { type: string; item?: CodexItem; usage?: unknown; error?: { message?: string }; message?: string };
const TOKEN_ENV = 'QA_CODEX_MCP_TOKEN';
const AUTH = ['-c', "forced_login_method='chatgpt'", '-c', "cli_auth_credentials_store='auto'"];

function binary(): [cmd: string, ...prefix: string[]] {
  const override = process.env.QA_CODEX_BIN;
  if (override) return /\.(m?[jt]s)$/.test(override) ? [process.execPath, resolve(override)] : [/[\\/]/.test(override) ? resolve(override) : override];
  if (process.platform === 'win32') {
    // npm의 .cmd 래퍼를 거치지 않아 상한에 닿았을 때 실제 CLI를 종료할 수 있다.
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const target = arch === 'arm64' ? 'aarch64' : 'x86_64';
    const roots = [join(process.env.APPDATA ?? '', 'npm'), ...(process.env.PATH ?? '').split(delimiter)];
    for (const root of roots.filter(Boolean)) {
      const exe = join(root, 'node_modules', '@openai', 'codex', 'node_modules', `@openai/codex-win32-${arch}`,
        'vendor', `${target}-pc-windows-msvc`, 'bin', 'codex.exe');
      if (existsSync(exe)) return [exe];
    }
    return ['codex.exe'];
  }
  return ['codex'];
}

function childEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(OPENAI_|ANTHROPIC_|AZURE_OPENAI_|CHATGPT_|CODEX_API_KEY$|CODEX_ACCESS_TOKEN$|CODEX_THREAD_ID$|CODEX_INTERNAL_ORIGINATOR_OVERRIDE$|QA_CODEX_MCP_TOKEN$)/i.test(key)));
}

/** API 키 로그인도 status는 성공할 수 있으므로 ChatGPT 방식인지 확인한다. */
export async function confirmCodexSubscription(): Promise<void> {
  const cwd = mkdtempSync(join(tmpdir(), 'qa-codex-auth-'));
  try {
    const [cmd, ...prefix] = binary();
    const { stdout, stderr } = await promisify(execFile)(cmd, [...prefix, ...AUTH, 'login', 'status'],
      { cwd, env: childEnv(), windowsHide: true, timeout: 15_000 });
    if ([stdout, stderr].some(output => /^Logged in using ChatGPT[\t ]*\r?$/m.test(output))) return;
  } catch { /* 인증 출력에 포함될 수 있는 계정 정보는 남기지 않는다. */ }
  finally { rmSync(cwd, { recursive: true, force: true }); }
  throw new Error('codex CLI: ChatGPT 구독 로그인을 확인할 수 없습니다. codex login status로 확인하세요.');
}

type Execution = { usage?: Anthropic.Usage; text?: string; error?: string };

async function execCodex(o: { cwd: string; model: string; prompt: string; images: string[]; schema?: string;
  mcp?: { url: string; token: string }; onEvent?: (event: CodexEvent) => void; onStart?: (stop: () => void) => void }): Promise<Execution> {
  const [cmd, ...prefix] = binary();
  const disabled = ['shell_tool', 'unified_exec', 'view_image', 'apps', 'plugins', 'hooks',
    'multi_agent', 'browser_use', 'in_app_browser', 'computer_use', 'image_generation', 'skill_mcp_dependency_install'];
  const servers = o.mcp ? `{ qa = { url = ${JSON.stringify(o.mcp.url)}, bearer_token_env_var = "${TOKEN_ENV}", default_tools_approval_mode = "approve", required = true } }` : '{}';
  const args = [...prefix, 'exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
    '-s', 'read-only', '-c', "approval_policy='never'", '-m', o.model, ...AUTH, '-c', "model_provider='openai'", '-c', "web_search='disabled'",
    '-c', 'project_doc_max_bytes=0', '-c', `mcp_servers=${servers}`, ...disabled.flatMap(key => ['--disable', key]),
    '--enable', 'skip_host_skill_discovery', ...(o.schema ? ['--output-schema', o.schema] : []), ...o.images.flatMap(path => ['-i', path]), '-'];
  const env = childEnv();
  if (o.mcp) {
    env[TOKEN_ENV] = o.mcp.token;
    const noProxy = Object.keys(env).find(key => key.toUpperCase() === 'NO_PROXY');
    env[noProxy ?? 'NO_PROXY'] = [noProxy && env[noProxy], '127.0.0.1'].filter(Boolean).join(',');
  }
  const child = spawn(cmd, args, { cwd: o.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  o.onStart?.(() => { child.kill(); });
  let stderr = '', failure: string | undefined, lastError: string | undefined, malformed = false, completed = false;
  const result: Execution = {};
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on('line', line => {
    if (!line.trim()) return;
    let event: CodexEvent;
    try { event = JSON.parse(line); } catch { malformed = true; return; }
    if (!event || typeof event.type !== 'string') { malformed = true; return; }
    if (event.type === 'turn.completed') { result.usage = usage(event.usage); completed = true; }
    if (event.type === 'turn.failed') failure = event.error?.message ?? 'Codex 턴 실패';
    if (event.type === 'error') lastError = event.message;
    if (event.type === 'item.completed' && event.item?.type === 'agent_message') result.text = event.item.text;
    o.onEvent?.(event);
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
  child.on('error', e => { failure = e.message; });
  child.stdin.on('error', e => { lastError ??= e.message; });
  child.stdin.end(o.prompt, 'utf8');
  const code = await new Promise<number | null>(resolve => child.once('close', resolve));
  if (code !== 0 || failure || malformed || !completed) {
    result.error = (failure || lastError || stderr.trim().split(/\r?\n/).at(-1)
      || (malformed ? '올바른 JSONL이 아닙니다.' : `완료 이벤트 없음(종료 코드 ${code})`)).slice(0, 400);
  }
  return result;
}

function usage(raw: unknown): Anthropic.Usage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { input_tokens, cached_input_tokens, output_tokens } = raw as Record<string, unknown>;
  const tokens = cliTokens({ input_tokens, output_tokens, cache_read_input_tokens: cached_input_tokens });
  const cached = tokens?.cache_read_input_tokens ?? 0;
  // Codex의 입력 사용량에는 캐시에서 읽은 토큰이 포함된다.
  if (tokens && cached <= tokens.input_tokens) return { ...tokens, input_tokens: tokens.input_tokens - cached };
}

function message(model: string, content: Anthropic.ContentBlock[], id: string = randomUUID(), tokens?: Anthropic.Usage): Anthropic.Message {
  return { id, model, content, role: 'assistant', type: 'message', usage: tokens ?? cliTokens({ input_tokens: 0, output_tokens: 0 })!,
    stop_reason: content.some(block => block.type === 'tool_use') ? 'tool_use' : 'end_turn',
    stop_sequence: null, stop_details: null, container: null, diagnostics: null };
}

function promptFiles(cwd: string) {
  const images: string[] = [];
  function blocks(content: Anthropic.MessageParam['content'] | NonNullable<Anthropic.ToolResultBlockParam['content']>): unknown {
    if (typeof content === 'string') return content;
    return content.map(block => {
      switch (block.type) {
        case 'text': return { type: 'text', text: block.text };
        case 'tool_use': return { type: block.type, id: block.id, name: block.name, input: block.input };
        case 'tool_result': return { type: block.type, tool_use_id: block.tool_use_id, is_error: block.is_error,
          content: block.content === undefined ? undefined : blocks(block.content) };
        case 'image': {
          if (block.source.type !== 'base64') throw new Error('codex CLI: base64 이미지만 지원합니다.');
          const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[block.source.media_type];
          if (!ext || !block.source.data) throw new Error('codex CLI: 지원하지 않는 base64 이미지입니다.');
          const file = `image-${images.length + 1}.${ext}`;
          writeFileSync(join(cwd, file), Buffer.from(block.source.data, 'base64'));
          images.push(file);
          return { type: 'image', attachment: file };
        }
        default: throw new Error(`codex CLI: 지원하지 않는 입력 블록 ${block.type}`);
      }
    });
  }
  return { images, blocks };
}

function submissionTool(req: Request): Anthropic.Tool | undefined {
  const choice = req.tool_choice;
  if (choice?.type === 'none') return undefined;
  const tools = req.tools ?? [];
  if (!tools.length && (!choice || choice.type === 'auto')) return undefined;
  const selected = choice?.type === 'tool' ? tools.find(tool => 'name' in tool && tool.name === choice.name) : tools.length === 1 ? tools[0] : undefined;
  if (!selected || !('input_schema' in selected)) throw new Error('codex CLI: 제출 도구 하나 또는 이름으로 지정한 제출 도구가 필요합니다.');
  return selected;
}

/** 출력 스키마에서는 속성이 모두 필수다. 선택 속성은 null로 받아 원래 제출 형식에서 뺀다. */
function outputSchema(schema: JsonSchemaType): JsonSchemaType {
  if (schema.type === 'object' || schema.properties) {
    if (schema.additionalProperties) throw new Error('codex CLI: 제출 도구에서 임의 속성은 지원하지 않습니다.');
    const properties = Object.entries(schema.properties ?? {}).map(([name, field]) => {
      if (typeof field === 'boolean') throw new Error('codex CLI: 불리언 속성 스키마는 지원하지 않습니다.');
      const value = outputSchema(field);
      return [name, schema.required?.includes(name) ? value : { anyOf: [value, { type: 'null' }] }] as const;
    });
    return { ...schema, properties: Object.fromEntries(properties), required: properties.map(([name]) => name), additionalProperties: false };
  }
  if (schema.items && typeof schema.items === 'object') return { ...schema, items: outputSchema(schema.items) };
  if (!schema.type && schema.enum?.every(value => typeof value === 'string')) return { ...schema, type: 'string' };
  return schema;
}

function restoreOutput(schema: JsonSchemaType, input: unknown): unknown {
  if (Array.isArray(input) && schema.items && typeof schema.items === 'object') {
    const item = schema.items;
    return input.map(value => restoreOutput(item, value));
  }
  if (!input || typeof input !== 'object' || !schema.properties) return input;
  return Object.fromEntries(Object.entries(input).flatMap(([name, value]) => {
    if (value === null && !schema.required?.includes(name)) return [];
    const field = schema.properties?.[name];
    return [[name, field && typeof field === 'object' ? restoreOutput(field, value) : value]];
  }));
}

/** 단발 CLI 프로세스는 요청 순서대로 동시 실행 수를 제한한다. */
export function codexSend(concurrency = 1): Send {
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

async function sendOnce(req: Request): Promise<Anthropic.Message> {
  const supported = new Set(['model', 'max_tokens', 'messages', 'system', 'tools', 'tool_choice', 'output_config', 'cache_control', 'stream']);
  const unsupported = Object.entries(req).find(([key, value]) => value !== undefined && !supported.has(key));
  if (unsupported || req.output_config?.format || req.stream) {
    throw new Error(`codex CLI: 지원하지 않는 요청 옵션 ${unsupported?.[0] ?? (req.stream ? 'stream' : 'output_config.format')}`);
  }
  const tool = submissionTool(req);
  if (req.messages.at(-1)?.role !== 'user') throw new Error('codex CLI: 마지막 user 메시지가 필요합니다.');
  const cwd = mkdtempSync(join(tmpdir(), 'qa-codex-send-'));
  try {
    const { images, blocks } = promptFiles(cwd);
    const system = typeof req.system === 'string' ? req.system : req.system?.map(block => block.text).join('\n');
    const history = req.messages.map(m => ({ role: m.role, content: blocks(m.content) }));
    const instruction = tool ? `${tool.name} 제출 지침(${tool.description ?? ''})에 따라 출력 스키마의 JSON 객체로 응답하세요.` : undefined;
    const schema = tool ? outputSchema(tool.input_schema as JsonSchemaType) : undefined;
    const schemaPath = schema ? join(cwd, 'output-schema.json') : undefined;
    if (schemaPath) writeFileSync(schemaPath, JSON.stringify(schema));
    const run = await execCodex({ cwd, model: req.model, images, schema: schemaPath,
      prompt: [system, `대화 기록:\n${JSON.stringify(history, null, 2)}`, instruction].filter(Boolean).join('\n\n') });
    if (run.error) throw new Error(`codex CLI: ${run.error}`);
    if (!run.text) throw new Error('codex CLI: 응답이 없습니다.');
    if (!tool || !schema) return message(req.model, [{ type: 'text', text: run.text, citations: null }], undefined, run.usage);
    let input: unknown;
    try { input = JSON.parse(run.text); } catch { throw new Error('codex CLI: 구조화 출력이 올바른 JSON이 아닙니다.'); }
    const checked = new AjvJsonSchemaValidator().getValidator(schema)(input);
    if (!checked.valid) throw new Error(`codex CLI: 구조화 출력이 스키마와 일치하지 않습니다. ${checked.errorMessage}`);
    input = restoreOutput(tool.input_schema as JsonSchemaType, input);
    return message(req.model, [{ type: 'tool_use', name: tool.name, id: `toolu_${randomUUID()}`, input, caller: { type: 'direct' } }], undefined, run.usage);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

/** Codex JSONL은 exec 전체에 외부 턴 하나를 표시한다. 탐색의 행동 예산은 실제 MCP 호출마다 센다. */
export async function codexConversation(o: Options): Promise<AgentResult> {
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: o.user }];
  const turns: AgentResult['turns'] = [];
  const end = (stop: AgentResult['stop'], extra: Partial<AgentResult> = {}): AgentResult => ({ stop, messages, turns, usage: null, ...extra });
  if (o.maxTurns <= 0) return end('max_turns');
  const state = { maxTurns: o.maxTurns, extended: false };
  const byName = new Map(o.tools.map(tool => [tool.def.name, tool]));
  const token = randomUUID();
  const server = new Server({ name: 'webtestpilot-qa', version: '0.1.0' }, { capabilities: { tools: {} } });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID });
  const cwd = mkdtempSync(join(tmpdir(), 'qa-codex-explore-'));
  const recorded: { response: Anthropic.Message; use: Anthropic.ToolUseBlock }[] = [];
  const items = new Map<string, CodexItem>();
  let final: Pick<AgentResult, 'stop' | 'detail' | 'result'> | undefined;
  let finished = false, queue: Promise<unknown> = Promise.resolve();
  let stopChild: (() => void) | undefined, stopTimer: NodeJS.Timeout | undefined;
  let text: Anthropic.TextBlock[] = [];
  const append = (content: Anthropic.ContentBlock[]) => {
    const response = message(o.model, content);
    turns.push({ request: { model: o.model, max_tokens: 0, messages: [...messages] }, response, reserved: 0, cost: 0 });
    messages.push({ role: 'assistant', content });
    return response;
  };

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: o.tools.map(({ def }) => ({
    name: def.name, description: def.description, inputSchema: def.input_schema,
  })) }));
  server.setRequestHandler(CallToolRequestSchema, req => {
    const next = queue.then(async () => {
      if (final || finished) return { content: [{ type: 'text', text: '대화가 이미 끝났습니다.' }], isError: true };
      const name = req.params.name;
      const input = req.params.arguments ?? {};
      const tool = byName.get(name);
      if (!tool) return { content: [{ type: 'text', text: `알 수 없는 도구: ${name}` }], isError: true };
      const i = turns.length;
      const use: Anthropic.ToolUseBlock = { type: 'tool_use', id: `toolu_${randomUUID()}`, name, input, caller: { type: 'direct' } };
      recorded.push({ response: append([...text, use]), use });
      text = [];
      let outcome: ToolOutcome;
      try { outcome = await tool.run(input, { turnsLeft: state.maxTurns - i - 1, maxTurns: state.maxTurns }); }
      catch (e) { outcome = { text: `도구 오류: ${(e as Error).message.split('\n')[0]}`, isError: true }; }
      let output = outcome.text;
      if (outcome.done !== undefined) final = { stop: 'done', result: outcome.done };
      else if (outcome.stall) final = { stop: 'stalled', detail: outcome.stall };
      else {
        const notes = turnNotes(o, i, state);
        if (notes.length) output += `\n\n${notes.join('\n')}`;
        if (i + 1 >= state.maxTurns) final = { stop: 'max_turns' };
      }
      if (final) {
        output += CLI_FINISH_MESSAGE;
        // 브라우저 도구는 즉시 닫고 최종 turn.completed만 잠시 기다린다.
        stopTimer = setTimeout(() => stopChild?.(), CLI_RESULT_GRACE_MS).unref();
      }
      // 보고서에서 도구 이름과 화면 본문을 연결할 수 있게 실제 결과를 기록한다.
      messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: use.id, content: output, ...(outcome.isError ? { is_error: true } : {}) }] });
      return { content: [{ type: 'text' as const, text: output }, ...(outcome.image ? [{ type: 'image' as const, data: outcome.image, mimeType: 'image/png' }] : [])],
        isError: outcome.isError ?? false };
    });
    queue = next.catch(() => {});
    return next;
  });

  const http = createServer(async (req, res) => {
    if (req.url !== '/mcp') { res.writeHead(404).end(); return; }
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
    try {
      let body: unknown;
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        if (chunks.length) body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      }
      await transport.handleRequest(req, res, body);
    } catch { if (!res.headersSent) res.writeHead(400); res.end(); }
  });
  try {
    const { images, blocks } = promptFiles(cwd);
    const task = typeof o.user === 'string' ? o.user : JSON.stringify(blocks(o.user), null, 2);
    await server.connect(transport);
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(0, '127.0.0.1', resolve);
    });
    const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
    const run = await execCodex({ cwd, model: o.model, prompt: `${o.system}\n\nQA 과제:\n${task}`, images, mcp: { url, token },
      onStart: stop => { stopChild = stop; }, onEvent: event => {
        const item = event.item;
        if (!item) return;
        if (item.type === 'mcp_tool_call' && item.server === 'qa') items.set(item.id, item);
        if (event.type === 'item.completed' && item.type === 'agent_message' && item.text) text.push({ type: 'text', text: item.text, citations: null });
      } });
    finished = true;
    await queue;
    // stdout과 HTTP의 순서는 달라질 수 있다. 입력이 유일하게 맞을 때만 CLI 항목 ID로 연결한다.
    for (const { response, use } of recorded) {
      const matches = [...items.values()].filter(item => item.tool === use.name && isDeepStrictEqual(item.arguments ?? {}, use.input));
      if (matches.length === 1 && recorded.filter(other => other.use.name === use.name && isDeepStrictEqual(other.use.input, use.input)).length === 1) {
        response.id = matches[0].id;
      }
    }
    if (!final && text.length && turns.length < state.maxTurns) append(text);
    const tokens = { usage: subscriptionUsage(o.model, run.usage) };
    if (final) return end(final.stop, { ...final, ...tokens });
    return run.error ? end('error', { detail: `codex CLI: ${run.error}`, ...tokens }) : end('no_submit', tokens);
  } catch (e) { return end('error', { detail: `codex CLI: ${(e as Error).message}` }); }
  finally {
    clearTimeout(stopTimer);
    await transport.close();
    if (http.listening) {
      const closed = new Promise<void>(resolve => http.close(() => resolve()));
      http.closeAllConnections();
      await closed;
    }
    rmSync(cwd, { recursive: true, force: true });
  }
}
