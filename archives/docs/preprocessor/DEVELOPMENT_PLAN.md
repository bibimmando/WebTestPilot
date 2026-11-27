> 보관 자료: 작성 당시의 계획·경로·검증 기록입니다. 현재 개발 기준은 저장소 루트의 `integration/README.md`와 `docs/README.md`입니다.

# WebTestPilot 전처리·URL 관리·크롤링 개발 계획 확정안 v1

작성일: 2026-10-03

## 문서 상태와 논의 기록

- 사용자 요청으로 타임리 API를 두 차례 호출했다. 두 응답의 모델 필드는 `anthropic/claude-opus-5.5`였다.
- 1차는 요구사항과 초안 검토 요청이며 출력 상한으로 잘린 제안이다. 2차는 구체적인 설계 피드백을 반영한 완결 응답(`finish_reason=stop`)이다.
- 이 문서는 Codex와 Opus의 논의를 정리한 **개발 기준 확정안**이다. 확정 당시에는 구현하지 않았으며, 이후 구현·검증 결과는 [구현 기록](IMPLEMENTATION_STATUS.md)과 [README](../../code/page-preprocessor/README.md)에 정리한다.
- 기존 소스 코드와 API 키를 모델의 대화 내용에 포함하지 않았다. 사용자 요구사항 요약, 모델 초안, 설계 피드백을 사용했다.
- 두 요청의 공급자 보고 사용량: 입력 14,033, 출력 12,640, 합계 26,673 토큰. 출력에는 공급자가 집계한 추론 토큰이 포함된다. 실제 크레딧 차감량은 확인하지 않았다.


> 이 문서는 구현 전 확정한 계획입니다. 아래 완료 기준은 설계 목표이며 실제 구현 범위와 제한은 구현 기록을 확인해야 합니다. 아래 수치는 **기본 설계값(실측 후 조정)**입니다. 팀 전체가 승인한 내용으로 간주하지 않습니다. 원래 URL에서 테스트하는 방식을 기본 가정으로 채택했습니다.

---

## A. 최종 설계 선택 표

| 항목 | 사용자 확정 요구사항 | 채택한 기본 가정 |
|---|---|---|
| 처리 단위 | URL 하나 → 전처리 → AI 계획 → 실행 → 결과 저장을 여러 URL에 반복 | 순차 실행, 단일 BrowserContext와 단일 live Page |
| 검사 대상 | 범위 안에서 발견한 접근 가능한 모든 페이지 검사 | 선택적 AI 후보 큐, 공통 UI 삭제, 템플릿 생략은 이식하지 않음 |
| 검사 유형 | 기능, 입력 검증, 라우팅, UI 표시 (보안 제외) | 전처리는 판단하지 않고 근거만 제공 |
| 수집 자료 용도 | 미확정 | **(A) 원래 URL 테스트의 AI 입력과 증거로 사용.** (B) 로컬 복원 테스트는 별도 범위 |
| 실행 환경 | — | Python 3.11+, Playwright Chromium, 1280x720, 로컬 fixture부터 시작 |
| 시간 상한 | — | 최초 navigation과 snapshot의 수집 합계 15초. 조작 후 snapshot에도 수집 상한 적용. AI 계획·테스트 실행 시간과 구분 |
| 리소스 저장 상한 | CSS/JS를 완전히 생략하지 않음 | 파일당 2MiB, 페이지 총 10MiB |
| robots | 앞서 설명한 정책을 구현 기준으로 채택 | Protego로 규칙 판정. 404는 허가된 범위에서 진행, disallow는 제외, 5xx/네트워크 실패는 제한 재시도, 401/403/429/CAPTCHA는 보류 |
| 제한 회피 | 하지 않음 | 우회 기능 없음, Computer-use agent 미사용 |
| 원본 자료 | 공개 저장소 업로드 방지 | 기존 `.gitignore`의 `runs/` 아래 `runs/<run_id>/raw/`에 저장 |

