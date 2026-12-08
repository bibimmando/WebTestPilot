# 6단계 지시: `--provider codex-cli` (탐색 대화와 단발 호출 모두 Codex 구독 CLI로)

한국어 주석. `qa/`만 고친다. 커밋하지 않는다. 유료 API·외부 사이트 금지. 실제 로그인한 `codex` CLI를 짧게 1~2번 부르는 확인은 허용(구독, API 비용 없음). 주의: 지금 이 작업 폴더에서 `--provider claude-cli` 검증 실행(node 프로세스)이 돌고 있다. `qa/runs/` 아래 실행 폴더는 건드리지 않는다.

## 배경
Claude 구독은 5시간 한도에 걸리면 기다려야 한다. 한도에 걸렸을 때 같은 실행을 Codex(ChatGPT) 구독으로 돌릴 수 있게 한다. `--provider claude-cli`(src/claude-cli.ts)와 같은 구조로 만든다: 탐색 대화는 `cliConversation`, 단발 호출은 `cliSend`. 사이트 지도·계획 검사·실행·대조·보고서는 API 실행과 같다.

## 할 일
1. **`src/codex-cli.ts`**
   - `codexConversation(o: Options): Promise<AgentResult>`: 탐색 도구를 이 프로세스의 로컬 HTTP MCP 서버(127.0.0.1, 대화마다 새 토큰)로 열고 `codex exec`로 대화를 돌린다. claude-cli.ts의 MCP 서버·도구 큐·턴 상한·[진행] 줄(status)·턴 연장·마감 안내를 재사용하거나 같은 방식으로. Codex의 MCP 설정은 `-c mcp_servers.qa.url=...`(HTTP/streamable) 또는 Codex가 지원하는 방식으로 `codex --help`·`codex exec --help`·`codex mcp --help`를 보고 정한다. 비대화형에서 도구 승인이 필요하면 `default_tools_approval_mode='approve'`(README 참고).
   - Codex 내장 셸·파일 도구는 끈다(샌드박스 read-only, 작업 폴더는 빈 임시 폴더, 프로젝트 AGENTS.md를 읽지 않도록 `--skip-git-repo-check`와 빈 폴더). 사용자 `~/.codex/config.toml`의 다른 MCP 서버(notion 등)가 섞이지 않게 한다(가능한 범위에서; 안 되면 요약에 한계로).
   - 턴·도구 호출 기록은 `--json` 이벤트 스트림에서 모아 AgentResult.turns를 API 실행과 비슷한 모양으로 남긴다(보고서·groundNote가 화면 기록을 읽을 수 있도록 tool_result 텍스트 포함).
   - `codexSend(concurrency): Send`: 단발 호출. 텍스트·base64 이미지(`-i` 파일로)·tool_result 이력을 프롬프트로 넘기고, `tool_choice` 구조화 요청은 `--output-schema`로 같은 모양 JSON을 받아 `tool_use` 블록으로 돌려준다. 지원 밖 요청은 명시적 오류(조용히 API로 가지 않음).
   - 모델: 탐색·단발 호출 모두 기본 `gpt-6.2-sol`(CLI 옵션 `--plan-model`/`--triage-model`로 바꿀 수 있게). 추론 강도는 기본값 유지.
   - 자식 env에서 `OPENAI_API_KEY`·`ANTHROPIC_*` 등 API 키를 제거해 구독으로만 가게 한다. 구독 로그인 확인(`codex login status` 등)을 시작 때 한 번.
   - usage/비용: API 비용 $0으로 기록, calls.json에 provider `codex-cli`.
2. **`src/cli.ts`**: `--provider codex-cli` 추가(검증 목록, 모델 기본값, API 키 불필요). claude-cli와 같은 자리에서 분기.
3. **README**: 구독 CLI 절에 codex-cli 추가(개발용, 성능 수치 조건 차이 명시, Claude 한도에 걸렸을 때 대안).

## 테스트(무료)
- 가짜 codex 실행 파일(테스트 fixture)로: 대화가 MCP 도구를 불러 snapshot→add_scenarios→submit_plan까지 가고 계획이 남음, 턴 상한, 구조화 단발 호출 → tool_use, 이미지 전달, 자식 env에 API 키 없음, 실패 시 throw.
- 실제 로그인한 codex로 짧은 구조화 단발 호출 1회와(가능하면) 로컬 fixture 페이지에서 짧은 탐색 대화 1회. 소요 시간·성공 여부를 요약에. 네트워크가 샌드박스로 막히면 그 사실만 적는다(오케스트레이터가 밖에서 다시 확인).

## 완료 확인
`cd qa && npx tsc --noEmit -p . && node --test --test-concurrency=3 test/*.test.ts`. 바꾼 파일, 지원 범위, 남은 한계를 한국어로 요약.
