# 팀원 6 작업 공간

- 이름 / GitHub 아이디: Yeoil123
- 담당 모듈: 미정
- 작업 브랜치: `feature/member-06/<작업명>`
- PR 대상: `development`

## MCP 프로토타입과 통합

- 원격 `development`의 `c5290bb` 기준 코드를 [ai-inspector](ai-inspector)에 가져왔다.
- 전체 실행은 [통합 실행 안내](../../integration/README.md)를 참고한다.
- stdio 클라이언트를 `integration/mcp_client.py`에 그대로 가져왔고, 필요한 origin helper도 함께 옮겼다. 통합 실행은 이 패키지 내부의 파일만 사용한다.
- 다음 개발은 [통합 개발 기준](../../integration/DEVELOPMENT.md)의 MCP/AI 모듈에서 진행한다. `ai-inspector/`는 이전 프로토타입 참고용이다.
