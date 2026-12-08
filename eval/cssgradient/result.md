# CSS Gradient 새 WTP 보고서 재현 검증

- 검증 시각: 2026-12-09 03:46 KST
- 원본 실행: `css-full-2026-12-08T18-08-11-696Z`
- 대상: 2장 버그, 5장 화면 점검 결함, 6장 판단 보류
- 제외: 8장/부록 A 5건, 부록 C 17건
- 결함 명세: 없음 (`TP_SPEC` 미사용)
- 상용 사이트 제한: 계정 생성, 로그인·문의·결제 폼 제출, 개인정보 입력을 하지 않았다.

## 결론

검증한 13건 중 `TP_EXTRA` 7건, `MINOR` 2건, `FP` 4건이었다. 중복을 합치면 `TP_EXTRA` 기준 고유 실제 결함은 4개다. 정밀도는 지침의 식 `(TP_SPEC + TP_EXTRA) / (TP_SPEC + TP_EXTRA + FP)`에 따라 **63.6% (7/11)**다. `MINOR`는 분자와 분모에서 제외했다.

| 지표 | 값 |
|---|---:|
| 검증 항목 | 13 |
| TP_SPEC | 0 |
| TP_EXTRA | 7 |
| MINOR | 2 |
| FP | 4 |
| UNVERIFIABLE | 0 |
| 고유 TP_EXTRA 결함 | 4 |
| 명세 적중 | 해당 없음 |
| 제외 항목 | 22 |

## 섹션별 판정

| 섹션 | 보고 건수 | 검증 항목 | TP_EXTRA | MINOR | FP | 고유 TP_EXTRA |
|---|---:|---:|---:|---:|---:|---:|
| 2장 버그 | 1 | 1 | 1 | 0 | 0 | 1 |
| 5장 화면 점검 결함 | 2 | 2 | 1 | 0 | 1 | 1 |
| 6장 판단 보류 | 10 | 10 | 5 | 2 | 3 | 3 |
| 8장/부록 A | 5 | 제외 | - | - | - | - |
| 부록 C | 17 | 제외 | - | - | - | - |

6장의 재현 항목을 중복 결함별로 합치면 `TP_EXTRA` 3개와 `MINOR` 2개, 합계 5개의 실제 불일치가 있었다. 이 중 잘못된 HEX는 2장 버그와 같은 결함이므로 전체 보고서에서 새로 늘어나는 고유 `TP_EXTRA`는 Blue 소개와 튜토리얼 자리표시자 2개다.

## 고유 실제 결함

| defect_key | 판정 | 보고 항목 | 재현 결과 |
|---|---|---|---|
| `invalid_hex_corrupts_color` | TP_EXTRA | S3.C2, OBS-HEX | `#GGGGGG`가 남고 생성 CSS의 첫 정지점이 `rgba(0, 0, 0, 1)`로 바뀜 |
| `keyboard_focus_invisible` | TP_EXTRA | SC-FOCUS | Radial과 HTML 필터가 `:focus-visible`이어도 outline·box-shadow·색 변화가 없음 |
| `blue_page_has_red_description` | TP_EXTRA | OBS-BLUE-CARD, OBS-BLUE-DIRECT, OBS-BLUE-RELATED | Blue 제목 아래에 Red 색명과 `#FF0000`이 표시됨 |
| `tutorial_color_placeholder_spacing` | TP_EXTRA | OBS-TUTORIAL | 같은 글의 `color2`/`color3`가 마지막 예제에서 `color 2`/`color 3`으로 잘못 분리됨 |

`privacy_last_updated_location_mismatch`와 `singular_result_pluralized`는 각각 위치 안내 문구와 단복수 문법의 작은 오류로 재현됐지만 영향이 작아 `MINOR`로 분리했다.

## 판단 보류에서 확인한 내용

두 문서에서 누르려 한 `linear gradient color stops` 링크는 실제 DOM에 없었다. 한 문서에는 일반 문장 안의 `color stops`만 있고 관련 글 카드는 `Linear Gradient CSS`라는 이름이었다. 다른 문서에는 해당 문구 자체가 없었다. 페이지마다 달라지는 현재 표시명을 고정 대상처럼 사용한 자동화 실패이며, 링크가 반드시 존재해야 한다는 요구도 없어 두 건 모두 `FP`로 판정했다.

탐색 후보 8건 중:

