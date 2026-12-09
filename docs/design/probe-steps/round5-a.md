**A를 먼저 구현하고, 버그 등급은 높음·중간 두 개로 유지하는 데 동의합니다.** 즉시 보고를 정식 검사로 바꿀 기회가 현재 탐색 흐름에서 빠져 있습니다. 이 경로를 열면 기존의 실행·증거·재현 기준을 그대로 적용해 2장으로 올릴 수 있습니다. 초안의 ‘확신 낮음’에는 **6장 ‘재현된 결함 후보’**라는 이름을 권합니다.

| 쟁점 | 결론 | 판정 기준 |
|---|---|---|
| 버그 — 확신 높음 | 유지 | 명시 요구사항 위반 또는 승인된 결정적 관계 위반을 코드가 비교했고, 같은 조건에서 위반이 재현됨 |
| 버그 — 확신 중간 | 유지 | 화면 제약이나 등록된 일반 규칙에 근거한 위반이 코드 비교로 재현됨. 기존 초기화 예외는 중간 상한 유지 |
| 버그 — 확신 낮음 | 신설 반대 | 상식만 근거인 관찰, 원인이 `uncertain`인 재현 불일치는 6장 **재현된 결함 후보**로 표시. 인용 글자만 다시 보인 경우에는 **화면 문구 재확인**으로 표시 |
| 화면 결함 | 별도 집계 | 겹침·가림·잘림 주장은 그 대상과 영향을 뒷받침하는 기하·조작 증거가 필요. 다른 화면 결함에는 해당 유형의 증거를 적용 |
| 판단 보류 / 판정 못 함 | 경계를 명문화 | **보류**는 사람이 판단할 구체적인 원관찰이 있는 경우. **판정 못 함**은 주장에 필요한 행동·읽기·증거 확보를 끝내지 못한 경우. 원관찰과 재현 시도의 상태는 각각 기록 |
| 즉시 보고 승격 | A 우선, B 조건부 | A는 확인 대화에서 정식 검사를 만들고 기존 판정기로 보냄. B는 A가 놓친 사례 중 구조화된 절차와 비교 기준을 확보할 수 있는 유형에만 도입 |
| 헤드라인 | **확신 높음 + 중간의 중복 제거 발견 수** | 높음·중간을 따로 표시. 화면 결함, 재현된 후보, 그 밖의 보류, 판정 못 함은 각각 별도 수치 |

## 1. 저장 실행에서 확인한 수치

현재 커밋 `e1e8c77`의 `buildReport()`를 저장 실행 7개에 메모리로 적용했습니다. 파일 변경, 사이트 접속, 브라우저 실행, 모델 호출은 모두 0회입니다. 아래의 **현재 표지**는 시각 판정까지 포함하는 기존 `bugTypes.total`이고, **높음·중간**은 검사 항목 수입니다. 사후 채점은 해당 실행의 평가 기록에서 가져왔습니다. [report.ts:110](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/report.ts:110) · [report.ts:336](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/report.ts:336) · [report.ts:1252](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/report.ts:1252)

| 저장 실행 | 버그 검사 항목 높음 / 중간 | 현재 표지 발견 수 | 6장 탐색 후보 / 그중 즉시 보고 증거 있음 | 사후 검증 |
|---|---:|---:|---:|---|
| RedKetchup | 0 / 1 | 1 | 15 / 14 | 후보 TP 10·경미 5·FP 0. 보고서 전체 고유 TP 6. [결과:11](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/eval/redketchup/result.md:11) · [STATUS:30](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/docs/design/probe-steps/STATUS.md:30) |
| Agora 6단계 | 0 / 1 | 1 | 11 / 8 | 탐색 후보 TP 9·FP 2. 당시 시나리오 보류 8건도 모두 FP. 전체 고유 실제 결함 7, 주입 명세 0/10. [결과:15](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/eval/agora/result.md:15) · [STATUS:41](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/docs/design/probe-steps/STATUS.md:41) |
| cssgradient 7단계 | 0 / 1 | 2 | 15 / 14 | 후보 TP 9·경미 5·FP 1. 후보가 2장에 새로 더할 수 있었던 고유 TP는 사후 기준 4개. [결과:33](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/eval/cssgradient-step7/result.md:33) |
| Maison 8단계 | 1 / 6 | 13 | 10 / 9 | 후보 TP 9·FP 1, 후보 내 고유 TP 8. 보고서 전체 명세 적중 11/17. [결과:15](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/eval/maison-s8/result.md:15) · [결과:36](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/eval/maison-s8/result.md:36) |
| Agora / 집터 9단계 | 각각 0 / 0 | 각각 1 | 각각 10 / 5, 6 / 6 | 두 실행의 사후 검증은 중단됨. Agora의 실제 7건은 6단계 수치임. [STATUS:58](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/docs/design/probe-steps/STATUS.md:58) |
| Adminator 8단계 | 0 / 1 | 3 | 19 / 13 | 사후 평가가 대상으로 삼은 6장 18건은 TP 4·FP 2·확인 불가 12. 쓰기 금지로 확인할 수 없던 비중이 큼. [결과:13](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/eval/adminator-s8/result.md:13) |