**모듈 구성** (추상 모듈이나 클래스 계층은 두지 않습니다)
- `collector.py`: `open_page`, `collect_page`, ready 대기, locator 생성·검증, 자료 저장 함수
- `crawl.py`: URL 해결과 중복 처리, scope 판정, robots 처리, 큐, 상태 JSONL 기록
- `cli.py`: `single <url>` 명령과 `crawl <seed>` 명령
- 브라우저 내 추출 스크립트: `collector.py` 안의 문자열 상수로 둡니다.

---

## B. 최소 데이터 계약과 live Page 연결

### 실행 흐름

`open_page(page, url)`가 하는 일:
1. 호출 측 `crawl.py`가 scope와 robots를 확인한 URL을 받습니다. `single` 실행도 같은 정책 경로를 사용합니다.
2. 이벤트 리스너는 Page 생성 직후 **첫 navigation 전에 한 번만** 등록합니다: response, requestfailed, console, pageerror, dialog, popup. 이후 URL·action·snapshot에 이벤트를 연결합니다.
3. `goto`를 실행하고 요청 URL, 리다이렉트, 최종 URL, 메인 응답 status를 기록합니다.

`collect_page(page, trigger, parent_snapshot_id)`의 성격:
- **navigation을 하지 않는 관찰 함수**입니다.
- AI 실행기는 같은 Page를 받아 조작한 뒤 `collect_page`를 다시 호출합니다.

연결 방식과 그 한계:
- 연결은 같은 Python 프로세스 안의 함수 호출입니다. 원격 RPC나 별도 서비스는 만들지 않습니다.
- AI 계획·실행이 해당 페이지에서 끝날 때까지 live Page를 유지합니다. 다음 URL로 navigation하면 이전 DOM과 JS 상태는 소멸하며, Context가 계속 존재한다고 이전 페이지 상태가 보존되는 것은 아닙니다. JSON만으로 이 상태를 복원할 수는 없습니다.
- 인증 세션은 비밀값 대신 내부 참조(`auth_ref`)로만 기록합니다.

### PageContext 핵심 필드 계약

| 필드 | 내용 / 규칙 |
|---|---|
| `schema_version`, `snapshot_id`, `parent_snapshot_id`, `trigger` | 조작 전후 스냅샷을 연결합니다 |
| `requested_url`, `final_url`, `redirects`, `main_status` | 라우팅 근거. 실행용 URL은 내부에서 query 순서·중복 키·hash를 보존합니다. 출력 URL의 민감 query 값은 마스킹합니다 |
| `readiness` | `explicit` (ready_selector 충족) / `heuristic_unverified` / `timeout`, 대기 시간(ms) |
| `sources` | `initial_html`(메인 응답 원본), `rendered_dom`(관찰 시점 DOM), `runtime_props`(property 값)를 구분합니다. 조작 후 snapshot에서는 initial_html을 새로 만들지 않고 최초 snapshot을 참조합니다 |
| `elements[]` | `element_id`(이 snapshot 안에서만 유효), tag, type, role, accessible name, 아래 label 관계, `state`, `constraints`, `visibility`, `bbox`, `locators[]` |
| `elements[].label` | `for` / 감싸는 label / `aria-labelledby` / `aria-label` / placeholder 중 무엇에서 왔는지를 `source`로 기록합니다 |
| `elements[].state` | value 유무, checked, selected, disabled, readonly를 property로 읽습니다. select의 options, radio 그룹명도 포함합니다 |
| `elements[].constraints` | required는 측정한 boolean, pattern·min·max·minlength·maxlength·step은 없는 제약을 `null`로 정규화합니다. 측정 실패는 quality에 사유를 적고 숫자 필드에 문자열을 섞지 않습니다 |
| `elements[].visibility` | visible·in_viewport·disabled를 별도 boolean으로 기록하고 관련 스타일·bbox를 보존합니다. 숨김·화면 밖·비활성은 서로 다른 상태이며, 동시에 나타날 수 있습니다. 그 자체를 버그로 판정하지 않습니다 |
| `forms[]` | `el.form`으로 연결을 모읍니다(`form=` 속성 포함). method, action, novalidate, 필드 목록, 제출 버튼(기본 type, formaction, formnovalidate) |
| `links[]` | 원본 href, 해결된 절대 URL, same-origin 여부 |
| `error_candidates[]` | role=alert, aria-live, aria-invalid 및 describedby 연결 요소. class 이름 기준 후보는 `source: heuristic`으로 표시합니다 |
| `resources` | 성공한 stylesheet/script의 URL, status, type, 크기, 저장 여부. 실패 목록. fetch/XHR은 URL, method, status 메타데이터만 기록합니다 |
| `events` | console 오류, pageerror, dialog, popup |
| `provided_expectations` | 사용자나 시나리오가 제공한 기대 결과만 넣습니다. **벤치마크 정답은 넣지 않습니다** |
| `quality` | `status`(complete/partial/failed), `unknown_fields`와 사유, `truncated`, `unsupported`, `collection_errors` |

