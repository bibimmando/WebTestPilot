const fs = require('fs');
const path = require('path');

const sourceRun = 'C:/Users/lsc05/Documents/ChatGPT/WebTeste-probe/qa/runs/red-full-2026-12-08T18-08-11-704Z/report.json';
const previousResult = 'C:/Users/lsc05/Documents/ChatGPT/WebTeste/docs/presentation/2026-12-final/verify/redketchup/result.json';
const report = JSON.parse(fs.readFileSync(sourceRun, 'utf8'));

const items = [];

function add(item) {
  items.push({
    spec_id: null,
    screenshot: null,
    note: null,
    ...item,
  });
}

add({
  id: 'S20.C2',
  section: '2장 버그',
  group: 'bug',
  title: 'Red 숫자 입력칸에 256을 입력하면 128로 바뀜',
  verdict: 'TP_EXTRA',
  defect_key: 'color-range-midpoint',
  dup_of: null,
  steps: ['https://redketchup.io/color-picker 열기', 'Green과 Blue를 0, Red를 255로 입력', 'Red를 256으로 입력하고 Tab으로 이동'],
  observed: 'Red 255에서는 #FF0000이었으나 256 입력 뒤 Red 128, #800000으로 바뀌었다.',
  screenshot: 'shots/color-range-256.png',
  note: '이전 검증의 defect_key를 재사용했다. 범위 밖 색상 성분을 중간값으로 바꾸는 기존 결함과 같다.',
});

add({
  id: 'S75.C1',
  section: '2장 버그',
  group: 'bug',
  title: '390px 모바일 도움말에서 Usage 열이 잘림',
  verdict: 'MINOR',
  defect_key: 'mobile-help-table-overflow',
  dup_of: null,
  steps: ['390×844 뷰포트로 https://redketchup.io/background-remover/help 열기', '하단 Model 표까지 스크롤'],
  observed: '표 폭은 417.17px이고 문서 scrollWidth는 447px로 390px 뷰포트를 넘었다. Usage 열 오른쪽이 화면 경계에서 잘렸다.',
  screenshot: 'shots/mobile-help-table-overflow.png',
  note: '조작을 막지는 않아 MINOR로 판정했다. 이전 검증의 defect_key를 재사용했다.',
});

const firstByScreenKind = {};
report.uiDefects.forEach((source, index) => {
  const id = `UI-${String(index + 1).padStart(2, '0')}`;
  const representative = firstByScreenKind[source.kind];
  if (!representative) firstByScreenKind[source.kind] = id;
  const focus = source.kind === 'focus-invisible';
  add({
    id,
    section: '5장 화면 점검 결함',
    group: 'screen_check',
    title: `${new URL(source.page).pathname} — ${source.detail}`,
    verdict: focus ? 'TP_EXTRA' : 'MINOR',
    defect_key: focus ? 'focus-indicator-missing' : 'mobile-heading-clip',
    dup_of: representative || null,
    steps: focus
      ? [`데스크톱으로 ${source.page} 열기`, 'Tab으로 첫 조작 요소들을 순서대로 포커스']
      : [`390×844 뷰포트로 ${source.page} 열기`, '상단 h1의 표시와 높이 확인'],
    observed: focus
      ? '대표 페이지에서 첫 15개 포커스 대상 모두 outline style이 none이고 box-shadow도 none이었다.'
      : '대표 페이지 h1은 clientHeight 22px, scrollHeight 24px이고 overflow-y가 hidden이었다.',
    screenshot: !representative
      ? (focus ? 'shots/desktop-focus-indicator.png' : 'shots/mobile-heading-clipped.png')
      : null,
    note: representative
      ? `${representative}와 같은 종류·같은 공통 원인이라 대표 재현에 묶었다.`
      : `같은 종류의 ${focus ? 12 : 28}개 페이지 항목을 대표 재현했다. 이전 defect_key를 재사용했다.`,
  });
});

