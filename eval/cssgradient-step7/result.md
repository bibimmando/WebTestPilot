# CSS Gradient step7 새 WTP 보고서 재현 검증

- 검증 시각: 2026-12-09 04:52 KST
- 원본 실행: `css-step7-2026-12-08T19-18-47-696Z`
- 원본 비용·시간: $0.00, 약 24분
- 대상: 2장 버그 2건, 5장 화면 점검 결함 2건, 6장 판단 보류의 결함 후보 15건
- 제외: 8장/부록 A의 동일한 10건, 부록 C 8건
- 결함 명세: 없음 (`TP_SPEC` 미사용)
- 상용 사이트 제한: 계정 생성, 로그인·문의·결제 폼 제출, 개인정보 입력을 하지 않았다.

## 결론

검증한 19건 중 `TP_EXTRA` 11건, `MINOR` 6건, `FP` 2건이었다. 중복을 합치면 `TP_EXTRA` 기준 고유 실제 결함은 6개다. 정밀도는 지침의 식 `(TP_SPEC + TP_EXTRA) / (TP_SPEC + TP_EXTRA + FP)`에 따라 **84.6% (11/13)**다. `MINOR`는 분자와 분모에서 제외했다.

| 지표 | 값 |
|---|---:|
| 검증 항목 | 19 |
| TP_SPEC | 0 |
| TP_EXTRA | 11 |
| MINOR | 6 |
| FP | 2 |
| UNVERIFIABLE | 0 |
| 고유 TP_EXTRA 결함 | 6 |
| 명세 적중 | 해당 없음 |
| 제외 항목 | 18 |

## 섹션별 판정

| 섹션 | 보고 건수 | 검증 항목 | TP_EXTRA | MINOR | FP | 고유 TP_EXTRA |
|---|---:|---:|---:|---:|---:|---:|
| 2장 버그 | 2 | 2 | 1 | 1 | 0 | 1 |
| 5장 화면 점검 결함 | 2 | 2 | 1 | 0 | 1 | 1 |
| 6장 판단 보류 | 15 | 15 | 9 | 5 | 1 | 5 |
| 8장/부록 A | 10 | 제외 | - | - | - | - |
| 부록 C | 8 | 제외 | - | - | - | - |

6장의 `TP_EXTRA` 9건은 중복을 합치면 5개다. 이 중 방사형 호환성 옵션은 2장의 결함과 같으므로, 6장에서 보고서 전체에 새로 더해지는 고유 `TP_EXTRA`는 빈 각도, 잘못된 HEX, Blue 소개, 잘못 연결된 글 링크 4개다. 6장의 `MINOR` 5건은 리소스 오탈자 1건이 2장과 중복되고 Pink·Yellow의 단복수 오류가 같은 원인이어서 고유 원인은 4개다.

## 고유 실제 결함

| defect_key | 판정 | 보고 항목 | 재현 결과 |
|---|---|---|---|
| `radial_compat_no_effect` | TP_EXTRA | S2.C4, OBS-RADIAL | 체크 상태는 바뀌지만 방사형 생성 CSS는 전후가 같음 |
| `keyboard_focus_invisible` | TP_EXTRA | SC-FOCUS | Linear, Radial, All 필터의 포커스 상태가 `outline: none`, `box-shadow: none`이고 보이는 포커스 변화가 없음 |
| `blue_page_has_red_description` | TP_EXTRA | OBS-RELATED-RED 외 4건 | Blue 제목과 134개 파란색 목록 위에 Red 소개와 `#FF0000`이 표시됨 |
| `empty_angle_nulldeg` | TP_EXTRA | OBS-ANGLE | 각도를 비우면 유효하지 않은 `linear-gradient(nulldeg, ...)`를 생성함 |
| `invalid_hex_corrupts_color` | TP_EXTRA | OBS-HEX | `#12345Z`를 그대로 출력하고 첫 정지점을 검정으로 바꿈 |
| `gradient_text_link_points_blog_index` | TP_EXTRA | OBS-TEXT-LINK | 특정 선형 그라데이션 글을 가리키는 링크가 상세 글이 아닌 `/blog/` 목록으로 이동함 |

영향이 작은 실제 불일치는 `MINOR`로 분리했다. `resources_your_typo`, `gradient_text_heading_merged`, `privacy_last_updated_location_mismatch`, `singular_result_pluralized` 네 가지 고유 원인이며, 같은 문구나 같은 단복수 처리에서 나온 중복을 포함해 보고 항목은 6건이다.

## 판단 보류에서 확인한 내용

탐색 중 결함 후보 15건을 모두 목록화하고 대표 원인별로 재현했다.

