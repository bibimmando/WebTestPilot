# WebTestPilot v2 (`qa/`)

URL만 주면 사이트를 스스로 탐색해 기능을 찾고, 검사 계획을 세워 실행한 뒤 결함 후보를 판정하고 보고서(JSON·PDF)를 만드는 QA 도구다. 요구사항은 선택 입력이다(주면 그 검사를 먼저 하고 나머지도 탐색한다).

- 설계: [docs/design/V2_ARCHITECTURE.md](../docs/design/V2_ARCHITECTURE.md)
- 작업 기록: [docs/HANDOFF.md](../docs/HANDOFF.md)

## 흐름

```
사이트 지도(같은 origin 링크 수집, 페이지 종류로 묶기)
 → (쓰기 허용 + 초기화 등록이면 탐색 전 초기화)
 → 페이지 종류마다 AI 탐색·계획(Opus, 할 일이 남으면 턴 한 번 연장)
 → 관찰 분류(Sonnet 1회) → 버그 후보 관찰이 있는 종류마다 짧은 확인 대화(Opus)
 → 모든 페이지 종류에 기본 화면 판정(데스크톱 첫 화면) 추가 → plan.json 고정
 → 결정적 실행(Playwright Test, AI 없음) → 기록(ledger) 대조
 → 1차 분류(코드) → 애매한 실패만 AI 분류(Sonnet) → 결함 후보 1회 재실행
 → 시스템 판정(버그 확신 높음·중간 / 판단 보류 / 미완료 / 버그 아님)
 → report.json · report.html · report.pdf
```

- AI는 탐색·계획과 애매한 실패의 분류에만 쓴다. 실행·대조·재현·판정·보고서는 코드가 한다.
- 기대값은 계획을 낼 때 고정한다. 탐색 때 본 값을 그대로 정답으로 쓰지 못하게 계약이 막는다.
- 쓰기 요청(POST 등)과 허용 origin 밖 요청은 기본으로 막는다.

## 설치

Node.js 24 이상이 필요하다(`.ts`를 빌드 없이 바로 실행한다). Playwright는 저장소 루트에, 나머지 의존성은 `qa/`에 설치한다. 같은 버전으로 맞추려면 `npm ci`(잠금 파일 그대로)를 쓴다.

```powershell
npm ci                            # 저장소 루트: @playwright/test 1.64.0
npx playwright install chromium   # 처음 한 번
cd qa
npm ci
```

같은 조건(코드·모델·옵션·대상 사이트 상태)이어도 모델 응답이 매번 달라 탐색 경로와 발견이 실행마다 달라진다. 성능은 여러 번 실행한 범위로 본다.

Anthropic API 키는 환경변수 `ANTHROPIC_API_KEY`, 또는 저장소 루트 `.env`에 둔다(커밋하지 않는다).

```
ANTHROPIC_API_KEY=sk-ant-...
```

## 실행 (Claude API)

```powershell
cd qa
node src/cli.ts --url http://localhost:8080/
```

- 기본 예산은 $10이다. 그중 30%는 분류·재현 몫으로 남기고, 탐색은 40분이 지나면 새 대화를 시작하지 않는다.
- 결과 폴더는 `runs/<name>-<시각>/`이고, 끝나면 경로와 비용을 출력한다.

요구사항을 줄 때(선택):

```json
[{ "id": "R1", "text": "담기를 누르면 장바구니 개수가 1 늘어난다" }]
```

```powershell
node src/cli.ts --url http://localhost:8080/ --requirements req.json --name shop
```

### 주요 옵션

