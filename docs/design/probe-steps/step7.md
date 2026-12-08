# 7단계 지시: 형제 페이지 미실행 클릭은 판정 못 함, 턴 배분 보완, 두 모드 대조 안내

한국어 주석. `qa/`만 고친다. 커밋하지 않는다. 유료 API·외부 사이트 금지. 합의 근거: `docs/design/probe-steps/round3-a.md`(Codex astra 의견, Claude 동의). ②(형제 페이지 묶기)는 이번에 하지 않는다.

1. **형제 페이지(variant) 미실행 클릭 → incomplete** (`src/triage.ts` systemVerdict)
   - 조건: 시나리오가 `variantOf`, 항목 kind=act, class `not_applicable`, observed가 대상 0건으로 실행 안 됨(`not_executed:target_changed:0` 등)이고, 그 요소의 존재를 요구하는 근거(요구사항·화면 안내)가 없음 → `incomplete`(사유: "형제 페이지에 같은 이름의 대상이 없어 실행하지 않음: 페이지마다 다른 내용일 수 있음"). 원본 결과·대상·뒤 검사 not_run은 보존.
   - 검사(kind=check)의 not_applicable, 요구사항·화면 안내 근거가 있는 경우, 실행 여부 불명확은 기존대로.
   - 저장 실행으로 확인: `qa/runs/css-full-2026-12-08T18-08-11-696Z`를 scratchpad에 복사해 보고서를 다시 만들고 S25.A1·S26.A1이 보류→판정 못 함으로 가는지, 다른 보류는 그대로인지 요약에.
2. **턴 배분 보완** (`src/explore.ts` turnTier, 필요하면 `src/structure.ts`)
   - layout으로 빠진 입력 묶음 때문에 form 밖 입력이 많은 화면이 complex가 안 되는 문제. 방문 3쪽 이상인 지도에서, 해당 페이지 shape에 `field:5+`이고, 반복 공통 영역 폼(최소 3쪽·방문 60% 기준, 기존 서명 재사용)을 뺀 필드 합계가 5개 이상이면 complex(기존 배수)로.
   - 저장된 지도(아래)에 대입해 승급되는 종류를 요약에 적는다: css-full(홈 1종 예상), 그리고 C:/Users/lsc05/Documents/ChatGPT/WebTeste/qa/runs/의 maison8081-v4-…, jipteo8003-final-…, agora8001-final-…, adminator8083-sub-… 의 explore.json/site-structure.json(각 0종 예상). 예상과 다르면 이유를.
3. **두 모드 대조 안내** (`prompts/guides.md` calc, 필요하면 `src/explore.ts` held.status 한 번 안내)
   - 같은 출력에 영향을 주는 조건(모드·토글·옵션) 두 개를 봤으면, 유효한 기준 입력을 복원한 뒤 모드 A·B 각각에서 같은 옵션을 전후로 바꿔 같은 출력의 실제 값을 읽고 비교하라는 절차. 잘못된 입력이 남은 상태에서 다른 조건을 비교하지 말 것. 화면 안내·요구사항이 뒷받침하는 관계만 판정, 근거 없으면 report_issue basis inference로 명시, 출력을 못 읽으면 미완료. 앱별 예시·사이트명 금지.
4. 테스트(무료): ①의 판정 단위 테스트(미실행 클릭 → incomplete, 근거 있는 경우·검사·불명확은 유지), ②의 turnTier 단위 테스트(form 밖 입력 많은 페이지 승급, 공통 헤더 검색만 있는 페이지 미승급), ③ 지시문 문장 포함 테스트. `cd qa && npx tsc --noEmit -p . && node --test --test-concurrency=3 test/*.test.ts`.
요약: 바꾼 파일, 저장 실행 확인 결과, 남은 한계(한국어).
