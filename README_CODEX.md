# WebTestPilot — 최종 성능 평가 실행 (Codex CLI · GPT 구성)

> Claude Code(Max)로 돌리는 사람은 [README.md](README.md)를 본다. 이 문서는 그 지침과 같고 도구·모델·결과 폴더만 다르다.

> **맡은 사이트만 돌릴 때:** "README_CODEX.md 읽고 <사이트 이름>만 진행해 줘"라고 하면 B단계에서 `bash scripts/run-six.sh codex-cli <사이트>`로 그 사이트만 돌린다(사이트 이름: cssgradient redketchup maison adminator agora jipteo).

> **사용법(사람):** 저장소 루트에서 터미널로 `codex -s workspace-write -c sandbox_workspace_write.network_access=true`를 실행해 Codex를 연 뒤 "README_CODEX.md 읽고 진행해 줘"라고만 하면 된다(네트워크 허용이 있어야 사이트에 접속한다). 그 전에 사람이 할 일은 두 가지뿐이다. ① 전달받은 `.env` 파일을 이 README와 같은 폴더에 둔다. ② 터미널에서 `codex login`으로 **ChatGPT 구독 계정**에 로그인한다(이미 로그인돼 있으면 생략).

URL만 주면 사이트를 스스로 탐색해 기능을 찾고, 검사 계획을 세워 실제 브라우저로 실행한 뒤 버그를 판정하고 보고서(PDF·HTML·JSON)를 만드는 QA 도구다. 이 브랜치는 **발표용 최종 성능 평가**를 돌리기 위한 최소 구성이다.

- 대상 6곳을 최종 코드로 한 번씩 처음부터 검사하고, 보고서의 숫자(수정할 버그·유형별 수·실행 시간·비용)를 dogfood·일반 모델 결과와 비교한다.
- API 대신 **Codex 구독(ChatGPT)** 으로 호출한다. Claude 구성(탐색 Opus·판정 Sonnet)과 같은 짝으로 탐색·계획 **GPT-6.2 Astra**, 판정·분류·제목 **GPT-6.2 Sol**을 쓴다. API 비용은 0이다.
- 보고서의 **비용(추정)** 은 구독으로 쓴 토큰을 API 단가표로 환산한 값이다(실제 청구 아님). API로 돌렸을 때의 비용과 비교할 수 있다.

| 대상 | 주소 | 로그인 | 서버 저장(쓰기) |
|---|---|---|---|
| cssgradient (상용) | https://cssgradient.io/ | 없음 | 하지 않음(읽기만) |
| redketchup (상용) | https://redketchup.io/ | 없음 | 하지 않음(읽기만) |
| Maison (자체 테스트) | http://13.124.7.113:8081/ | `.env` 계정 | 함 — 검사 전 초기화 |
| Adminator (자체 테스트) | http://13.124.7.113:8083/ | `.env` 계정 | 함 |
| Agora (자체 테스트) | http://54.180.42.43:8001/ | `.env` 계정 | 함 |
| 집터 (자체 테스트) | http://54.180.42.43:8003/ | `.env` 계정 | 함 — 검사 전 초기화 |

---

## AI 에이전트(Codex)가 할 일

사용자가 "README_CODEX.md 읽고 진행해 줘"라고 하면 아래 A~D를 순서대로 끝까지 진행한다. **사용자는 자는 중이다. 묻지 말고 진행하고**, 아래에 "멈춘다"고 적힌 경우에만 멈춘다. 한국어로 답한다.

### 지켜야 할 것

- API 키로 유료 호출을 하지 않는다. 반드시 `codex-cli`(구독) 경로로만 돌린다. `OPENAI_API_KEY` 같은 키 값이나 `.env`의 계정 값을 출력하거나 파일에 쓰지 않는다(`.env`는 변수 이름만 확인한다).
- 코드·옵션·프롬프트·설정 파일을 고치지 않는다. 이것은 성능 평가이므로 조건을 바꾸면 안 된다. 실행과 결과 정리만 한다.
- 결과가 마음에 들지 않는다는 이유로 다시 돌리지 않는다. 다시 돌리는 것은 실행이 끝나지 못한 경우(사용 한도·서버 응답 없음)뿐이며, 그 이유를 기록한다.
- 같은 사이트를 동시에 두 번 돌리지 않는다(자체 테스트 4곳은 공유 서버에 쓴다).

### A. 준비 확인과 설치

