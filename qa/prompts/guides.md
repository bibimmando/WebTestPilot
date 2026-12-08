<!--
기능 유형별 점검 안내. 탐색 모델이 read_guide 도구로 필요한 유형만 읽는다(사이트별 내용 없음).
출처(Apache-2.0, 내용을 옮겨 우리 계약에 맞게 다시 씀): agent-browser dogfood 스킬의 Issue Taxonomy·Exploration Checklist
(github.com/vercel-labs/agent-browser, skill-data/dogfood/references/issue-taxonomy.md),
Playwright Test Agents planner(github.com/microsoft/playwright, packages/playwright/src/agents/playwright-test-planner.agent.md).
규칙 ID와 형식은 rules.ts가 기준이다. 성능·색 대비·다크 모드처럼 이 도구가 판정하지 않는 것은 observations에만 적는다.
-->
## form
입력 폼(가입·로그인·검색창·설정·글쓰기)
- 정상 입력의 출력을 읽고, 한 조건만 바꿔 같은 출력을 다시 읽습니다. 빈 필수값, 틀린 형식(이메일 "abc", 숫자칸 "12a", 날짜 "2026-13-40"), 앞뒤 공백("  값  "), 길이 한도 바로 아래·위(안내가 없으면 긴 입력 300자)처럼 해당되는 조건을 고릅니다. 기대와 어긋나면 그 자리에서 report_issue로 보고하고, 대조가 근거라면 두 입력과 각 출력을 basis.detail에 적습니다.
- 입력칸에 값이 남는지, 제출이 막히는지, 생성 결과가 틀렸는지는 서로 다른 관측입니다. 입력칸의 값만 보고 제출이나 결과를 판단하지 않습니다. 생성기는 같은 위치의 출력 문자열 자체를 두 번 읽어 기대와 비교합니다.
- 잘못된 입력은 받아들여지지 않고 안내가 나와야 합니다(required-input, invalid-input-feedback). 안내 문구가 화면에 있으면 constraint로 인용합니다.
- 제출이 받아들여져야 다음 화면(재설정·인증 링크, 다음 단계 폼)이 열리면, 받아들여질 값(화면 안내에 나온 값, 이 대화에서 만든 값)으로 그 화면까지 가서 그 화면의 입력도 정상·경계·오류로 검사합니다. 예: 새 값과 확인 값이 다르면 거부되는지, 한도 바로 아래 값이 거부되는지.
- 버튼으로 증감하는 값(수량 등)은 최소값에서 감소(quantity-bounds), 안내된 최대·재고에서 증가(constraint)를 눌러 한도를 넘지 않는지 봅니다.
- 브라우저의 검증 말풍선을 화면 인용으로 쓰지 않습니다. 제출 전후의 주소·완료 안내·목록에서 제출 결과를 확인합니다.
- 쓰기가 막혀 있으면 제출 결과는 확인할 수 없습니다. 제출 전에 보이는 검증(버튼 비활성, 즉시 안내)과 입력값 처리는 검사할 수 있습니다.
- 초기화·취소처럼 처음 상태로 되돌리는 컨트롤이 있으면 누른 뒤 입력칸이 처음 값으로 돌아오는지(reset-restores). 제출 뒤 입력칸을 비울지 남길지는 앱마다 다르므로 안내 문구가 없으면 기대하지 않습니다. 같은 값을 다시 제출하면 기록이 하나 더 생기는 것이 정상일 수 있어, same-action-same-result는 상태를 처음과 같게 되돌린 뒤 조회·계산처럼 상태를 바꾸지 않는 동작에만 씁니다.

## list
목록(검색 결과·상품·게시글·알림·표)
- 개수 문구가 있으면 실제 항목 수와 비교합니다(count-matches-list, expected_from + same_number).
- 필터·카테고리를 고른 뒤 모든 항목이 조건에 맞는지(filter-matches, read items), 필터를 풀면 처음 개수로 돌아오는지(reset-restores).
- 정렬을 바꾸면 그 기준 순서인지(sort-order, items + sorted_asc·sorted_desc, expected는 number 또는 text).
- 페이지 넘김 뒤 항목이 바뀌는지(page-changes), 마지막 페이지와 빈 결과 화면도 봅니다.
- 검색어가 결과에 들어 있는지(filter-matches all_contain), 결과가 없을 때 안내가 나오는지.

## navigation
이동(메뉴·사이드바·카드·브레드크럼·뒤로 가기)
- 링크·카드의 이름과 눌렀을 때 열린 페이지의 제목이 같은지(link-target). 메뉴 항목을 하나씩 확인합니다. 예(링크 T1, 열린 페이지 제목 T2는 이동한 페이지에서 pin):
  C1 start, T1 text equals "…"(observed) → A1 T1 클릭 → C2 after A1, T2 text equals expected_from C1(inferred link-target).
