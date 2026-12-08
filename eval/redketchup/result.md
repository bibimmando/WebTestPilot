# RedKetchup 새 WTP 보고서 재현 검증

## 결론

검증 대상 57개 항목은 TP_EXTRA 23건, MINOR 34건, FP 0건, UNVERIFIABLE 0건이었다. 같은 원인을 묶으면 고유 실제 결함은 10개다. 결함 명세가 없는 상용 사이트이므로 TP_SPEC와 명세 적중은 없다. 보고서 정의의 정밀도 `(TP_SPEC+TP_EXTRA)/(TP_SPEC+TP_EXTRA+FP)`는 100%지만, MINOR 34건은 이 분모에 들어가지 않으므로 별도로 봐야 한다.

| 섹션 | 항목 | TP_EXTRA | MINOR | FP | 고유 실제 결함 |
|---|---:|---:|---:|---:|---:|
| 2장 버그 | 2 | 1 | 1 | 0 | 2 |
| 5장 화면 점검 | 40 | 12 | 28 | 0 | 2 |
| 6장 판단 보류 | 15 | 10 | 5 | 0 | 7 |
| **합계** | **57** | **23** | **34** | **0** | **10** |

- 6장 판단 보류 15건은 모두 실제 결함 또는 경미한 문구 문제로 재현됐고, 중복을 묶으면 7개다.
- 5장 페이지별 화면 점검 40건은 포커스 표시 누락 12건과 모바일 제목 세로 잘림 28건, 두 공통 원인으로 묶였다.
- 제외는 75건이다: 8장·부록 A 6건, 부록 C의 나머지 관찰 37건, 개선 제안 29건, 7장 오류 신호 3건.

## 고유 결함

| defect_key | 판정 | 대표 항목 | 재현 요약 |
|---|---|---|---|
| color-range-midpoint | TP_EXTRA | S20.C2 | Red 255→256에서 128/#800000으로 바뀜 |
| invalid-color-coercion | TP_EXTRA | P-06 | turquois가 오류 없이 검정으로 강제됨 |
| favicon-text-length | TP_EXTRA | P-01 | 빈 텍스트에서도 ZIP 다운로드 시작 |
| icon-editor-aspect-lock | TP_EXTRA | P-09 | 비율 잠금 중 Width 257, Height 32로 불일치 |
| help-toc-keyboard-inaccessible | TP_EXTRA | P-11 | 마우스 목차는 이동하지만 Tab 순서에서는 제외 |
| focus-indicator-missing | TP_EXTRA | UI-01 | 대표 첫 15개 포커스 대상에 outline/box-shadow 표시 없음 |
| mobile-help-table-overflow | MINOR | S75.C1 | 390px에서 표 417px, 문서 폭 447px |
| mobile-heading-clip | MINOR | UI-02 | h1 clientHeight 22px < scrollHeight 24px, overflow hidden |
| copy-errors | MINOR | P-02 | horizontaly 및 smallest 비교급 오류 |
| sso-label-typo | MINOR | P-08 | “Signin in with” 표시 |

## 이전 결과와 비교

### 이전 WTP

- 겹침 6개: color-range-midpoint, favicon-text-length, focus-indicator-missing, mobile-heading-clip, mobile-help-table-overflow, sso-label-typo
- 이번 새 보고서에서만 확인한 4개: copy-errors, help-toc-keyboard-inaccessible, icon-editor-aspect-lock, invalid-color-coercion
- 이전 WTP에 있었지만 이번 인정 범위에서 확인하지 않은 1개: unnamed-form-controls. 이번 지침에서 개선 제안을 검증하지 않았으므로 누락 성능으로 단정하지 않는다.

### dogfood

- 겹침 3개: color-range-midpoint, copy-errors, invalid-color-coercion
- 이번 새 보고서에서만 확인한 7개: favicon-text-length, focus-indicator-missing, help-toc-keyboard-inaccessible, icon-editor-aspect-lock, mobile-heading-clip, mobile-help-table-overflow, sso-label-typo
- dogfood에 있었지만 이번 보고서가 찾지 못한 4개: compressor-target-overrun, derived-dimension-overflow, gif-single-frame-duration, short-hex-misparse

## 대표 증거

1. 색상 범위 초과: [shots/color-range-256.png](shots/color-range-256.png) — Red 255/#FF0000이 256 입력 뒤 128/#800000으로 바뀌었다.
2. 빈 Favicon 텍스트: [shots/favicon-empty-text.png](shots/favicon-empty-text.png) — 입력 오류 대신 redketchup.zip 다운로드가 시작됐다.
3. 도움말 목차 키보드 접근: [shots/help-toc-background-remover.png](shots/help-toc-background-remover.png) — 클릭으로는 이동하지만 Tab은 머리말 링크 다음 본문 링크로 건너뛴다.

추가 대표 화면은 `shots/`에 있다. 각 항목의 절차·관측·중복 관계는 `result.json`에 기록했다.

## 오탐 원인 정리

이번 인정 범위에서는 FP가 없었다. 다만 원 보고서의 40개 화면 점검을 페이지별 독립 결함으로 세면 공통 CSS/템플릿 원인을 과대계상한다. 따라서 포커스 표시와 모바일 h1 잘림은 각각 하나의 공통 결함으로 묶었다. 문구 오류도 같은 카피 검수 원인으로 묶되 SSO 라벨은 별도 필드 문구라 기존 defect_key를 유지했다.

## 제한

- 상용 사이트 제한에 따라 로그인·계정 생성·결제·문의 제출은 하지 않았다.
- 같은 원인의 화면 점검은 대표 페이지 1~2곳만 깊게 재현하고 나머지는 동일 DOM/CSS 패턴과 원 보고서 관측에 따라 `dup_of`로 묶었다.
- 7장 오류 신호, 8장·부록 A, 부록 C의 비결함 후보 관찰, 개선 제안은 지침상 재현하지 않았다.
- 사이트가 외부 인증이나 광고 리소스에 의존하는 부분은 이번 결과의 결함 판정 근거로 쓰지 않았다.
