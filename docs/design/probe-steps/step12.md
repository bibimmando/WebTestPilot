# 12단계 지시: 확인 대화 계획 합치기 오류와 턴 부족 (11단계 A안 실행에서 발견)

한국어 주석. `qa/`만 고친다. 커밋하지 않는다. 유료 API·외부 사이트 금지.

## 근거 (실행 qa/runs/css-full-s11-2026-12-09T04-42-05-578Z, WebTeste-probe에서 읽기만)
1. 탐색은 끝났지만 실행 전 `runPlan`이 "plan이 계약을 통과하지 못함: unplanned: unknown requirement or feature \"F1301\""로 중단. 확인 대화(shades-of-blue, planned=true)가 낸 계획의 unplanned에 그 대화에서 선언되지 않은(또는 합칠 때 빠진) 기능 ID가 들어갔다. mergePlans(qa/src/plan.ts 약 689줄)는 features를 그대로 이어 붙이므로, 원인은 확인 대화 계획의 freeze/partial/held 경로에서 features 없이 unplanned만 남는 곳일 가능성이 크다. **원인을 찾아 고친다**(증상 숨기기 금지). 추가로 explore()가 최종 계획을 넘기기 전에 validate와 같은 계약 검사를 한 번 하고, 어긋나면 그 대화의 계획만 빼고 이유를 conversations에 남겨 실행 전체가 멈추지 않게 한다(방어선).
2. 확인 대화 6개 중 4개가 턴 한도(6턴)로 계획 없이 끝났다. 턴 상한 `Math.min(15, Math.max(6, notes*3))`(qa/src/explore.ts 약 387줄)는 즉시 보고를 정식 검사로 바꾸기(화면 열기·snapshot·pin·add_scenarios·제출)에 부족하다. 즉시 보고 1건당 필요한 최소 행동을 근거로 하한을 올린다(예: 하한 10, 건당 4, 상한 20 — 수치는 근거와 함께 정하고 비용 영향 적기). 확인 대화 안내문도 "보고 1건마다 화면을 열어 대상 고정 → 검사 추가"를 짧게.
3. 테스트(무료): 가짜 모델로 확인 대화가 선언 안 된 기능을 unplanned에 넣는 경우 → 원인 경로 수정 확인 + 방어선에서 그 계획만 빠지고 실행은 계속. 턴 상한 계산 단위 테스트.
4. 저장 실행 확인: 위 실행 폴더를 scratchpad에 복사해 계획 합치기만 다시 해 보고(가능하면) 계약 통과 여부를 요약에.
`cd qa && npx tsc --noEmit -p . && node --test --test-concurrency=3 test/*.test.ts`. 요약은 한국어.