세 가지가 설계 결정에 직접 영향을 줍니다.

- **승격 기회가 실제로 빠져 있습니다.** `exploreSite()`의 확인 대화는 제출된 계획의 `observations`만 분류합니다. `report_issue`가 쌓인 `part.issues`는 확인 대화가 끝난 뒤 `note`를 키로 합칩니다. 보고서는 `kind === 'bug'`인 관찰을 일괄 `held: true`로 표시합니다. 위 표의 첫 네 실행에서 탐색 후보 51건 중 즉시 보고 증거가 있는 것은 45건이었습니다. 이 45건의 `basis`는 `screen/compare` 27건, `inference` 18건, `requirement` 0건입니다. **27건은 확인 대화에 보낼 수 있는 규모이지, 중간 등급으로 올릴 수 있다고 검증된 수가 아닙니다.** [explore.ts:423](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/explore.ts:423) · [explore.ts:461](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/explore.ts:461) · [report.ts:421](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/report.ts:421)
- **같은 글자가 다시 보인다는 기준은 실제 오탐을 통과시킵니다.** cssgradient의 빈 미리보기 후보가 인용한 글자는 선택한 링크 이름 `uiGradients`였습니다. 그 이름은 미리보기가 정상이어도 남습니다. 사후 검증에서는 약 2.5초 뒤 프레임이 정상 표시됐습니다. Maison에서도 `1 piece saved`라는 같은 글자가 카드 누락을 조사할 단서는 됐지만, 담기 뒤 찜을 자동 삭제해야 한다는 근거는 되지 못했습니다. 재현해야 하는 것은 **주장한 대상에서 기대와 실제가 어긋나는 관계**입니다. [cssgradient 원관찰:2394](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe-dev/qa/runs/css-step7-2026-12-08T19-18-47-696Z/plan.json:2394) · [cssgradient 검증:60](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/eval/cssgradient-step7/result.md:60) · [Maison 검증:50](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/eval/maison-s8/result.md:50)
- **보고서 숫자부터 바로잡을 수 있습니다.** Maison의 ‘7’은 높음 1·중간 6이라는 **검사 항목 수**입니다. 이를 현재 `findingKey`로 묶으면 **발견 5개**이고, 시각 판정까지 합친 현 표지는 **13개**입니다. Agora·집터 9단계도 높음·중간 검사는 0개지만 현 표지는 각각 1개입니다. 또한 Agora 6단계 저장본을 현재 규칙으로 다시 계산한 결과, **시나리오 보류 8건만 판정 못 함으로 이동했고 탐색 후보 11건은 유지**됐습니다. 이 결과를 개편의 첫 회귀 기준으로 쓸 수 있습니다. [report.ts:598](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/report.ts:598) · [Maison report.json:2883](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/runs/maison-probe-s8-2026-12-08T20-13-08-684Z/report.json:2883) · [9단계 기준:12](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/docs/design/probe-steps/step9.md:12)

## 2. `systemVerdict()` 사유별 합의안

**판정 단위는 하나의 주장**으로 둡니다. 예를 들어 “최초 실행에서 잘못된 합계를 읽었고 재현 때 로그인이 실패했다”면, 발견 카드는 `판단 보류`, 재현 시도는 `판정 못 함·로그인 조건 다름`입니다. 반면 최초 실행부터 로그인이 실패해 합계를 읽지 못했다면 발견 자체가 `판정 못 함`입니다. 이것이 기존 결함 후보를 숨기지 않으면서 자동화 실패를 버그에서 빼는 경계입니다.

