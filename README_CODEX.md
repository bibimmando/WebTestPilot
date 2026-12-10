# WebTestPilot — 최종 성능 평가 (Codex CLI · GPT 구성)

> **사용법(사람):** 이 문서는 ChatGPT 구독의 **Codex CLI**로 WTP를 돌리는 사람용이다(Claude용은 [README.md](README.md)). 사람이 할 일은 세 가지다. ① 전달받은 `.env`를 이 파일과 같은 폴더에 둔다. ② 터미널에서 `codex login`으로 **ChatGPT 계정**에 로그인한다(이미 돼 있으면 생략). ③ 아래 "실행" 명령을 **Git Bash 터미널에서 직접** 실행한다(Codex 채팅 안에서 돌리면 샌드박스가 브라우저·네트워크를 막을 수 있다). 준비 확인과 결과 정리는 Codex에게 "README_CODEX.md 읽고 준비 확인해 줘" / "결과 정리해 줘"로 맡겨도 된다.

발표용 **최종 성능 평가**의 GPT 구성 실행이다. Claude 구성(탐색 Opus·판정 Sonnet)과 같은 짝으로 맞춘다.

| 역할 | 모델 |
|---|---|
| 탐색·계획 | **GPT-6.2 Astra** (Opus에 대응) |
| 판정·분류·제목 | **GPT-6.2 Sol** (Sonnet에 대응) |

- API 키를 쓰지 않고 Codex 구독으로 호출한다. API 비용은 0이다.
- 보고서의 **비용(추정)** 은 구독으로 쓴 토큰을 API 단가표로 환산한 값이다(실제 청구 아님).
- 평가 조건을 바꾸지 않는다: 코드·옵션을 고치지 않고, 결과가 마음에 들지 않는다고 다시 돌리지 않는다. 다시 돌린 경우(사용 한도·서버 장애)는 이유를 기록한다.

## 1. 사전 준비 (처음 한 번)

1. **Node.js 24 이상**, **Git Bash**(Windows) 또는 bash가 필요하다.
2. 설치(저장소 루트에서):
   ```bash
   npm ci
   npx playwright install chromium
   cd qa && npm ci && cd ..
   ```
3. **Codex CLI 연결**: `npm i -g @openai/codex`(없으면) → `codex login` → ChatGPT 계정으로 로그인. `codex --version`이 나오면 된다. `OPENAI_API_KEY`는 쓰지 않는다(아래 명령이 지운다).
4. 전달받은 `.env`를 저장소 루트에 둔다. **커밋하지 않는다.**
5. 확인: `cd qa && npx tsc --noEmit -p .` 가 오류 없이 끝나면 준비 완료.

## 2. 실행 (사이트 하나)

Git Bash에서 저장소 루트로 이동한 뒤, **맡은 사이트의 한 줄**만 고쳐서 실행한다.

```bash
cd qa
set -a; . <(tr -d '\r' < ../.env); set +a; unset ANTHROPIC_API_KEY OPENAI_API_KEY TIMELYGPT_API_KEY
SITE=jipteo   # 맡은 사이트 이름으로 바꾼다
case $SITE in
  maison)    ARGS="--url http://13.124.7.113:8081/ --app apps/maison8081.json --allow-writes" ;;
  adminator) ARGS="--url http://13.124.7.113:8083/ --app apps/site8083.json --allow-writes" ;;
  agora)     ARGS="--url http://54.180.42.43:8001/ --app apps/agora.json --allow-writes" ;;
  jipteo)    ARGS="--url http://54.180.42.43:8003/ --app apps/jipteo8003.json --allow-writes" ;;
  cssgradient) ARGS="--url https://cssgradient.io/" ;;
  redketchup)  ARGS="--url https://redketchup.io/" ;;
esac
node src/cli.ts --provider codex-cli --plan-model gpt-6.2-astra --triage-model gpt-6.2-sol \
  --max-templates 40 --explore-minutes 90 --concurrency 2 --ai-structure --budget 1 \
  --name gpt-$SITE $ARGS < /dev/null 2>&1 | tee runs/gpt-$SITE.log
```

- 사이트 하나에 약 30~60분. 터미널 창을 닫지 말고, 컴퓨터 절전을 꺼 둔다.
- 자체 테스트 사이트(maison·adminator·agora·jipteo)는 공유 서버에 쓴다. **같은 사이트를 다른 사람이 동시에 돌리지 않는다.** Maison·집터는 검사 전에 자동 초기화한다.
- 사용 한도에 걸려 보고서 없이 끝나면, 한도가 풀린 뒤 같은 명령을 다시 실행한다(이유를 기록).

## 3. 결과 돌려주기

- 보고서: `qa/runs/gpt-<사이트>-<시각>/report.pdf` (같은 폴더에 report.html·report.json·summary.json)
- 로그: `qa/runs/gpt-<사이트>.log`
- 실행 폴더 `qa/runs/gpt-<사이트>-<시각>/` 전체를 압축해 돌려준다.

## AI 에이전트(Codex)가 할 일

사용자가 "README_CODEX.md 읽고 준비 확인해 줘"라고 하면 **1. 사전 준비**의 1·2·5를 확인·설치하고(`.env`는 변수 이름만 확인, 값 출력 금지), 실행 명령은 사람이 터미널에서 돌리도록 안내만 한다. "결과 정리해 줘"라고 하면 `qa/runs/gpt-<사이트>-<시각>/report.json`의 `levels`·`bugTypes`·`run`(비용·시간)을 표로 요약하고 실행 폴더를 `gpt-<사이트>-results.zip`으로 압축한다. 코드·옵션·설정 파일은 고치지 않는다.
