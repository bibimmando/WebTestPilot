# 2단계 지시: 즉시 보고 인용의 시점 맞추기, 과거 기록 근거 정리

한국어 주석. `qa/`만 고친다. 커밋하지 않는다. 유료 호출·외부 사이트 금지. 1단계 결과(관찰 독립 저장, evidence.steps 등)는 이미 들어가 있다. 합의안 `docs/design/EXPLORE_PROBE_agreed.md` 항목 7·8과 "합의 실행안 2"를 구현한다.

## 할 일

1. **report_issue 인용은 현재 화면에서만** (`src/explore.ts` report_issue, browserTools의 `shown`/`screenDiff`)
   - 지금은 `seen` 전체(대화 내내 보여 준 화면)에서 인용을 찾는다. 이전 화면·변경 전 값·사라진 요소 줄·하네스 안내(정책 차단, 진행 줄, 오류)를 인용해도 통과하고, 스크린샷은 현재 화면이라 시점이 어긋난다.
   - 바꿀 것: report_issue가 호출되면 **그 순간 페이지의 현재 접근성 snapshot**(browserTools가 쓰는 같은 ai 모드 snapshot)을 새로 읽어, 인용이 그 안에 있는지 확인한다(공백 정규화). 없으면 거부하고 "지금 화면에 없는 글자입니다. 변경 전 값·사라진 요소·도구 안내는 인용할 수 없습니다. 필요하면 snapshot으로 현재 화면을 보고 인용하세요"를 돌려준다.
   - 입력칸 값(textbox 뒤의 값)은 인용 후보로 인정하되, password 칸 값은 인용·저장 모두 금지(가림).
   - 전후 비교 근거(`basis.kind === 'compare'`)의 앞 값은 인용 확인 대상이 아니다. basis.detail에 그대로 둔다.
   - 확인에 쓴 snapshot 발췌(인용이 들어 있는 줄과 그 위 상위 줄 1~2개, 최대 400자)를 evidence.excerpt로 저장한다. 보고서 카드의 근거 칸에 보인다.

2. **과거 기록 근거(groundNote) 출처 정리** (`src/report.ts` groundNote)
   - tool_result 전체가 아니라 **화면 본문 부분만** 검색한다: 각 도구 결과에서 "바뀐 부분(…):", "바뀐 화면:", snapshot 도구 결과 본문처럼 화면을 담은 블록만 꺼낸다. 앞부분 상태 줄("…함. 현재 URL: …"), "테스트 정책이 막은 앱 요청…", "정책 위반", "[진행]", "도구 오류" 등 하네스 문장은 제외한다. 실제 형식은 explore.ts의 결과 문장 조립(약 940~965줄, `text` 변수)을 보고 맞춘다.
   - diff 블록에서 "- " 제거 줄·변경 전 값 표시(screenDiff 형식 확인: `~ 바뀜:`, `→` 등)는 변경 후 값만 인정한다.
   - 인용을 찾기 전에 password 칸 값과, 이름에 비밀번호/password가 들어간 textbox의 값을 가린다(`quotes`와 `line` 양쪽에서 빠지게).
   - 메모를 낸 턴은 note 앞 40자가 **딱 하나의 응답**에만 있을 때만 인정한다. 여러 응답에 있거나 없으면 undefined(근거 미확인).
   - 보고서 표시를 "탐색 기록 일치(참고)"로 낮춘다. "본 순간 보고"(evidence 있음)와 구분.

3. **회귀 테스트(무료)**
   - explore.test: 로컬 페이지에서 (a) 행동 뒤 사라진 문구·변경 전 값을 인용하면 거부, (b) 현재 화면 출력 인용은 통과하고 excerpt가 남음, (c) 정책 안내 문구 인용 거부, (d) password 값 인용 거부.
   - report.test: groundNote가 정책 안내 줄·비밀번호 값을 근거로 쓰지 않음, note가 두 응답에 겹치면 undefined, 화면 블록 안 인용은 찾음.
   - 저장된 실행으로 확인: `node src/report.ts <복사본>`을 아래 폴더에 돌려 `report.json`의 held 관찰 ground에 'POST /api/messages'(정책 안내)와 'abc1234'(비밀번호 확인 값)가 없는지 확인하고 결과를 요약에 적는다.
     C:/Users/lsc05/AppData/Local/Temp/claude/0b23c6113aa2c8c6/dfc395f1-6c31-4efd-9df0-91b9369e5b59/scratchpad/agora-re (이미 복사본이다. 원본 qa/runs는 건드리지 않는다)

## 완료 확인
`cd qa && npx tsc --noEmit -p . && node --test test/report.test.ts test/explore.test.ts test/triage.test.ts`. 바꾼 파일, 판단, 남은 한계를 한국어로 요약.