- 5건은 `TP_EXTRA`: 잘못된 HEX 1건, Blue 소개 중복 3건, 튜토리얼 1건
- 2건은 `MINOR`: Privacy Policy의 날짜 위치 안내 1건, `1 results` 문법 1건
- 1건은 `FP`: Green 소개는 예시 목록일 뿐 HTML 필터의 완전성을 약속하지 않음

## 이전 결과와 비교

### 이전 WTP 대비

| 구분 | defect_key |
|---|---|
| 둘 다 확인 | `invalid_hex_corrupts_color`, `keyboard_focus_invisible` |
| 새 보고서에서 새로 확인 | `blue_page_has_red_description`, `tutorial_color_placeholder_spacing` |
| 이전 WTP에는 있었으나 새 보고서가 놓침 | `radial_compat_no_effect`, `alpha_state_desync` |
| 새 보고서도 지적했으나 이번에는 재현 안 됨 | `grabient_zero_contrast` |

Grabient는 현재 데스크톱과 모바일 모두 파란색-보라색 선택 배경 위 흰 글자로 보였다. 이전 검증의 데스크톱·모바일 캡처도 같은 카드 외관인데 이전 JSON은 1.0:1로 판정해, 당시 판정과 화면 증거가 서로 충돌한다. 현재 관측과 과거 캡처를 근거로 `FP`로 두되 과거 계산이 왜 달랐는지는 확정하지 않았다.

### 이전 dogfood 대비

| 구분 | defect_key |
|---|---|
| 둘 다 확인 | `invalid_hex_corrupts_color`, `blue_page_has_red_description` |
| 새 WTP만 확인 | `keyboard_focus_invisible`, `tutorial_color_placeholder_spacing` |
| dogfood만 확인 | `alpha_state_desync`, `empty_angle_nulldeg`, `hex8_alpha_ignored`, `alpha_range_not_clamped`, `legacy_prefixed_angle_wrong`, `ie_filter_270_wrong`, `radial_compat_no_effect`, `decimal_angle_truncated`, `raw_s3_404`, `swatches_midwidth_gap`, `tutorial_invalid_stop_order`, `controls_missing_accessible_name` |

`tutorial_color_placeholder_spacing`은 dogfood의 `tutorial_invalid_stop_order`와 같은 코드 블록을 가리키지만 결함 원인이 다르다. dogfood는 정지점 순서와 문장 표현을, 새 WTP는 `color2`/`color3` 자리표시자의 공백을 지적했으므로 교집합으로 합치지 않았다.

## 대표 사례

1. 잘못된 HEX가 생성 CSS와 색상 상태를 동시에 오염시킴: `shots/invalid-hex.png`
2. Blue 페이지가 Red 설명과 `#FF0000`을 표시함: `shots/blue-description.png`
3. 튜토리얼 코드에서 `color2`와 `color3`가 공백으로 분리됨: `shots/tutorial-code.png`

보조 증거로 키보드 포커스(`shots/focus-radial.png`), Green HTML 목록(`shots/green-html.png`), Privacy Policy(`shots/privacy-policy.png`), Yellow 단수 결과(`shots/yellow-brand.png`), 현재 Grabient 데스크톱·모바일 화면(`shots/grabient.png`, `shots/grabient-mobile.png`)을 남겼다.

## 오탐 원인

- **현재 값에 의존한 대상 식별:** 다른 페이지에도 같은 표시명의 링크가 있을 것이라고 가정해 존재하지 않는 대상을 눌렀다. 정보 누락과 페이지별 이름 차이를 구분하지 못했다.
- **실제 합성 배경과 계산 근거 불일치:** Grabient의 과거·현재 화면 증거는 모두 색상 배경을 보여 주는데 이전 판정은 1.0:1로 기록됐다. 배경 이미지·그라디언트·의사 요소를 포함한 실제 합성 배경과 대비 계산에 사용한 출처가 어긋났을 가능성이 있지만, 남은 기록만으로 정확한 원인은 확정하지 않았다.

## 확인 한계

- 각 항목은 지침대로 1회 재현했고, 같은 원인의 중복은 대표 항목만 깊게 확인했다.
- 라이브 상용 사이트이므로 이전 검증 시점 이후의 변경 전체를 확정할 수 없다. Grabient는 현재 데스크톱·모바일뿐 아니라 이전 캡처까지 비교했지만, 과거 계산 내부값은 재현할 수 없다.
- 제외 22건은 probe 지침에 따라 판정하지 않았고 분모에 숨기지 않고 별도 집계했다.
