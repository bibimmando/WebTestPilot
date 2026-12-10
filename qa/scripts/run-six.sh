#!/usr/bin/env bash
# 개발·회귀 사이트 6곳(상용 2 + 자체 4)을 구독 CLI로 검사하고 보고서 PDF를 runs/six/에 모은다.
# 사용: bash scripts/run-six.sh [claude-cli|codex-cli] [사이트 이름...]
#   사이트 이름: cssgradient redketchup maison adminator agora jipteo (생략하면 6곳 모두)
# - 최종 확인용: 지정한 사이트를 매번 처음부터 새로 검사한다(이전 결과는 runs/에 그대로 남고 덮어쓰지 않는다).
# - 옵션: 페이지 종류 40, 탐색 90분, 사이트 지도 방문·종류별 턴은 기본값(30·20). 구독 실행은 예산(--budget)을 쓰지 않는다.
# - 모델: claude-cli면 탐색·계획 Opus, 판정·분류 Sonnet(코드 기본값). 보고서에 구독 토큰과 API 환산 추정 비용이 나온다.
# - 자체 테스트 사이트 4곳은 쓰기 허용(서버에 저장되는 흐름까지 검사), 초기화가 등록된 곳(Maison·집터)은 검사 전에 초기화한다.
# - 사용 한도에 걸리면 스크립트가 30분씩 기다렸다가 그 사이트를 다시 돌린다(사람이 지켜보지 않아도 됨).
# - 계정은 저장소 루트 .env에서 읽는다. API 키는 자식 프로세스에 넘기지 않는다(구독으로만 실행, API 비용 0).
set -u
cd "$(dirname "$0")/.."
PROVIDER=${1:-claude-cli}; [ $# -gt 0 ] && shift
SITES=("$@"); [ ${#SITES[@]} -eq 0 ] && SITES=(cssgradient redketchup maison adminator agora jipteo)
# Windows 메모장으로 만든 .env의 CR 문자가 계정 값 끝에 붙지 않게 지우고 읽는다.
if [ -f ../.env ]; then set -a; . <(tr -d "\r" < ../.env); set +a; else echo "저장소 루트 .env가 없다(로그인 사이트는 실패한다)"; fi
unset ANTHROPIC_API_KEY OPENAI_API_KEY TIMELYGPT_API_KEY
# 모델 짝: claude-cli는 탐색 Opus·판정 Sonnet(코드 기본값), codex-cli는 같은 짝으로 탐색 GPT-6.2 Astra·판정 GPT-6.2 Sol.
MODELS=""; TAG=six
if [ "$PROVIDER" = codex-cli ]; then MODELS="--plan-model gpt-6.2-astra --triage-model gpt-6.2-sol"; TAG=gpt; fi
OUT=runs/$TAG; mkdir -p "$OUT"

args() {
  case "$1" in
    cssgradient) echo "--url https://cssgradient.io/" ;;
    redketchup)  echo "--url https://redketchup.io/" ;;
    maison)      echo "--url http://13.124.7.113:8081/ --app apps/maison8081.json --allow-writes" ;;
    adminator)   echo "--url http://13.124.7.113:8083/ --app apps/site8083.json --allow-writes" ;;
    agora)       echo "--url http://54.180.42.43:8001/ --app apps/agora.json --allow-writes" ;;
    jipteo)      echo "--url http://54.180.42.43:8003/ --app apps/jipteo8003.json --allow-writes" ;;
    *) return 1 ;;
  esac
}

for site in "${SITES[@]}"; do
  name="$TAG-$site"
  extra=$(args "$site") || { echo "알 수 없는 사이트: $site"; continue; }
  # 사용 한도로 끝나면 30분씩 기다렸다가 그 사이트를 처음부터 다시 돌린다(최대 8번, 약 4시간). 다른 실패는 기록만 하고 넘어간다.
  for try in 1 2 3 4 5 6 7 8 9; do
    echo "[$site] 시작 $(date +%H:%M) ($PROVIDER, 시도 $try)"
    # shellcheck disable=SC2086
    node src/cli.ts --provider "$PROVIDER" $MODELS --max-templates 40 --explore-minutes 90 --concurrency 2 --ai-structure --budget 1 --name "$name" $extra < /dev/null > "$OUT/$site.log" 2>&1
    code=$?
    last=$(ls -dt runs/$name-*/ 2>/dev/null | head -1)
    if [ -n "$last" ] && [ -f "$last/report.pdf" ]; then cp "$last/report.pdf" "$OUT/$site.pdf"; echo "[$site] 끝 $(date +%H:%M) → $OUT/$site.pdf"; break; fi
    if [ "$try" -lt 9 ] && grep -qiE "usage limit|rate limit|limit reached|hit your limit|5-hour|session limit|quota" "$OUT/$site.log"; then
      echo "[$site] 사용 한도로 멈춤 $(date +%H:%M) — 30분 뒤 다시 시도"; cp "$OUT/$site.log" "$OUT/$site.try$try.log"; sleep 1800; continue
    fi
    echo "[$site] 보고서 없음(종료 코드 $code). 로그: $OUT/$site.log"; break
  done
done
echo "모은 보고서:"; ls -1 "$OUT"/*.pdf 2>/dev/null