| 현재 사유 | 새 위치 | 적용 기준 |
|---|---|---|
| `passed`, `passed_inferred`, `passed_observed`, `passed_visual` | 통과 | 기존 출처별 통과 구분 유지. 기준값을 읽는 `record`는 판정 분모에서 제외. [triage.ts:123](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:123) · [triage.ts:501](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:501) |
| 재현된 요구사항 위반, 승인된 결정적 관계 위반 | 버그 높음 | 관계 비교는 서로 다른 대상 또는 시점, 유효한 `expected_from`, 승인된 규칙과 연산자를 확인. [triage.ts:561](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:561) · [triage.ts:568](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:568) |
| 재현된 화면 제약·등록 일반 규칙 위반, `reproducedWithoutReset` | 버그 중간 | 화면 인용이 해당 기대를 뒷받침해야 함. 초기화 예외는 기존의 **같은 시나리오 내 참조 비교**에만 적용. 관찰의 자유서술 `inference`와 등록 규칙 `inferred`는 구분. [triage.ts:441](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:441) · [triage.ts:559](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:559) |
| `uncertain` + 값 불일치 재현 | 보류 — 재현된 후보 | 정확한 대상을 읽었는지, 기대·추출·해석 중 무엇이 미결인지 표시. `uncertain`은 후보 분류와 달리 자기 항목 증거 인용 요건도 약하므로 일괄 승격하지 않음. [triage.ts:304](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:304) · [triage.ts:533](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:533) |
| `flaky`, `result_differs`, 재현 때 시각 위반이 사라짐 | 보류 — 재현 불안정 | 처음과 재현의 실제값·화면을 함께 표시. 양쪽이 비교 가능한 상태였는지도 표시. [triage.ts:485](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:485) · [triage.ts:506](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:506) |
| 최초 값을 읽은 `app_defect_candidate`의 재현 미실행·중단 | 보류 — 재현 미확인 | 최초의 유효한 불일치를 보존. 재현에는 초기화 불가·실패, 시작·로그인·코드·화면 조건 차이, 실행 미완료, 불명확 중 실제 사유를 별도 기록. 최초 관측 자체가 무효면 판정 못 함. [triage.ts:66](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:66) · [triage.ts:549](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:549) |
| 입력 직후 같은 칸이 `invalid` | 추론·관찰 근거면 보류 | 칸에 값이 남았다는 사실로 제출 성공을 추정하지 않음. 요구사항·화면 제약이 **입력 단계의 동작 자체**를 명시하면 기존 등급 적용. 제출·저장이 주장이라면 그 결과를 읽어야 함. [triage.ts:544](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:544) · [triage.test.ts:552](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/test/triage.test.ts:552) |
| 일반 행동 실패 재현, 업무 규칙 질문 | 보류 — 기대 확인 필요 | 같은 행동 실패가 반복돼도 의도된 동작인지 판단할 수 없으면 보류. 질문은 답이 달라질 때 **해당 기대가 바뀌는 검사**에만 연결. 현재 질문은 기능 단위로 별도 저장됨. [triage.ts:567](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:567) · [triage.ts:648](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:648) |
| `not_applicable` | 9단계 경계 유지 | 형제 페이지의 이름 고정 대상 0건이고 존재 요구가 없으면 판정 못 함. 같은 대상의 존재를 요구하는 명시 근거가 있거나 원본의 기존 `not_applicable`이면 보류. 0건·비가시를 허용하는 기대는 존재 요구에서 제외. [triage.ts:514](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:514) · [triage.test.ts:330](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/test/triage.test.ts:330) |
| `invalid`, `not_run`, `uncertain_execution`, `precondition_failed`, 정책·쓰기 차단, 환경 실패 | 판정 못 함 | 무효 시나리오, 선행 실패, 행동 실행 여부 불명, 권한, 환경을 사유로 구별. 실행 여부 불명인 행동에서 재생 중단. [triage.ts:535](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:535) |
| `automation_failure`, `needs_triage`, 미분류 `mismatch`, 그 밖의 `uncertain`, 실패 시점 필수 증거 누락, 실제값 미독취, `observed` 시작값 차이 | 판정 못 함 | 자동화 실패는 현재 내부 `not_bug`지만 보고서에서는 이미 미완료로 표시됨. 새 집계에서 의미를 일치시키고 최초 `class`·`observed`를 보존. [triage.ts:513](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:513) · [triage.ts:538](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:538) · [report.ts:439](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/report.ts:439) |
| 시각 판정·화면 점검·실제 클릭 가로채기·품질 규칙 | 화면 결함 / 개선 / 보류 / 판정 못 함 | 같은 조건에서 입증된 정보·조작 방해는 화면 결함, 영향이 작은 것은 개선. 겹침 주장은 대상·덮개·피해가 모호하면 그 주장만 보류. 필수 촬영·재현 조건 부재는 판정 못 함. 이미 입증된 클릭 가로채기, 철자, 비기하 유형은 각자의 근거를 보존. 10단계는 현재 **미완료**. [triage.ts:503](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:503) · [triage.ts:565](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:565) · [10단계 설계:5](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/docs/design/probe-steps/step10.md:5) · [STATUS:55](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/docs/design/probe-steps/STATUS.md:55) |

