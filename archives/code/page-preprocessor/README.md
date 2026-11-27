> 보관 자료: 작성 당시의 계획·경로·검증 기록입니다. 현재 개발 기준은 저장소 루트의 `integration/README.md`와 `docs/README.md`입니다.

# WebTestPilot 페이지 전처리·URL 크롤러

URL을 FIFO 큐에 넣고, 페이지를 수집하면서 URL 그래프를 만든다. 발견한 동일 출처 URL은 순서대로 처리하며, 같은 URL을 가리키는 서로 다른 링크 관계도 기록한다. 실행 가능한 첫 구현이다.

타임리 응답에서 모델이 `anthropic/claude-opus-5.5`로 확인된 코드로 시작했다. Codex가 연결·검증하고 수집 초기화, 개인정보 마스킹, 리다이렉트 차단 등의 오류를 로컬에서 수정했다. ponytail 기준으로 두 핵심 모듈과 CLI만 두었다. 기존 프로젝트와 백업은 상위 폴더에 유지한다.

2026-10-06: Opus와 논의한 URL 역할 구분, AI 입력 요약, 안정 요소 키와 조작 전후 기록을 추가했다. 새 핵심 모듈은 `preprocess.py`와 `evidence.py`이며 [AI 팀 연결 규격](docs/AI_INPUT_CONTRACT.md)에 사용법을 정리했다.

## 설치와 실행

Python 3.11 이상. 이 폴더에서 실행한다.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m playwright install chromium

# URL 하나 수집
.\.venv\Scripts\python.exe -m wtp_preprocessor single http://localhost:3000 --output runs/single

# 발견한 URL을 FIFO 순회
.\.venv\Scripts\python.exe -m wtp_preprocessor crawl http://localhost:3000 --output runs/crawl --max-pages 50 --max-runtime 300 --page-delay 1

# 앱의 준비 기준을 아는 경우
.\.venv\Scripts\python.exe -m wtp_preprocessor single http://localhost:3000 --output runs/ready --ready-selector "[data-testid=app-ready]"

# AI 입력 요약 상한을 8KiB로 지정
.\.venv\Scripts\python.exe -m wtp_preprocessor single http://localhost:3000 --output runs/compact --summary-max-bytes 8192

