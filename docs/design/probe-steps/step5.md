# 5단계 지시: `--provider claude-cli`에서 단발 호출(분류·판정·제목·시각 판정 등)도 구독 CLI로

한국어 주석. `qa/`만 고친다. 커밋하지 않는다. 유료 API 호출·외부 사이트 금지(테스트는 가짜 CLI 실행 파일이나 주입한 spawn으로). 로그인한 실제 `claude` CLI를 시험으로 1~2번 부르는 것은 허용(구독 사용량, API 비용 없음). 단 그때 `ANTHROPIC_API_KEY`가 자식 프로세스에 넘어가지 않는지 반드시 확인.

## 배경
- `--provider claude-cli`는 지금 탐색 대화만 `claude` CLI(구독)로 돌린다(`src/claude-cli.ts` `cliConversation`). 분류·판정·재현 분류·시각 판정·제목·관찰 분류·구조 AI 검토는 `src/cli.ts`의 `send`(Anthropic API)로 간다. 남은 API 예산이 적어 이것도 구독으로 돌리고 싶다.
- `Send` 형식: `(req: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>` (`src/agent.ts:5`). 호출처: triage.ts, visual.ts(이미지 포함), headline.ts, structure-ai.ts, explore.ts(classifyObservations) 등 — 직접 grep해서 모두 확인.

## 할 일
1. **`claude-cli.ts`에 `cliSend(): Send`** 를 만든다.
   - `claude -p --input-format stream-json --output-format stream-json`(또는 json) 등 `claude --help`로 확인한 옵션으로, 요청의 system·messages(텍스트, base64 이미지, tool_result 포함)를 그대로 넘긴다. 이미지가 있는 시각 판정도 동작해야 한다.
   - `tools`/`tool_choice`가 있는 요청(구조화 출력)은 CLI의 `--json-schema`나 동등한 방법으로 같은 모양의 응답을 받아 `Anthropic.Message`의 `tool_use` 블록으로 바꿔 돌려준다. 호출처의 파싱 코드는 바꾸지 않는 것이 목표다. 안 되는 호출 유형이 있으면 그 유형만 명확한 오류로 실패시키고 요약에 적는다(조용히 API로 넘기지 않는다).
   - 모델: req.model을 CLI `--model`로(opus/sonnet 등 CLI가 받는 이름으로 매핑). effort·thinking은 CLI가 받는 범위에서만.
   - CLI 내장 도구는 끈다(파일 읽기·셸 등 금지). 빈 임시 폴더에서, `--setting-sources project`(cliConversation과 같은 격리), `childEnv`로 `ANTHROPIC_*`·`CLAUDE_CODE_*` 제거. 동시 호출 수 제한(기존 concurrency 옵션 존중).
   - usage: CLI가 주는 토큰 수가 있으면 넣고, 비용은 API 과금이 아니므로 Budget에 0으로(또는 구독 사용량으로 따로) 기록해 `spentUsd`가 API 실지출만 보이게 한다. calls.json에 provider 표시.
   - 실패(한도·로그인 만료·형식 오류)는 기존 send와 같은 방식으로 throw해 호출처의 기존 오류 처리(미완료로 남김 등)를 탄다.
2. **`cli.ts`**: `--provider claude-cli`이면 `create`를 `cliSend`로. API 키가 없어도 이 provider는 실행되게(키 검사 조건 조정). 다른 provider 동작은 그대로.
3. **README** 구독 CLI 절에 "분류·판정도 구독으로 간다, API 비용 0, 개발용·성능 수치 조건 차이 명시"로 갱신.

## 테스트(무료)
- 가짜 CLI(테스트용 node 스크립트를 실행 파일로 지정할 수 있게 하거나 spawn 주입)로: 텍스트 요청, tool_choice 구조화 요청 → tool_use 블록, 이미지 포함 요청이 CLI 입력에 이미지로 실림, 자식 env에 ANTHROPIC_API_KEY 없음, 실패 시 throw.
- triage·headline 중 하나를 cliSend(가짜 CLI)로 끝까지 돌려 기존 파싱이 그대로 동작함을 확인.
- 실제 로그인 CLI로 짧은 구조화 요청 1회(선택): 성공 여부·소요 시간을 요약에 적는다.

## 완료 확인
`cd qa && npx tsc --noEmit -p . && npm test`. 바꾼 파일, 호출 유형별 지원 여부, 남은 한계를 한국어로 요약.