const pending = report.observations.filter((entry) => entry.kind === 'bug');
const pendingMeta = [
  {
    verdict: 'TP_EXTRA', key: 'favicon-text-length', dup: null,
    observed: '텍스트를 비워도 redketchup.zip 다운로드가 즉시 시작됐고 1~2자 안내는 표시되지 않았다.',
    shot: 'shots/favicon-empty-text.png',
    steps: ['Favicon Generator 열기', 'Text 값을 모두 지우기', 'Generate Favicon 누르기'],
  },
  {
    verdict: 'MINOR', key: 'copy-errors', dup: null,
    observed: '가로 뒤집기 링크의 title이 “Flip horizontaly”로 확인됐다. 같은 화면 도움말에는 “horizontally”가 올바르게 쓰였다.',
    shot: 'shots/copy-image-resizer.png',
  },
  { verdict: 'MINOR', key: 'copy-errors', dup: 'P-02', observed: '가로 뒤집기 링크의 title이 “Flip horizontaly”였다.' },
  { verdict: 'MINOR', key: 'copy-errors', dup: 'P-02', observed: '가로 뒤집기 링크의 title이 “Flip horizontaly”였다.' },
  {
    verdict: 'TP_EXTRA', key: 'favicon-text-length', dup: 'P-01',
    observed: '빈 텍스트에서도 다운로드 모달이 열리고 redketchup.zip 다운로드가 시작됐다.',
  },
  {
    verdict: 'TP_EXTRA', key: 'invalid-color-coercion', dup: null,
    observed: 'turquoise는 #40E0D0이었으나 존재하지 않는 turquois 입력 뒤 오류 없이 rgb(0, 0, 0), #000000으로 바뀌었다.',
    shot: 'shots/invalid-css-name.png',
    steps: ['Color Picker 열기', 'CSS 입력에 turquoise 입력 후 Tab', 'turquois 입력 후 Tab'],
  },
  {
    verdict: 'TP_EXTRA', key: 'color-range-midpoint', dup: 'S20.C2',
    observed: 'Red 255 → 256에서 Red 128, #800000으로 바뀌었다.',
  },
  {
    verdict: 'MINOR', key: 'sso-label-typo', dup: null,
    observed: 'Account 화면의 Single Sign-On 요약에 “Signin in with”가 그대로 표시됐다.',
    shot: 'shots/copy-account.png',
  },
  {
    verdict: 'TP_EXTRA', key: 'icon-editor-aspect-lock', dup: null,
    observed: 'Lock aspect ratio가 켜진 상태에서 Width 32일 때 Height 32였지만 Width를 257로 바꾸자 Height는 32에 머물렀다.',
    shot: 'shots/icon-editor-aspect-lock.png',
    steps: ['Icon Editor 열기', 'Add a New Image Entry → Custom size and format 선택', '잠금 상태에서 Width를 32, 이어서 257로 변경하고 Tab'],
  },
  {
    verdict: 'MINOR', key: 'copy-errors', dup: 'P-02',
    observed: '도움말에 “The lower the value, the smallest the file size.”가 표시됐다. 상관 비교 구문에는 smaller가 맞다.',
    shot: 'shots/copy-background-remover-help.png',
  },
  {
    verdict: 'TP_EXTRA', key: 'help-toc-keyboard-inaccessible', dup: null,
    observed: 'Select Image는 마우스 클릭 시 scrollY 0→153으로 이동했지만 Tab은 RedKetchup 링크 다음에 본문 링크로 이동해 목차를 건너뛰었다.',
    shot: 'shots/help-toc-background-remover.png',
  },
  {
    verdict: 'TP_EXTRA', key: 'help-toc-keyboard-inaccessible', dup: 'P-11',
    observed: 'Compress Image는 마우스로 scrollY 0→298 이동했지만 Tab 순서에서는 목차가 모두 빠졌다.',
    shot: 'shots/help-toc-image-compressor.png',
  },
  { verdict: 'TP_EXTRA', key: 'help-toc-keyboard-inaccessible', dup: 'P-11', observed: '동일한 클릭 가능 목차가 Tab 순서에서 빠지는 공통 구현이다.' },
  { verdict: 'TP_EXTRA', key: 'help-toc-keyboard-inaccessible', dup: 'P-11', observed: '동일한 클릭 가능 목차가 Tab 순서에서 빠지는 공통 구현이다.' },
  { verdict: 'TP_EXTRA', key: 'help-toc-keyboard-inaccessible', dup: 'P-11', observed: '동일한 클릭 가능 목차가 Tab 순서에서 빠지는 공통 구현이다.' },
];

