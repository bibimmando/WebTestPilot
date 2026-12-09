#!/usr/bin/env bash
# 개발·회귀 사이트 6곳(상용 2 + 자체 4)을 구독 CLI로 검사하고 보고서 PDF를 runs/six/에 모은다.
# 사용: bash scripts/run-six.sh [claude-cli|codex-cli] [사이트 이름...]
#   사이트 이름: cssgradient redketchup maison adminator agora jipteo (생략하면 6곳 모두)
# - 이미 보고서가 있는 사이트는 건너뛴다. 탐색까지 끝나고 멈춘 실행(plan.json 있음)은 --resume으로 실행부터 이어 간다.
# - 계정은 저장소 루트 .env에서 읽는다. API 키는 자식 프로세스에 넘기지 않는다(구독으로만 실행, API 비용 0).
set -u
cd "$(dirname "$0")/.."
PROVIDER=${1:-claude-cli}; [ $# -gt 0 ] && shift
SITES=("$@"); [ ${#SITES[@]} -eq 0 ] && SITES=(cssgradient redketchup maison adminator agora jipteo)
if [ -f ../.env ]; then set -a; . ../.env; set +a; fi
unset ANTHROPIC_API_KEY OPENAI_API_KEY TIMELYGPT_API_KEY
OUT=runs/six; mkdir -p "$OUT"

args() {
  case "$1" in
    cssgradient) echo "--url https://cssgradient.io/" ;;
    redketchup)  echo "--url https://redketchup.io/" ;;
    maison)      echo "--url http://13.124.7.113:8081/ --app apps/maison8081.json --allow-writes" ;;
    adminator)   echo "--url http://13.124.7.113:8083/ --app apps/site8083.json" ;;
    agora)       echo "--url http://54.180.42.43:8001/ --app apps/agora.json" ;;
    jipteo)      echo "--url http://54.180.42.43:8003/ --app apps/jipteo8003.json --allow-writes" ;;
    *) return 1 ;;
  esac
}

for site in "${SITES[@]}"; do
  name="six-$site"
  extra=$(args "$site") || { echo "알 수 없는 사이트: $site"; continue; }
  last=$(ls -dt runs/$name-*/ 2>/dev/null | head -1)
  if [ -n "$last" ] && [ -f "$last/report.pdf" ]; then echo "[$site] 건너뜀: 보고서 있음 ($last)"; cp "$last/report.pdf" "$OUT/$site.pdf"; continue; fi
  if [ -n "$last" ] && [ -f "$last/plan.json" ]; then mode="--resume $last"; else mode="--name $name"; fi
  echo "[$site] 시작 $(date +%H:%M) ($PROVIDER)"
  # shellcheck disable=SC2086
  node src/cli.ts --provider "$PROVIDER" --max-templates 40 --explore-minutes 90 --concurrency 2 --ai-structure --budget 1 $mode $extra < /dev/null > "$OUT/$site.log" 2>&1
  code=$?
  last=$(ls -dt runs/$name-*/ 2>/dev/null | head -1)
  if [ -n "$last" ] && [ -f "$last/report.pdf" ]; then cp "$last/report.pdf" "$OUT/$site.pdf"; echo "[$site] 끝 $(date +%H:%M) → $OUT/$site.pdf"
  else echo "[$site] 보고서 없음(종료 코드 $code). 로그: $OUT/$site.log — 사용 한도면 한도가 풀린 뒤 같은 명령을 다시 실행하면 이어 간다."; fi
done
echo "모은 보고서:"; ls -1 "$OUT"/*.pdf 2>/dev/null
