> 보관 자료: 작성 당시의 계획·경로·검증 기록입니다. 현재 개발 기준은 저장소 루트의 `integration/README.md`와 `docs/README.md`입니다.

# WebTestPilot 통합 착수 목록

작성일: 2026-10-10. 세부개발계획 v0.6 / JSON 연결규격 v0.2 기준의 현재 코드 차이와 개발 순서다. 아래 작업은 구현 완료 기록이 아니다.

## 1. 검토 기준

- [세부개발계획 v0.6](../../docs/project-alignment/WebTestPilot_세부개발계획_초안.md).
- [JSON 최소 연결규격 v0.2](../../docs/project-alignment/WebTestPilot_JSON_연결규격_초안.md).
- [공용 개발·통합 가이드](../../docs/INTEGRATION_GUIDE.md).
- [전처리 AI 입력·조작 증거 규격](../../teams/member-01/page-preprocessor/docs/AI_INPUT_CONTRACT.md).
- [member-06 코드 리뷰](../../docs/reviews/WebTestPilot_member-06_코드리뷰.md).

원격 development HEAD도 읽기 전용으로 확인했으며 `c5290bb6ca3efeb51296e37a0efdffdbc4176dd7`로 리뷰 대상과 같다. 전처리는 현재 `teams/member-01/page-preprocessor/`, AI/MCP는 해당 커밋의 member-06 소스를 대조했다. 현재 로컬 체크아웃에는 member-02/member-06의 전체 실행 모듈이 없고, member-06은 `.tools/member06-review-c5290bb/`에 검토 사본으로 존재한다. 실제 통합은 공식 development 소스와 기존 로컬 작업을 정리한 경로에서 진행해야 한다.

## 2. 최신 합의에서 유지할 원칙

1. 기존 `ai_input/1`, snapshot, action, async callback을 재사용한다.
2. 검사 입력·실행 결과·판정 기록을 논리적으로 구분하고 공통 ID로 연결한다. 새 스키마 이름과 세부 필드는 아직 검토 제안이다.
3. 같은 모델의 Claude 표준 tool_use/tool_result 루프에서 실제 행동 후 새 관찰을 반영한다.
4. 프로그램이 흐름별 대화와 실제 행동을 보존한다. 별도 API 호출 사이에 기억이 자동 공유된다고 가정하지 않는다.
5. 미실행이 확인된 단순 요청 오류의 교정은 최대 1회다. 실행 결과가 불명확하면 변경 행동을 자동 반복하지 않는다.
6. 후보의 추가 1회 재현은 실제 기록한 행동과 같은 승인된 시작 조건을 사용하며 오류 교정과 구분한다.
7. F3를 고정 탐지 목표로 삼지 않는다. 제공된 승인 페이지를 사용하고, 정답/배포 조건이 확보된 범위에서 평가한다.
8. 공용 규격은 전처리팀, 모델·도구 루프·판정은 AI팀, 전체 실행 코드 통합은 PM이 주도한다.

## 3. 문서와 코드의 차이