| 옵션 | 기본값 | 뜻 |
|---|---|---|
| `--url` | (필수) | 시작 URL |
| `--requirements` | 없음 | 요구사항 JSON 파일 |
| `--budget` | 10 | 비용 상한(USD, 토큰 사용량 기준 추정) |
| `--explore-minutes` | 40 | 이 시간이 지나면 새 탐색 대화를 시작하지 않음 |
| `--name` | live | 결과 폴더 이름 앞부분 |
| `--origins` | 시작 URL의 origin | 허용 origin(쉼표로 여러 개) |
| `--allow-writes` | 끔 | 쓰기 요청 허용. 켜면 실행 워커는 1로 고정 |
| `--app` | 없음 | 앱 설정 JSON: 로그인 절차와 요청하지 않을 주소(아래) |
| `--max-pages` | 30 | 사이트 지도에서 방문할 페이지 수 |
| `--max-templates` | 8 | 탐색할 페이지 종류 수 |
| `--turns-per-template` | 20 | 페이지 종류마다 대화 턴 수(단순 화면 10, 복잡 화면 1.2배). 11/30에 25→20: 낭비 턴(거부 뒤 재제출·같은 계획 재제출·pin만 한 턴)을 줄인 만큼 낮춤 |
| `--pages-per-template` | 3 | 같은 종류에서 계획을 실행할 페이지 수(대표 포함) |
| `--concurrency` | 1 | 동시에 여는 탐색·분류 대화 수 |
| `--workers` | 1 | 동시에 실행할 시나리오 수 |
| `--plan-model` / `--triage-model` | Opus 5.5 / Sonnet 5.5 | 계획·분류 모델 |
| `--no-extend-turns` | (켬) | 턴 상한에 닿은 대화에 할 일(시나리오 없는 기능·적어 둔 다음 할 일)이 남았을 때 한 번 40% 더 주는 연장을 끈다 |
| `--no-auto-visual` | (켬) | 페이지 종류마다 데스크톱 첫 화면 시각 판정(머리말 겹침·본문 잘림·가로 넘침)을 넣지 않는다. 모바일 화면은 계획·점검하지 않는다(버그 판단에서 제외) |
| `--no-confirm-observations` | (켬) | 탐색 관찰을 분류하고 버그 후보를 다시 확인하는 대화를 열지 않는다 |

### 로그인이 필요한 앱 (`--app`)

로그인 절차는 엔진 코드가 아니라 앱 설정 파일에 적는다. 비밀값은 파일에 쓰지 않고 환경 변수 이름만 적는다.

```json
{
  "login": {
    "url": "http://localhost:8080/login",
    "username": { "role": "textbox", "name": "^아이디$" },
    "password": { "role": "textbox", "name": "^비밀번호$" },
    "submit": { "role": "button", "name": "^로그인$" },
    "success": { "text": "로그아웃", "urlIncludes": "/account" },
    "env": { "username": "QA_USER", "password": "QA_PASS" }
  },
  "deny": ["/logout"],
  "reset": {
    "request": { "method": "POST", "url": "http://localhost:8080/test/reset" },
    "verify": { "url": "http://localhost:8080/api/cart", "text": "\"items\":[]" }
  }
}
```

- 프로그램이 로그인해 브라우저 상태를 만들고, 사이트 지도·탐색·실행·재현이 그 상태로 시작한다. 모델은 로그인 비밀값(아이디·비밀번호)을 보지 않는다. 단 로그인 뒤 화면에 보이는 내용(계정 정보·토큰 등)은 탐색 모델과 탐색 기록에 그대로 간다. 실제 사용자 계정이 아니라 테스트 계정을 쓴다.
- `deny`의 주소는 요청하지 않는다. 로그아웃처럼 서버 세션을 끊는 주소를 적는다(누르려 하면 "앱 설정이 금지한 행동"으로 남는다).
- 비밀번호 칸은 증거 스크린샷에서 가린다. 로그인 상태(세션 쿠키)는 실행 폴더에 저장하지 않고, 로그인 실행에서는 Playwright trace·자동 스크린샷을 끈다(가리지 않은 DOM·요청 기록이 남기 때문). 계정 비밀값 환경 변수는 실행 프로세스에 넘기지 않는다.
- 로그인에 실패하면 멈추지 않고 로그인 없이 검사하며, 보고서에 "로그인 이후 기능 미검사"와 사유를 남긴다.
- 구독 CLI(MCP)로 돌릴 때도 `src/mcp.ts`에 같은 `--app`을 준다.
- `reset`은 등록된 초기화다. 쓰기 허용 실행(`--allow-writes`)에서만 프로그램이 실행 전과 재현 전에 한 번씩 보내고, `verify`로 초기 상태인지 확인한다(로그인했으면 그 쿠키로, 초기화 뒤에는 다시 로그인한다). AI는 부르지 않는다. 쓰기 허용 실행에 `reset`이 없거나 실행 전 초기화가 실패하면 재현은 "판단 불가"다. 쓰기를 막은 실행은 등록돼 있어도 초기화를 부르지 않고(초기화 자체가 쓰기다) 그대로 재현한다.