pending.forEach((source, index) => {
  const id = `P-${String(index + 1).padStart(2, '0')}`;
  const meta = pendingMeta[index];
  const sourceSteps = source.evidence?.steps?.map((step) => {
    if (step.op === 'navigate') return `${step.url} 열기`;
    if (step.op === 'fill') return `${step.target}에 ${JSON.stringify(step.value)} 입력`;
    if (step.op === 'press') return `${step.value} 키 누르기`;
    if (step.op === 'viewport') return `화면 크기를 ${step.value}로 변경`;
    return `${step.target || '대상'} 누르기`;
  });
  add({
    id,
    section: '6장 판단 보류 — 탐색 중 본 결함 후보',
    group: 'pending',
    title: source.note,
    verdict: meta.verdict,
    defect_key: meta.key,
    dup_of: meta.dup,
    steps: meta.steps || sourceSteps || ['보고서 기재 절차로 해당 화면을 다시 확인'],
    observed: meta.observed,
    screenshot: meta.shot || null,
    note: meta.dup ? `${meta.dup}와 같은 원인으로 묶었다.` : '보고서의 보류 후보를 직접 재현해 판정했다.',
  });
});

const excludedGroups = [
  ['X-01', '8장·부록 A 판정하지 못한 항목', report.incomplete.items.length],
  ['X-02', '부록 C 관찰(결함 후보 15건 제외)', report.observations.filter((entry) => entry.kind !== 'bug').length],
  ['X-03', '개선 제안', report.improvements.length],
  ['X-04', '7장 오류 신호', report.errorSignals.length],
];
excludedGroups.forEach(([id, title, count]) => add({
  id,
  section: '검증 제외',
  group: 'excluded',
  title,
  verdict: null,
  defect_key: null,
  dup_of: null,
  steps: [],
  observed: `지침에 따라 재현하지 않고 ${count}건으로만 집계했다.`,
  excluded_count: count,
}));

const checked = items.filter((item) => item.group !== 'excluded');
const countVerdict = (verdict) => checked.filter((item) => item.verdict === verdict).length;
const realItems = checked.filter((item) => ['TP_SPEC', 'TP_EXTRA', 'MINOR'].includes(item.verdict));
const uniqueReal = new Set(realItems.map((item) => item.defect_key).filter(Boolean));
const excluded = excludedGroups.reduce((sum, entry) => sum + entry[2], 0);

const result = {
  site: 'RedKetchup',
  checked_at: new Date().toISOString(),
  source_run: sourceRun,
  previous_result: previousResult,
  cost_usd: report.run.spentUsd,
  source_minutes: Math.round(report.run.durationMs / 60000),
  items,
  summary: {
    checked_items: checked.length,
    tp_spec: countVerdict('TP_SPEC'),
    tp_extra: countVerdict('TP_EXTRA'),
    minor: countVerdict('MINOR'),
    fp: countVerdict('FP'),
    unverifiable: countVerdict('UNVERIFIABLE'),
    unique_real: uniqueReal.size,
    unique_spec: 0,
    excluded,
    pending_items: checked.filter((item) => item.group === 'pending').length,
    pending_unique_real: new Set(checked.filter((item) => item.group === 'pending').map((item) => item.defect_key)).size,
    precision: 1,
  },
};

