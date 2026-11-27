// OpenAI 모델로 같은 대화를 돌리는 변환기. 에이전트 루프(agent.ts runAgent)는 Anthropic 메시지 형식을 쓰므로,
// 요청을 OpenAI Responses API 형식으로 바꿔 보내고 응답을 Anthropic Message 모양으로 되돌린다(의존성 없이 fetch).
// Chat Completions는 GPT-6.2에서 도구와 reasoning_effort를 함께 쓸 수 없어 Responses API를 쓴다(2026-11-18 실측 400).
// 계획·판정 계약(도구·검증)은 그대로라 모델만 바꿔 비교할 수 있다.
import type Anthropic from '@anthropic-ai/sdk';
import type { Send } from './agent.ts';

type Part = { type: 'input_text'; text: string } | { type: 'input_image'; image_url: string } | { type: 'output_text'; text: string };
type Item =
  | { role: 'user' | 'assistant'; content: string | Part[] }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string };

const text = (c: unknown): string => typeof c === 'string' ? c
  : Array.isArray(c) ? c.flatMap(b => b?.type === 'text' ? [b.text] : []).join('\n') : '';
const dataUrl = (s: { type: string; media_type?: string; data?: string }) => s.type === 'base64' ? `data:${s.media_type};base64,${s.data}` : undefined;

/** Anthropic 요청 → OpenAI Responses 요청 본문 */
export function toOpenAI(req: Anthropic.MessageCreateParamsNonStreaming): Record<string, unknown> {
  const input: Item[] = [];
  for (const m of req.messages) {
    if (typeof m.content === 'string') { input.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }); continue; }
    if (m.role === 'assistant') {
      // thinking 블록은 Anthropic 전용이라 버린다.
      const said = text(m.content);
      if (said) input.push({ role: 'assistant', content: [{ type: 'output_text', text: said }] });
      for (const b of m.content) if (b.type === 'tool_use') input.push({ type: 'function_call', call_id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) });
      continue;
    }
    // 사용자 차례: 도구 결과는 function_call_output으로, 도구 결과 안 이미지와 나머지 글자·이미지는 뒤이은 user 메시지로 보낸다.
    const extra: Part[] = [];
    for (const b of m.content) {
      if (b.type === 'tool_result') {
        const parts = typeof b.content === 'string' ? [{ type: 'text' as const, text: b.content }] : (b.content ?? []);
        input.push({ type: 'function_call_output', call_id: b.tool_use_id, output: `${b.is_error ? '[오류] ' : ''}${parts.flatMap(p => p.type === 'text' ? [p.text] : []).join('\n')}` });
        for (const p of parts) if (p.type === 'image') { const u = dataUrl(p.source as never); if (u) extra.push({ type: 'input_image', image_url: u }); }
      } else if (b.type === 'text') extra.push({ type: 'input_text', text: b.text });
      else if (b.type === 'image') { const u = dataUrl(b.source as never); if (u) extra.push({ type: 'input_image', image_url: u }); }
    }
    if (extra.length) input.push({ role: 'user', content: extra });
  }
  const effort = (req as { output_config?: { effort?: string } }).output_config?.effort;
  const instructions = text(req.system);
  return {
    model: req.model, input, max_output_tokens: req.max_tokens, store: false,
    ...(instructions ? { instructions } : {}),
    ...(effort ? { reasoning: { effort } } : {}),
    // strict는 쓰지 않는다(선택 속성이 있는 도구를 strict가 거부한다). 형식은 하네스 검증이 본다.
    ...(req.tools?.length ? { tools: req.tools.map(t => ({ type: 'function', name: (t as Anthropic.Tool).name, description: (t as Anthropic.Tool).description ?? '', parameters: (t as Anthropic.Tool).input_schema, strict: false })) } : {}),
  };
}

type ResponsesResult = { id: string; status: string; incomplete_details?: { reason?: string } | null;
  output: ({ type: 'message'; content: { type: string; text?: string; refusal?: string }[] } | { type: 'function_call'; call_id: string; name: string; arguments: string } | { type: string })[];
  usage?: { input_tokens: number; output_tokens: number; input_tokens_details?: { cached_tokens?: number } } };

/** OpenAI 응답 → Anthropic Message. 모델 이름은 요청 이름을 그대로 쓴다(OpenAI는 날짜 붙은 이름을 돌려줘 루프의 모델 확인이 실패한다). */
export function fromOpenAI(res: ResponsesResult, model: string): Anthropic.Message {
  const content: Anthropic.ContentBlock[] = [];
  let refused = false;
  for (const o of res.output) {
    if (o.type === 'message') for (const c of (o as Extract<ResponsesResult['output'][number], { type: 'message' }>).content) {
      if (c.type === 'output_text' && c.text) content.push({ type: 'text', text: c.text, citations: null } as Anthropic.TextBlock);
      if (c.type === 'refusal') refused = true;
    }
    if (o.type === 'function_call') {
      const f = o as Extract<ResponsesResult['output'][number], { type: 'function_call' }>;
      let input: unknown = {};
      try { input = JSON.parse(f.arguments || '{}'); } catch { input = { _unparsed: f.arguments }; }
      content.push({ type: 'tool_use', id: f.call_id, name: f.name, input } as Anthropic.ToolUseBlock);
    }
  }
  const cached = res.usage?.input_tokens_details?.cached_tokens ?? 0;
  const stop = refused ? 'refusal' : content.some(b => b.type === 'tool_use') ? 'tool_use'
    : res.status === 'incomplete' ? (res.incomplete_details?.reason === 'max_output_tokens' ? 'max_tokens' : 'refusal') : 'end_turn';
  return { id: res.id, type: 'message', role: 'assistant', model, content, stop_reason: stop, stop_sequence: null,
    usage: { input_tokens: (res.usage?.input_tokens ?? 0) - cached, output_tokens: res.usage?.output_tokens ?? 0, cache_read_input_tokens: cached, cache_creation_input_tokens: 0 } } as unknown as Anthropic.Message;
}

/** OpenAI로 보내는 Send. 실패는 상태 코드와 본문을 담아 던진다(agent.ts가 429·5xx를 일시 오류로 다시 보낸다). */
export function openaiSend(apiKey: string, fetcher: typeof fetch = fetch): Send {
  return async req => {
    const r = await fetcher('https://api.openai.com/v1/responses', { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` }, body: JSON.stringify(toOpenAI(req)) });
    if (!r.ok) throw new Error(`OpenAI ${r.status}: ${(await r.text()).replace(/\s+/g, ' ').slice(0, 400)}`);
    return fromOpenAI(await r.json() as ResponsesResult, req.model);
  };
}
