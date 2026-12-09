// node scripts/replay-observation-links.ts <실행 폴더>
// 저장된 도구 입력·응답으로 당시 받아 둔 검사와 pin을 복원한다. 브라우저와 모델은 열지 않는다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { autoFix, combineDraft, observationLinkError, type Draft, type Observation, type Pinned, type Plan } from '../src/plan.ts';

type Call = { type: 'tool_use'; id: string; name: string; input: unknown };
type Result = { type: 'tool_result'; tool_use_id: string; content: string | { type: string; text?: string }[]; is_error?: boolean };
type Message = { content: string | (Call | Result | { type: 'text'; text: string })[] };
type SavedTurn = { request: { messages: Message[] }; response?: { content: Message['content'] } };
type Saved = {
  turns: SavedTurn[]; observations: Observation[];
  conversations: { conversationId?: string; url: string; turns: number; confirm?: number; planned: boolean }[];
};

const blocks = (content?: Message['content']) => Array.isArray(content) ? content : [];
const textOf = (content?: Message['content'] | Result['content']) => typeof content === 'string' ? content :
  (content ?? []).flatMap(b => 'text' in b && b.text ? [b.text] : []).join('\n');
const starts = new Set(['click', 'fill', 'select', 'press', 'navigate', 'restart', 'viewport']);
const indent = (line: string) => line.length - line.trimStart().length;
const firstLine = (text: string) => text.split('\n').find(line => line.trim()) ?? '';
const tableCell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

function rememberScreen(text: string, samples: Map<string, string>) {
  const lines = text.split('\n');
  for (const [i, line] of lines.entries()) {
    const ref = /^\s*- .+? \[ref=([^\]]+)\]/.exec(line)?.[1];
    if (!ref) continue;
    let end = i + 1;
    while (end < lines.length && /^\s*- /.test(lines[end]) && indent(lines[end]) > indent(line)) end++;
    samples.set(ref, lines.slice(i, end).join('\n'));
  }
}

