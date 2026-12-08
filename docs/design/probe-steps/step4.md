# 4단계 지시: fieldInvalid 좁히기, 재판정 집계 맞추기

한국어 주석. `qa/`만 고친다. 커밋하지 않는다. 유료 호출·외부 사이트 금지. 합의안 `docs/design/EXPLORE_PROBE_agreed.md` 항목 9·10과 "합의 실행안 4".

## 할 일

1. **fieldInvalid 적용 조건 좁히기** (`src/fixture.ts` read, `src/reconcile.ts`, `src/triage.ts` systemVerdict)
   - 지금: read:value 불일치에서 그 요소가 invalid면 fieldInvalid, source !== requirement면 hold.
   - 바꿀 것: 아래가 **모두** 맞을 때만 hold.
     a. 그 검사의 대상이 같은 시나리오에서 체크포인트 이전에 **성공한 fill/select의 대상과 같다**(plan의 step.target === check.target, 해당 step 상태 성공).
     b. read === 'value'이고 그 읽기 시점에 fieldInvalid가 기록됨.
     c. 기대가 "남은 값 자체"에 대한 것(값이 보정·거부돼야 한다는 기대)이고, 기대 근거가 "입력 즉시 보정"을 명시한 요구사항·화면 안내가 **아님**. 판별: check.source.kind가 requirement/constraint이고 그 quote에 보정·자동 조정류 의미가 있으면 기존 기준으로 판정. 문자열 키워드 목록을 사이트별로 늘리지 말고, 가능하면 source.kind(inferred/observed)만으로 가른다: inferred·observed면 hold, requirement·constraint면 기존 판정(보류 사유에 invalid 표시만 덧붙임).
   - 다른 대상(출력·결과 영역)을 읽은 검사는 fieldInvalid와 무관하게 기존 판정.
   - 커스텀 콤보박스 경로(ariaSnapshot으로 읽는 경로)도 aria-invalid를 읽어 fieldInvalid로 남긴다.
   - fieldInvalid 수집 전 기록(예전 ledger)은 "미수집"으로 보고 이 규칙을 적용하지 않는다(지금도 필드가 없으면 적용 안 됨을 테스트로 고정).

2. **재판정 집계 맞추기** (`src/report.ts`)
   - 보고서가 항목마다 systemVerdict를 다시 적용하므로, 부록 D "판정 집계"(judgment.system을 그대로 쓰는 곳, 약 1112줄 근처)도 같은 항목 집합에서 다시 센다(요구사항·자율·준비·복제).
   - 항목에 원판정 레벨(`storedLevel`)을 보존하고, 레벨이 바뀐 항목 수를 부록 D에 "현재 규칙으로 다시 판정: N건 바뀜(미완료→보류 3 …)"처럼 표시한다.
   - "재현만 못 끝낸 결함 후보 → 보류" 규칙(triage.ts)은 유지하되 보류 사유에 재현 미완료 원인(reproductionReason/detail)을 남겨 사라지지 않게 한다. reproduction이 아예 없는 항목(재현 미실행)과 실패한 항목을 사유로 구분.

3. **테스트(무료)**
   - 로컬 fixture 세 가지로 fieldInvalid 경로: ① 범위 밖 값이 칸에 남지만 브라우저 검증으로 제출이 막히는 정상 폼(값 검사 → hold), ② 잘못된 입력으로 결과 영역에 잘못된 출력을 만드는 폼(결과 검사 → 기존 판정, hold 아님), ③ 요구사항이 "입력 즉시 보정"인데 보정하지 않는 폼(requirement → 기존 판정). DOM·라벨을 서로 다르게.
   - triage.test: 위 조건 조합 단위 테스트, 예전 기록(fieldInvalid 없음) 무변화.
   - report.test: 재판정 뒤 부록 D 합계가 항목 합계와 같고, 바뀐 항목 수가 표시됨.
   - 저장 실행 확인: 아래 복사본으로 보고서를 다시 만들어 S2701.C3/C4가 보류로 가고 부록 D 합계가 항목과 맞는지 요약에 적는다(원본 qa/runs 건드리지 않음).
     C:/Users/lsc05/AppData/Local/Temp/claude/0b23c6113aa2c8c6/dfc395f1-6c31-4efd-9df0-91b9369e5b59/scratchpad/jipteo-re

## 완료 확인
`cd qa && npx tsc --noEmit -p . && npm test`. 바꾼 파일, 판단, 남은 한계를 한국어로 요약.