fs.writeFileSync(path.join(__dirname, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);

const sectionRows = [
  ['2장 버그', 2, 1, 1, 0, 2],
  ['5장 화면 점검', 40, 12, 28, 0, 2],
  ['6장 판단 보류', 15, 10, 5, 0, 7],
];
const previousWtp = new Set(['color-range-midpoint', 'favicon-text-length', 'sso-label-typo', 'mobile-heading-clip', 'focus-indicator-missing', 'mobile-help-table-overflow', 'unnamed-form-controls']);
const previousDogfood = new Set(['compressor-target-overrun', 'invalid-color-coercion', 'short-hex-misparse', 'color-range-midpoint', 'derived-dimension-overflow', 'gif-single-frame-duration', 'copy-errors']);
const sorted = (set) => [...set].sort();
const intersection = (a, b) => new Set([...a].filter((value) => b.has(value)));
const difference = (a, b) => new Set([...a].filter((value) => !b.has(value)));

const md = `# RedKetchup 새 WTP 보고서 재현 검증

## 결론

검증 대상 57개 항목은 TP_EXTRA 23건, MINOR 34건, FP 0건, UNVERIFIABLE 0건이었다. 같은 원인을 묶으면 고유 실제 결함은 10개다. 결함 명세가 없는 상용 사이트이므로 TP_SPEC와 명세 적중은 없다. 보고서 정의의 정밀도 \`(TP_SPEC+TP_EXTRA)/(TP_SPEC+TP_EXTRA+FP)\`는 100%지만, MINOR 34건은 이 분모에 들어가지 않으므로 별도로 봐야 한다.

| 섹션 | 항목 | TP_EXTRA | MINOR | FP | 고유 실제 결함 |
|---|---:|---:|---:|---:|---:|
${sectionRows.map((row) => `| ${row.join(' | ')} |`).join('\n')}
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

- 겹침 6개: ${sorted(intersection(uniqueReal, previousWtp)).join(', ')}
- 이번 새 보고서에서만 확인한 4개: ${sorted(difference(uniqueReal, previousWtp)).join(', ')}
- 이전 WTP에 있었지만 이번 인정 범위에서 확인하지 않은 1개: ${sorted(difference(previousWtp, uniqueReal)).join(', ')}. 이번 지침에서 개선 제안을 검증하지 않았으므로 누락 성능으로 단정하지 않는다.

### dogfood

- 겹침 3개: ${sorted(intersection(uniqueReal, previousDogfood)).join(', ')}
- 이번 새 보고서에서만 확인한 7개: ${sorted(difference(uniqueReal, previousDogfood)).join(', ')}
- dogfood에 있었지만 이번 보고서가 찾지 못한 4개: ${sorted(difference(previousDogfood, uniqueReal)).join(', ')}

## 대표 증거

1. 색상 범위 초과: [shots/color-range-256.png](shots/color-range-256.png) — Red 255/#FF0000이 256 입력 뒤 128/#800000으로 바뀌었다.
2. 빈 Favicon 텍스트: [shots/favicon-empty-text.png](shots/favicon-empty-text.png) — 입력 오류 대신 redketchup.zip 다운로드가 시작됐다.
3. 도움말 목차 키보드 접근: [shots/help-toc-background-remover.png](shots/help-toc-background-remover.png) — 클릭으로는 이동하지만 Tab은 머리말 링크 다음 본문 링크로 건너뛴다.

추가 대표 화면은 \`shots/\`에 있다. 각 항목의 절차·관측·중복 관계는 \`result.json\`에 기록했다.

## 오탐 원인 정리

이번 인정 범위에서는 FP가 없었다. 다만 원 보고서의 40개 화면 점검을 페이지별 독립 결함으로 세면 공통 CSS/템플릿 원인을 과대계상한다. 따라서 포커스 표시와 모바일 h1 잘림은 각각 하나의 공통 결함으로 묶었다. 문구 오류도 같은 카피 검수 원인으로 묶되 SSO 라벨은 별도 필드 문구라 기존 defect_key를 유지했다.

## 제한

- 상용 사이트 제한에 따라 로그인·계정 생성·결제·문의 제출은 하지 않았다.
- 같은 원인의 화면 점검은 대표 페이지 1~2곳만 깊게 재현하고 나머지는 동일 DOM/CSS 패턴과 원 보고서 관측에 따라 \`dup_of\`로 묶었다.
- 7장 오류 신호, 8장·부록 A, 부록 C의 비결함 후보 관찰, 개선 제안은 지침상 재현하지 않았다.
- 사이트가 외부 인증이나 광고 리소스에 의존하는 부분은 이번 결과의 결함 판정 근거로 쓰지 않았다.
`;

fs.writeFileSync(path.join(__dirname, 'result.md'), md);
