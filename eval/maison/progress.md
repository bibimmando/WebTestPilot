# 실행 기록 — 기준: TASK.md

## 범위와 완료 조건

- [ ] 새 WTP 보고서의 포함 범위(2장 bugs, 5장 uiDefects, 6장 hold 중 검사 보류·탐색 중 결함 후보)를 전부 목록화한다.
- [ ] 제외 범위(8장·부록 A 판정 못 함, 부록 C 관찰)는 검증하지 않고 `group: excluded`로 개수만 센다.
- [ ] Maison 명세 17건과 이전 `result.json`의 `defect_key`를 대응시킨다.
- [ ] 쉬운 항목부터 실제 결함본에서 1회 재현하고, 같은 원인은 대표만 깊게 확인해 `dup_of`로 묶는다.
- [ ] 대표 증거만 `shots/`에 저장하고 쓰기 동작이 있으면 마지막에 `POST /_reset`한다.
- [ ] `result.json`과 `result.md`를 한국어로 작성한다.
- [ ] JSON 스키마, 항목 수, 판정 분포, 고유 결함 수, 이전 결과 대비 신규·누락 비교를 자동 검증한다.

## 고정 규칙

- 판정은 `TP_SPEC`, `TP_EXTRA`, `MINOR`, `FP`, `UNVERIFIABLE`만 사용한다.
- 동일 결함은 이전 결과의 `defect_key`를 재사용하되 판정은 현 사이트에서 다시 확인한다.
- 보고서 PDF의 시각적 구성도 확인하되 항목 원천은 구조화된 `report.json`과 대조한다.
- 제품 저장소 파일은 수정하지 않고 이 작업 폴더에만 산출물을 만든다.

## 실행 로그

- 시작: 연결 worktree `feat/explore-probe`, 작업트리 깨끗함 확인.
- Ruling: `writing-plans` 기본 계획 경로 대신 이 파일을 계획/ledger로 사용 — BRIEF의 작업 폴더 밖 쓰기 금지 규칙이 우선 — 잘못되면 계획 형식만 달라지고 검증 산출물 범위에는 영향 없음.
- Pre-flight: 산출물 간 공유 인터페이스는 `report.json` 항목 ID/섹션과 이전 결과의 `defect_key`; 최종 검증에서 누락·중복·집계 불일치를 검사한다.
