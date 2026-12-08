# Adminator 새 WTP probe 재현 검증

검증 시각은 2026-12-09 04:44 KST다. 보고서의 `http://13.124.7.113:8083/`를 사용했고, 로그인 뒤 `Dashboard · 2026 Redesign Preview`, Calendar·Chat·Email·People 화면을 확인해 명세의 Admin Page 배포로 식별했다. 계정 값은 기록하지 않았다. 로그인 뒤 POST 요청은 차단했으며 서버 데이터 쓰기는 없었다.

## 결과 요약

| 섹션 | 보고 항목 | TP_SPEC | TP_EXTRA | MINOR | FP | UNVERIFIABLE | 고유 실제 결함 | 명세 적중 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 버그 | 7 | 0 | 1 | 0 | 6 | 0 | 1 | 0 |
| 화면 점검 | 3 | 0 | 1 | 0 | 2 | 0 | 1 | 0 |
| 판단 보류/탐색 후보 | 12 | 1 | 3 | 0 | 1 | 7 | 2 | 1 |
| 합계(검증 대상) | 22 | 1 | 5 | 0 | 9 | 7 | 4 | 1 |
| 제외 | 28 | - | - | - | - | - | - | - |

정밀도는 항목 기준 `(TP_SPEC+TP_EXTRA)/(TP_SPEC+TP_EXTRA+FP) = 6/15 = 40.0%`다. 중복 제거한 실제 결함은 4개이며, 판단 보류에서 확인된 것은 4항목/2개 고유 결함이다. 제외 28건은 8장·부록 A 4건과 부록 C 24건으로, probe 지침에 따라 검증하지 않았다. 개선 제안 33건도 범위 밖이다.

새 실행 메타데이터는 비용 `$0`, 실행 시간 1,545,076ms(약 25분 45초)다.

## 고유 실제 결함

| defect_key | 판정 | 근거 | 이전 key 재사용 |
|---|---|---|---|
| `mobile-header-overlap` | TP_EXTRA | 390px에서 Chat 머리말이 `C`만 남고 Search work에 가림 | 예 |
| `low-contrast-controls` | TP_EXTRA | New chat 글자·배경이 모두 흰색(1:1) | 예 |
| `http-randomuuid-write-failure` | TP_EXTRA | `calendar.html?new=1`의 읽기 전용 진입/Quick add에서 오류와 폼 미표시 | 예 |
| `people-email-recipient-missing` | TP_SPEC / N4 | 회원 카드 Email → `compose.html`, To는 빈 값 | 예 |

## 명세 14건과 현재 배포

| 명세 | 새 WTP 적중 | 이번 현재 배포 확인 |
|---|---|---|
| F2 발송 후 수신자 미전달 | 아니오 | 쓰기·복수 세션이 필요해 미확인 |
| F3 공유 채팅 참가자별 자기 메시지만 표시 | 아니오 | 복수 계정/읽음 쓰기가 필요해 미확인 |
| F4 오늘 일정 UTC 경계 | 아니오 | 경계 데이터가 필요해 미확인 |
| F5 메일 본문 검색 제외 | 아니오 | 고정 데이터 조건을 확정하지 못함 |
| N2 Calendar가 Chat으로 이동 | 아니오 | **활성 확인**: Calendar 링크 `href=chat.html`, 클릭 후 Chat |
| N3 둘째 일정이 첫째 상세를 엶 | 아니오 | 현재 Upcoming 데이터 부족으로 미확인 |
| N4 People Email 수신자 누락 | **예** | **활성 확인**: To 빈 값 |
| N5 휴지통 링크 뒤 Inbox 선택 | 아니오 | 대상 메일 데이터 부족으로 미확인 |
| U1 한글 사각 글리프 | 아니오 | **활성 확인**: Chat 화면에서 한글이 네모 글리프로 렌더링 |
| U2 메일 라벨 체크·활성 강조 누락 | 아니오 | 상태 변경 조건이 필요해 미확인 |
| U3 PC 일정 모달 220×160px | 아니오 | 모달이 선행 randomUUID 오류로 열리지 않아 미확인 |
| V1 반복 간격 음수 허용 | 아니오 | 일정 생성 쓰기 금지로 미확인 |
| V2 불완전 주소 초안 저장 허용 | 아니오 | 초안 저장 쓰기 금지로 미확인 |
| V3 200자 제목 UI 발송 거부 | 아니오 | 메일 발송 쓰기 금지로 미확인 |

