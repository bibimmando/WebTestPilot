# 팀원용: Claude Code에 붙여 넣을 프롬프트 (6개 사이트 보고서 만들기)

준비(설치, `claude` 로그인, 전달받은 `.env` 파일을 저장소 루트에 두기)는 [qa/README.md의 "최종 확인: 구독 CLI로 6개 사이트 검사하기"](../qa/README.md)를 먼저 끝낸다. 그다음 저장소 루트에서 Claude Code를 열고 아래 내용을 그대로 붙여 넣는다.

---

```
이 저장소의 qa/ 폴더에서 최종 코드로 6개 사이트를 처음부터 새로 검사해 최종 보고서를 만들어 줘. 한국어로 답해.

지켜야 할 것:
- API 키로 유료 호출을 하지 마. 반드시 구독 CLI 경로(--provider claude-cli)로만 돌린다. ANTHROPIC_API_KEY 같은 키 값을 출력하거나 파일에 쓰지 마.
- .env의 계정 값을 출력하지 마.
- 코드나 설정 파일을 고치지 마. 실행과 결과 정리만 한다.
- 같은 사이트를 동시에 두 번 돌리지 마(자체 테스트 사이트 4곳은 공유 서버에 쓰고, Maison·집터는 초기화도 한다).

할 일:
1. 준비 확인: `node --version`(24 이상), `claude --version`, 저장소 루트에 .env가 있는지(값은 보지 말고 maison_id·QA8083_USER·AGORA_USER·JIPTEO_USER 변수 이름이 있는지만), qa/node_modules가 있는지. 빠진 게 있으면 README 설치 절차대로 설치하고, .env가 없으면 나에게 알려 주고 멈춰.
2. qa 폴더에서 `bash scripts/run-six.sh claude-cli`를 백그라운드로 실행해. 6곳 합쳐 3~4시간 걸리고, 끝나면 알림이 온다. 그 사이 내가 진행 상황을 물으면 qa/runs/six/ 의 로그와 PDF를 보고 짧게 알려 줘.
3. 어떤 사이트가 "보고서 없음"으로 끝나면 qa/runs/six/<사이트>.log 끝부분을 보고 원인을 알려 줘. 사용 한도(usage limit)면 한도가 풀릴 시각을 알려 주고, 풀린 뒤 그 사이트만 `bash scripts/run-six.sh claude-cli <사이트>`로 다시 돌려. 로그인 실패면 .env 변수 이름이 맞는지 확인해 달라고 나에게 말해 줘.
4. 6곳이 모두 끝나면 qa/runs/six/ 의 PDF 6개 목록과, 사이트마다 보고서 1쪽의 "수정할 버그" 수·유형별 수·실행 시간·구독 사용 토큰·API 환산 추정 비용(탐색 Opus, 판정 Sonnet 단가 기준)을 표로 정리해 줘.
```

---

- 결과 PDF: `qa/runs/six/<사이트>.pdf` (cssgradient, redketchup, maison, adminator, agora, jipteo)
- 전체 기록: `qa/runs/six-<사이트>-<시각>/report.html`