| 항목 | 현재 구현 | 필요한 개발 |
|---|---|---|
| 공식 실행 기준 | 로컬 브랜치·remote·검토 사본이 다르고 AI 패키지가 src 이름을 공유 | 통합 소스 위치·import·진입점·의존성 정리 |
| 브라우저 | 전처리는 자체 async Chromium/Page, member-06은 sync CDP Page를 별도 연결 | 전처리 소유 브라우저·탭과 MCP 공동 연결, 수명/종료 책임 |
| 모델 입력 | ai_input/1은 있지만 member-06 실행 루프가 payload를 본문 관찰로 교체 | 실제 observation 보존, 사이트/흐름 문맥과 합쳐 전달 |
| 도구 API | 계획 JSON의 decision/check_id/steps, 응답은 end_turn만 허용 | tools 정의·tool_use 처리·대응 tool_result·대화 이력 |
| 대상 | 수동 control_id→selector, 전처리 key와 별개 | 현재 snapshot의 key/locator와 실제 MCP target 연결·재검증 |
| 실행 결과 | 별도 before/after 본문·PNG·도구 이름 | SnapshotAPI.action으로 감싸 새 ai_input/diff/오류/증거와 연결 |
| 실행 기록 | 전처리 action과 member-06 trace에 각각 일부 정보 존재 | run/flow/action/tool_use/snapshot 식별자·실제 요청 인자·안전한 재생 값 연결 |
| 오류 복구 | 실패/timeout 기록 후 중단, 실행 확실성/교정 연결 없음 | not_executed/executed/unknown 판단 근거와 최대 1회 교정 정책 |
| 판정 | 등록한 text_contains/url_equals의 로컬 판정 | 기대 근거·실제 관찰·참조를 검증하는 모델 판정 경로 |
| 재현 | not_attempted | 승인된 시작 조건 복원과 실제 행동의 추가 1회 재생 |
| 상세 저장 | 기존 callback은 passed/failed/not_run·snapshot·URL만 소비 | 상세 실행/판정 결과 저장과 callback 상태 변환 |
| UI 입력 | 전처리 full-page PNG, member-06 viewport PNG 경로 | 공용 증거에 viewport/scroll 연결, 필요한 경우 실제 image 블록 |

특히 현재 `claude_client.py`는 stop_reason이 end_turn이 아니면 오류로 처리하고 text를 JSON으로 파싱한다. 정상 tool_use 응답도 거절하므로 표준 도구 루프는 기존 함수에 MCP 연결만 덧붙여 완성되지 않는다. 기존 증거 분석 API는 유지하면서 실행용 메시지 응답·도구 교환을 처리할 경계를 확장한다.

