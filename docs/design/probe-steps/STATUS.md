# 진행 상태 (2026-12-08 밤)

- 작업 폴더: C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe, 브랜치 feat/explore-probe (원본 WebTeste의 qa/는 건드리지 않음)
- 완료: 기준 f35901a, 1단계 a857ea5, 2단계 695b4f8 (Codex gpt-6.2-sol xhigh 작성, Claude 검토·테스트)
- 다음: 3단계 step3.md(탐색 순서 변경) → 4단계 step4.md(fieldInvalid 좁히기·집계). 단계마다 사용자에게 보고하고 승인 뒤 진행.
- Codex 실행: `codex exec -m gpt-6.2-sol -s workspace-write -C <이 폴더> --add-dir <scratchpad> -o <결과.md> "<지시>" < /dev/null` (stdin을 닫지 않으면 입력 대기로 멈춤). 추론은 기본 xhigh 유지, fast(service_tier priority) 켜짐.
- 유료 실행은 4단계 뒤, 사용자에게 비용·조건을 알리고 승인받은 뒤에만(합의안: cssgradient, 구독 CLI, --budget 2).

## 밤 작업 계획 (2026-12-09 새벽, 사용자 지시)
- 검증 실행은 구독 CLI(`--provider claude-cli`, API $0)로. 깊은 검사가 필요하면 Codex 구독 경로를 추가해 사용. API 유료 실행은 하지 않음.
- 오케스트레이션은 Claude(원인 분석·지시서), 코드 작성은 Codex(gpt-6.2-sol xhigh), 커밋은 작업 브랜치에만. 원본 폴더·main 병합·push 안 함.
- 평가 사이트: 자체 4곳(Maison 13.124.7.113:8081, Adminator :8083, Agora 54.180.42.43:8001, 집터 :8003) + 상용 2곳(cssgradient.io, redketchup.io). 이전 최종 실행과 같은 조건(쓰기 허용은 Maison·집터만, 등록된 초기화 사용), 페이지 종류는 전부(--max-templates 40).
- 실제 결함 수는 Codex 구독으로 재현 검증(verify/BRIEF.md 기준). 명세 PDF는 사후 채점에만.
- 이 6곳은 모두 개발·회귀 사례가 된다. 사이트별 규칙 금지(AGENTS.md), 일반 원인으로만 수정.
- cssgradient-probe(12/9 02:18)는 기본 종류 한도 8로 돌아 5종류를 탐색 안 함 → 종류 전부로 다시 돌려야 공정 비교.
- 재현 검증(보고서 항목을 브라우저로 다시 해 보는 일)은 토큰을 아끼려고 `codex exec -m gpt-5.6-sol -c model_reasoning_effort="medium"`(네트워크 허용 workspace-write, 사이트별 작업 폴더)으로 한다. 코드 작성·설계 논의는 gpt-6.2-sol/astra 기본 추론(xhigh) 유지. (사용자 지시 12/9 새벽)