- 추정은 전처리 단계에서 만들지 않습니다. AI 팀이 별도 필드에 기록합니다.
- `quality.unsupported`에는 iframe과 open shadow root의 **감지된 개수만** 적습니다. closed shadow처럼 감지할 수 없는 영역이 있을 수 있다고 명시합니다.

### locator 계약

| strategy | 필드 | resolver |
|---|---|---|
| `testid` | value | `get_by_test_id` |
| `role` | role, name, exact, scope | `get_by_role` |
| `label` | text, exact, scope | `get_by_label` |
| `css` | selector, scope | `locator` |

- 우선순위는 testid → role → label → 고유 id/name 기반 css 순입니다.
- 수집 시점에 각 후보를 검증하고 결과를 `verified`로 기록합니다.
  - `count == 1`인지 확인합니다.
  - 찾은 요소가 수집 당시의 의도한 요소인지 일시적인 ElementHandle 참조로 비교합니다. 수집 때문에 DOM이 바뀌지 않도록 임시 HTML 속성을 붙이는 방식은 사용하지 않습니다.
- 재렌더링이나 화면 변화 후에는 다시 수집하고 다시 검증해야 합니다. 비슷한 첫 요소를 무조건 클릭하지 않습니다.

### 민감정보 처리

AI payload와 일반 로그에서 제외하는 값:
- password 값, hidden input 값
- 쿠키 값, Authorization 헤더, API 키
- token, session, key 등 민감한 이름의 query 값

이 마스킹은 규칙 기반이라 **완벽하지 않습니다.** 원본 자료는 `runs/<run_id>/raw/`에만 둡니다. AI에는 구조화된 필드를 보내고 원본 HTML/CSS/JS를 자동 첨부하지 않습니다. 스크린샷 외부 전송도 별도 자료 점검 후 수행합니다.

---

## C. 개발 순서와 전처리 팀 2주 계획

**개발 순서**
1. fixture 서버(표준 `http.server`)와 `open_page`, 이벤트 등록
2. ready 대기: `ready_selector`가 있으면 사용하고, 없으면 DOMContentLoaded 후 제한된 관찰 대기를 거쳐 `heuristic_unverified`로 기록합니다. timeout은 앱 버그가 아니라 수집 상태입니다.
3. 요소·폼·label·제약 추출과 null/unknown 구분
4. locator 생성과 resolver 검증
5. 리소스 기록과 저장
   - 세션에서 실제 로드된 응답과 인라인 CSS/JS만 저장합니다.
   - 응답 본문 읽기는 제한된 시간 안에서만 마칩니다.
   - 실패나 크기 초과는 `partial`로 기록하며, 다른 수집을 막지 않습니다.
   - 소스 해석, HAR, 추가 리소스 추측 요청은 하지 않습니다.
6. 스크린샷과 PageContext 저장, AI stub 연동
7. `crawl.py`: 상대 URL 해결, same-origin 판정, 완전히 동일한 URL만 중복으로 처리, robots, 큐
8. AI 실행팀 연동과 상태 반환

**robots 처리**
- 판정은 Protego를 추가 의존성 1개로 사용합니다.
  - Protego README에 RFC 9309 파싱과 wildcard/Allow 예제가 있습니다. 설치할 때 버전과 라이선스를 확인합니다.
  - Codex가 로컬 문자열로 확인한 결과, 이 환경의 표준 `urllib.robotparser`는 더 구체적인 Allow와 `/*.pdf$` 규칙을 기대대로 처리하지 않았습니다. 그래서 표준 parser는 사용하지 않습니다.