공식 규약에서는 tool_use의 id/name/input을 실제 실행에 사용하고 해당 id를 가진 tool_result를 반환한다. 응답 교환의 assistant/user 메시지 구조와 필요한 이미지 블록을 보존한다. [Claude 공식 도구 결과 문서](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls#handling-results-from-client-tools)

## 4. 착수 작업과 완료 기준

### T01 — 통합할 소스와 실행 기준 정리

- 주도: PM. AI·전처리 각 담당 확인.
- 작업: 공식 member-01/member-06 소스 위치를 맞추고 `src` 패키지 충돌을 해결한다. member-02의 필요한 분석 기능은 재사용 범위를 확인한다.
- 완료: 새 개발자가 안내된 경로/명령으로 무과금 준비를 실행하고 실제 ai_input/1을 읽을 수 있다. 검토 사본을 공식 제품 경로처럼 사용하지 않는다.
- 주의: 기존 로컬 변경을 버리거나 dirty checkout에서 일괄 덮어쓰는 작업을 하지 않는다.

### T03 — 같은 탭의 MCP 행동을 전처리 증거로 감싸기

- 주도: 전처리·member-06 공동, PM 통합.
- 작업: 브라우저/CDP endpoint와 탭 선택을 연결한다. 기존 async Page 조작은 같은 이벤트 루프에서 수행하고 동기 Playwright runtime을 콜백 안에서 그대로 시작하지 않는다.
- 재사용: MCP 세션·도구 목록/스키마 조회·실행 가드·같은 탭 검증 아이디어.
- 보완: 기존 전처리는 CDP endpoint 주입이 없고 member-06은 context/탭 한 개 조건을 요구한다. 실제 생성·연결 조합을 검증하고 연결 인터페이스를 함께 조정한다.
- 완료: 모델 없이 로컬 fixture에서 MCP 행동 하나를 실행하고 같은 탭의 before/after snapshot·diff·PNG·action ID가 연결된다. 실패·취소 시 증거가 남으며 소유자가 브라우저를 한 번 정리한다.

### T04 — 공용 JSON 변환과 ID/오류 의미 구현

- 주도: 전처리팀 규격 관리, AI팀 변환/소비 검토, PM 연결.
- 작업: 입력 observation에 반환된 ai_input/1을 유지한다. 실행 결과가 원 action/snapshot·도구 요청·증거를 참조하고 판정도 같은 ID를 사용하도록 한다.
- 실행 여부와 관찰 여부를 구분한다. 기존 failed/capture_failed만으로 미실행이라고 추정하지 않는다.
- 완료: 실제 산출물에서 입력→tool request→action→snapshot→판정의 참조가 유효하다. 관찰 실패·촬영 실패·누락을 전달한다. 없는 사진·재현 결과를 생성하지 않는다.
- 범위: 필요한 경계의 작은 변환부터 구현한다. 모든 과거 형식을 지원하는 범용 호환 계층은 선행하지 않는다.

### T05 — 사이트·페이지·흐름 입력 조립과 대상 연결

- 주도: AI팀 조립, 전처리팀 관찰/대상 지원.
- 작업: 기존 payload 유실을 해결하고 최신 ai_input/1·사이트 요구사항·허용 행동·남은 한도·실제 이력의 출처를 유지한다.
- 수동 selector 목록 대신 전처리의 검증된 대상에서 허용 도구 대상을 연결한다. control_key·snapshot_id와 서버가 지원하는 selector/ref를 구분한다.
- 모델에 컨트롤 문맥과 허용 행동·안전한 테스트 값/제약을 제공하고, 실행 직전에 대상을 다시 검증한다.
- 완료: 폼 제약·quality/omitted가 실제 모델 요청에 있고, 오래된 대상은 재관찰 또는 미완료로 처리한다. 페이지 이동 뒤 새 대상으로 갱신할 수 있다.

### T06 — 표준 모델·도구 왕복과 제한된 교정

- 주도: AI팀. PM이 T03/T04/T05와 통합.
- 작업: tools 정의, tool_use content와 ID 보존, 요청 검증, MCP 실행, tool_result에 실행 결과 JSON/필요 이미지 전달, 다음 메시지 요청을 구현한다.
- 실제 내용: 행동 전후의 새 ai_input와 diff·오류·품질을 제공한다. after_ai_input_ref나 사진 경로만 던지는 것으로 끝내지 않는다.
- 제한: 허용 도구/행동·시간·요청·행동 수·반복·교정 한도를 프로그램에서 확인한다. 중첩/병렬 action은 지원하지 않는다.
- 교정: 미실행이 확인된 단순 오류만 원 시도에 연결해 최대 1회. timeout·실행 불확실·관찰 실패에는 같은 변경 행동을 자동 반복하지 않는다.
- 완료: 모의 tool_use→실행→같은 ID의 tool_result→후속 응답이 연결되고 실패/교정 경계도 검증된다. 이후 명시적 유료 실험으로 실제 API 연결을 확인한다.

### T07 — 모델 판정·추가 재현·상세 결과 저장

- 주도: AI팀, 전처리 증거/시작 조건 협업.
- 작업: 기대/출처·실제 결과·action/snapshot 참조·검토/미완료 사유를 가진 판정 기록을 검증·저장한다. 등록 문구 포함/URL 일치 검사는 확인 가능한 보조 조건으로 재사용한다.
- 재현: 후보의 실제 행동·안전한 입력/참조·시작 조건을 보존하고 승인된 준비 방법으로 추가 1회 재생한다. 교정이나 새 AI 탐색과 구분한다.
- 완료: 최초/재현 증거가 구별되고, 재현 실패·준비 불가 사유도 보존된다. 판정 JSON 오류로 사이트 행동을 반복하지 않는다.

### T08 — 전체 실행 진입점과 통합 검증

- 주도: PM 직접 통합, 각 파트 협업.
- 작업: URL 탐색→async 검사 콜백→모델/도구 루프→다음 URL→부분 결과 저장을 하나의 실행으로 연결한다.
- 상세 결과 저장과 기존 callback의 passed/failed/not_run 변환을 명시한다. 모델 계획·행동 완료·판정·재현을 별도로 집계한다.
- 완료: 제공된 승인 페이지에서 실제 행동·후속 관찰·판정·재현 또는 미완료 이유·JSON·증거·종료 이유가 추적된다. 정답이 확보된 조건만 정상/결함 독립 평가한다.

## 5. 개발 순서와 분담

```text
T01 실행 기준
    ↓
T03 같은 탭 + action 증거 연결
    ↓
T04 공용 변환 확정 / T05 입력·대상 조립
    ↓
T06 표준 tool_use/tool_result 왕복·실패 처리
    ↓
T07 판정·실제 추가 재현·상세 저장
    ↓
T08 전체 URL 순회와 부분 결과 통합 검증
```

T04의 틀과 입력 예시, T02의 제공 페이지 실행 정보 정리는 먼저 병행할 수 있다. 연결 제약이 확인되기 전에 상세 필드/설정을 확정하지 않는다. 테스트 페이지팀의 신규 단일 결함 개발을 기다리지 않는다.

| 담당 | 먼저 맡길 일 |
|---|---|
| PM/본인 | 공식 실행 기준·브라우저 소유·최소 통합 진입점, 파트 연결/검수 |
| 다른 전처리 팀원 | 공용 JSON 대응/검증, 실제 ai_input·action 증거 참조, viewport/결과 문맥 보완 |
| member-06 | 기존 탭에 붙는 MCP 어댑터, 도구 스키마·대상/권한 검증·실행 결과 |
| member-02 | 입력/이력 조립, 표준 Claude 도구 루프, 판정·추가 재현·상세 결과 |
| 테스트 페이지팀 | 진행 중 페이지/결함의 실행 버전·시작 조건·승인된 복원/정답 자료 공유 |

위 사람별 제안은 PM이 조정할 배정안이다. 기존 파트 내부 작업 책임은 유지한다.

## 6. 지금 첫 개발 단위

**기존 async 검사 콜백에서 공용 입력을 조립하고, 모델 없이 MCP 행동 하나를 SnapshotAPI.action으로 감싼 뒤 공용 실행 결과를 반환하는 연결**을 먼저 만든다.

이 단위로 브라우저 공유·대상 연결·ID·증거·async 경계가 확인되면 다음에 표준 모델 루프를 붙인다. F3를 찾아내는 경로를 하드코딩하거나 모든 네 범주·PDF·웹 화면을 이 첫 단계에 넣지 않는다.

## 7. 문서 정리와 후속 범위

- INTEGRATION_GUIDE의 inspection_plan/1·자연어 시나리오 예시는 이전 초안이다. 새 도구 루프와 경쟁하는 실행 규격으로 사용하지 않는다. 실제 코드 변경과 함께 안내를 갱신한다.
- proposed_checks/suggested_checks 문제는 기존 분석 결과 연동 경로를 유지할 때 수정해야 한다. 새 핵심 실행은 자연어 exact-match 매핑에 의존하지 않도록 공용 입력과 표준 도구 요청을 사용한다.
- JSON v0.2의 스키마 이름·nullable/enum·상세 필드는 여전히 제안이다. 실제 변환·예시·검증을 함께 맞추고 고정한다.
- 전처리팀 역할 분담 문서의 F3 첫 사례 후보 표현 등은 최신 v0.6에 맞춰 후속 정리한다.
- 로그인/등록 초기화, 더 넓은 상태/연결 흐름, 모바일·viewport/UI 문맥은 첫 연결 이후 필수 범위로 확대한다.
- PDF·웹 화면·비용/정확도 최적화·벤치마크 확대는 전체 검사 루프가 연결된 뒤 진행한다. 웹 화면 담당은 프로토타입 이후 전처리팀 여력에 따른 조건부 배정이다.

이번 작업은 문서/소스 대조와 착수 목록 작성이다. 새 제품 코드·모델/MCP 실행·유료 API 검증·GitHub 업로드를 수행한 기록이 아니다.
