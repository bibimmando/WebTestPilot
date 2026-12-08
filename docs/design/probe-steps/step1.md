# 1단계 지시: 관찰 독립 저장과 판단 보류 카드 완성

한국어로 주석·커밋 메시지를 쓴다. 이 작업 폴더(C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe)의 `qa/`만 고친다. 커밋은 하지 않는다(오케스트레이터가 검토 후 커밋). 유료 API·외부 사이트 호출 금지. AGENTS.md 원칙을 지킨다.

배경: `docs/design/EXPLORE_PROBE_agreed.md`(합의안)의 "합의 실행안 1"과 항목 6·11·12를 구현한다. 2~4단계(인용 시점·groundNote 출처 정리·탐색 순서·fieldInvalid 좁히기)는 이번에 하지 않는다. 직전 커밋 f35901a의 report_issue·held 관찰이 출발점이다.

## 할 일

1. **report_issue 입력 확장** (`src/explore.ts` exploreTools의 report_issue, `src/plan.ts` Observation)
   - 입력: `note`, `quote`, `expected`(기대 동작 한 줄, 필수), `basis`(필수, `{ kind: 'requirement' | 'screen' | 'compare' | 'inference'; detail: string }` — 요구사항 ID, 화면 안내 인용, 비교한 두 입력·출력, 추론 이유).
   - Observation.evidence에 `expected`, `basis`, `steps`(아래 2), `shotError?`(촬영 실패 사유)를 더한다. 기존 필드(url, quote, shot)는 유지. 예전 plan.json(evidence 없음, 또는 expected 없음)도 읽혀야 한다.

2. **성공 행동 기록** (`browserTools`)
   - 대화마다 행동 기록 배열을 둔다. navigate·restart·click·fill·select·press(그리고 viewport가 있으면)를 **실제로 성공한 뒤에만** `{ op, target?: 접근성 이름/역할(행동 전에 ref에서 얻음), value?, url(행동 후) }`로 추가한다. 실패·불명확한 행동은 `{ op, uncertain: true }`로 남겨 절차에 공백을 표시할 수 있게 한다.
   - password 입력칸(type=password)이나 이름에 비밀번호가 들어간 칸의 값은 `••••`로 가린다.
   - report_issue는 그 시점까지의 기록 **전체**를 복사해 evidence.steps에 넣는다(자르지 않는다). restart가 서버 상태를 되돌리지 않는다는 점은 restart 단계에 `note`로 남긴다.
   - 대상 이름은 `point()`(live.ts)에 의존하지 말고 행동 전에 ref로 직접 구한다(point는 화면 중계가 꺼지면 바로 반환한다).

3. **관찰 독립 저장** (`explore()`, `ExploreResult`, `src/cli.ts`)
   - `ExploreResult`에 `observations: Observation[]`를 둔다: 모든 대화(계획 성공·부분·실패)의 계획 관찰 + `part.issues`. 같은 note면 evidence가 있는 쪽을 남긴다. 합친 계획(plan.observations)에도 지금처럼 넣되, 계획이 없을 때도 `ExploreResult.observations`에는 남는다.
   - `cli.ts`: explore.json에 observations를 저장한다. 계획이 없고(`!e.plan`) 관찰이 1건 이상이면 실행·판정을 건너뛰고 **관찰만으로 보고서를 만든다**. 종료 사유와 비용은 summary.json에 남긴다. 관찰도 계획도 없으면 지금처럼 중단.
   - `report.ts`: run/·verdicts.json이 없어도(관찰만 있는 실행) buildReport·renderHtml·writeReport가 동작하게 한다. 실행 검사 0, 탐색 범위·종료 사유·비용 표시. 관찰은 plan.json이 없으면 explore.json의 observations에서 읽는다. 기존 저장 실행(run/ 있음)의 결과는 바뀌지 않아야 한다(아래 4·5 제외).

4. **판단 보류 카드 완성** (`report.ts` domainBlock의 "탐색 중 본 결함 후보")
   - 카드마다 kv 표: **기대 동작**(evidence.expected, 근거 종류 표시: "요구사항 R3" / "화면 안내: …" / "비교: …" / "상식 추론: …(추론이라 사람 확인 필요)"), **실제 동작**(note + 인용), **근거**(지금의 groundText: 본 순간 보고/탐색 기록 일치), **재현 방법**(evidence.steps를 사람이 따라 할 문장으로. 기존 `steps()` 렌더러와 같은 모양. 앞 단계가 길면 마지막 navigate/restart 이전 단계는 `<details>`로 접는다. uncertain 단계는 "(실행 여부 불명확)" 표시), 스크린샷 또는 "보고 시점 촬영 실패: 사유".
   - expected가 없는 예전 관찰은 지금처럼 근거만 보인다.

5. **관찰-검사 연결 고치기** (합의안 11)
   - `report.ts`의 `flagged`(시나리오 아무 판정이나 났으면 관찰을 숨김) 규칙을 없앤다. 버그 후보 관찰은 검사로 만들었든 아니든 6장 보류에 남기고, 메모에 S번호가 있으면 카드에 "관련 검사: S12 (판정: 버그/통과/미완료…)"로 표시만 한다. 부록 C에는 버그 후보가 아닌 관찰만 남는다(설명 문구 맞추기).
   - `mergeNotes`로 합칠 때 본문·URL·인용·사진·evidence를 한 묶음으로 유지한다(긴 메모의 본문과 첫 메모의 증거가 섞이지 않게: 병합 대표는 evidence가 있는 메모, 없으면 긴 메모, 그 메모의 필드를 통째로 쓴다).

## 테스트 (무료, 반드시 추가)
- `test/explore.test.ts`: 가짜 모델로 (a) report_issue에 expected·basis·steps가 남고, fill한 비밀번호 값이 가려짐, (b) 계획 제출 없이 report_issue만 하고 끝난 대화도 `ExploreResult.observations`에 남음.
- `test/report.test.ts`: (a) run/ 없이 관찰만 있는 폴더로 report.json·HTML이 만들어지고 6장에 카드(기대·실제·근거·재현)가 나옴, (b) 같은 S에 다른 판정이 있어도 버그 후보 관찰이 보류에 남음, (c) 병합 시 증거 묶음 유지.
- 기존 테스트 기대를 바꿔야 하면 이유를 주석으로 남긴다. 통과율을 위해 기대를 약하게 하지 않는다.

## 완료 확인 (직접 실행)
- `cd qa && npx tsc --noEmit -p . && node --test test/report.test.ts test/triage.test.ts test/explore.test.ts`
- 끝나면 바꾼 파일 목록, 설계 판단, 남은 한계를 한국어로 요약해 최종 답으로 낸다.