## 03:10 진행
- 6단계(codex-cli) 커밋 6e21e47. 실제 확인: 단발 호출 OK, cssgradient 1종류 탐색 178초·시나리오 7·즉시 보고 2.
- 밤 실행 시작(`qa/runs/night-probe.sh`, 전부 Codex 구독): A = cssgradient(종류 전부) → Maison(쓰기+초기화) → Agora, B = RedKetchup → Adminator → 집터(쓰기+초기화). 로그: scratchpad/night.log, <이름>.log.
- 다음: 실행이 끝나는 대로 eval/BRIEF_probe.md로 Codex(gpt-5.6-sol medium) 재현 검증 → 이전 결과·dogfood와 비교 → 일반 원인 분석.
- 03:30 cssgradient 전체(css-full) 끝: 22분, API $0, 대화 13(10 계획, 3 턴 한도), 버그 1·보류 2·화면 판정 5·화면 점검 9·결함 후보 8·미완료 5·통과 54. 재현 검증 시작(eval/cssgradient, gpt-5.6-sol medium).
- 04:0x cssgradient 재현 검증 결과(eval/cssgradient): 고유 실제 결함 4(이전 WTP 5 중 Grabient는 이번 재검증에서 FP, dogfood 14). 새로 찾음 Blue 페이지 Red 소개·튜토리얼 자리표시자, 놓침 Radial 호환성·알파 불일치. 오탐 4(형제 페이지 링크 실패 2, Grabient, Green 목록).
- 원인 후보: (1) turnTier가 form 안 필드만 세서 생성기 홈이 20턴, (2) 같은 골격 shades-of-* 7쪽이 각각 종류로 140턴, (3) 형제 페이지 대상 없음(not_applicable)을 보류로 둠. Codex astra와 논의 중(round3-q.md).
- Codex astra 3차 의견(round3-a.md): ③ 형제 페이지 미실행 클릭만 incomplete, ① turnTier에 form 밖 입력 승급(저장 지도 기준 cssgradient 홈만 승급), 두 모드 대조 안내 추가, ② 형제 묶기는 선택 실험으로 미룸. Claude 동의.
- 7단계는 밤 실행과 코드가 섞이지 않게 별도 폴더 WebTeste-probe-dev(브랜치 feat/explore-probe-dev)에서 Codex가 작성 중. 밤 실행 6곳은 커밋 35562ae 이전 코드(6단계까지)로 돈다.
- 04:15 사고와 조치: 첫 밤 실행에서 자체 사이트 로그인이 실패(계정 변수를 .env에서 환경으로 넘기지 않음). Maison·Adminator 결과는 로그인 없는 실행이라 비교에서 제외. 진행 중이던 Agora·집터 실행을 PID 확인 후 종료하고, night-probe.sh를 이전 최종 실행 조건(.env 적재·API 키 제거, --explore-minutes 90 --concurrency 2 --ai-structure)으로 고쳐 자체 4곳 재실행.
- RedKetchup 전체(red-full) 끝: 46분, API $0, 대화 29(25 계획, 4 턴 한도), 버그 1·화면 판정 1·화면 점검 40·결함 후보 15·미완료 6·통과 118. 재현 검증 시작(eval/redketchup).
- 7단계 커밋 90fd614(브랜치 feat/explore-probe-dev, 폴더 WebTeste-probe-dev). 전체 테스트 279 통과. 저장 실행: cssgradient 보류 2→0(형제 페이지 미실행 클릭 → 판정 못 함), 턴 승급은 cssgradient 홈 1종만. 밤 실행이 끝난 뒤 실행 브랜치에 합치고 cssgradient를 7단계 코드로 다시 돌려 비교할 예정.
- RedKetchup 재현 검증(eval/redketchup): 57건 중 TP_EXTRA 23·MINOR 34·**FP 0**. 고유 TP_EXTRA 6(color-range-midpoint, invalid-color-coercion, favicon-text-length, icon-editor-aspect-lock, help-toc-keyboard-inaccessible, focus-indicator-missing) + MINOR 4. 이전 WTP: 실제 3·오탐 13, dogfood: 실제 6·오탐 3 → 이번 실제 6·오탐 0으로 dogfood와 같은 수, 오탐은 0. dogfood만 찾은 것: compressor-target-overrun, derived-dimension-overflow, gif-single-frame-duration, short-hex-misparse(파일 업로드·생성기 깊은 대조).
- 04:35 로그인 성공으로 다시 돈 Maison(26분: 버그 3·보류 1·화면 판정 18·화면 점검 26·후보 13·미완료 15)과 Adminator(26분: 버그 1·화면 판정 16·화면 점검 15·후보 13·미완료 4) 끝. 둘 다 재현 검증 시작(명세는 사후 채점에만). Agora·집터 실행 중, cssgradient 7단계 비교 실행 중.
- 7단계 코드 cssgradient(css-step7, WebTeste-probe-dev/qa/runs): 24분, 홈 24턴. 버그 1(호환성 옵션 반영 안 됨)·보류 0·화면 판정 8·화면 점검 9·후보 15·미완료 10. 후보에 nulldeg(dogfood 결함)·Radial 호환성 무효·잘못된 HEX·링크 대상 오류·문단 붙음 등. 재현 검증 시작(eval/cssgradient-step7).
- Adminator 재현 검증(eval/adminator): 22건 중 TP_SPEC 1·TP_EXTRA 5·FP 9·확인 불가 7(쓰기 금지). 고유 실제 4(이전 WTP 기준 일부 재현 안 됨·N2·U1 놓침), dogfood 6.
  - 오탐 4건이 **비밀번호 가림 표시(자홍색 사각형)를 시각 판정 AI가 화면 요소로 오인**한 것. 로그인·가입 폼이 있는 모든 앱에 생기는 공통 버그 → 다음 수정 묶음(8단계) 1순위.
  - 달력 툴바 겹침은 현재 재현 안 됨(FP 3).