- 조회, status 처리, 재시도(최초 요청 뒤 최대 2회), origin별 캐시, 요청 간격은 crawl.py에서 처리합니다. 429를 즉시 반복 요청하지 않습니다. robots 캐시는 원칙적으로 24시간 이내 갱신하며, 순차 페이지 시작 간격은 기본 1초와 지정된 Crawl-delay 중 더 긴 값을 따릅니다. 브라우저 리소스 요청 전체가 1초 간격이라는 뜻은 아닙니다.
- **parser의 "허용" 판정은 접근 허가가 아닙니다.** 이미 허가된 범위 안에서만 적용합니다.

| robots 조회 결과 | 처리 |
|---|---|
| 404 | 규칙 없음으로 기록하되, 기존 허가 범위는 계속 지킵니다 |
| 명시적 disallow | 검사하지 않고 제외 사유를 저장합니다 |
| 5xx / timeout | 보류 + 제한 재시도 |
| 401 / 403 / 429 / CAPTCHA | 보류 |

- user-agent는 WebTestPilot 식별 문자열 하나를 일관되게 사용합니다.
- 같은 origin의 URL 순회와, 브라우저가 렌더링 중 이미 로드하는 CDN 리소스 관찰은 구분합니다. 후자는 추가 크롤링이 아닙니다.

**상태 분리**
- 수집 상태: `collect_status` = complete / partial / failed
- URL 상태: `url_status` = queued / visited / excluded_robots / out_of_scope / deferred / failed
- 검사 상태: `test_status`는 AI 팀이 기록합니다
- `run_summary`는 전체 검사 완료와 상한·실패로 인한 미검사를 구분해 보고합니다.

### 2026-10-03 추가 확정: FIFO 순회 중 URL 그래프 기록

- URL을 처음 발견한 순서대로 큐에서 처리한다. 전체 URL 그래프를 먼저 완성하는 단계는 두지 않는다.
- 초기 렌더링 링크, 테스트 후 나타난 링크, 실제 이동·redirect·popup으로 발견한 주소를 같은 큐에 반환한다.
- 이미 대기 중이거나 처리한 URL이어도 새 출발 페이지·링크·조작에서 발견한 연결은 그래프에 보존한다.
- node는 내부 실제 URL의 안정적 ID와 마스킹된 표시 URL, 수집·검사 상태를 갖는다.
- edge는 출발·도착 ID, 링크 문구, 발견 방식, 화면 영역, action ID, 실제 이동 관찰 여부를 갖는다.
- 발견한 href와 실제 이동을 구분한다. 그래프를 근거로 기대 목적지나 앱 버그를 임의로 확정하지 않는다.
- 첫 그래프 출력은 JSON의 nodes/edges이며 그래프 DB나 별도 웹 화면은 만들지 않는다.

| 주차 | 담당 1 | 담당 2 | 병합 기준 |
|---|---|---|---|
| 1주차 (URL 하나 수집 + AI stub) | 1, 2, 6단계: 이벤트, ready, 스크린샷, 저장, CLI `single` | 3~5단계: 요소·폼 추출, locator 검증, 리소스 처리 | fixture 1개에서 PageContext가 생성되고, stub이 Page를 받아 클릭한 뒤 재수집해 parent 연결이 기록됨 |
| 2주차 (큐 순회 + 실제 AI 연동 + 상태 반환) | 7단계: URL·robots·큐·상태 JSONL | 8단계: AI 실행팀 연동, 발견 URL 반환 함수, 지표 집계 | fixture 사이트 전체를 순회해 URL별 상태와 요약이 생성됨 |

**평가용 최소 지표**
- 수집 성공률, partial 비율(complete는 요청한 수집 항목의 완료이며 앱 정상이나 전체 상태 커버리지를 뜻하지 않음)
- locator 검증 성공률 (count==1이면서 의도한 요소)
- 페이지당 수집 시간 분포
- robots 제외 수, 보류 수
- 리소스 저장 누락 수

