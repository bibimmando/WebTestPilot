# 9단계 지시: 형제 페이지(variant) 대상 없음을 행동·검사 전반에서 판정 못 함으로

한국어 주석. `qa/`만 고친다. 커밋하지 않는다. 유료 API·외부 사이트 금지.

## 근거
재현 검증 세 곳에서 형제 페이지 not_applicable 보류가 모두 오탐이었다: cssgradient 2(클릭), Maison 1(FAQ 버튼), Agora 8(클릭 2·취소 2·필터 선택 2·값 비교 검사 2). 원인은 한 페이지의 내용별 요소(게시글 종류별 버튼, 커뮤니티별 말머리, 빈 상태에 없는 배지)를 같은 템플릿 다른 페이지에도 있다고 가정한 시나리오 복제다(eval/agora/result.md). 7단계는 `variantOf` + 클릭 + 대상 0건만 판정 못 함으로 바꿨다.

## 할 일
1. `src/triage.ts` systemVerdict의 not_applicable 처리(7단계 코드)를 넓힌다: `variantOf` 시나리오에서 대상이 0건이라 실행·읽기를 못 한 항목은 **행동(click·fill·select·press 등 모든 op)과 검사 모두** incomplete("형제 페이지에 같은 대상이 없어 실행하지 않음: 페이지마다 다른 내용일 수 있음"). 예외로 그 대상의 존재를 요구하는 명시 근거(요구사항·화면 안내 source, 또는 같은 대상의 존재를 요구하는 requirement/constraint 검사)가 있으면 기존처럼 보류. 7단계의 "0건·보이지 않음이 통과하는 기대는 존재 요구가 아님" 판정을 재사용.
2. 원본(variant가 아닌) 시나리오의 not_applicable은 바꾸지 않는다.
3. 원래 결과·대상·뒤 항목 not_run 기록은 보존(보고서 판정 못 함 사유에 보임).
4. 저장 실행으로 확인(복사본은 scratchpad에): C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/runs/agora-probe-2026-12-08T19-35-08-066Z 를 복사해 보고서 재생성 → 보류 8건 중 형제 페이지 항목이 판정 못 함으로 가는지, eval/agora/result.json에서 TP였던 보류 항목(형제 페이지가 아닌 것)은 그대로인지 요약에.
5. 테스트(무료): 행동 op별·검사 not_applicable variant → incomplete, 명시 근거 있음 → hold 유지, 원본 시나리오 not_applicable → 기존 유지. `cd qa && npx tsc --noEmit -p . && node --test --test-concurrency=3 test/*.test.ts`. 요약은 한국어.