1. `node --version`이 24 이상인지 확인한다. 아니면 사용자에게 알리고 **멈춘다**.
2. bash가 있는지 확인한다(Windows는 Git Bash). 없으면 **멈춘다**.
3. 저장소 루트에 `.env`가 있는지, 그 안에 `maison_id`·`maison_pw`·`QA8083_USER`·`QA8083_PASS`·`AGORA_USER`·`AGORA_PASS`·`JIPTEO_USER`·`JIPTEO_PASS` 변수 **이름**이 있는지만 확인한다(값은 보지 않는다). 없으면 **멈춘다**.
4. `codex --version`이 되는지 확인한다. 안 되면 **멈춘다**.
5. 설치가 안 돼 있으면 설치한다(저장소 루트에서):
   ```bash
   npm ci
   npx playwright install chromium
   cd qa && npm ci && cd ..
   ```
6. `cd qa && npx tsc --noEmit -p .`가 오류 없이 끝나는지 확인한다.

### B. 6곳 검사 실행

`qa` 폴더에서 다음을 **백그라운드로** 실행한다(6곳 합쳐 약 3~4시간):

```bash
cd qa && bash scripts/run-six.sh codex-cli
```

- 스크립트가 6곳을 한 곳씩 순서대로, 매번 처음부터 검사한다. 사이트마다 로그는 `qa/runs/gpt/<사이트>.log`.
- 첫 사이트 로그에 "구독 로그인"·"login"·"인증" 관련 오류로 바로 끝나면 `codex` 로그인이 안 된 것이다. 사용자에게 알리고 **멈춘다**.
- 사용 한도에 걸리면 스크립트가 30분씩 기다렸다가 그 사이트를 다시 돌린다(최대 약 4시간). 기다리면 된다.
- 끝나면 알림이 온다. 그 사이 사용자가 진행 상황을 물으면 `qa/runs/gpt/`의 로그와 PDF로 짧게 답한다.

### C. 끝나지 못한 사이트 처리

스크립트가 끝났는데 `qa/runs/gpt/<사이트>.pdf`가 없는 사이트가 있으면 그 로그 끝부분으로 원인을 본다.
- 실행이 끝나지 못한 원인(사용 한도·서버 응답 없음·네트워크)이면 그 사이트만 한 번 더 돌린다: `cd qa && bash scripts/run-six.sh codex-cli <사이트>` (사이트 이름: cssgradient redketchup maison adminator agora jipteo).
- 로그인 실패(계정 문제)면 다시 돌리지 않고 기록만 남긴다.

### D. 평가 기록 작성

`qa/runs/gpt/RESULT.md`를 쓴다.
- 사이트별 표: 보고서 1쪽의 수정할 버그 수, 유형별 수(기능·라우팅·UI·입력 검증), 이상 징후 검토·재검사·업무 규칙 확인·검사 미완료·통과 수, 실행 시간, 비용(추정). 각 실행 폴더의 `report.json`(`levels`, `bugTypes`, `run`)에서 읽어도 된다.
- 공통 조건: 코드 커밋(`git rev-parse --short HEAD`), 실행 날짜, 모델(탐색 GPT-6.2 Astra·판정 GPT-6.2 Sol, Codex 구독 CLI), 실행 옵션(`run-six.sh` 그대로).
- 다시 돌린 사이트와 이유, 보고서 없이 끝난 사이트와 이유(숨기지 않는다).
- "비용(추정)은 구독 토큰을 API 단가로 환산한 값이며 실제 청구가 아니다" 한 줄.

마지막으로 `qa/runs/gpt/` 폴더(PDF·로그·RESULT.md)와 각 실행 폴더 `qa/runs/gpt-<사이트>-<시각>/`를 `final-eval-gpt-results.zip`으로 저장소 루트에 압축하고, 사용자에게 결과 표를 요약해 알린다.

---

## 참고

- 결과: `qa/runs/gpt/<사이트>.pdf`, 전체 기록 `qa/runs/gpt-<사이트>-<시각>/report.html`, 평가 기록 `qa/runs/gpt/RESULT.md`, 묶음 `final-eval-gpt-results.zip`.
- 실행 옵션: 페이지 종류 40, 사이트 지도 방문 30, 종류별 대화 20턴(할 일이 남으면 40% 연장), 탐색 90분, 동시 실행 2, AI 구조 검토(`qa/scripts/run-six.sh`).
- `.env` 값에 공백·`$`·`#`이 있으면 작은따옴표로 감싼다. `.env`는 커밋하지 않는다.
- 도구의 구조와 다른 옵션: [qa/README.md](qa/README.md).
