# 이전 자료 보관

정리일: 2026-10-11. 현재 기준 소스는 `integration/`이며 [통합 개발 기준](../integration/DEVELOPMENT.md)을 참고한다.

| 경로 | 보관 이유 |
|---|---|
| `code/webtestpilot-crawler/` | 재시작 전 크롤러·탐지·평가 코드. 기존 로컬 변경 포함 |
| `code/page-preprocessor/` | 루트 전처리 중복 사본 |
| `docs/preprocessor/` | 10-03 개발 전 계획과 10-06까지 구현/검증 이력 |
| `docs/WebTestPilot_통합_착수목록_v0.6.md` | 통합 전 차이 분석. 현재 미완료 목록으로 사용하지 않음 |
| `docs/MENTORING_BUG_TYPES_2026-10-01.md` | 이전 크롤러 기준의 멘토링 목록 |
| `docs/collaboration-original/` | 최초 루트·브랜치 보호 안내 |
| `presentations/ppt-review/` | 발표 검토용 이미지·합성 이미지·분석 결과 |
| `presentations/ppt-review-inspect.mjs` | 당시 PPT 분석 도구 |
| `webtestpilot-crawler-before-restart-2026-10-03.zip` | 기존 백업 ZIP |

현재 CI는 `integration/`의 전처리·MCP·초기화 회귀 검증을 대상으로 한다. 이전 크롤러는 참고용으로 보관하며 ZIP은 로컬 보관용으로 Git 제외다.

기존 ZIP: 커밋 `6bbe0c09206b747230a485c5b8d31f2049cc0eff`의 tracked 42개 파일, SHA-256 `33E71EFB74D2D9EED32B8163D1A831299FBD16A5380AE96F5B09B18E6E2677B8`.

문서·소스·논문·PDF·발표 이미지·최신 실제 Opus 통합 결과는 보존했다. 이후 사용자 승인에 따라 과거 수집 원본 `output/page-preprocessor/`와 일회성 실험 파일을 삭제했다. [정리 내역](../docs/reviews/CLEANUP_CANDIDATES_2026-10-11.md)을 참고한다.

이전 크롤러의 `.pytest_cache` 한 폴더는 기존 Windows 접근 권한 오류로 보관 경로에 남았다. 그 외 확인한 캐시·임시 검증 출력은 정리했다. 과거 실행 결과의 절대 경로 참조는 생성 당시 기록이며 현재 실행 산출물과 구분한다.
