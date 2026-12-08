# 새 코드(WTP probe) 보고서 재현 검증 지침

한국어로 쓴다. 기본 원칙과 판정 기준은 `C:/Users/lsc05/Documents/ChatGPT/WebTeste/docs/presentation/2026-12-final/verify/BRIEF.md`를 그대로 따른다(판정: TP_SPEC/TP_EXTRA/MINOR/FP/UNVERIFIABLE, 같은 원인은 dup_of로 묶기, 상용 사이트 제한, 자체 사이트 쓰기 뒤 /_reset).

## 이번 검증의 차이
- 검증 대상은 **새 WTP 보고서 하나**다(과제 파일의 `report.json`·`report.pdf`). dogfood·base는 다시 검증하지 않는다.
- 인정 범위(발표 기준): 2장 버그, 5장 화면 점검 결함, 6장 판단 보류(검사 보류 + "탐색 중 본 결함 후보"). 판정 못 함(8장·부록 A)과 부록 C 관찰은 **검증하지 않는다**(group: "excluded"로 개수만 센다). 개선 제안은 확인하지 않는다.
- 이전 검증 결과 `…/verify/<사이트>/result.json`이 있다. **같은 결함이면 거기서 쓴 defect_key를 그대로 재사용**한다(dogfood와의 겹침 계산용). 이전 판정을 그대로 믿지 말고 다시 재현한다.
- 각 항목은 1회 재현이 원칙이다. 재현이 쉬운 항목부터 하고, 같은 원인 묶음은 대표 하나만 깊게 재현한 뒤 나머지는 dup_of로 둔다(토큰 절약).
- 스크린샷은 대표 항목만. 진행은 `progress.md`에 적어 끊겨도 이어 간다.

## 결과물
- `result.json`: `{ site, checked_at, source_run, items: [ { id, section, title, verdict, spec_id, defect_key, dup_of, steps, observed, screenshot, note } ], summary: { unique_real, unique_spec, fp, minor, unverifiable, excluded } }`
- `result.md`: 표(섹션별 항목 수·판정 분포·고유 실제 결함·명세 적중), 이전 WTP·dogfood 대비 새로 찾은 결함 / 놓친 결함(이전 result.json의 defect_key로 비교), 오탐 원인 정리(일반 원인으로).
