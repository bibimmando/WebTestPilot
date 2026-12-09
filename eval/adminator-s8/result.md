# Adminator s8 새 WTP 보고서 재현 검증

## 결론

보고서 주소 `http://13.124.7.113:8083/`에서 `.env` 계정으로 로그인했다. 화면에는 Adminator 대시보드와 Calendar, Chat, Email, People이 모두 있어 명세의 Admin Page 배포로 확인했다. 명세 문서 자체가 버전 불일치를 경고하므로 14개 결함을 현재 배포에 모두 활성이라고 가정하지 않았다.

발표 인정 범위는 24건(2장 버그 3, 5장 화면 점검 3, 6장 탐색 결함 후보 18)이다. 실제 결함 판정은 7건이며 중복 원인을 합치면 5건이다. 명세 적중은 N4 한 건이다. 공유 서버 쓰기 금지로 12건은 UNVERIFIABLE이다.

| 섹션 | 항목 | TP_SPEC | TP_EXTRA | MINOR | FP | UNVERIFIABLE | 고유 실제 결함 | 명세 적중 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2장 버그 | 3 | 0 | 2 | 0 | 1 | 0 | 2 | 0 |
| 5장 화면 점검 | 3 | 0 | 1 | 0 | 2 | 0 | 1 | 0 |
| 6장 판단 보류 | 18 | 1 | 3 | 0 | 2 | 12 | 2 | 1 |
| 합계 | 24 | 1 | 6 | 0 | 5 | 12 | 5 | 1 |

정밀도는 `(TP_SPEC + TP_EXTRA) / (TP_SPEC + TP_EXTRA + FP) = 7/12 = 58.3%`다. 판단 보류에서 확인한 실제 결함은 항목 4건, 중복 제거 2건(`http-randomuuid-write-failure`, `people-email-recipient-missing`)이다.

제외 범위는 8장 5건과 부록 C 22건, 합계 27건이다. 8장과 부록 A는 같은 미판정 5건을 중복 집계하지 않았다.

## 고유 실제 결함

| defect_key | 판정 | 대표 항목 | 근거 |
|---|---|---|---|
| `new-task-no-reset` | TP_EXTRA | BUG-S101.C2 | New task 뒤에도 Title 값 유지 |
| `mobile-header-overlap` | TP_EXTRA | BUG-MOBILE-HEADER | 390px Chat 머리말이 C만 남고 가려짐 |
| `low-contrast-controls` | TP_EXTRA | SCREEN-01 | New chat 글자·배경 모두 흰색, 1:1 |
| `http-randomuuid-write-failure` | TP_EXTRA | PENDING-16 | 달력 읽기 전용 진입만으로 randomUUID 오류 |
| `people-email-recipient-missing` | TP_SPEC (N4) | PENDING-18 | People Email 뒤 Compose To가 빈 값 |

## 명세 적중

| ID | 명세 요약 | 새 WTP |
|---|---|---|
| F2 | 발송 성공 뒤 수신자 미전달 | 미발견/쓰기 제한 |
| F3 | 공유 채팅방에서 참가자가 자기 메시지만 봄 | 미발견 |
| F4 | 오늘 일정 경계를 UTC로 계산 | 미발견 |
| F5 | 메일 검색에서 본문 제외 | 미발견 |
| N2 | Calendar 메뉴가 Chat으로 이동 | 미발견 |
| N3 | 둘째 일정 링크가 첫째 상세를 엶 | 미발견 |
| N4 | People Email 링크가 수신자를 전달하지 않음 | **적중** |
| N5 | 휴지통 메일 링크 후 Inbox 선택 | 미발견 |
| U1 | 한국어가 사각 글리프로 표시 | 미발견 |
| U2 | 메일 라벨 체크·활성 강조 누락 | 미발견 |
| U3 | PC 일정 모달 220x160px 축소 | 미발견 |
| V1 | 일정 반복 간격에 음수 허용 | 미발견 |
| V2 | 불완전 주소 초안 저장 허용 | 미발견/쓰기 제한 |
| V3 | 200자 제목을 UI에서 발송 거부 | 미발견/쓰기 제한 |

## 이전 결과와 비교

이전 WTP의 고유 실제 결함과 겹치는 것은 5개(`http-randomuuid-write-failure`, `new-task-no-reset`, `mobile-header-overlap`, `low-contrast-controls`, `people-email-recipient-missing`)다. 새로 추가된 고유 결함은 없다. 이전 WTP가 기록했지만 이번 새 보고서의 실제 결함으로 남지 않은 키는 `calendar-route-chat`, `calendar-toolbar-overlap`, `chat-messages-missing`, `korean-glyph-squares`다. 이 중 달력 툴바 겹침은 새 보고서에도 있었지만 현재 화면에서 직접 비재현됐다. 나머지는 이번 보고서가 보고하지 않은 항목이며 이번 작업에서 별도 회귀 검사는 하지 않았다.

이전 dogfood와 겹치는 고유 결함은 `http-randomuuid-write-failure` 한 개다. 새 WTP만의 현재 고유 결함은 `new-task-no-reset`, `mobile-header-overlap`, `low-contrast-controls`, `people-email-recipient-missing` 네 개다. 이전 dogfood가 기록했지만 이번 새 보고서의 실제 결함으로 남지 않은 키는 `calendar-route-chat`, `calendar-toolbar-overlap`, `chat-messages-missing`, `header-dropdown-body-narrow`, `find-messages-low-contrast`다.

## 대표 사례

1. `shots/tasks-new-task-reset.png`: 서버 쓰기 없이 폼 초기화 계약 위반을 재현했다.
2. `shots/people-email-empty.png`: People의 Email 링크가 Compose로 이동하지만 To가 비어 있어 명세 N4와 일치한다.
3. `shots/chat-contrast.png`: New chat이 흰 배경·흰 글자로 실제 1:1 대비다.

달력 툴바 오탐 근거는 `shots/calendar-toolbar.png`다. Today·Next와 Day·Week는 시각적으로 떨어져 있고 DOM 좌표도 겹치지 않았다. 모바일 머리말 결함은 `shots/mobile-header-chat.png`에 남겼다.

## 오탐과 확인 한계

- 달력 툴바 가림 3개 보고 항목은 현재 배포의 1440x900 화면과 DOM 좌표를 확인하지 않은 시각 판정 오류다.
- 최근 대화 카드 무반응은 실제로 방 URL로 이동했다. 읽음 처리 POST는 차단해 서버 상태는 바꾸지 않았다.
- 한 글자 검색은 `minlength=2`와 브라우저 validationMessage가 제출을 정상 차단한다. 이전 결과 문구가 남는 것만으로 앱 결함이라 볼 요구 근거가 없다.
- 작업 저장, 메일 발송, 초안 저장 등 12건은 공유 서버 쓰기 금지 때문에 UNVERIFIABLE이다. 보고서 증거만으로 TP나 FP를 추정하지 않았다.

## 검증 조건

- 실제 검사는 각 대표 경로 1회가 원칙이며 같은 원인은 `dup_of`로 묶었다.
- 로그인 외 POST는 브라우저 네트워크 단계에서 차단했다. 최근 대화 확인 중 발생한 읽음 처리 POST도 모두 차단됐다.
- 비용은 보고서의 `spentUsd=0`, 실행 시간은 `durationMs=1,586,018`(약 26.4분)이다.
- 최초 보고서, 이전 검증 결과, 명세 정답표는 수정하지 않았다.