- 7단계 cssgradient 재현 검증(eval/cssgradient-step7): 고유 실제 **6**(6단계 4 → 7단계 6), 오탐 **2**(4 → 2), 정밀도 85%. dogfood와 겹침 4(Radial 호환성·nulldeg·잘못된 HEX·Blue 소개), WTP만 2. dogfood만: 알파 상태·8자리 HEX·알파 범위·구형 접두사 각도·IE 필터·소수 각도·S3 404 등 생성기 출력 정확성 계열이 대부분.
- Maison 재현 검증(eval/maison): 고유 실제 11, 명세 적중 10/17, 오탐 6(정밀도 81%). 이전 WTP 11·명세 10과 같음, dogfood 8·명세 6. 오탐 6 중 5가 비밀번호 가림 오인(8단계에서 수정 중), 1이 형제 페이지 대상 없음(7단계 규칙으로 판정 못 함이 될 유형). 새 WTP만: V2·V5·N1·U1·U2·U3, dogfood만: F4·V3·배송 문구.
- 05:07 Agora·집터 로그인 성공, 실행·판정 단계. 8단계(가림 오인 수정)는 WebTeste-probe-dev에서 전체 테스트 중. 구독 CLI 둘 다 null 허용 응답 형식 확인.
- 집터(34분: 버그 0·보류 0·화면 판정 7·화면 점검 5·후보 8·미완료 3)와 Agora(35분: 버그 1·보류 8·화면 판정 9·후보 11·미완료 38) 실행 끝, 둘 다 재현 검증 시작. 밤 실행 6곳(6단계 코드) 모두 완료.
- 7단계(90fd614)·8단계(edad8df, 가림 오인 수정, 테스트 280 통과)를 실행 브랜치 feat/explore-probe에 합침. 이후 실행은 8단계까지의 코드.
- Agora 재현 검증(eval/agora, 6단계 코드): 실제 7(이전 WTP 7·dogfood 7), 명세 0/10, 오탐 10. 오탐 8건이 형제 페이지(variant) not_applicable 보류: 클릭 2·취소 2·필터 선택 2·값 비교 검사 2. 7단계는 클릭만 판정 못 함으로 바꾸므로 부족 → 9단계에서 범위 확대(명시 근거 있는 경우만 보류 유지). 근거: cssgradient 2·Maison 1·Agora 8건 모두 FP.
- **집터 서버 문제(사용자 확인 필요)**: 05:20 무렵부터 54.180.42.43(집터 8003·정상본 포함)의 로그인·POST /_reset이 `database or disk is full`로 실패(재현 검증 중 발견). 페이지 GET은 200. 서버 디스크/DB가 가득 찬 것으로 보이며 이쪽에서 고칠 수 없음. 우리 쓰기 허용 실행(집터)·초기화 호출이 원인 중 하나일 수 있음. 이후 이 서버에 쓰는 실행은 하지 않음.
- 집터 재현 검증(eval/jipteo, 6단계 코드): 실제 2(명세 U1 + 대출 기간 이동), 오탐 8, 확인 불가 3(서버 오류). 이전 WTP 7·dogfood 4보다 낮음. 오탐: 가림 오인 2(8단계로 해결), 시각 판정 겹침 오판 4(헤더 로고·글자 가까이 배치를 겹침으로), 일시적 지도 로드 실패 1, 대상 재식별 실패 1.
- 공통 문제로 **시각 판정의 겹침 오판**이 남음(집터 4, Adminator 달력 3도 현재 재현 안 됨). 다음 논의 주제: AI 시각 판정의 겹침·가림 주장을 DOM 위치(bounding box)로 교차 확인한 뒤에만 결함으로.

## 05:40 사용 한도 도달로 오케스트레이션 중단
- 진행 중(백그라운드, 결과 미확인): 9단계 Codex 작성(WebTeste-probe-dev, 결과 scratchpad/step9-a.md), Maison·Adminator 8단계 코드 재실행(runs/maison-probe-s8*, adminator-probe-s8*).
- 다음 할 일: 9단계 검토·전체 테스트·커밋 → 10단계(step10.md) Codex에 맡기기 → s8 재실행 두 곳 재현 검증(eval/BRIEF_probe.md, gpt-5.6-sol medium) → 가림 오탐 9건 해소 여부 확인.
- 집터 서버 디스크 가득 참 문제는 사용자 확인 필요.
- 12/9 09:50 Maison 8단계 코드 재실행 검증(eval/maison-s8): 27건 중 TP_SPEC 26·FP 1, 고유 실제 11·**명세 적중 11/17**(이전 최고 10), 정밀도 96%(6단계 81%). 가림 오인 오탐 5건 사라짐. 9단계 커밋 1522d0d(테스트 282 통과)·실행 브랜치 합침 28cf59a.
- Adminator 8단계 코드 재실행 검증(eval/adminator-s8): 고유 실제 5(6단계 4)·명세 1, 오탐 5(6단계 9, 가림 오인 4건 사라짐), 확인 불가 12(쓰기 금지). 남은 오탐 3건은 달력 툴바 겹침 — 4차 의견대로 검증 쪽이 1440px로 확인해 원래 1280px 조건과 다름(검증 오류 가능성).

