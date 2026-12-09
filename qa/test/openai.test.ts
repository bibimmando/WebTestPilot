import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openaiSend, toOpenAI } from '../src/openai.ts';
import { Budget } from '../src/agent.ts';

test('OpenAI 변환: 도구 호출·도구 결과·이미지를 Responses 형식으로 바꾸고, 응답을 Anthropic 모양으로 되돌린다', async () => {
  const req = {
    model: 'gpt-6.2-astra', max_tokens: 1000, system: [{ type: 'text' as const, text: '시스템' }],
    output_config: { effort: 'medium' },
    tools: [{ name: 'snapshot', description: '화면', input_schema: { type: 'object' as const, properties: {} } }],
    messages: [
      { role: 'user' as const, content: '과제' },
      { role: 'assistant' as const, content: [{ type: 'thinking', thinking: '생각', signature: 's' }, { type: 'text' as const, text: '봅니다' }, { type: 'tool_use' as const, id: 'call_1', name: 'snapshot', input: { ref: 'e1' } }] },
      { role: 'user' as const, content: [
        { type: 'tool_result' as const, tool_use_id: 'call_1', is_error: true, content: [{ type: 'text' as const, text: '없음' }, { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png' as const, data: 'AAA' } }] },
        { type: 'text' as const, text: '[진행] 행동 1/10' }] },
    ],
  } as any;
  const body = toOpenAI(req) as any;
  assert.equal(body.instructions, '시스템');
  assert.deepEqual(body.reasoning, { effort: 'medium' });
  assert.equal(body.max_output_tokens, 1000);
  assert.deepEqual(body.input, [
    { role: 'user', content: '과제' },
    { role: 'assistant', content: [{ type: 'output_text', text: '봅니다' }] },
    { type: 'function_call', call_id: 'call_1', name: 'snapshot', arguments: '{"ref":"e1"}' },
    { type: 'function_call_output', call_id: 'call_1', output: '[오류] 없음' },
    { role: 'user', content: [{ type: 'input_image', image_url: 'data:image/png;base64,AAA' }, { type: 'input_text', text: '[진행] 행동 1/10' }] },
  ], 'thinking은 버리고, 도구 결과 안 이미지와 진행 현황은 뒤이은 user 메시지로');
  assert.deepEqual(body.tools[0], { type: 'function', name: 'snapshot', description: '화면', parameters: { type: 'object', properties: {} }, strict: false });

  let url = '';
  const send = openaiSend('k', (async (u: string) => {
    url = u;
    return new Response(JSON.stringify({ id: 'r1', status: 'completed', output: [{ type: 'reasoning' }, { type: 'function_call', call_id: 'call_2', name: 'snapshot', arguments: '{}' }],
      usage: { input_tokens: 1000, output_tokens: 50, input_tokens_details: { cached_tokens: 800 } } }), { status: 200 });
  }) as any);
  const res = await send(req);
  assert.match(url, /\/v1\/responses$/);
  assert.equal(res.model, 'gpt-6.2-astra');
  assert.equal(res.stop_reason, 'tool_use');
  assert.deepEqual(res.content, [{ type: 'tool_use', id: 'call_2', name: 'snapshot', input: {} }]);
  assert.deepEqual(res.usage, { input_tokens: 200, output_tokens: 50, cache_read_input_tokens: 800, cache_creation_input_tokens: 0 });
  // 비용: 새 입력 200×$8 + 캐시 800×$0.4 + 출력 50×$40 (100만 토큰당)
  assert.ok(Math.abs(new Budget(1).charge('gpt-6.2-astra', res.usage) - (200 * 8 + 800 * 0.4 + 50 * 40) / 1e6) < 1e-12);

  const cut = openaiSend('k', (async () => new Response(JSON.stringify({ id: 'r2', status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' },
    output: [{ type: 'message', content: [{ type: 'output_text', text: '잘린 글' }] }], usage: { input_tokens: 10, output_tokens: 10 } }), { status: 200 })) as any);
  assert.equal((await cut(req)).stop_reason, 'max_tokens');
  const fail = openaiSend('k', (async () => new Response('{"error":"rate"}', { status: 429 })) as any);
  await assert.rejects(fail(req), /OpenAI 429/);
});