원격 모델 호출 예산은 테스트팀의 평가 항목입니다. 이 계획에서 AI provider를 새로 만들지 않습니다.

---

## D. 테스트 fixture와 완료 기준

**정상 fixture (테스트 페이지 팀과 공유)**
- 회원가입 폼: email, required, pattern, type 속성 없는 button, novalidate
- `form=` 속성으로 외부 연결된 input, aria-labelledby, select/radio/checkbox
- 상대 링크, query 순서만 다른 URL, hash 라우트
- `ready_selector`가 있는 지연 렌더링 페이지

**오류 및 누락 fixture**
- JS 오류, 404 상태의 CSS
- 2MiB를 넘는 JS
- 영원히 끝나지 않는 fetch: timeout이 앱 버그로 분류되지 않는지 확인
- 리다이렉트 루프
- 동일 텍스트 버튼 2개: role locator의 count가 1이 아님으로 기록되는지 확인
- 클릭 후 재렌더링: 이전 element_id를 재사용하지 않는지 확인
- 숨김 요소, viewport 밖 요소, disabled 요소
- iframe과 open shadow root
- robots fixture: 404, 500, disallow, `Allow:/private/public/` 경로 판정, `/*.pdf$`
- 민감정보 fixture: hidden CSRF 값, password 값, 민감 query

**완료 기준**
- 위 fixture에서 기대하는 필드와 상태가 나오는 pytest가 통과합니다.
- AI payload와 일반 로그에서 민감 fixture 값을 문자열 검색해도 발견되지 않습니다.
- 제약 없음은 `null`, 측정 실패는 `quality.unknown_fields`로 구분됩니다.
- 15초 상한을 넘기면 partial 또는 failed로 끝나고 다음 URL로 진행합니다.
- 벤치마크 라벨 파일이 payload에 포함되지 않습니다.

---

## E. 나중에 추가할 범위와 한계

**나중에 추가할 범위**
- (B) 로컬 파일 복원 테스트 (사용자 결정 필요)
- iframe/Shadow DOM 내부 수집, 모바일 viewport, 병렬 실행
- 페이지 중요도·템플릿 기반 생략 (평가 후)
- 로그인 자동화 (소유자가 제공 방식을 정한 뒤)
- URL 정규화 확장 (데이터 근거가 생긴 뒤)

**한계**
- JS 메모리, 이벤트 리스너, 서버 상태는 직렬화하거나 복원하지 않습니다.
- ready 휴리스틱은 앱 준비 완료를 증명하지 못합니다.
- 자동 마스킹은 불완전합니다.
- 감지할 수 없는 영역이 존재할 수 있습니다.

**아직 판단 근거가 없는 부분**
- 실제 대상 사이트에서의 수치 적정성
- 오류 메시지 휴리스틱의 정확도
- Protego가 이 환경과 대상 robots에서 어떻게 동작하는지 (설치 후 위 robots fixture로 확인 필요)

---

**논의 결과:** Opus는 12개 피드백을 반영한 최종안을 반환했습니다. Codex가 이벤트 중복 등록, 상태 소멸, DOM 변경 없는 locator 검증, 독립적인 표시·활성 필드, URL 마스킹, 기록 주체를 추가 정리했습니다.

## 공식 참고 자료

- [Playwright Page API](https://playwright.dev/python/docs/api/class-page): DOM·스크린샷·대기 API.
- [Playwright Response API](https://playwright.dev/python/docs/api/class-response): 로드된 응답 본문 수집.
- [Protego 프로젝트](https://github.com/scrapy/protego): robots 규칙 파싱·URL 매칭. HTTP 조회와 상태 처리는 호출 측 책임.
- [RFC 9309](https://www.rfc-editor.org/info/rfc9309/): robots 조회·규칙·캐시 기준. 위 401/403/429 보류는 프로젝트의 초기 정책.

이전 [개발 전 정리](DEVELOPMENT_PREP.md)는 논의 배경으로 보관하고, 구현은 이 문서를 기준으로 시작한다.