function replay(dir: string) {
  const saved: Saved = JSON.parse(readFileSync(join(dir, 'explore.json'), 'utf8'));
  const finalPlan: Plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
  const observations = new Map(saved.observations.map(o => [o.observationId, o]));
  const originalScenarios = new Set<string>();
  const rows: string[][] = [];
  let cursor = 0, linked = 0, calls = 0, confirmationCalls = 0, confirmationLinks = 0;

  for (const conversation of saved.conversations) {
    const turns = saved.turns.slice(cursor, cursor += conversation.turns);
    if (!turns.length) continue;
    const prompt = textOf(turns[0].request.messages[0]?.content);
    const inScope = new Set<string>();
    for (const line of prompt.split('\n').filter(l => l.startsWith('- {"observationId":'))) {
      const original: { observationId: string } = JSON.parse(line.slice(2));
      inScope.add(original.observationId);
    }
    const pinned = new Map<string, Pinned>();
    const samples = new Map<string, string>();
    let accepted: Draft = { scenarios: [], unplanned: [] };
    let url = conversation.url;
    let viewport: Pinned['viewport'];
    for (const [i, turn] of turns.entries()) {
      const results = new Map(blocks(turns[i + 1]?.request.messages.at(-1)?.content)
        .flatMap(b => b.type === 'tool_result' ? [[b.tool_use_id, b] as const] : []));
      for (const b of blocks(turn.response?.content)) {
        if (b.type !== 'tool_use') continue;
        const result = results.get(b.id);
        const response = textOf(result?.content);
        if (starts.has(b.name) && result && !result.is_error) {
          url = firstLine(response).match(/현재 URL: (\S+)/)?.[1] ?? url;
          if (b.name === 'viewport') viewport = (b.input as { size: Pinned['viewport'] }).size;
          samples.clear();
        }
        if (b.name === 'pin' && result && !result.is_error) {
          const match = /^(T\d+) = (\{.*\})$/.exec(firstLine(response));
          if (match) {
            const { ref, group } = b.input as { ref: string; group: boolean };
            pinned.set(match[1], { target: JSON.parse(match[2]), group, url, viewport, sample: samples.get(ref) });
          }
        }
        if (!result?.is_error && (starts.has(b.name) || b.name === 'snapshot')) rememberScreen(response, samples);
        if (b.name === 'report_issue' && !conversation.confirm && result && !result.is_error) {
          const id = firstLine(response).match(/관찰 ID: (O-[\da-f-]+)/)?.[1];
          if (id) inScope.add(id);
        }
        if (b.name === 'add_scenarios' || b.name === 'submit_plan') {
          const { withdraw, ...input } = b.input as Draft & { withdraw?: string[] };
          const happy = response.match(/받아 두었습니다: ([^\n(]*)/) ?? response.match(/계획을 통과해 받아 두었습니다\(시나리오 ([^)]*)\)/);
          const partial = response.match(/오류 없는 시나리오는 받아 두었습니다: ([^\n(]*)/);
          if (happy || partial || (!result && b.name === 'submit_plan' && conversation.planned)) {
            const draft = combineDraft(accepted, { ...input, unplanned: input.unplanned ?? [] }, withdraw);
            autoFix(draft, pinned);
            if (partial) {
              const kept = new Set(partial[1].match(/S\d+/g));
              draft.scenarios = draft.scenarios.filter(s => kept.has(s.id));
            }
            accepted = draft;
          }
        }
        if (b.name !== 'link_observation') continue;
        calls++;
        if (conversation.confirm) confirmationCalls++;
        const { observationId, checkId, measurement } = b.input as { observationId: string; checkId: string; measurement: string };
        const observation = observations.get(observationId);
        const containsCheck = (s: Plan['scenarios'][number]) => s.checks.some(c => c.id === checkId);
        const previous = conversation.confirm && finalPlan.scenarios.find(s => originalScenarios.has(s.id) && containsCheck(s));
        const scenario = previous || accepted.scenarios.find(containsCheck);
        const check = scenario?.checks.find(c => c.id === checkId);
        const targets = previous ? finalPlan.targets : Object.fromEntries(pinned);
        const login = scenario?.auth === 'anon' ? 'anonymous' :
          saved.observations.find(o => o.occurrence?.conversationId === conversation.conversationId)?.occurrence?.login ??
          observation?.occurrence?.login;
        const error = !inScope.has(observationId) ? 'a (관찰 출처) 이번 대화에 배정된 원관찰 ID를 쓰세요.'
          : !observation ? 'a (관찰 출처) 원관찰이 저장되지 않아 재판정 불가.'
          : !measurement?.trim() ? 'd (기대 근거) 비교 방법 설명이 비어 있음.'
          : !scenario || !check || !login ? 'e (검사 유형) 받아 둔 검사 또는 로그인 모드를 복원하지 못해 재판정 불가.'
          : observationLinkError(observation, scenario, check, targets, login);
        if (!error) {
          linked++;
          if (conversation.confirm) confirmationLinks++;
        }
        rows.push([conversation.conversationId ?? '?', conversation.confirm ? '확인' : '탐색', String(i + 1), checkId,
          observation?.note ?? observationId, firstLine(response) || '저장된 응답 없음',
          error?.includes('재판정 불가') ? '재판정 불가' : error ? '거부' : '연결 가능', error ?? '—']);
      }
    }
    if (!conversation.confirm && conversation.planned) for (const s of accepted.scenarios) originalScenarios.add(s.id);
  }
  console.log(`저장 호출 ${calls}건 중 ${linked}건 연결 가능. 확인 대화 ${confirmationCalls}건 중 ${confirmationLinks}건 연결 가능.`);
  console.log('실제 페이지에서의 locator 별칭 확인과 검사 실행·재현은 이 재판정에 포함하지 않았다.\n');
  console.log('| 대화 | 단계 | 턴 | 검사 | 관찰 | 이전 결과 | 새 결과 | 막힌 조건·사유 |');
  console.log('|---|---|---:|---|---|---|---|---|');
  for (const row of rows) console.log(`| ${row.map(tableCell).join(' | ')} |`);
}

const dir = process.argv[2];
if (!dir) throw new Error('사용법 node scripts/replay-observation-links.ts <실행 폴더>');
replay(dir);