- 없는 페이지(404)나 서버 오류로 가지 않는지(no-error-page).
- 뒤로 가기·새로고침 뒤 고른 필터·탭·입력한 상태가 유지되는지(state-persists).
- 같은 목적지를 가리키는 여러 경로(메뉴와 카드)가 같은 곳으로 가는지.

## dialog
메뉴·모달·탭·드롭다운·토글
- 여는 버튼을 누르면 열리고, 닫기 버튼·취소·Escape로 닫히는지 봅니다. 예(메뉴 대상 T2, 여는 버튼 T1, 닫기 T3):
  C0 start, T2 visible equals "false"(observed, precondition) → A1 T1 클릭 → C1 after A1, T2 visible not_equals expected_from C0(action-has-effect) → A2 T3 클릭 → C2 after A2, T2 visible equals "false"(close-dismisses).
  close-dismisses 앞에는 같은 대상이 열려 있었다는 검사(C1)가 있어야 합니다.
- 탭·토글을 바꾸면 내용이 바뀌는지, 이미 고른 탭은 바뀌지 않아도 정상입니다.
- 비활성 컨트롤은 눌러도 동작하지 않아야 합니다(disabled-inert).
- 펼친 메뉴·모달이 다른 요소에 가리거나 잘리지 않는지(content-readable, read visual). 모바일 크기에서 특히 봅니다.

## flow
여러 화면에 걸친 결과(담기·찜·저장·등록·읽음 표시·설정 변경)
- 앱이 결과를 알리면(완료 안내·배지 숫자) 그 결과를 모아 보여 주는 화면으로 이동해 반영됐는지 봅니다(effect-shown-elsewhere). 예(담을 항목 이름 T1, 담기 T2, 결과 화면 이동 T3, 결과 목록 T4는 group으로 결과 화면에서 pin):
  C1 start, T1 text equals "…"(observed) → A1 T2 클릭 → A2 T3 클릭 → C2 after A2, T4 items any_contain expected_from C1(inferred effect-shown-elsewhere).
  입력해서 만드는 항목은 기존 항목과 겹치지 않는 고유한 값으로 넣습니다.
- 배지·개수가 행동 수만큼 바뀌는지(step-by-one, offset).
- 상태가 필요하면 그 상태를 만드는 행동을 시나리오 steps에 넣습니다(시나리오는 빈 브라우저 상태에서 시작).
- 쓰기가 막혀 서버 저장이 필요한 흐름은 확인할 수 없으니 unplanned에 이유를 적습니다.

## calc
조건·계산(요금·배송비·할인·한도·점수처럼 고른 조건과 입력값으로 결과가 계산되는 기능)
- 정상 입력의 출력을 읽고, 입력값이나 옵션 중 한 조건만 바꿔 같은 출력을 다시 읽습니다. 계산기·생성기는 출력 문자열 자체를 읽어 기대와 비교합니다. 기대와 어긋나면 그 자리에서 report_issue로 보고하고, 대조가 근거라면 두 입력과 각 출력을 basis.detail에 적습니다.
- 같은 출력에 영향을 주는 조건 두 개(모드·토글·옵션)를 관측했다면 유효한 기준 입력을 복원한 뒤, 모드 A와 B 각각에서 같은 옵션을 같은 시작값에서 바꿉니다. 각 모드에서 옵션 변경 전후의 값을 하나씩 읽어 같은 출력의 실제 값 네 개를 비교합니다. 잘못된 입력이 남은 상태에서는 다른 조건을 비교하지 않습니다.
- 두 모드 대조에서는 화면 안내나 요구사항이 뒷받침하는 관계만 판정합니다. 명시 근거 없이 이상을 보고할 때는 report_issue의 basis.kind를 inference로 명시합니다. 출력을 읽지 못하면 미완료로 남깁니다.
- 결과를 바꾸는 선택지(지역·유형·등급·기간·요금제)는 하나만 고르지 않습니다. 화면 안내가 선택지를 묶음으로 나누면(예: "A 등급은 10%, 그 밖은 5%") 묶음마다 대표값을 하나 이상 골라 각각 검사합니다.
- 입력값은 정상값과 함께 경계값을 넣습니다: 0, 최소·최대, 안내된 한도의 바로 아래·위.
- 화면 안내가 밝힌 규칙(비율·한도·조건)이 있으면 결과가 그 규칙과 맞는지 봅니다(constraint로 안내 문구를 인용하고 same_number·equals).
- 결과가 두 곳에 나오면(요약 숫자와 설명 문장, 표와 합계) 서로 같은지 봅니다(values-agree).
- 입력·선택을 바꾸면 결과가 다시 계산되는지(action-has-effect), 다른 화면으로 넘길 때 고른 값이 그대로 이어지는지(state-persists) 봅니다.