## 결과 보기

`runs/<이름>/` 안:

| 파일 | 내용 |
|---|---|
| `report.pdf` · `report.html` | 사람이 읽는 보고서. 실행 범위와 범위 밖, 버그·보류·질문·관찰·오류 신호·미완료, 항목마다 기대/실제·근거·재현 절차·실패 시점 화면 |
| `report.json` | 보고서의 사실 원본(report/1) |
| `plan.json` | 고정된 계획(기능 F#, 시나리오, 대상, 질문, 관찰) |
| `explore.json` | 사이트 지도, 페이지 종류별 대화 결과 |
| `run/` | 실행 기록(`ledger.jsonl`·`results.json`), 판정(`verdicts.json`), 증거(`evidence/`), trace(`artifacts/`) |
| `repro/` | 결함 후보 재실행 |
| `summary.json` · `calls.json` | 비용·시간·모델 호출 |

보고서만 다시 만들기(새 검사 없음):

```powershell
node src/report.ts runs/<이름>
```

## 개발

```powershell
npm test            # 무료 회귀(브라우저 + 가짜 모델, 유료 API 호출 없음)
npm run typecheck
```

| 파일 | 역할 |
|---|---|
| `src/cli.ts` | 처음부터 끝까지 실행 |
| `src/sitemap.ts` | 사이트 지도·페이지 종류 묶기 |
| `src/explore.ts`, `prompts/explore.md` | 탐색 도구·프롬프트, 페이지 종류별 대화(큐·동시 실행·재시도), 계획 합치기·다른 페이지 복제 |
| `src/rules.ts` | 일반 규칙 목록(근거로 인용하는 규칙 ID) |
| `src/plan.ts` | 계획 계약 검증·고정, 비교 연산 |
| `src/values.ts` | 화면 글자에서 비교할 값(숫자+단위·금액·날짜) 꺼내기. 검사의 `unit`·`pick`은 실제값·기대값(관측 참조 포함)에 같은 규칙으로 적용되고, 시작 시점 검사는 pin할 때 본 글자로 계획 중에 미리 대 본다 |
| `src/browser.ts` | snapshot, 대상 고정, 화면 안정 대기, 정책(쓰기·origin 차단) |
| `src/generate.ts` · `src/fixture.ts` · `src/run.ts` | plan → spec, 실행 헬퍼(전후 증거·오류 신호), Playwright Test 실행 |
| `src/reconcile.ts` | 기록 ↔ 계획 대조(상태 재계산, 무효 시나리오) |
| `src/triage.ts`, `prompts/triage.md` | 1차·AI 분류, 재현, 시스템 판정 |
| `src/report.ts` | report.json·HTML·PDF |
| `src/agent.ts` | 비용 예약·정산이 있는 모델 호출 루프 |
| `src/mcp.ts` | 같은 탐색 도구를 MCP 서버로 노출(개발용) |
| `src/claude-cli.ts` | 탐색 대화와 단발 모델 호출을 로그인한 Claude Code CLI(구독)로 돌리는 개발용 경로(`--provider claude-cli`) |
| `src/codex-cli.ts` | 탐색 대화와 단발 모델 호출을 로그인한 Codex CLI(구독)로 돌리는 개발용 경로(`--provider codex-cli`) |
| `test/fixtures/` | 개발 fixture(쇼핑 목록·상세, 사내 게시판). 결함 변형·정답표는 `../eval/variants/` |

### 실행 결과 분석 스크립트 (`scripts/`, 무료·모델 호출 없음)

저장된 실행 폴더(`runs/<이름>`)를 읽기만 한다. `node scripts/<이름>.mts <실행 폴더>...`

| 스크립트 | 보는 것 |
|---|---|
| `cost-by-stage` · `cost-detail` · `cost-parts` · `cost-split` | 모델·토큰 종류(캐시 쓰기·읽기·출력)별 비용 |
| `compare-runs` | 두 실행의 탐색 지표 비교(턴·도구 오류·시나리오·발견) |
| `turn-kinds` | 탐색 턴 종류(pin만·계획 제출·행동)와 출력 비중, 거부된 제출 |
| `rejections` · `replay-rejections` | 계획 제출 거부 이유 집계, 지금 검증기로 다시 검사 |
| `evidence-compact` | 분류 증거 줄이기 효과와 인용 보존 |
| `funnel` | 탐색→실행→판정→보고 단계별 누수 |
| `prompt-size` | 탐색 대화 시작 문맥 크기(실행 폴더 없이) |

### 로그인한 Claude Code 구독으로 실행 (`--provider claude-cli`, 개발용)

탐색·관찰 확인 대화, 실패·재현 분류, 시각 판정·재현 비교, 발견 제목, 관찰 분류, 구조 AI 검토를 로그인한 Claude Code CLI(Pro/Max 구독)로 실행한다. `ANTHROPIC_API_KEY` 없이 실행할 수 있다. 이 모드의 API 비용은 $0이며, `calls.json`에 단발 호출의 제공자와 CLI가 반환한 토큰 및 사용 모델을 남긴다. 이전 API 실행을 `--resume`으로 이어가면 그 실행의 `spentUsd`가 이월된다.

```powershell
claude   # 처음 한 번: 터미널에서 실행해 /login으로 구독 계정에 로그인한 뒤 종료
node src/cli.ts --url http://localhost:8080/ --provider claude-cli --name dev-sub
```

- 탐색 도구는 로컬 HTTP MCP 서버(127.0.0.1, 대화마다 새 토큰)로 연다. 단발 호출은 내장 도구와 MCP 서버를 끄고, JSON Schema 결과를 기존 제출 도구의 응답으로 변환한다. 이미지는 base64 이미지 블록으로 전달한다. 앞선 도구 결과가 있으면 임시 기록에서 대화를 복원해 이어간다.
- CLI는 별도의 임시 폴더에서 `--setting-sources project`로 실행한다. `--concurrency`가 탐색·분류 대화와 단발 CLI 프로세스의 동시 실행 수를 제한한다.
- 자식 CLI에는 부모의 `ANTHROPIC_*`·`CLAUDE_CODE_*` 변수를 넘기지 않는다. 시작할 때 `claude auth status`로 Claude 구독 로그인을 확인해 저장된 Console 키로 과금되는 것을 막는다.
- CLI가 자체 지침·도구 이름(`mcp__qa__…`)·생각 설정을 더하고, 단발 호출은 JSON Schema를 사용한다. 개발 결과는 같은 CLI 버전·설정의 구독 실행끼리 비교한다. 제품 성능 평가는 API 실행을 기준으로 한다.
- 단발 호출은 제출 도구 하나 또는 `tool_choice`로 이름을 고른 도구 하나를 지원한다. 도구를 자동 선택해야 하는 다중 도구 요청은 오류로 남긴다. API 전용 세부 thinking 설정은 CLI 설정으로 근사한다.
- 구독 사용량은 CLI의 구독 한도를 따른다. 한도·로그인 만료·출력 형식 오류는 기존 미완료 처리 경로에 남긴다.
- 데스크톱 앱(제품)에는 넣지 않는다. Anthropic은 제3자 제품이 claude.ai 로그인·구독 한도를 쓰는 것을 허용하지 않는다(Agent SDK 문서).

### 로그인한 Codex 구독으로 실행 (`--provider codex-cli`, 개발용)

Claude Code 구독 한도에 닿았을 때 ChatGPT 구독으로 같은 QA 흐름을 실행할 수 있다. 시작할 때 `codex login status`로 ChatGPT 로그인을 확인한다. 새 실행의 API 비용은 $0이며 `calls.json`에 단발 호출의 제공자와 토큰을 남긴다. 탐색 대화의 합계 사용량은 CLI가 완료 이벤트를 보낸 경우 `explore.json`에 남는다. 기본 모델은 탐색과 단발 호출 모두 `gpt-6.2-sol`이며 `--plan-model`과 `--triage-model`로 지정할 수 있다.

```powershell
codex login status
node src/cli.ts --url http://localhost:8080/ --provider codex-cli --name dev-codex
```

- `--ignore-user-config`를 지원하는 Codex CLI가 필요하다. CLI는 별도 임시 작업 폴더에서 읽기 전용으로 실행한다. 탐색 도구만 인증된 로컬 HTTP MCP(127.0.0.1)로 열고, 단발 호출은 MCP 서버 없이 실행한다.
- 단발 호출은 텍스트, base64 이미지, 도구 호출·결과 이력을 전달한다. 구조화 출력은 `--output-schema`로 제출 도구 하나의 응답을 받고, 여러 도구 중 하나를 쓸 때는 `tool_choice`로 지정한다. 지원 범위 밖 요청과 CLI 오류는 기존 미완료 처리 경로에 남는다.
- Codex의 기본 추론 설정과 출력 한도를 쓴다. `--plan-effort`와 API의 `max_tokens`는 이 경로에서 강제되지 않는다. 탐색 턴 상한은 MCP 호출 수로 센다. 내장 지침, 턴 단위, 구조화 출력 방식이 달라 성능 수치는 같은 CLI 버전과 설정에서 비교한다.

### 구독 CLI로 탐색만 돌려 보기 (개발용, 성능 수치로 쓰지 않음)

탐색 도구를 MCP 서버로 띄우고 Codex·Claude Code가 탐색·계획을 한다. 계획이 검증을 통과하면 `--out` 파일에 저장된다.

```powershell
$prompt = node src/mcp.ts --url http://localhost:8080/ --print-prompt | Out-String
$prompt | codex exec -s read-only --skip-git-repo-check `
  -c "mcp_servers.qa.command='node'" `
  -c "mcp_servers.qa.args=['src/mcp.ts','--url','http://localhost:8080/','--out','runs/plan.json']" `
  -c "mcp_servers.qa.default_tools_approval_mode='approve'" -
```

- `default_tools_approval_mode='approve'`가 없으면 비대화형 실행에서 도구 호출이 거부된다.
- Windows PowerShell 5.1에서는 TOML 문자열을 작은따옴표로 쓴다.

## 최종 확인: 구독 CLI로 6개 사이트 검사하기 (API 비용 0)

**목적:** 이 실행은 발표용 최종 성능 평가이며, dogfood·일반 모델 결과와 비교한다. API 예산이 부족해 구독 CLI로 같은 모델 구성(탐색 Opus, 판정 Sonnet)을 쓴다. 보고서의 비용(추정)은 구독 토큰을 API 단가로 환산한 값이라 API 실행과 비교할 수 있다. 실행 중 코드·옵션을 바꾸지 않고, 결과 때문에 다시 돌리지 않는다. 다시 돌린 경우에는 그 이유를 기록한다.

최종 코드로 6개 사이트를 **처음부터 새로** 검사해 보고서를 만든다. 실전과 같은 흐름이며, API 키 대신 Claude Code 구독(Max 권장)으로 모델을 호출한다. 대상은 개발·회귀용 사이트다(상용 2곳: cssgradient.io·redketchup.io, 자체 테스트 사이트 4곳: Maison·Adminator·Agora·집터).

| 구분 | 내용 |
|---|---|
| 모델 | 탐색·계획 Opus(`claude-opus-5-5`), 판정·분류·제목 Sonnet(`claude-sonnet-5-5`). `--provider claude-cli`의 기본값 |
| 비용 | API 실지출 $0. 보고서 실행 정보에 구독 사용 토큰과 위 모델 단가 기준 **API 환산 추정 비용**(실제 청구 아님) |
| 쓰기 | 상용 2곳은 쓰기 차단(읽기만). 자체 4곳은 쓰기 허용 — 가입·담기·글쓰기처럼 서버에 저장되는 흐름까지 검사. 초기화가 등록된 Maison·집터는 검사 전에 초기화 |
| 조건 | 페이지 종류 40개, 탐색 90분, 동시 실행 2, AI 구조 검토 |

### 준비 (처음 한 번)

1. 저장소를 받고 [설치](#설치)를 따른다(Node.js 24 이상, `npm ci`, `npx playwright install chromium`, `qa`에서 `npm ci`).
2. 터미널에서 `claude`를 실행해 `/login`으로 구독 계정에 로그인한 뒤 종료한다. `claude --version`이 나오면 된다.
3. 저장소 루트에 `.env`를 만든다. `.env.example`의 계정 변수(`maison_id`·`maison_pw`·`QA8083_USER`·`QA8083_PASS`·`AGORA_USER`·`AGORA_PASS`·`JIPTEO_USER`·`JIPTEO_PASS`) 값은 팀에서 따로 받는다. 값에 공백·`$`·`#`이 있으면 작은따옴표로 감싼다(`AGORA_PASS='p@ss$1'`). **`.env`는 커밋하지 않는다.**
4. 스크립트는 자식 프로세스에서 API 키 환경 변수를 지운다. 구독 로그인이 아니면 실행 시작 때 멈춘다.

### 실행

Git Bash(Windows) 또는 터미널(macOS·Linux)에서:

```bash
cd qa
bash scripts/run-six.sh claude-cli            # 6곳 모두, 매번 새로 검사
bash scripts/run-six.sh claude-cli maison     # 한 곳만
```

- 사이트마다 약 20~45분, 6곳 합쳐 3~4시간. 결과 PDF는 `qa/runs/six/<사이트>.pdf`, 전체 실행 폴더는 `qa/runs/six-<사이트>-<시각>/`(report.html에 전체 기록). 이전 결과는 덮어쓰지 않는다.
- 자체 4곳은 공유 서버에 쓰므로 같은 사이트를 두 사람이 동시에 돌리지 않는다.
- **사용 한도(5시간)에 걸리면** 스크립트가 30분씩 기다렸다가 그 사이트를 처음부터 다시 돌린다(최대 약 4시간). 자는 동안 돌려 두어도 된다. 그래도 보고서가 없으면 `bash scripts/run-six.sh claude-cli <사이트>`로 그 사이트만 다시 돌린다.
- 보고서 1쪽 "검사 범위" 옆과 실행 정보에 **비용(추정)** 한 값이 나온다. 구독으로 쓴 토큰(탐색·확인 대화 + 판정·분류·제목 호출)을 API 단가표로 환산한 값이며 실제 청구는 없다.
- ChatGPT 구독(Codex CLI, `codex login`)으로는 `bash scripts/run-six.sh codex-cli`(이때 모델은 gpt-6.2-sol).

## 지금 하지 않는 것

다음은 결과에 "범위 밖"으로 표시되거나 아직 지원하지 않는다.

- 앱 설정 없는 로그인(외부 인증·2단계 인증·캡차 포함)
- 쓰기 허용(`--allow-writes`) 없이 서버에 저장되는 흐름 — 기본은 쓰기 차단. 허용하면 검사하고, 초기화가 등록된 앱은 검사 전·재현 전에 초기화한다. 초기화가 없는 앱은 앞선 검사가 남긴 데이터가 결과에 영향을 줄 수 있다
- 터치 전용 동작(화면 크기만 바꾼다)
- iframe·shadow DOM 안
- 결제·외부 서비스 연동처럼 허용 origin 밖으로 나가는 흐름

개발·회귀 사이트(Maison 등 6곳)의 결과는 개발 사례이며 일반화 성능 근거가 아니다(독립 앱 평가는 아직 없음).