.\.venv\Scripts\python.exe -m pytest -q
```

Windows의 기존 pytest 임시 폴더에 권한 문제가 있다면 새 작업 폴더를 지정한다.

```powershell
.\.venv\Scripts\python.exe -m pytest -q --basetemp ("runs/tests-" + [guid]::NewGuid().ToString("N"))
```

각 실행에는 새로운 출력 폴더를 사용한다. `--headed`로 브라우저를 표시할 수 있다. `--collection-timeout`은 기본 15초이며 첫 이동+수집에 함께 적용된다. 준비 기준이 없으면 짧게 기다리고 `heuristic_unverified`로 기록한다. 시간 제한 이후 브라우저 정리에 추가 시간이 들 수 있다.

## 실행 순서

1. 시작 URL을 정규화하고 FIFO 큐에 넣는다.
2. 동일 출처와 robots 규칙을 확인한다.
3. Chromium에서 원래 URL을 열고 현재 상태를 수집한다.
4. 발견한 링크를 큐에 추가하고 그래프에 연결 관계를 기록한다.
5. 연결된 검사 콜백이 있다면 같은 live Page로 실행한다.
6. 조작 후 발견된 링크·이동을 추가하고 다음 URL을 처리한다.

URL의 쿼리 순서·중복 파라미터·경로 대소문자는 보존한다. 일반 same-document 앵커는 그래프에 남기고 중복 방문을 억제하며 SPA 경로 해시는 기본 보존한다. 중요도·템플릿에 따른 페이지 생략은 하지 않는다. AI 입력은 별도 크기 제한 요약으로 만든다. 발견되지 않은 URL까지 사이트 전체를 보장하지 않으며 페이지 수·실행 시간 상한에 걸리면 대기 URL을 기록한다.

## 산출물

기존 테스트 산출물은 2026-10-06에 삭제했다. 새 실행 결과는 `runs/<새 실행 이름>/`에 저장한다.

| 파일 | 내용 |
|---|---|
| `snapshots/<snapshot_id>.json` | 마스킹한 페이지 상태와 근거 경로 |
| `ai_inputs/<snapshot_id>.json` | AI에 전달할 크기 제한 요약 |
| `actions/<action_id>.json` | 조작 전후·diff·관련 이벤트·실패 기록 |
| `resources/<URL_ID>.json` | 파일 후보의 HEAD 관찰 정보 |
| `graph.json` | URL 노드, 링크·이동 간선, 대기 목록 |
| `urls.jsonl` | URL별 수집·검사 상태 |
| `run_summary.json` | 종료 이유, 처리 수, 남은 URL, 정책 차단·콜백 오류 |
| `raw/<URL_ID>/` | URL 방문별 최초 응답, 렌더링 DOM, CSS·JS, 스크린샷 |
| `raw/<URL_ID>/page.json` | 마스킹한 요청 URL, snapshot별 제목·최종 URL·증거 경로·JSON 참조 |

`URL_ID`는 정규화한 요청 URL의 SHA-256 전체 64자리이며 그래프의 URL 노드 ID와 같다. 쿼리와 보존한 해시가 다르면 별도 폴더다. URL 하나를 방문하는 동안 생긴 리다이렉트와 조작 전후 자료는 같은 폴더에 모이고, 실제 도착 URL은 `page.json`의 각 snapshot 항목에 남는다. 콜백에서 다른 페이지로 이동한 자료도 그 방문의 증거로 묶인다. 큐에서 다음 URL을 열면 해당 URL 폴더를 사용한다.

`page.json`의 `snapshot_ref`와 `ai_input_ref`는 실행 출력 폴더 기준이다. snapshot의 `artifacts.raw_page_dir`로 원본 폴더를 찾는다. 기존 실행 산출물은 자동 이동하지 않으며, 새 실행부터 이 구조를 사용한다. 같은 문서의 해시 이동에서 이어받는 최초 응답은 이전 URL 폴더를 참조할 수 있다.

페이지 상태에는 요소별 검증된 locator, 폼과 외부 연결 input, label·입력 제약, select·checkbox 상태, 표시 여부·위치·주요 computed style, 숨겨진 오류 메시지 후보, 리소스 실패·콘솔·JS 오류를 포함한다. 입력값은 존재 여부·길이만 기록하고 실제 텍스트를 필드 값으로 내보내지 않는다. HTML 제약 속성의 값은 원래 문자열 또는 null이다.

| 검사 유형 | 전처리가 제공하는 근거 | 검사 팀이 추가할 부분 |
|---|---|---|
| 기능 | 버튼·locator·전후 상태·이벤트 | 동작 실행과 기대 결과 |
| 입력 검증 | 폼·label·required·pattern·min/max·오류 메시지 후보 | 잘못된 입력과 검증 결과 |
| 라우팅 | 실제 URL·redirect chain·링크·이동 관계 | 기대 목적지와 비교 |
| UI 표시 | hidden 상태·bbox·computed style·스크린샷 | 표시돼야 하는 조건과 비교 |

전처리 자체는 버그를 확정하지 않는다. 검사 콜백이 없으면 `test_status=not_run`이며 수집 성공을 테스트 통과로 바꾸지 않는다.

## AI 검사 팀 연결 규격

```python
from wtp_preprocessor import crawl

async def inspect_page(page, initial_snapshot, take_snapshot):
    ai_input = take_snapshot.get_ai_input(initial_snapshot["snapshot_id"])
    # 팀의 AI 계획·Playwright 실행을 이곳에 연결한다.
    # 조작 후: await take_snapshot("after_action", initial_snapshot["snapshot_id"])
    # 실제 검사 결과에 따라 passed / failed / not_run을 반환한다.
    return {"test_status": "not_run", "snapshots": [], "discovered_urls": []}