명세 문서가 경고한 버전 불일치 때문에 14건 전체가 켜졌다고 가정하지 않았다. 실제 화면에서 N2·N4·U1만 활성임을 확인했고, 새 WTP의 명세 적중은 N4 한 건이다. N2와 U1은 현재도 보이지만 새 보고서가 놓쳤다.

## 이전 WTP·dogfood 비교

이전 WTP의 고유 실제 defect_key는 9개, 새 WTP는 4개이며 교집합은 새 WTP의 4개 전부다. 새 WTP만의 고유 결함은 없다.

| 이전 WTP에만 있는 key | 이번 현재 상태 | 비교 결론 |
|---|---|---|
| `calendar-route-chat` | 재현, N2 | 새 WTP가 놓침 |
| `korean-glyph-squares` | 재현, U1 | 새 WTP가 놓침 |
| `calendar-toolbar-overlap` | 현재 1440px에서 재현 안 됨 | 새 보고서도 주장했지만 이번 검증에서는 FP |
| `chat-messages-missing` | 대표 방 본문 메시지가 정상 표시됨 | 현재 결함으로 확정하지 않음 |
| `new-task-no-reset` | 쓰기·상태 조건 때문에 재확정하지 않음 | 이전 결과에만 남김 |

dogfood의 고유 실제 결함 6개와 새 WTP의 교집합은 `http-randomuuid-write-failure` 1개다. 새 WTP 쪽에만 있는 것은 모바일 머리말, 저대비 조작 요소, N4 세 개다. dogfood에만 있던 N2는 현재도 재현되어 새 WTP의 명확한 누락이다. 나머지 dogfood-only 항목은 현재 재현 여부를 별도로 확정하지 않았다.

## 오탐 원인

- 브라우저 기본 검증을 무시하고 앱 상태 문구만 비교했다. 한 글자 검색은 `minlength=2`가 제출을 막고 구체적 안내를 표시했다.
- 증거 수집기의 password 마스킹을 사이트의 자홍색 UI 가림으로 해석했다. 데스크톱·모바일 모두 실제 입력칸은 흰색이었다.
- 화면 캡처의 일시적/잘못된 배치를 현재 DOM의 겹침으로 확정했다. 달력 Today·Next와 Day·Week는 현재 위치상 겹치지 않았다.
- 같은 원인을 페이지·뷰포트·탐색 메모에서 반복 보고했다. 모바일 머리말, 달력, randomUUID는 각각 하나의 defect_key로 묶었다.

## 대표 증거

1. 모바일 머리말 겹침: `shots/mobile-header-chat.png`
2. Chat 저대비와 U1 한글 글리프: `shots/chat-desktop.png`
3. N4 People Email 수신자 누락: `shots/people-email-empty.png`

그 밖에 달력 비재현/오류는 `shots/calendar-toolbar.png`, password 오탐은 `shots/signup-passwords-desktop.png`와 `shots/signin-passwords-mobile.png`, 검색 기본 검증은 `shots/search-one-char.png`에 남겼다. 원시 측정값과 차단된 쓰기 요청은 `verification.json`에 있다.

## 확인하지 못한 항목

메일 발송 3건, 작업 생성·저장 2건, 초안 저장 1건, 모의 메일 검증 1건은 공유 서버 쓰기 금지 때문에 UNVERIFIABLE이다. 화면과 버튼까지는 확인했지만 보고서의 실행 결과를 그대로 믿어 TP로 올리지 않았다. Chat 읽음 처리 POST도 차단했으며, 차단 사실은 원시 기록에 남겼다.