일시적 자원 실패도 같은 원칙을 적용합니다. 정책·네트워크 때문에 필요한 자원을 읽지 못하면 판정 못 함입니다. 준비 완료 후 정상으로 복구된 로딩 화면은 일시적 관찰로 남깁니다. 허용된 동일 조건에서 **사용자 기능의 실패**가 반복되고 기대 근거가 있으면 정식 검사 후보가 됩니다. 현재 `settle()`도 오래 멈춘 로딩 표시를 준비 완료로 오인할 수 있다고 명시합니다. [browser.ts:122](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/browser.ts:122) · [10단계 설계:8](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/docs/design/probe-steps/step10.md:8)

## 3. 즉시 보고를 승격하는 경로

### A. 확인 대화에서 정식 검사로 전환

1. **수집 시점에 관찰의 출처를 고정합니다.** `report_issue`가 `observationId`, 발생 대화·시도 ID, 실제 URL, 로그인 모드, 화면 크기를 증거와 함께 반환·보존하게 합니다. `exploreSite()`는 확인 대화 직전에 완료된 각 대화의 즉시 보고와 계획 관찰을 모읍니다. 계획 제출에 실패한 대화의 증거도 포함합니다. 동시 실행 중 공유 배열의 순서, 문장 일치, URL 모양으로 소유 대화를 추정하면 같은 문구가 나온 다른 화면을 잘못 연결할 수 있습니다. [explore.ts:320](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/explore.ts:320) · [explore.ts:349](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/explore.ts:349) · [explore.ts:757](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/explore.ts:757)
2. **기존 검사를 먼저 연결하고, 없는 검사만 만듭니다.** 연결 단위는 `observationId → checkId`입니다. 같은 화면·시나리오라도 그 검사가 관찰의 **동일한 주장**을 측정할 때만 연결합니다. 현재 보고서의 메모 속 `S번호` 정규식은 참고 링크로만 유지합니다. 확인 대화에는 인용·기대·근거·원래 페이지를 제공하고, 이미 연결한 검사는 다시 만들지 않습니다. 기존 확인 대화의 종류 수·건수·턴·비용 한도를 유지하고, 단일 템플릿·확인 옵션 해제·예산 소진·계획 없는 실행에서도 미시도 이유와 원관찰을 남깁니다. 확인 대화가 다시 낸 즉시 보고로 재귀 실행하지 않습니다. [explore.ts:361](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/explore.ts:361) · [explore.ts:423](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/explore.ts:423) · [report.ts:422](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/report.ts:422)
3. **기대 근거를 실행 전에 고정합니다.** `requirement`는 실제 요구사항 ID·원문과 적용 조건, `screen`은 해당 입력·결과에 적용되는 안내 원문, `compare`는 입력 조건·두 읽기·비교 연산이 필요합니다. `inference`도 기존의 등록 규칙과 적용 조건을 독립적으로 입증할 수 있으면 정식 검사로 전환할 수 있습니다. 관찰자의 자유서술, 검사 대상 자신의 라벨, 같은 요소의 별칭 두 개로 근거를 만들 수 없게 합니다. 기존 `validate()`와 `expected_from`을 재사용합니다. [plan.ts:595](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/plan.ts:595) · [triage.ts:568](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:568)
4. **등급은 기존 실행 경로에서 결정합니다.** 확인 대화는 검사 계약을 제안합니다. 그 검사를 `runPlan → judge → reproduce → systemVerdict`로 실행한 뒤 높음·중간·보류·판정 못 함을 정합니다. 비교가 통과하면 관찰에 ‘연결 검사에서 위반 없음’을 남기고, 다른 대상을 읽은 통과는 관찰 해소로 세지 않습니다. 승격된 관찰은 버그 카드의 출처로 연결해 6장에 중복 집계하지 않습니다. [triage.ts:657](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:657) · [triage.ts:675](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:675)

