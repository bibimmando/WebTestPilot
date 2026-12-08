한국어로, 간결하게(결론 표 + 근거 파일:줄). 파일은 읽기만 한다.

새 탐색 순서(1~6단계, git log 참고)로 cssgradient를 Codex 구독 CLI로 돌렸다(qa/runs/css-full-2026-12-08T18-08-11-696Z). 재현 검증(eval/cssgradient/result.md): 고유 실제 결함 4(이전 WTP 5, dogfood 14). 새로 찾음: Blue 페이지 Red 소개, 튜토리얼 자리표시자. 놓침: 생성기 깊은 결함(Radial 호환성 무효, 알파 상태 불일치)과 dogfood가 찾은 생성기 입력 결함들(빈 각도 nulldeg, 8자리 HEX 알파, A>100, 소수 각도 절삭 등). 오탐 4 중 2는 "같은 템플릿 다른 페이지에서 이름으로 고정한 대상이 없음"(not_applicable → hold) 링크 클릭 실패.

내가 찾은 일반 원인 후보(사이트별 규칙 없이 고치려 함):
1. **턴 배분**: 생성기가 있는 홈(/)이 normal 20턴. turnTier(qa/src/explore.ts:175)는 form 안 필드만 센다. 생성기 입력·슬라이더·토글이 form 밖이라 complex가 안 됨. 반면 구조가 같은 shades-of-* 7쪽이 각각 20턴(140턴). 
2. **페이지 종류 묶기**: shades-of-blue/red/green… 은 같은 골격인데 URL 슬러그가 달라 7개 종류로 나뉨(sitemap.ts groupTemplates). 구조 shape가 같은 같은 깊이 형제 페이지를 묶으면 턴을 생성기에 돌릴 수 있다. --ai-structure(AI 검토)가 있지만 기본 꺼짐.
3. **변형 페이지 대상 없음(not_applicable)을 보류로 둠**(triage.ts systemVerdict). 형제 페이지에 페이지마다 다른 이름의 요소가 없는 것은 결함 근거가 아니므로 판정 못 함(incomplete)으로 두는 게 맞지 않나. 보고에는 남는다.

질문: 각 후보에 동의/수정/반대와 구체 설계(바꿀 함수, 기준값, 회귀 위험, Maison·집터·Agora·Adminator 같은 다른 구조에서의 영향), 과적합 위험 평가. 그리고 생성기처럼 입력이 많은 화면에서 "대조"를 더 깊게 하게 만드는 일반적 방법(턴 외에)이 있으면 하나만 제안. 마지막에 구현 지시서로 바로 쓸 수 있는 합의안 목록.
