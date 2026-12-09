// 화면 글자에서 비교할 값(숫자 + 단위)을 꺼내는 공통 추출기. 계획 검사·실행·대조·분류가 모두 이 규칙으로 값을 읽는다.
// 사이트·도메인 규칙이 아니라 표기 관례만 다룬다: 큰 수 단위(조·억·만), 통화 기호·원, 날짜, 숫자 바로 뒤 단위 글자.

/** unit: 'amount' = 금액(통화 기호·원·조/억/만 묶음), 'date' = 날짜(값은 yyyymmdd), 그 밖에는 숫자 뒤 단위 글자(㎡·평·%·건·V…), 없으면 '' */
export type Quantity = { value: number; unit: string; raw: string };

const SCALE: Record<string, number> = { 조: 1e12, 억: 1e8, 만: 1e4 };
const RANK = ['조', '억', '만'];
const N = String.raw`\d[\d,]*(?:\.\d+)?`;
const num = (s: string) => Number(s.replace(/,/g, ''));
// 숫자 바로 뒤(띄어쓰기 없이) 단위: 글자·기호 1~6자. 띄어 쓴 단위는 기호나 한 글자 한글만(“85 평”, “25.7 ㎡”) — “84 2017년”의 다음 낱말을 단위로 보지 않게.
const UNIT_TIGHT = /^(\/?[A-Za-z가-힣㎡㎠㎥㎞㎝㎜℃°%‰]{1,6})/;
const UNIT_SPACED = /^\s(\/?[㎡㎠㎥㎞㎝㎜℃°%‰]|[가-힣](?![가-힣]))/;
const CURRENCY_PRE = /[$€£¥₩]\s?$/;
const CURRENCY_POST = /^\s?(원|円|USD|KRW|EUR)(?![A-Za-z가-힣])/;
// "평당 530만", "㎡당 160만": 무엇당 값(단위당 금액). 본 금액과 다른 단위다.
const PER_PRE = /([가-힣A-Za-z㎡]+)당\s*$/;
// 단위 뒤에 붙은 조사·어미("2년에", "14일입니다", "4시간을")는 단위가 아니다. 떼고 남는 글자가 있을 때만 뗀다("1가"의 가는 남긴다).
const PARTICLE = /(입니다|이에요|에서|으로|부터|까지|에|을|를|은|는|이|의|도|로|과|와)$/;
const unitOf = (u: string) => { const t = u.replace(PARTICLE, ''); return t && t !== u ? t : u; };

/** 글자 안의 값들을 왼쪽부터. 큰 수 단위 묶음("34억 3,000")은 하나의 금액이다. 묶음 뒤 단위("1억 1,652/평")가 있으면 금액/단위다. */
export function quantities(text: string): Quantity[] {
  const out: Quantity[] = [];
  const re = new RegExp(String.raw`(\d{4})\s?[.\-/]\s?(\d{1,2})\s?[.\-/]\s?(\d{1,2})|(-?${N})(?:\s*(조|억|만))?`, 'g');
  let chain: { value: number; rank: number; start: number; end: number } | undefined;
  const close = () => {
    if (!chain) return;
    const rest = text.slice(chain.end);
    const post = rest.match(CURRENCY_POST);
    const per = post ? undefined : rest.match(UNIT_TIGHT);
    const end = chain.end + (post?.[0].length ?? per?.[0].length ?? 0);
    const pre = text.slice(0, chain.start).match(PER_PRE);
    const unit = per && per[1].startsWith('/') ? `amount${per[1]}` : pre ? `amount/${pre[1]}` : 'amount';
    out.push({ value: chain.value, unit, raw: text.slice(chain.start, end).trim() });
    chain = undefined;
  };
  for (const m of text.matchAll(re)) {
    const at = m.index!;
    // 영문에 붙은 숫자, 영문·숫자가 다시 이어지는 숫자는 값이 아니라 식별자 조각이다(qa309run, uuid "d895140d-1b77"). "20V"·"10mm"는 단위.
    if (/[A-Za-z_]$/.test(text.slice(0, at)) || /^[A-Za-z]+[0-9@]/.test(text.slice(at + m[0].length))) continue;
    if (m[1] && (num(m[2]) < 1 || num(m[2]) > 12 || num(m[3]) < 1 || num(m[3]) > 31)) continue; // 날짜가 아닌 숫자 묶음(2000-13-45)
    if (m[1]) { close(); out.push({ value: num(m[1]) * 1e4 + num(m[2]) * 100 + num(m[3]), unit: 'date', raw: m[0] }); continue; }
    const v = num(m[4]), scale = m[5];
    const gap = chain ? text.slice(chain.end, at) : '';
    // 묶음 이어 가기: 앞 단위보다 작은 단위, 또는 단위 없는 숫자가 띄어쓰기만 두고 바로 이어질 때(“97억 3,000” = 97억 3,000만).
    if (chain && /^\s*$/.test(gap)) {
      const rank = scale ? RANK.indexOf(scale) : chain.rank + 1;
      if (rank > chain.rank && rank < RANK.length + 1) {
        chain.value += v * (scale ? SCALE[scale] : SCALE[RANK[chain.rank + 1]] ?? 1);
        chain.rank = rank; chain.end = at + m[0].length;
        if (!scale) close();
        continue;
      }
    }
    close();
    if (scale) { chain = { value: v * SCALE[scale], rank: RANK.indexOf(scale), start: at, end: at + m[0].length }; continue; }
    const before = text.slice(0, at), after = text.slice(at + m[0].length);
    if (CURRENCY_PRE.test(before)) { out.push({ value: v, unit: 'amount', raw: before.match(CURRENCY_PRE)![0].trim() + m[0] }); continue; }
    const post = after.match(CURRENCY_POST);
    if (post) { out.push({ value: v, unit: 'amount', raw: m[0] + post[0] }); continue; }
    const u = after.match(UNIT_TIGHT) ?? after.match(UNIT_SPACED);
    out.push({ value: v, unit: u ? unitOf(u[1]) : '', raw: m[0] + (u?.[0] ?? '') });
  }
  close();
  return out;
}

const same = (a: string, b: string) => a.replace(/\s/g, '').toLowerCase() === b.replace(/\s/g, '').toLowerCase();

/**
 * 글자에서 unit 단위의 값 하나. 같은 단위 값이 여럿이고 서로 다르면 어느 것인지 모르므로 why를 돌려준다(첫 값을 고르지 않는다).
 * 단위가 전혀 없는 숫자 하나뿐인 글자("60", 앞 검사에서 이미 꺼낸 값)는 그 숫자다.
 */
export function byUnit(text: string, unit: string): { value?: number; why?: string } {
  const qs = quantities(text);
  const hit = qs.filter(q => same(q.unit, unit));
  const vals = [...new Set(hit.map(q => q.value))];
  if (vals.length === 1) return { value: vals[0] };
  if (vals.length > 1) return { why: `${unit} 값이 여럿(${hit.map(q => q.raw).join(', ')})이라 어느 것인지 특정할 수 없음` };
  if (qs.length === 1 && qs[0].unit === '') return { value: qs[0].value };
  return { why: `${unit} 값이 없음(읽은 값: ${qs.map(q => q.raw).join(', ') || '숫자 없음'})` };
}