## 12/9 09:57 정리 (사용자 외출)
- 완료·커밋: 9단계(1522d0d, 실행 브랜치 합침), Maison·Adminator 8단계 재검증 결과.
- **보류: 10단계(시각 판정 겹침 주장 DOM 기하 확인)**. Codex가 WebTeste-probe-dev/qa에서 작성 중이던 것을 멈춤(18개 파일, +515/-135, 커밋 안 함, 검토·테스트 안 함). 마지막 로그: 로컬 검증에서 가로 넘침·글줄 잘림·부분 가림·클릭 가로채기는 기하 증거와 연결, 인접 요소·내부 스크롤은 보류로 갔다고 보고(미확인).
  - 다시 시작: WebTeste-probe-dev에서 `git diff`로 상태 확인 → 같은 지시(docs/design/probe-steps/step10.md)로 Codex에 "작업 트리의 진행 중 변경을 이어서 마무리하고 테스트" 요청 → 검토·전체 테스트(`node --test --test-concurrency=3 test/*.test.ts`) → 커밋. 버리려면 `git -C WebTeste-probe-dev checkout -- qa && git clean -fd qa`(사용자 확인 후).
- 그 밖에 남은 일: 집터 서버 디스크 가득 참 확인, cssgradient 생성기 출력 정확성(dogfood만 찾은 계열), 미사용 앱 일반화 평가.
- 12/9 오전: 사용자가 집터 디스크 정리. 9단계 코드로 집터(40분: 버그 0·후보 6·화면 판정 6·화면 점검 6·미완료 6)·Agora(45분: 버그 0·보류 0·화면 판정 11·후보 10·미완료 46) 재실행, 로그인·초기화 정상. 사용자 결정으로 개발 중에는 외부 재현 검증 생략(발표 숫자 낼 때만) → 두 곳 검증은 중간에 멈춤(eval/*-s9는 미완성).
- 12/9 오후: 10단계(28d75a9, 기하 확인)·11단계(등급 6칸·UI 버그 통합·즉시 보고 A안) 커밋, 실행 브랜치에 합침. 저장 실행 재분류: 수정할 버그 Maison 7·Adminator 2·Agora 0·집터 2·RedKetchup 2·cssgradient 4(A안 효과는 새 실행 필요).
- 12~14단계: 12(확인 대화 계획 합치기 오류·턴 부족, 29cdcd0), 13(엄격 연결 규칙 완화, 실제 실행에서 연결 0건), 14(연결 선언 제거·확인 대화는 정식 검사 만들기만, e09f276, 코드 -310줄).
- cssgradient 14단계 실행(css-full-s14, 17분, API $0): **수정할 버그 10**(기능 4·입력 검증 3·UI 3), 이상 징후 검토 13, 검사 미완료 10, 통과 39. 6단계 때 버그 1 대비 크게 증가. 버그 목록: 호환성 토글 미반영, 잘못된 HEX, 빈 각도(nulldeg), Blue 소개(2개 시나리오 같은 결함), 'your' 오타, 개인정보 최종 수정일 위치, 포커스 미표시, 글자 대비. 외부 재현 검증은 안 함(개발 중 규칙) — 이전 검증 기준으로 보면 호환성·HEX·nulldeg·Blue·포커스는 실제 결함, 오타·수정일 위치는 경미, 글자 대비(Grabient)는 이전 검증에서 오탐 판정.
- Maison 14단계 실행(maison-probe-s14, 27분, 로그인 ok, API $0): 수정할 버그 11(기능 3·라우팅 2·UI 6), 이상 징후 검토 11, 업무 규칙 확인 1, 검사 미완료 35, 통과 37. 사후 대조(이전 검증 명세 목록과 제목 대조, 외부 검증 안 함): 버그 칸 명세 추정 V5·F1·F3·N1·U3(+U5 가능) 5~6개, 검토 칸에 V2·F4·F2. 확인 대화 7개가 모두 10턴 한도로 끝나 즉시 보고 → 검사 전환이 안 됨(로그인·담기 등 여러 단계 흐름은 10턴 부족) → 다음 개선 후보.
- 15~19단계 커밋(3311a2c·9262e46·333619e·18단계·40e25a6). Maison 18단계 실행(maison-probe-s18, 34분, API $0): 확인 대화 6개 중 4개가 계획 제출(이전 0), 수정할 버그 12(기능 4·라우팅 2·UI 6, 19단계 코드로 보고서 재생성), 화면 점검 사진 30장 촬영. 명세 추정(제목 대조): N1·V5·F4·F2·F1·U3(+U5) — F4·F2가 즉시 보고→확인 대화 경로로 버그 승격. 남은 중복: 발견 4·6(빈 장바구니) 대상이 달라 안 묶임.
- 비용 표시: 탐색·확인 대화 구독 토큰과 API 환산($2.09, 19/22 대화 수집)은 나오지만 판정·분류 호출(calls.json 51회, 입력 약 75만 토큰) 환산은 빠짐 → 마무리 때 합산 필요.
