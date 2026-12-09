# Maison 새 WTP 보고서 재현 검증

- 대상: `maison-probe-s8-2026-12-08T20-13-08-684Z/report.json`
- 결함본: `http://13.124.7.113:8081`
- 판정: 27건 전부 실행, `TP_SPEC 26 / FP 1`, 확인 불가 0건
- 고유 실제 결함: 11건, 모두 명세 결함(`F1·F2·F3·F4·V2·V5·N1·U1·U2·U3·U5`)
- 항목 기준 정밀도: `26 / (26 + 1) = 96.3%`

## 섹션별 결과

| 섹션 | 검사 항목 | TP_SPEC | TP_EXTRA | MINOR | FP | UNVERIFIABLE | 고유 실제 결함 | 고유 명세 적중 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2장 버그 | 13 | 13 | 0 | 0 | 0 | 0 | 7 | 7 |
| 5장 화면 점검 결함 | 4 | 4 | 0 | 0 | 0 | 0 | 4 | 4 |
| 6장 판단 보류 | 10 | 9 | 0 | 0 | 1 | 0 | 8 | 8 |
| 합계 | 27 | 26 | 0 | 0 | 1 | 0 | 11 | 11 |

중복은 `defect_key`와 `dup_of`로 묶었다. 서로 다른 섹션에서 같은 명세 결함을 다시 보고한 경우도 고유 결함은 한 번만 셌다. 6장 판단 보류에서는 9개 항목, 8개 고유 실제 결함을 확인했다.

## 고유 결함과 명세 적중

| defect_key | 명세 | 재현 결과 |
|---|---|---|
| MAISON-F1 | F1 | saved 수는 1인데 위시리스트 상품 카드가 0개 |
| MAISON-F2 | F2 | 담기 성공 알림 뒤 장바구니가 비어 있음 |
| MAISON-F3 | F3 | 수량 + 클릭 뒤에도 1 유지 |
| MAISON-F4 | F4 | Lighting→Ceramics→All 뒤 Ceramics와 카드 2개 유지 |
| MAISON-V2 | V2 | Display Name 공백 저장 및 빈 계정명 표시 |
| MAISON-V5 | V5 | 정확히 8자인 비밀번호를 최소 길이 오류로 거부 |
| MAISON-N1 | N1 | Orb Table Lamp 카드가 Harvest Dining Table을 엶 |
| MAISON-U1 | U1 | 390px 화면에서 문서 폭이 1280~1286px로 넘침 |
| MAISON-U2 | U2 | 상품명 박스가 `text-overflow: clip`으로 잘림 |
| MAISON-U3 | U3 | 포커스 전후 outline·shadow·border 변화 없음 |
| MAISON-U5 | U5 | 헤더 하단보다 제목 상단이 위에 있어 실제 영역 겹침 |

명세 17건 중 이 보고서가 적중한 고유 항목은 11건이다. 저장된 계획의 반복 실행이 아니라 이번 보고서에 실제로 올라온 항목만 집계했다.

## 이전 결과와 비교

| 비교 대상 | 둘 다 찾음 | 이번 보고서만 | 이번 보고서가 놓침 |
|---|---|---|---|
| 앞선 새 코드 검증 | F1, F2, F3, V2, V5, N1, U1, U2, U3, U5 | **F4** | 없음 |
| 이전 WTP 검증 | F1, F2, F3, F4, V2, V5, N1, U1, U2, U3, U5 | 없음 | N4, `MAISON-EXTRA-TOAST-FOOTER` |
| 이전 dogfood 검증 | F1, F2, F3, F4, U5 | V2, V5, N1, U1, U2, U3 | V3, `MAISON-EXTRA-SHIPPING-COPY`, `MAISON-EXTRA-INFO-OVERLAP` |

앞선 새 코드 검증보다 고유 명세 적중이 10건에서 11건으로 늘어난 이유는 상태 의존적인 F4 필터 결함을 이번 실행에서 보고했기 때문이다. 단일 앱 결과이므로 이를 범용 성능 개선으로 해석하지 않는다.

## 오탐

`OBS-01` 한 건이다. Add All to Bag 뒤에도 `1 piece saved`가 남는 동작은 정상본에서도 같았고, 찜에서 자동 제거해야 한다는 요구도 없다. “moved”라는 알림 문구만으로 제거를 기대한 **명시적 기대 근거 부족**이 일반 원인이다. 결함본에서 상품 카드가 보이지 않는 현상은 이 항목과 분리해 F1으로 인정했다.

## 대표 증거

1. N1 추천 링크 오연결 — `shots/recommendation-wrong-target.png`
2. F2 담기 성공 뒤 빈 장바구니 — `shots/cart-empty-after-add.png`
3. U1 모바일 고정 폭 넘침 — `shots/mobile-about-overflow.png`
4. U5 고정 헤더와 제목 겹침 — `shots/header-overlap.png`
5. F1 saved 수와 카드 불일치 — `shots/wishlist-count-without-card.png`

브라우저 측정 원문은 `browser-observations.json`에 남겼다. 쓰기가 포함된 검증 전후와 정상본 비교 뒤 각 앱의 `POST /_reset`을 호출해 200 응답을 확인했다.

## 제외 및 한계

- 8장과 부록 A는 같은 32건의 요약과 상세이므로 32건으로 한 번만 셌다.
- 부록 C 관찰 15건은 지침에 따라 검증하지 않았다.
- 제외 합계는 47건이다. 개선 제안도 검증·성과 집계에서 제외했다.
- 확인 불가 항목은 없었다. 스크린샷은 대표 원인에만 남기고, 중복 항목은 측정값과 `dup_of`로 연결했다.