# await crawl(url, output_dir, page_callback=inspect_page)
```

콜백은 `(page, snapshot, take_snapshot)`을 받아 await 가능한 함수다. `snapshots`는 수집기가 반환한 dict 목록이다. `discovered_urls`는 `{url, label, action_id}` 목록이며 상대 URL도 허용한다. 발견한 URL과 실제로 이동한 URL은 구별한다. 콜백 반환이 링크 발견만 의미하면 실제 이동으로 기록하지 않는다. 콜백 예외·시간 초과는 `not_run`과 별도 오류로 남긴다.

세 번째 인자는 호출 가능한 `SnapshotAPI`다. `get_ai_input()`, `get_element()`, `async with take_snapshot.action(...)`를 지원한다. 모델 입력에는 full snapshot 대신 `get_ai_input()` 결과를 사용한다. 자동 기록한 조작의 전후 snapshot·새 링크는 콜백 성공·실패에 관계없이 가능한 범위에서 연결한다.

AI 입력으로는 마스킹한 크기 제한 요약을 사용한다. 원본 증거 파일을 통째로 AI에 전송하는 연결은 없다. 이 패키지는 Timely 키나 실행 중 AI 호출을 포함하지 않는다. Timely는 개발 코드 생성에 사용했다.

## 정책과 현재 제한

- 같은 scheme·host·port의 페이지만 순회한다. 페이지가 사용하는 CDN CSS·JS는 관찰하지만 CDN 페이지를 큐에 넣지 않는다.
- robots 404는 진행, Disallow는 제외, 5xx·네트워크 실패는 제한 재시도, 401/403/429는 보류한다. wildcard와 더 구체적인 Allow는 Protego로 판정한다.
- Chromium의 문서 요청을 가로채 리다이렉트의 각 목적지에도 범위·robots 규칙을 적용한다. 일반 Playwright route만으로는 전체 redirect chain을 보호할 수 없어 CDP를 사용한다. [Playwright route 문서](https://playwright.dev/python/docs/api/class-browsercontext#browser-context-route), [CDP 문서](https://playwright.dev/python/docs/api/class-cdpsession).
- Service Worker는 차단한다. 팝업 문서는 요청 전에 차단하고 `unsupported_popup`으로 기록한다. iframe 내부와 shadow DOM 내부 요소는 수집하지 않는다. 닫힌 shadow root의 존재는 감지하지 못한다.
- 대화상자는 dismiss하고 정책과 메시지를 기록한다. 이러한 정책으로 생긴 요청 실패를 제품 버그로 단정하면 안 된다.
- 로그인·인증 상태 주입, CAPTCHA 처리, 금지 규칙 우회, 중단 지점 재시작은 이번 버전에 없다.
- 요소 300개·링크 1,000개·본문 6,000자 상한과 잘림 정보를 기록한다. 상한 밖 요소를 완전히 수집했다고 해석하면 안 된다.
- CSS·JS 등 응답 파일 저장은 파일당 2MiB·페이지당 10MiB 상한이다. 다운로드 트래픽 자체의 제한이 아니며 렌더링 DOM·스크린샷은 별도로 저장한다. 실제로 요청되지 않은 lazy 리소스와 서버 소스는 수집하지 못한다.
- structured JSON은 알려진 password·hidden 값, 민감 쿼리·해시, 알려진 키 패턴을 마스킹한다. 임의의 개인정보까지 완벽히 탐지하는 기능은 아니다.
- `raw/`에는 민감한 원문과 이미지가 남을 수 있다. 로컬 증거용으로만 사용하며 `runs/` 전체를 Git에서 제외한다.

## 개발 기록

[개발 계획](../../docs/preprocessor/DEVELOPMENT_PLAN.md), [개발 전 요구사항](../../docs/preprocessor/DEVELOPMENT_PREP.md), [구현·검증 기록](../../docs/preprocessor/IMPLEMENTATION_STATUS.md).