- `TP_EXTRA` 9건: Blue 소개 중복 5건, 빈 각도 1건, 방사형 호환성 중복 1건, 잘못된 HEX 1건, 잘못 연결된 글 링크 1건
- `MINOR` 5건: 리소스 오탈자 중복 1건, 글 소제목 병합 1건, Privacy Policy 날짜 위치 1건, Pink·Yellow 단복수 2건
- `FP` 1건: Gradient Backgrounds의 빈 미리보기 후보

빈 미리보기 후보는 카드 클릭 직후의 `about:blank` 중간 상태만 보면 재현되지만, 준비 상태를 기다리면 약 2.5초 뒤 외부 프레임이 `https://uigradients.com/#...`로 이동하고 실제 그라데이션 화면이 표시됐다. 로드 완료를 확인하지 않은 관측이므로 사이트 결함으로 인정하지 않았다.

## 이전 결과와 비교

### 앞선 새 WTP 검증 대비

| 구분 | defect_key |
|---|---|
| 둘 다 확인 | `invalid_hex_corrupts_color`, `keyboard_focus_invisible`, `blue_page_has_red_description` |
| step7에서 새로 확인 | `radial_compat_no_effect`, `empty_angle_nulldeg`, `gradient_text_link_points_blog_index` |
| 앞선 새 WTP에는 있었으나 step7이 놓침 | `tutorial_color_placeholder_spacing` |
| 두 보고서 모두 지적했으나 검증에서 오탐 | Grabient 제목의 1.0:1 대비 주장 |

앞선 새 WTP의 고유 `TP_EXTRA` 4개 중 3개를 다시 찾았고, 3개를 새로 추가했다. 다만 같은 사이트의 앞선 결과와 비교한 것이므로 이를 독립 앱 일반화 성능으로 보지 않는다.

### 이전 dogfood 대비

| 구분 | defect_key |
|---|---|
| 둘 다 확인 | `radial_compat_no_effect`, `empty_angle_nulldeg`, `invalid_hex_corrupts_color`, `blue_page_has_red_description` |
| step7 WTP만 확인 | `keyboard_focus_invisible`, `gradient_text_link_points_blog_index` |
| dogfood만 확인 | `alpha_state_desync`, `hex8_alpha_ignored`, `alpha_range_not_clamped`, `legacy_prefixed_angle_wrong`, `ie_filter_270_wrong`, `decimal_angle_truncated`, `raw_s3_404`, `swatches_midwidth_gap`, `tutorial_invalid_stop_order`, `controls_missing_accessible_name` |

dogfood의 `controls_missing_accessible_name`은 키보드 포커스 문제와 일부 접근성 맥락이 겹치지만 원인이 다르다. 하나는 접근 가능한 이름, 다른 하나는 보이는 포커스 표시이므로 같은 `defect_key`로 합치지 않았다.

## 대표 사례

1. 생성기가 잘못된 HEX를 그대로 CSS에 남기고 첫 정지점을 검정으로 바꿈: `shots/homepage-generator.png`
2. Shades of Blue가 Red 소개와 `#FF0000`을 표시함: `shots/shades-blue-intro.png`
3. 특정 글 링크의 목적지가 블로그 목록이고 소제목과 다음 문단도 붙어 있음: `shots/gradient-text-article.png`

보조 증거로 리소스 오탈자(`shots/resources-typo.png`), Pink·Yellow 단복수(`shots/pink-one-results.png`, `shots/yellow-one-results.png`), Privacy Policy(`shots/privacy-date-location.png`), Grabient 선택 화면과 정상 로드된 uiGradients(`shots/gradient-backgrounds-grabient.png`, `shots/gradient-backgrounds.png`)를 남겼다.

## 오탐 원인

- **실제 합성 배경의 정보 손실:** 대비 계산이 투명한 텍스트 요소와 조상의 단색 배경만 보고, 선택 카드에 실제로 합성된 파랑-보라 배경을 반영하지 않았다. 화면에서는 흰 글자가 뚜렷하지만 계산값은 1.0:1이 됐다.
- **준비 상태 미확인:** 외부 프레임 전환 직후의 `about:blank`를 최종 상태로 기록했다. 프레임 URL이나 콘텐츠 로드를 기다리면 정상 화면이 나타났다.

## 확인 한계

- 각 항목은 원칙대로 1회 재현했고, 같은 콘텐츠·스타일 원인의 중복은 대표 항목만 깊게 확인했다.
- 라이브 상용 사이트이므로 검증 시점 이후의 변경은 반영하지 않는다.
- Privacy Policy는 화면 전체 캡처가 길어 결과 JSON의 관측 문자열과 DOM 내 텍스트 순서를 함께 증거로 사용했다.
- 제외 18건은 probe 지침에 따라 판정하지 않았고 분모에 숨기지 않고 별도 집계했다.
- 이번 결과는 같은 사이트의 고정 회귀 비교이며 독립 앱 검증이 아니다.
