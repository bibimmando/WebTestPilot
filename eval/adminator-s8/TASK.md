# 새 코드(WTP probe) 재현 검증: Adminator
지침: C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/eval/BRIEF_probe.md 를 먼저 읽고 따른다.
새 WTP 보고서: C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/runs/adminator-probe-s8-2026-12-08T20-41-53-546Z//report.json (report.pdf, explore-shots/)
이전 검증 결과(defect_key 재사용): C:/Users/lsc05/Documents/ChatGPT/WebTeste/docs/presentation/2026-12-final/verify/adminator/result.json
아래는 이전 과제의 사이트 정보(명세·계정·쓰기 규칙)다:
# 사이트: Adminator / Admin Page (http://54.180.42.43:8083 이 아닐 수 있으니 보고서에 적힌 주소를 쓴다)
공통 지침: C:/Users/lsc05/Documents/ChatGPT/WebTeste/docs/presentation/2026-12-final/verify/BRIEF.md 를 먼저 읽고 그대로 따른다.
- 결함 명세: C:/Users/lsc05/Documents/ChatGPT/WebTeste/docs/presentation/2026-12-final/verify/spec_admin_email.pdf 의 Admin Page 14건(F2~F5, N2~N5, U1~U3, V1~V3). 이 사이트가 그 Admin Page인지 먼저 화면으로 확인하고 결과에 적는다. 명세 문서에 버전 불일치가 있다고 적혀 있으니, 명세 결함이 지금 배포에 켜져 있는지도 직접 확인한다.
- 로그인 계정: 저장소 C:/Users/lsc05/Documents/ChatGPT/WebTeste/.env 의 QA8083_USER / QA8083_PASS (값을 결과에 적지 말 것). 공유 서버이고 초기화 방법이 확인되지 않았으므로 **쓰기(메일 발송·일정 생성 등)는 하지 않는다.** 쓰기가 필요한 항목은 UNVERIFIABLE로 두되, 화면에서 알 수 있는 부분까지는 확인한다.
같은 사이트의 앞선 새 코드 검증 결과(defect_key 맞추기·비교용): C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/eval/adminator/result.json