### B. 구조화된 기록에 한해 코드 재생

현재 `ObservationStep.target`은 선택적인 문자열이고, `describeAction()`은 대개 접근성 이름 **또는** 역할을 남깁니다. `press`는 키를 남기지만 원래 포커스 대상은 저장하지 않습니다. `basis.detail`도 자유서술입니다. 따라서 과거 기록의 이름으로 첫 요소를 눌러 재생하는 방식은 도입하지 않는 편이 맞습니다. [plan.ts:55](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/plan.ts:55) · [explore.ts:1098](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/explore.ts:1098) · [explore.ts:1179](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/explore.ts:1179)

| 상황 | B의 실행·실패 처리 |
|---|---|
| 재생 가능한 읽기 전용 흐름 | 새 컨텍스트에서 원래 시작 URL·로그인 모드·viewport·선행조건 확인 → 유일하게 재식별한 구조화된 대상에 성공 행동을 순서대로 적용 → 출력 준비 확인 → 기대와 실제 비교. 원본·재현 각각의 대상, 값, 시점, 증거를 저장. 기존 `Target`, `openContext`, 실행·비교 코드를 재사용. [browser.ts:45](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/browser.ts:45) · [fixture.ts:184](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/fixture.ts:184) |
| 같은 인용만 확인 / 다른 값 / 대상 불명 | 같은 인용만 확인하면 `문구 재확인`. 비교 가능한 재현에서 위반이 사라지면 `flaky`. 대상 0개·복수, 포커스 불명, `uncertain` 행동, 시작 상태·준비 실패면 그 지점에서 중단. 최초 관찰과 실패한 시도의 사유를 모두 보존. 과거 기록의 절차를 추측해 보충하지 않음. [explore.ts:1112](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/explore.ts:1112) · [triage.ts:469](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:469) |
| 쓰기 필요한 흐름 | 기존 쓰기 권한·금지 경로를 그대로 적용. 차단된 제출 뒤 오류를 앱 결함으로 세지 않음. 쓰기가 허용된 경우에도 독립 재현은 검증된 초기화 또는 격리된 시작 상태에서 처리. 기존 동일 시나리오 참조 비교 예외를 임의의 즉시 보고까지 넓히지 않음. [triage.ts:153](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:153) · [triage.ts:435](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/triage.ts:435) |
| 비밀번호·동시성 | 마스크된 값이나 비밀번호 칸의 문자 키가 필요한 절차는 재생 불가로 기록. 기존 승인된 로그인 fixture가 있으면 비밀값을 기록하지 않고 시작 상태만 준비. 읽기 전용 작업은 대화별 컨텍스트·증거 ID로 격리하고, 같은 계정·서버 상태를 바꾸는 재생·초기화는 직렬화. 실행 여부가 불명확한 쓰기는 재시도하지 않음. [explore.ts:1105](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/explore.ts:1105) · [screenshot.ts:15](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/screenshot.ts:15) · [run.ts:38](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/run.ts:38) |

## 4. 구현 지시용 합의안

