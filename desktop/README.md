# WebTestPilot 데스크톱 앱 (`desktop/`)

검사 로직은 없고, `qa/` 엔진(`node qa/src/cli.ts`)을 실행해 진행 이벤트(표준 출력의 `@qa` 줄)를 실시간 화면으로 보여 준다.
판정·보고서는 모두 엔진이 만든다.

- 출처: 팀원이 만든 0.3.2 배포본(`WebTestPilot-0.3.2-win.zip`, 엔진 기준 `1039e1b`)의 `resources/app.asar`에서 꺼낸 소스다(2026-11-28).
  원래 소스 브랜치(`feature/member-01/desktop-app-v2`)는 받지 못했고, 빌드 스크립트·테스트는 asar에 없어 이 저장소에서 새로 만들었다(`package.json`·`scripts/`).
- 이전의 `gui/`(React 앱)는 이 앱으로 바꾸며 지웠다. 필요하면 커밋 `1039e1b`에서 볼 수 있다.

## 구조

| 파일 | 하는 일 |
|---|---|
| `main.js` | 창, 설정·API 키 보관(Windows DPAPI), 요청 문장 해석, 엔진 실행·중지·이어서 실행, 진행 이벤트 전달, 기록·보고서·녹화 |
| `preload.js` | 화면이 쓸 수 있는 IPC 채널 목록 |
| `renderer/` | 화면(프레임워크 없는 DOM): 홈·검사 화면(프레임·커서·강조·단계·기록)·설정·기록 |

엔진에는 `QA_EVENTS=1 QA_LIVE=1 QA_LIVE_ACTIONS=1`을 준다. `QA_LIVE_ACTIONS`일 때 엔진은 행동 위치·검사 표시를 더 내고
**행동 직전에 0.6초 기다린다**(`QA_LIVE_DELAY_MS`). CLI 실행과 비교할 때 이 조건 차이를 적는다.

## 실행

```powershell
# 저장소 루트와 qa/에서 npm ci, 그다음
cd desktop
npm install
npm start                 # 개발 실행: 저장소의 qa/를 그대로 쓴다. 결과는 qa/runs/
node scripts/smoke.cjs    # 모델 호출 없는 확인: 창·엔진 준비·모델 목록
npm run dist:win          # release/WebTestPilot-<버전>-win.zip
```

설치본은 처음 실행할 때 `resources/engine.tgz`를 `%APPDATA%\WebTestPilot\engine`에 푼다. 검사 결과는 그 아래 `qa\runs`.
`scripts/pack-engine.cjs`가 `build-res/`(엔진 묶음, 이 Node, Playwright Chromium)를 만든다.

## 범위 미리 보기

요청을 보내면 설정 카드가 엔진의 `qa/src/survey.ts`(AI 없음, 읽기만, 약 1분)로 사이트 지도만 모아 **페이지 종류 수**를 보여 준다.
지금 설정으로 몇 개를 계획하는지, 전부 계획하면 예상 비용·시간·필요 예산이 얼마인지(실측 어림: 종류당 $0.6~0.85, 대화 하나 약 5분 ÷ 동시 대화 수 + 10분)를
적고, "전부 계획하기"로 종류 수와 예산을 맞춘다. 로그인하지 않고 모으므로 로그인 뒤 종류는 더 늘 수 있다.
동시 탐색 대화 수는 설정(기본 2)이며 엔진의 `--concurrency`로 넘긴다.

## 로그인·쓰기

입력창의 **+**로 앱 설정(`*.app.json`, 로그인 절차·초기화)과 `.env`(그 설정이 이름 붙인 계정 변수)를 첨부한다.
설정 카드의 "이 사이트에 저장"을 누르면 시작 주소의 origin으로 저장해 다음 요청·이어서 실행에 자동으로 붙인다.
앱 설정은 `%APPDATA%\WebTestPilot\sites\`에 복사하고, 계정은 그 설정이 이름 붙인 변수만 Windows DPAPI로 암호화해 `settings.json`에 둔다.
초기화가 없는 설정으로 쓰기를 허용하면 재현을 판단하지 못할 수 있다고 알린다.

## 결과 수

완료 카드의 버그 수는 보고서 첫 장과 같은 기준(`report.json`의 `bugTypes.total`: 시나리오 검사 버그 + 시각 판정)이고 기능·입력·이동·UI로 나눠 보인다.
화면 점검 결함(`uiDefects`)·개선 제안은 별도 칸이다.