| 순서 | 변경 파일·작업 | 완료 조건 |
|---|---|---|
| **1. 집계 계약부터 고정** | `qa/src/triage.ts`, `report.ts`, `desktop/main.js`, `desktop/renderer/app.js`. 높음·중간·화면 결함·재현된 후보·기타 보류·판정 못 함을 공통 집계에서 읽게 함. 검사 항목 수와 발견 수를 명시. 동일 발견의 높음·중간은 최고 등급 한 번만 셈. 보고서 버전과 구버전 읽기 처리. | JSON·HTML/PDF·데스크톱의 같은 라벨은 같은 수치. Maison 8단계에서 **검사 7개 → 높음 발견 1·중간 발견 4**로 설명 가능. 기존 13이라는 표지 수치가 달라진 이유를 추적 가능. 현재 데스크톱은 `bugTypes.total`을 그대로 사용함. [desktop/main.js:524](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/desktop/main.js:524) |
| **2. A 구현** | `qa/src/plan.ts`, `explore.ts`, `qa/prompts/explore.md`, `qa/src/report.ts`. 관찰 ID·발생 대화·검사 ID를 연결하고 확인 대화 입력을 앞당김. | 계획 제출 실패, 동시 대화에서 같은 문구, 단일 템플릿, 확인 옵션 해제, 예산 초과를 검증. 모든 원관찰에 연결 결과 또는 미시도 사유가 남고, 같은 주장이 2장·6장에 이중 계상되는 사례 0건. |
| **3. 저장 실행으로 무료 회귀** | `buildReport()`로 원본을 보존하며 실행별 `이전 등급 → 새 등급 → 사유 → 증거 ID`를 출력. 평가용 `result.json`은 판정이 끝난 뒤에만 대조. | Agora 6단계 **형제 8건만 보류→판정 못 함, 탐색 후보 11건 보존**. 과거 저장본에 없는 재현 증거로 자동 승격 0건. 기존 높음·중간의 이동은 개별 사유로 설명. 이 단계에서 측정할 수 있는 것은 재분류와 집계 정확성까지임. [report.ts:385](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/report.ts:385) · [report.ts:419](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/src/report.ts:419) |
| **4. 무료 로컬 정상·결함 쌍으로 승격 검증** | `qa/test/explore.test.ts`, `triage.test.ts`, `report.test.ts`와 기존 fixture. 정상 화면과 결함 화면에 **같은 인용**을 두고 비교 결과만 바꿈. 중복 라벨, 지연 출력, invalid 후 제출 차단, 다른 초기값, 마스크, 질문 의존 기대를 포함. | 근거 있는 위반만 높음·중간으로 이동. 고정 정상·기존 오탐 대조군의 신규 버그 승격 **0건**. 알려진 결함 쌍은 기대 등급에 도달. 최초 실패·재현·권한·미시도 기록 보존. |
| **5. B와 10단계는 각자의 근거로 진행** | A 적용 뒤 남은 후보를 ‘계약 표현 불가·유일 대상 없음·쓰기 필요·기대 불명·예산’으로 집계. 구조화된 재생으로 해결할 유형이 확인되면 `explore.ts`, `plan.ts`, `fixture.ts`, `triage.ts`에 B 추가. 10단계의 기하 확인은 `visual.ts`·화면 점검 경로에서 별도 검증. | B의 문구 재확인만으로 버그 승격 **0건**. 화면 쪽은 동일 viewport·스크롤·대상·덮개에서 정상 인접 배치와 실제 조작 방해를 구별. 재현 당시 폭이 다른 달력 사례는 확정 오탐 대조군에서 제외. [STATUS:51](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/docs/design/probe-steps/STATUS.md:51) |
| **6. 성능 결론은 독립 앱에서** | 버전을 고정하고 미사용 독립 앱에서 새 탐색부터 평가. 모델·스킬·권한·초기 데이터·턴·출력·예산을 맞춤. 승격된 고유 TP/FP, 경미, 확인 불가, 누락, 미계획, 재현 성공률, 추가 시간·호출을 앱별로 보고. | ‘2장으로 옮긴 수’와 ‘새로 발견한 수’를 분리. 높음·중간의 신규 FP와 추가로 확정한 고유 TP를 함께 제시. 기존 비교는 시나리오·검사가 크게 줄면서 모델도 바뀌었으므로 3단계나 모델 한쪽의 효과로 귀속하지 않음. [비교 조건:9](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/docs/design/probe-steps/round5-q.md:9) · [일반화 평가 계획:19](C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/docs/reviews/QA_GENERALIZATION_EVALUATION_PLAN_2026-10-13.md:19) |

**첫 구현 범위는 1~4입니다.** 여기까지면 “관찰로만 남던 실제 결함이 기존 증거 기준을 충족해 버그로 올라가는가”를 검증할 수 있습니다. 이번에 확인한 수치는 현 코드와 저장 실행의 기준선입니다. 새 설계로 추가 확정될 고유 결함 수와 정밀도는 아직 측정되지 않았습니다.